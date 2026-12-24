import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  execute,
  preview,
  readCommand,
  readTarget,
  resume,
} from "./place-visibility.mjs";

const TOOL = fileURLToPath(new URL("./place-visibility.mjs", import.meta.url));
const VERIFY = fileURLToPath(
  new URL("./verify-place-visibility.mjs", import.meta.url),
);
const runTool = (script, args, env = {}) =>
  spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    env: { PATH: "", ...env },
  });
const wait = async () => {};
const CONFIRMED = ["--confirm=abc", "--reason=Wrong import"];

test("a target is chosen venues, one import run or one operation", () => {
  assert.deepEqual(readTarget(["hide", "venues", "a", "b"]), {
    action: "hide",
    placeIds: ["a", "b"],
  });
  assert.deepEqual(readTarget(["hide", "run", "r"]), {
    action: "hide",
    runId: "r",
  });
  assert.deepEqual(readTarget(["restore", "o"]), {
    action: "restore",
    restores: "o",
  });
  assert.deepEqual(readTarget(["restore", "o", "a"]), {
    action: "restore",
    restores: "o",
    placeIds: ["a"],
  });
  for (const args of [
    [],
    ["hide"],
    ["hide", "a"],
    ["hide", "venues"],
    ["hide", "run"],
    ["hide", "run", "r", "s"],
    ["hide", "release", "2026-12-16.0"],
    ["restore"],
    ["delete", "a"],
  ])
    assert.equal(readTarget(args), null);
});

test("hide and restore need a confirmation and a reason", () => {
  for (const args of [
    ["hide", "run", "r"],
    ["hide", "run", "r", "--confirm=abc"],
    ["hide", "run", "r", "--reason=Wrong"],
    ["hide", "run", "r", "--confirm=abc", "--reason= "],
    ["restore", "o", "--confirm="],
    ["constructor"],
    ["audit", "extra"],
    ["status", "--unknown"],
  ])
    assert.equal(readCommand(args), null, args.join(" "));
  assert.notEqual(readCommand(["hide", "run", "r", ...CONFIRMED]), null);
  assert.equal(runTool(TOOL, ["hide", "run", "r"]).status, 2);
});

test("every command that writes needs both production flags", () => {
  const env = { CONVEX_DEPLOYMENT: "dev:example" };
  for (const args of [
    ["hide", "run", "r", ...CONFIRMED],
    ["restore", "o", ...CONFIRMED],
    ["resume", "o"],
    ["cancel", "o"],
  ]) {
    const { status, stderr } = runTool(TOOL, [...args, "--prod"], env);
    assert.equal(status, 1);
    assert.match(stderr, /--confirm-production/);
  }
  const configured = { CONVEX_DEPLOYMENT: "prod:example" };
  const { status, stderr } = runTool(TOOL, ["status"], configured);
  assert.equal(status, 1);
  assert.match(stderr, /Pass --prod/);
});

test("the local verification refuses every other deployment", () => {
  for (const env of [
    { CONVEX_DEPLOYMENT: "dev:example" },
    { CONVEX_DEPLOYMENT: "prod:example" },
    { CONVEX_DEPLOYMENT: "" },
    {
      CONVEX_DEPLOYMENT: "anonymous:check",
      CONVEX_DEPLOY_KEY: "prod:example|secret",
    },
    {
      CONVEX_DEPLOYMENT: "anonymous:check",
      CONVEX_SELF_HOSTED_URL: "https://one.example",
    },
  ]) {
    const { status, stdout, stderr } = runTool(VERIFY, [], env);
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.match(stderr, /only runs on a local Convex deployment/);
    assert.doesNotMatch(stderr, /secret/);
  }
});

test("preview goes on from each checkpoint and lists a bounded number", async () => {
  const calls = [];
  const many = (count) =>
    Array.from({ length: count }, (_, i) => ({ placeId: `p${i}` }));
  const answers = [
    { protected: many(80), next: { cursor: "one" } },
    { protected: many(80), next: { cursor: "two" } },
    { protected: many(80), confirmation: "abc" },
  ];
  const report = await preview(
    { action: "hide", runId: "r" },
    {
      call: async (name, args) => {
        calls.push([name, args.from?.cursor]);
        return answers[calls.length - 1];
      },
    },
  );
  assert.equal(report.confirmation, "abc");
  assert.equal(report.protected.length, 100);
  assert.deepEqual(calls, [
    ["placeVisibility:preview", undefined],
    ["placeVisibility:preview", "one"],
    ["placeVisibility:preview", "two"],
  ]);
});

test("an operation is driven until it closes, over lost answers", async () => {
  const calls = [];
  const states = ["checking", "running", "completed"];
  let failed = false;
  const call = async (name, args) => {
    calls.push([name, args]);
    if (!failed) {
      failed = true;
      throw new Error("The answer was lost");
    }
    return name === "placeVisibility:start"
      ? { operationId: "o" }
      : { state: states.shift() };
  };
  const target = { action: "hide", runId: "r" };
  const done = await execute(
    target,
    { confirm: "abc", reason: "Wrong" },
    { call, wait },
  );
  assert.equal(done.state, "completed");
  const started = { ...target, confirmation: "abc", reason: "Wrong" };
  assert.deepEqual(calls, [
    ["placeVisibility:start", started],
    ["placeVisibility:start", started],
    ...Array(3).fill(["placeVisibility:drive", { operationId: "o" }]),
  ]);
});

test("a call that keeps failing stops the tool", async () => {
  let calls = 0;
  const call = async () => {
    calls++;
    throw new Error("Down");
  };
  await assert.rejects(resume("o", { call, wait }), /Down/);
  assert.equal(calls, 3);
});
