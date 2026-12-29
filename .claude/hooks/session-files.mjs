import {
  createReadStream,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { basename, join } from "node:path";

import { isMainModule } from "../../tools/main-module.mjs";

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const REWRITES = new RegExp(
  [
    "git commit",
    "--(write|fix)\\b(?!-)",
    "(prettier|swift[ -]format)\\b[^;&|\\n]* -(w|i|-in-place)\\b",
    "ktlint\\b[^;&|\\n]* (-F|--format)\\b",
    "swiftformat\\b",
    "\\b(pnpm|npm|yarn)( -\\S+( [^-\\s]\\S*)?)*( run)?( -\\S+)* format\\b(?!:)",
  ].join("|"),
);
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
          command: (input?.command ?? "").replaceAll("\\", ""),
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

export function changedBySession({ edited, runs }, path, roots, times) {
  if (roots.some((root) => edited.has(join(root, path)))) return true;
  const file = path.replaceAll("\\", "");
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
    const fragments = [];
    for await (const chunk of createReadStream(path, "utf8")) {
      const lines = chunk.split("\n");
      fragments.push(lines[0]);
      if (lines.length === 1) continue;
      yield fragments.join("");
      fragments.length = 0;
      for (let i = 1; i < lines.length - 1; i++) yield lines[i];
      fragments.push(lines.at(-1));
    }
    yield fragments.join("");
  }
}

function readRenames(path) {
  const fields = readFileSync(path, "utf8").split("\0");
  const renames = [];
  for (let i = 0; i + 2 < fields.length; i += 3)
    renames.push({ from: fields[i + 1], to: fields[i + 2] });
  return renames;
}

if (isMainModule(import.meta.url)) {
  const [transcript, root, projectDir, renamesPath, ...files] =
    process.argv.slice(2);
  const activity = await readActivity(transcriptLines(transcript));
  const renames = readRenames(renamesPath);
  const moves = activity.runs.filter(({ command }) => /\bmv\b/.test(command));
  const roots = [root, projectDir];
  for (const file of files) {
    const own =
      changedBySession(activity, file, roots, fileTimes(file)) ||
      renames.some(
        ({ from, to }) =>
          to === file &&
          !existsSync(from) &&
          changedBySession({ ...activity, runs: moves }, from, roots),
      );
    process.stdout.write(`${own ? "own" : "other"}\0${file}\0`);
  }
}
