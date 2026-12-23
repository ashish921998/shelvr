import { createReadStream, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";

import { isMainModule } from "../../tools/main-module.mjs";

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const REWRITES = /git commit|prettier|format|--fix|--write/;
const REMOVES = /\b(rm|mv|unlink|trash)\b/;
const APP_FOLDER = /^(apps\/(?:ios\/|android\/)?[^/]+)\/(.+)\/[^/]+$/;
const seconds = (time) => Math.floor(new Date(time) / 1000);

function parse(line) {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

export async function readActivity(lines) {
  const edited = new Set();
  const runs = new Map();
  for await (const line of lines) {
    if (!line.includes('"type":"tool_')) continue;
    const entry = parse(line);
    const at = entry?.timestamp && seconds(entry.timestamp);
    const content = entry?.message?.content;
    for (const block of Array.isArray(content) ? content : []) {
      const input = block?.input;
      if (block?.type === "tool_use" && EDIT_TOOLS.has(block.name)) {
        edited.add(input?.file_path ?? input?.notebook_path);
      } else if (block?.type === "tool_use" && block.name === "Bash" && at) {
        runs.set(block.id, {
          command: input?.command ?? "",
          background: input?.run_in_background,
          from: at,
          to: Infinity,
        });
      } else if (block?.type === "tool_result" && at) {
        const run = runs.get(block.tool_use_id);
        if (run && !run.background) run.to = at + 1;
      }
    }
  }
  return { edited, runs: [...runs.values()] };
}

function namesFolderOf(file, command) {
  const [, app, folder] = file.match(APP_FOLDER) ?? [];
  if (!folder || !command.includes(app)) return false;
  const words = command
    .split(/[\s"';&|()]+/)
    .map((word) => `/${word.replace(/\/(\*.*)?$/, "")}`);
  return folder
    .split("/")
    .map((_, depth, parts) => `/${parts.slice(0, depth + 1).join("/")}`)
    .some((path) => words.some((word) => word.endsWith(path)));
}

export function changedBySession({ edited, runs }, file, roots, times) {
  if (roots.some((root) => edited.has(join(root, file)))) return true;
  const naming = runs.filter((run) => run.command.includes(basename(file)));
  if (!times) {
    const tail = file.split("/").slice(-2).join("/");
    return runs.some(
      ({ command }) =>
        REMOVES.test(command) &&
        (command.includes(tail) || namesFolderOf(file, command)),
    );
  }
  const rewriting = runs.filter(
    ({ command }) =>
      REWRITES.test(command) &&
      (naming.length > 0 || namesFolderOf(file, command)),
  );
  return [...naming, ...rewriting].some(({ from, to }) =>
    times.some((time) => from <= time && time <= to),
  );
}

function fileTimes(path) {
  const stat = statSync(path, { throwIfNoEntry: false });
  return stat && [seconds(stat.mtime), seconds(stat.ctime)];
}

function subagentTranscripts(transcript) {
  const folder = join(transcript.replace(/\.jsonl$/, ""), "subagents");
  if (!statSync(folder, { throwIfNoEntry: false })) return [];
  return readdirSync(folder, { recursive: true })
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => join(folder, name));
}

async function* transcriptLines(transcript) {
  for (const path of [transcript, ...subagentTranscripts(transcript)]) {
    let rest = "";
    for await (const chunk of createReadStream(path, "utf8")) {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop();
      yield* lines;
    }
    yield rest;
  }
}

if (isMainModule(import.meta.url)) {
  const [transcript, root, projectDir, ...files] = process.argv.slice(2);
  const activity = await readActivity(transcriptLines(transcript));
  for (const file of files) {
    const own = changedBySession(
      activity,
      file,
      [root, projectDir],
      fileTimes(file),
    );
    process.stdout.write(`${own ? "own" : "other"}\0${file}\0`);
  }
}
