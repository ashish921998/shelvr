#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";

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

function argentStep(action, device, force) {
  if (
    typeof device !== "string" ||
    (!UDID.test(device) && !device.includes("$"))
  )
    return {};
  if (action === "shutdown-device" || force) return { act: "shutdown" };
  return { act: "boot", device };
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
    const force = flags.some((flag, i) => {
      if (flag !== "--force" && flag !== "--force-json") return false;
      const value =
        args[i] === flag ? args[i + 1] : args[i].slice(flag.length + 1);
      return !/^(false|0)$/i.test(value?.trim() ?? "");
    });
    return argentStep(action, target, force);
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
    let deviceSet;
    if (options[0] === "--set") {
      options.shift();
      deviceSet = options.shift() ?? "";
    } else if (options[0]?.startsWith("--set=")) {
      deviceSet = options.shift().slice(6);
    }
    const [verb, ...given] = options;
    return {
      act: verb === "bootstatus" && given.includes("-b") ? "boot" : verb,
      device: given.find((word) => !word.startsWith("-")),
      deviceSet,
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
  return [argentStep(tool.split("__").at(-1), given.udid, given.force)];
};
const wanted = steps().filter(({ act }) =>
  /^(boot|create|clone|shutdown|emulator|unresolved)$/.test(act),
);
if (wanted.length === 0) process.exit(0);

if (
  wanted.some(
    ({ deviceSet }) => deviceSet !== undefined && !isAbsolute(deviceSet),
  )
) {
  console.error(
    "Use an absolute path to the simulator device set so the check and the command select the same one.",
  );
  process.exit(2);
}

const variableTarget = wanted.some(
  ({ device, deviceSet }) => device?.includes("$") || deviceSet?.includes("$"),
);
if (variableTarget) {
  const simple =
    /^(?:xcrun\s+)?simctl\s+(?:boot|bootstatus)\s+"?\$\w+"?(?:\s+-b)?$/;
  const direct = given.command
    ?.trim()
    .split(/;|&&|\n/)
    .every((step) => simple.test(step.trim()));
  if (!direct) {
    console.error(
      "Use the selected simulator's literal ID. A variable can refer to different devices across shell commands.",
    );
    process.exit(2);
  }
}

const sets = new Map();
function runningIn(deviceSet) {
  if (!sets.has(deviceSet)) {
    const prefix = deviceSet === undefined ? [] : ["--set", deviceSet];
    const { stdout, stderr, status, error } = spawnSync(
      "xcrun",
      ["simctl", ...prefix, "list", "devices"],
      { encoding: "utf8" },
    );
    const androidOnly = wanted.every(({ act }) => act === "emulator");
    const missingTools =
      error?.code === "ENOENT" ||
      /unable to find utility ["']?simctl\b|no developer tools were found/i.test(
        stderr ?? "",
      );
    if (status !== 0 && !(androidOnly && missingTools)) {
      console.error(
        "Could not list simulators. Check which devices are running before starting one.",
      );
      process.exit(2);
    }
    const running = [
      ...(stdout ?? "").matchAll(
        /^\s*(.+) \(([0-9A-F-]{36})\) \(Boot(?:ed|ing)\)/gm,
      ),
    ].map(([, name, id]) => ({ name, id }));
    sets.set(deviceSet, running);
  }
  return sets.get(deviceSet);
}

runningIn();
for (const { deviceSet } of wanted) runningIn(deviceSet);
let emulator = false;
for (const { act, device, deviceSet } of wanted) {
  const same = ({ name, id }) =>
    device === "booted" ||
    name === device ||
    (UDID.test(device) && id.toLowerCase() === device.toLowerCase());
  if (act === "boot" && runningIn(deviceSet).some(same)) continue;
  const idle = [...sets.values()].every((running) => running.length === 0);
  if (act === "emulator" && idle && !emulator) {
    emulator = true;
    continue;
  }
  if (act === "boot" && device && idle && !emulator) {
    runningIn(deviceSet).push({ name: device, id: device });
    continue;
  }
  console.error(
    act === "emulator"
      ? "An iOS simulator is already running. Leave it alone and wait before starting an emulator."
      : act === "boot"
        ? "Another simulator may be running. Start the selected one only when no other is running. If the selected one is already running, write its id out in full. Otherwise report that and stop."
        : "Start only the selected simulator, by its id, and leave every simulator running. Never create, clone, restart or shut one down.",
  );
  process.exit(2);
}
