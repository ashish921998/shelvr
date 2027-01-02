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

function argentStep(device) {
  return typeof device === "string" &&
    (UDID.test(device) || device.includes("$"))
    ? { act: "lifecycle" }
    : {};
}

function argentCommand(args) {
  const run = args.indexOf("run");
  const action = args[run + 1];
  if (
    run < 0 ||
    !["boot-device", "shutdown-device"].includes(action) ||
    args.some((arg) => arg === "--help" || arg === "-h")
  )
    return {};
  const flags = args.map((value) => value.split("=", 1)[0]);
  if (flags.includes("--args")) return { act: "unresolved" };
  const index = flags.indexOf("--udid");
  if (index >= 0) {
    const target =
      args[index] === "--udid" ? args[index + 1] : args[index].slice(7);
    return target ? argentStep(target) : { act: "unresolved" };
  }
  if (action === "boot-device") {
    const avd = flags.findIndex(
      (flag) => flag === "--avdName" || flag === "--avd-name",
    );
    if (avd >= 0)
      return {
        act: "emulator",
        device:
          args[avd] === flags[avd]
            ? args[avd + 1]
            : args[avd].slice(flags[avd].length + 1),
      };
    if (
      [
        "--macosAppPath",
        "--electronAppPath",
        "--vvdImage",
        "--harmonyInstance",
      ].some((key) => flags.includes(key))
    )
      return {};
  }
  return { act: "unresolved" };
}

function simulatorSteps(text) {
  return commands(text).map((words) => {
    const [name, ...rest] = words;
    if (program(name) === "argent") return argentCommand(rest.map(plain));
    if (program(name) === "emulator") {
      const avd = rest.findIndex((word) => /^(-avd|@)/.test(word));
      if (avd < 0) return {};
      return {
        act: "emulator",
        device: rest[avd] === "-avd" ? rest[avd + 1] : rest[avd],
      };
    }
    const args =
      program(name) === "xcrun"
        ? rest.slice(rest.findIndex((word) => program(word) === "simctl"))
        : words;
    if (program(args[0]) !== "simctl") return {};
    const options = args.slice(1).map(plain);
    if (options[0] === "--set") options.splice(0, 2);
    else if (options[0]?.startsWith("--set=")) options.shift();
    const [verb, ...given] = options;
    return {
      act: verb === "bootstatus" && given.includes("-b") ? "boot" : verb,
    };
  });
}

const { tool_name: tool = "", tool_input: given = {} } = JSON.parse(
  readFileSync(0, "utf8"),
);
function steps() {
  if (given.command) return simulatorSteps(executed(given.command));
  if (given.avdName) return [{ act: "emulator" }];
  if (tool.includes("iOS_Simulator")) {
    return /^(attach|launch)$/.test(given.action)
      ? [{ act: "use", device: given.device ?? given.udid }]
      : [];
  }
  return [argentStep(given.udid)];
}

function refuse(message) {
  console.error(message);
  process.exit(2);
}

const wanted = steps();
if (
  wanted.some(({ act }) =>
    /^(boot|create|clone|shutdown|lifecycle|unresolved)$/.test(act),
  )
)
  refuse(
    "Use an already booted simulator. Never create, clone, boot, restart or shut one down.",
  );

const emulators = wanted.filter(({ act }) => act === "emulator");
const use = wanted.find(({ act }) => act === "use");
if (!use && !emulators.length) process.exit(0);
if (
  emulators.length > 1 ||
  emulators.some(({ device }) => device?.includes("$"))
)
  refuse("Start at most one emulator and use its literal name.");

const { stdout, stderr, status, error } = spawnSync(
  "xcrun",
  ["simctl", "list", "devices"],
  { encoding: "utf8" },
);
if (status !== 0) {
  if (
    !use &&
    (error?.code === "ENOENT" ||
      /unable to find utility ["']?simctl|no developer tools were found/i.test(
        stderr ?? "",
      ))
  )
    process.exit(0);
  refuse("Could not check which simulators are running.");
}

const running = [
  ...stdout.matchAll(/^\s*(.+) \(([0-9A-F-]{36})\) \((Booted|Booting)\)/gm),
];
if (emulators.length && running.length)
  refuse(
    "An iOS simulator is active. Leave it running and wait before starting an emulator.",
  );
if (
  use &&
  !running.some(
    ([, name, id, state]) =>
      state === "Booted" &&
      (use.device === name ||
        id.toLowerCase() === String(use.device).toLowerCase()),
  )
)
  refuse(
    "Select an already booted simulator explicitly. If it is unavailable, report the skipped check.",
  );
