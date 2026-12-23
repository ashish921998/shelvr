import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";

import { isMainModule } from "../../tools/main-module.mjs";

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const REWRITES = /git commit|prettier|format|--fix|--write/;
const COPIES = /\b(mv|cp|rsync)\b/;
const REMOVES = /\b(rm|mv|unlink|trash)\b/;
const FINISHED = /<tool-use-id>([^<]+)<.*<status>/;
const FROM_ROOT = /^(\.{0,2}\/.*)?apps\//;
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
    const finished = line.match(FINISHED)?.[1];
    if (!finished && !line.includes('"type":"tool_')) continue;
    const entry = parse(line);
    const at = entry?.timestamp && seconds(entry.timestamp);
    if (at && runs.has(finished)) runs.get(finished).to = at + 1;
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
        const inBackground =
          run?.background || entry.toolUseResult?.backgroundTaskId;
        if (run && !inBackground) run.to = at + 1;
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
    .filter((word) => word.includes(app) || !FROM_ROOT.test(word))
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
      (naming.length > 0 && REWRITES.test(command)) ||
      ((REWRITES.test(command) || COPIES.test(command)) &&
        namesFolderOf(file, command)),
  );
  return [...naming, ...rewriting].some(({ from, to }) =>
    times.some((time) => from <= time && time <= to),
  );
}

function movedBySession({ runs }, from, to) {
  if (basename(from) !== basename(to)) return false;
  const before = from.split("/");
  const after = to.split("/");
  while (before.length && before[0] === after[0]) {
    before.shift();
    after.shift();
  }
  while (before.length && before.at(-1) === after.at(-1)) {
    before.pop();
    after.pop();
  }
  return runs.some(
    ({ command }) =>
      /\bmv\b/.test(command) &&
      [...before, ...after].every((folder) => command.includes(folder)),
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

function filesIn(baseline, files) {
  const args = ["ls-tree", "-rz", "--name-only", baseline, "--", ...files];
  return new Set(execFileSync("git", args, { encoding: "utf8" }).split("\0"));
}

if (isMainModule(import.meta.url)) {
  const [transcript, root, projectDir, baseline, ...files] =
    process.argv.slice(2);
  const roots = [root, projectDir];
  const activity = await readActivity(transcriptLines(transcript));
  const own = files.filter((file) =>
    changedBySession(activity, file, roots, fileTimes(file)),
  );
  const edited = roots.flatMap((folder) =>
    [...activity.edited]
      .filter((path) => path?.startsWith(`${folder}/`))
      .map((path) => relative(folder, path)),
  );
  const gone = [...own, ...edited].filter((path) => !existsSync(path));
  const old = filesIn(baseline, files);
  const moved = files.filter(
    (file) =>
      !old.has(file) &&
      gone.some((path) => movedBySession(activity, path, file)),
  );
  const mine = new Set([...own, ...moved]);
  for (const file of files)
    process.stdout.write(`${mine.has(file) ? "own" : "other"}\0${file}\0`);
}
