import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { exitCode, readCommand } from "./place-enrichment.mjs";

const TOOL = fileURLToPath(new URL("./place-enrichment.mjs", import.meta.url));
const runTool = (args, env = {}) =>
  spawnSync(process.execPath, [TOOL, ...args], {
    encoding: "utf8",
    env: { PATH: "", ...env },
  });

test("a command names one venue, and only apply takes a confirmation", () => {
  assert.deepEqual(readCommand(["preview", "p"]).args, { placeId: "p" });
  assert.deepEqual(readCommand(["apply", "p", "--confirm=1-a"]).args, {
    placeId: "p",
    confirmation: "1-a",
  });
  for (const args of [
    [],
    ["preview"],
    ["preview", "p", "q"],
    ["preview", "p", "--confirm=1-a"],
    ["apply", "p"],
    ["apply", "p", "--confirm="],
    ["apply", "p", "q", "--confirm=1-a"],
    ["refresh", "p"],
    ["preview", "p", "--url=https://a.example"],
  ])
    assert.equal(readCommand(args), null, args.join(" "));
});

test("wrong usage and an unconfirmed production stop before any call", () => {
  assert.equal(runTool(["preview"]).status, 2);
  for (const args of [
    ["preview", "p"],
    ["apply", "p", "--confirm=1-a"],
  ]) {
    const env = { CONVEX_DEPLOYMENT: "dev:somewhere" };
    const run = runTool([...args, "--prod"], env);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /needs --confirm-production/);
  }
});

test("a refusal and an empty preview are not a success", () => {
  assert.equal(exitCode({ written: ["hours"] }), 0);
  assert.equal(exitCode({ groups: [], confirmation: "1-a" }), 0);
  assert.equal(exitCode({ groups: [] }), 3);
  assert.equal(exitCode({ problem: "disabled" }), 3);
});
