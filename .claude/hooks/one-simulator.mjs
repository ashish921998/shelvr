#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const UDID = /^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/i;
const TOKEN =
  /\\\n|(?<![^\s;&|()`])#[^\n]*|(?:"(?:\\[\s\S]|[^"\\])*"|'[^']*'|\\[\s\S]|[^\s"'\\;&|()`])+|&&|\|\||[;&|()`\n]/g;
const PREFIX =
  /^(\w+=.*|if|then|do|else|while|until|time|-p|sudo|env|exec|!|\{)$/s;

const HEREDOC = /(?<!<)<<(-?)[ \t]*(\\|["']?)(\w+)/g;
const SHELL = /(^|[\s;&|/(])(ba|z)?sh(\s|$)/;
const SEPARATOR = /;|&&|\|\|/;

function substitutions(text) {
  const start = text.search(/(?<!\\)(?:\$\(|`)/);
  if (start < 0) return [];
  const rest = text.slice(start);
  const marks = rest.startsWith("`")
    ? /\\[\s\S]|`/g
    : /\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|[()]/g;
  let depth = 0;
  for (const { 0: mark, index } of rest.matchAll(marks)) {
    if (mark === "(" || (mark === "`" && depth === 0)) depth += 1;
    else if (mark === ")" || mark === "`") depth -= 1;
    else continue;
    if (depth === 0)
      return [
        rest.slice(rest.startsWith("`") ? 1 : 2, index),
        ...substitutions(rest.slice(index + 1)),
      ];
  }
  return [rest.slice(1)];
}

function executed(text) {
  const lines = text.split("\n");
  const kept = [];
  while (lines.length > 0) {
    const line = lines.shift();
    kept.push(line);
    for (const { 1: dash, 2: quote, 3: end, index } of line.matchAll(HEREDOC)) {
      const last = lines.findIndex(
        (one) => (dash ? one.replace(/^\t+/, "") : one) === end,
      );
      if (last < 0) continue;
      const body = lines.splice(0, last + 1).slice(0, -1);
      const reader =
        line.slice(0, index).split(SEPARATOR).at(-1) +
        line.slice(index).split(SEPARATOR)[0];
      if (SHELL.test(reader) && !/sh(\s+-\w+)*\s+-\w*n/.test(reader))
        kept.push(...body);
      else if (!quote)
        kept.push(...substitutions(body.join("\n")).map((run) => `(${run}\n)`));
    }
  }
  return kept.join("\n");
}

function commands(text) {
  const found = [{ words: [], nested: [] }];
  for (const [word] of text.matchAll(TOKEN)) {
    if (word === "\\\n" || word.startsWith("#")) continue;
    if (/^(&&|\|\||[;&|()`\n])$/.test(word))
      found.push({ words: [], nested: [] });
    else found.at(-1).words.push(word);
    for (const [, inner = ""] of word.matchAll(
      /'[^']*'|\\[\s\S]|"((?:\\[\s\S]|[^"\\])*)"/g,
    )) {
      for (const run of substitutions(inner))
        found.at(-1).nested.push(...commands(run));
    }
  }
  return found.flatMap(({ words: all, nested }) => {
    const start = all.findIndex((word) => !PREFIX.test(word));
    const words = start < 0 ? [] : all.slice(start);
    let body = 1;
    while (/^[-+]/.test(words[body]))
      body += /^[-+]\w*o$/.test(words[body]) ? 2 : 1;
    const options = words.slice(1, body);
    if (
      /^(ba|z)?sh$/.test(program(words[0])) &&
      options.some((word) => /^-\w*c/.test(word)) &&
      !options.some((word) => /^-\w*n/.test(word))
    )
      nested.push(...commands(unquoted(words[body])));
    return [...nested, words];
  });
}

const plain = (word = "") => word.replace(/\\(.)/g, "$1").replace(/["']/g, "");
const unquoted = (word = "") =>
  word.replace(
    /'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"/g,
    (_, single, double) => single ?? double.replace(/\\(["$`\\])/g, "$1"),
  );
const program = (word) => plain(word).split("/").at(-1);

function simulatorSteps(text) {
  return commands(text).map((words) => {
    const [name, ...rest] = words;
    if (program(name) === "emulator")
      return rest.some((word) => /^(-avd|@)/.test(word))
        ? { act: "emulator" }
        : {};
    const args =
      program(name) === "xcrun"
        ? rest.slice(rest.findIndex((word) => program(word) === "simctl"))
        : words;
    if (program(args[0]) !== "simctl") return {};
    const [, verb, ...given] = args;
    const device = given.find((word) => !word.startsWith("-")) ?? "";
    return {
      act: verb === "bootstatus" && given.includes("-b") ? "boot" : verb,
      device: plain(device),
      unknown: !device.startsWith("'") && device.includes("$"),
    };
  });
}

const { tool_name: tool = "", tool_input: given = {} } = JSON.parse(
  readFileSync(0, "utf8"),
);
const steps = () => {
  if (given.command) return simulatorSteps(executed(given.command));
  if (given.avdName) return [{ act: "emulator" }];
  if (tool.includes("iOS_Simulator")) {
    const device = given.device ?? given.udid;
    return device && /^(attach|launch)$/.test(given.action)
      ? [{ act: "boot", device }]
      : [];
  }
  return UDID.test(given.udid) ? [{ act: "boot", device: given.udid }] : [];
};
const wanted = steps().filter(({ act }) =>
  /^(boot|create|clone|emulator)$/.test(act),
);
if (wanted.length === 0) process.exit(0);

const { stdout } = spawnSync("xcrun", ["simctl", "list", "devices", "booted"], {
  encoding: "utf8",
});
let running = [
  ...(stdout ?? "").matchAll(/^\s*(.+) \(([0-9A-F-]{36})\) \(Booted\)/gm),
].map(([, name, id]) => ({ name, id }));

for (const { act, device, unknown } of wanted) {
  const same = ({ name, id }) =>
    device === "booted" ||
    name === device ||
    id.toLowerCase() === device?.toLowerCase();
  if (act === "boot" && running.some(same)) continue;
  if (running.length === 0) {
    if (act === "boot") running = [{ name: device, id: device }];
    continue;
  }
  const [{ name, id }] = running;
  console.error(
    unknown
      ? `Not run: ${name} (${id}) is already booted, and this check cannot read ${device}. If that is another simulator, shut the booted one down in a command of its own first. Then write the simulator's id out in full.`
      : `Not run: ${name} (${id}) is already booted, and this Mac runs one simulator at a time across all sessions. If it is the one this task needs, use it. If not, wait until no other session uses it, shut it down in a command of its own, then boot another. Never shut down a device another session is using.`,
  );
  process.exit(2);
}
