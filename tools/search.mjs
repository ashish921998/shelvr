import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { isMainModule } from "./main-module.mjs";

const help = `node tools/search.mjs [-E] [-C 2] [-g '*.swift'] [--files] [--page 2] name [name ...]
node tools/search.mjs --lines path:10-30 [path:50 ...]
Search current tracked text from the repository root. Terms are case-insensitive literals (OR).
Use -E for extended regular expressions, --no-ignore-case for exact case. Add -C for context. Repeat -g for globs.
-l or --files lists matching paths. --lines reads files or exact ranges by repo path or unique suffix. Use --page for more.
Direct relative JS/TS imports can add exported uppercase constants as hints, even outside -g.
Exit 1 means no matches. Exit 2 means an error.`;

function git(cwd, args, allowEmpty = false) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error?.code === "ENOBUFS")
    throw new Error("Too many results. Narrow with -g or use --files.");
  if (result.error) throw result.error;
  if (
    result.stderr ||
    (result.status !== 0 && !(allowEmpty && result.status === 1))
  ) {
    throw new Error(result.stderr.trim() || "Git search failed");
  }
  return result.stdout;
}

function integer(value, min = 1) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(+value) || +value < min) {
    throw new Error("Invalid line, page or context size");
  }
  return Number(value);
}

function checkout(cwd) {
  const root = realpathSync(
    git(cwd, ["rev-parse", "--show-toplevel"]).trimEnd(),
  );
  const tracked = new Set(
    git(root, ["ls-files", "-z"]).split("\0").filter(Boolean),
  );
  const sources = new Map();
  function read(file) {
    if (sources.has(file)) return sources.get(file);
    const path = join(root, file);
    if (
      !tracked.has(file) ||
      realpathSync(path) !== path ||
      !statSync(path).isFile()
    ) {
      throw new Error("Expected a tracked regular file: " + file);
    }
    const text = readFileSync(path, "utf8");
    if (text.includes("\0")) throw new Error("Binary file: " + file);
    const lines = text ? text.replace(/\r?\n$/, "").split(/\r?\n/) : [];
    sources.set(file, lines);
    return lines;
  }
  return { root, tracked, read };
}

function add(groups, file, start, end) {
  if (!groups.has(file)) groups.set(file, new Set());
  const numbers = groups.get(file);
  for (let n = start; n <= end; n++) numbers.add(n);
}

function sourcePath(tracked, name) {
  if (tracked.has(name)) return name;
  const paths = [...tracked].filter((file) => file.endsWith("/" + name));
  if (!paths.length) throw new Error("No tracked file: " + name);
  if (paths.length > 1)
    throw new Error("Use a longer path: " + paths.slice(0, 5).join(", "));
  return paths[0];
}

function ranges(repo, args) {
  const groups = new Map();
  for (const arg of args) {
    const match = /^(.+):(\d+)(?:-(\d+))?$/.exec(arg);
    const file = sourcePath(repo.tracked, match?.[1] ?? arg);
    const size = repo.read(file).length;
    const start = match ? integer(match[2]) : 1;
    const end = match ? integer(match[3] ?? match[2]) : size;
    if (end < start || end > size) throw new Error("Invalid range: " + arg);
    add(groups, file, start, end);
  }
  return groups;
}

function pathspec(filter) {
  const exclude = filter.startsWith("!");
  const path = filter.slice(Number(exclude)).replace(/^\.\//, "");
  if (!path) throw new Error("Empty file filter");
  return (
    (exclude ? ":(glob,exclude)" : ":(glob)") +
    (path.includes("/") ? path : "**/" + path)
  );
}

function find(repo, terms, options) {
  const context = integer(options.context ?? "0", 0);
  const output = git(
    repo.root,
    [
      "grep",
      "--no-textconv",
      "--no-recurse-submodules",
      "--no-color",
      "--no-heading",
      "--no-break",
      "--no-column",
      options["ignore-case"] ? "-Iiz" : "-Iz",
      options.files ? "-l" : "-nH",
      options.regexp ? "-E" : "-F",
      ...terms.flatMap((term) => ["-e", term]),
      "--",
      ...(options.glob ?? []).map(pathspec),
    ],
    true,
  );
  const groups = new Map();
  if (options.files) {
    for (const file of output.split("\0").filter(Boolean))
      groups.set(file, new Set());
    return groups;
  }
  let offset = 0;
  let covered = 0;
  const record = /([^\0]+)\0(\d+)\0([^\n]*)\n/gy;
  while (offset < output.length) {
    const hit = record.exec(output);
    if (!hit) throw new Error("Unexpected git grep output");
    offset = record.lastIndex;
    const [, file, line, text] = hit;
    const lines = repo.read(file);
    const n = Number(line);
    if (lines[n - 1] !== text.replace(/\r$/, ""))
      throw new Error("Search result changed. Retry the search.");
    if (!groups.has(file)) covered = 0;
    const end = Math.min(lines.length, n + context);
    add(groups, file, Math.max(1, n - context, covered + 1), end);
    covered = end;
  }
  return groups;
}

function hintSource(repo, file) {
  try {
    return repo.read(file);
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(error.code))
      return [];
    throw error;
  }
}

