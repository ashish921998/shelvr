#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const UDID = /^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/i;
const TOKEN =
  /\\\n|(?<![^\s;&|()`])#[^\n]*|(?:"(?:\\[\s\S]|[^"\\])*"|'[^']*'|\\[\s\S]|[^\s"'\\;&|()`])+|&&|\|\||[;&|()`\n]/g;
const PREFIX =
  /^(\w+=.*|if|then|do|else|while|until|time|sudo|env|exec|!|\{)$/s;

function commands(text) {
  const found = [{ after: "\n", words: [] }];
  const nested = [];
  for (const [word] of text.matchAll(TOKEN)) {
    if (word === "\\\n" || word.startsWith("#")) continue;
    if (word === "\n" && found.at(-1).words.length === 0) continue;
    if (/^(&&|\|\||[;&|()`\n])$/.test(word))
      found.push({ after: word, words: [] });
    else found.at(-1).words.push(word);
    for (const [, inner] of word.matchAll(/"((?:\\[\s\S]|[^"\\])*)"/g)) {
      const at = inner.search(/\$\(|`/);
      if (at >= 0) nested.push(...commands(inner.slice(at)));
    }
  }
  let depth = 0;
  const steps = found.map(({ after, words }) => {
    const start = words.findIndex((word) => !PREFIX.test(word));
    const prefix = start < 0 ? words : words.slice(0, start);
    depth += prefix.filter((word) => /^(then|do)$/.test(word)).length;
    if (/^(fi|done|elif)$/.test(words[start])) depth = Math.max(depth - 1, 0);
    return {
      chained: after === "&&",
      skippable: depth > 0 || /^(&&|\|\|)$/.test(after),
      words: start < 0 ? [] : words.slice(start),
    };
  });
  return [...nested, ...steps];
}

const plain = (word = "") => word.replace(/\\(.)/g, "$1").replace(/["']/g, "");
const program = (word) => plain(word).split("/").at(-1);

function simulatorSteps(text) {
  return commands(text).map(({ words, ...flow }) => {
    const [name, ...rest] = words;
    if (program(name) === "emulator")
      return rest.some((word) => /^(-avd|@)/.test(word))
        ? { ...flow, act: "emulator" }
        : flow;
    const args = program(name) === "xcrun" ? rest : words;
    if (program(args[0]) !== "simctl") return flow;
    const device = args[2] ?? "";
    return {
      ...flow,
      act: args[1],
      device: plain(device),
      unknown: !device.startsWith("'") && device.includes("$"),
    };
  });
}

const { tool_name: tool = "", tool_input: given = {} } = JSON.parse(
  readFileSync(0, "utf8"),
);
const steps = () => {
  if (given.command) return simulatorSteps(given.command);
  if (given.avdName) return [{ act: "emulator" }];
  if (tool.includes("iOS_Simulator")) {
    const device = given.device ?? given.udid;
    return device && /^(attach|launch)$/.test(given.action)
      ? [{ act: "boot", device }]
      : [];
  }
  return UDID.test(given.udid) ? [{ act: "boot", device: given.udid }] : [];
};
const starts = /^(boot|create|clone|emulator)$/;
const wanted = steps();
if (!wanted.some(({ act }) => starts.test(act))) process.exit(0);

const { stdout } = spawnSync("xcrun", ["simctl", "list", "devices", "booted"], {
  encoding: "utf8",
});
const running = [
  ...(stdout ?? "").matchAll(/^\s*(.+) \(([0-9A-F-]{36})\) \(Booted\)/gm),
].map(([, name, id]) => ({ name, id }));

let possible = [running];
let skipped = [];
for (const { act, device, unknown, chained, skippable } of wanted) {
  if (!chained) {
    possible = [...possible, ...skipped];
    skipped = [];
  }
  if (act !== "shutdown" && !starts.test(act)) continue;
  if (skippable) skipped.push(...possible);
  const same = ({ name, id }) =>
    name === device || id.toLowerCase() === device?.toLowerCase();
  possible = possible.map((booted) => {
    if (act === "shutdown")
      return /^(all|booted)$/.test(device)
        ? []
        : booted.filter((one) => !same(one));
    if (booted.length === 0)
      return act === "boot" ? [{ name: device, id: device }] : booted;
    if (act === "boot" && booted.some(same)) return booted;
    const [{ name, id }] = booted;
    console.error(
      unknown
        ? `Not run: ${name} (${id}) is already booted, and this check cannot read ${device}. Write the simulator's id out in full.`
        : `Not run: ${name} (${id}) is already booted, and this Mac runs one simulator at a time across all sessions. If it is the one this task needs, use it. If not, wait until no other session uses it, then shut it down before you boot another. Never shut down a device another session is using.`,
    );
    process.exit(2);
  });
}