function constants(repo, groups) {
  const imports = /^\s*import\s*\{([^{}]+)\}\s*from\s*["'](\.[^"']+)["']/gm;
  const definitions = /^\s*export\s+const\s+(\w+)\b/;
  const hints = new Map();
  for (const [file, numbers] of groups) {
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    const lines = repo.read(file);
    const names = new Set(
      [...numbers].flatMap(
        (n) => lines[n - 1].match(/\b[A-Z][A-Z0-9_]+\b/g) ?? [],
      ),
    );
    if (!names.size) continue;
    for (const [, bindings, spec] of lines.join("\n").matchAll(imports)) {
      const wanted = new Set();
      for (const part of bindings.split(",")) {
        const [name, local = name] = part.trim().split(/\s+as\s+/);
        if (names.has(local)) wanted.add(name);
      }
      if (!wanted.size) continue;
      const base = join(dirname(file), spec);
      const candidates = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts"]
        .map((ext) => base + ext)
        .filter((f) => repo.tracked.has(f));
      if (candidates.length !== 1) continue;
      const target = candidates[0];
      hintSource(repo, target).forEach((line, i) => {
        const name = definitions.exec(line)?.[1];
        if (wanted.has(name) && !groups.get(target)?.has(i + 1))
          add(hints, target, i + 1, i + 1);
      });
    }
  }
  return hints;
}

function* rows(repo, groups, options) {
  const hints =
    options.files || options.lines ? new Map() : constants(repo, groups);
  for (const section of [groups, hints]) {
    for (const [file, numbers] of section) {
      const label = /[\x00-\x1f\x7f]/.test(file) ? JSON.stringify(file) : file;
      if (options.files) {
        yield { header: "", row: label + "\n" };
        continue;
      }
      const header =
        (section === hints ? "Related definitions (hints)\n" : "") +
        label +
        "\n";
      const lines = repo.read(file);
      for (const n of [...numbers].sort((a, b) => a - b)) {
        const text = lines[n - 1],
          length = Buffer.byteLength(text);
        if (length > 8192 && options.lines)
          throw new Error(
            "Requested line exceeds 8192 bytes. Inspect selected fields directly.",
          );
        yield {
          header,
          row:
            n +
            ":" +
            (length > 8192 ? "[" + length + " bytes omitted]" : text) +
            "\n",
        };
      }
    }
  }
}

function pageOf(entries, page) {
  const limit = 12000;
  let current = 1,
    output = "",
    previous = "";
  for (const { header, row } of entries) {
    if (Buffer.byteLength(header + row) > limit)
      throw new Error("Result exceeds page size. Narrow with --files.");
    const extra = (header === previous ? "" : header) + row;
    if (Buffer.byteLength(output) + Buffer.byteLength(extra) > limit) {
      if (current === page) return output + "Next: --page " + (page + 1) + "\n";
      current++;
      output = header + row;
    } else output += extra;
    previous = header;
  }
  if (page > current) throw new Error("Last page is " + current);
  return output;
}

export function search(args, cwd = process.cwd()) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    allowNegative: true,
    options: {
      context: { type: "string", short: "C" },
      glob: { type: "string", short: "g", multiple: true },
      page: { type: "string" },
      files: { type: "boolean", short: "l" },
      "ignore-case": { type: "boolean", short: "i", default: true },
      regexp: { type: "boolean", short: "E" },
      lines: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return help + "\n";
  if (
    !positionals.length ||
    positionals.some((x) => !x.trim() || /[\n\r]/.test(x))
  )
    throw new Error(help);
  if (
    values.lines &&
    (values.glob || values.files || values.context || values.regexp)
  )
    throw new Error("Use --lines with only ranges and --page");
  const page = integer(values.page ?? "1");
  const repo = checkout(cwd);
  const groups = values.lines
    ? ranges(repo, positionals)
    : find(repo, positionals, values);
  if (groups.size === 0) return "";
  return pageOf(rows(repo, groups, values), page);
}

if (isMainModule(import.meta.url)) {
  try {
    const output = search(process.argv.slice(2));
    process.stdout.write(output || "No tracked matches.\n");
    if (!output) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
