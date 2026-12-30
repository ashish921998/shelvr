import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  merge,
  readCommand,
  readPair,
  readSettlement,
  resume,
  settle,
} from "./place-identity.mjs";

const TOOL = fileURLToPath(new URL("./place-identity.mjs", import.meta.url));
const VERIFY = fileURLToPath(
  new URL("./verify-place-identity.mjs", import.meta.url),
);
const runTool = (script, args, env = {}) =>
  spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    env: { PATH: "", ...env },
  });
const wait = async () => {};
const CONFIRMED = ["--confirm=abc", "--reason=Same place"];
const PAIR = ["merge", "b", "into", "a"];

test("a merge names the venue that goes and the one that stays", () => {
  assert.deepEqual(readPair(["b", "into", "a"], {}), {
    loserId: "b",
    survivorId: "a",
  });
  assert.deepEqual(
    readPair(["b", "into", "a"], { keep: ["overture:one:two"] }),
    {
      loserId: "b",
      survivorId: "a",
      keep: [{ provider: "overture", ref: "one:two" }],
    },
  );
  for (const [args, values] of [
    [["b", "a"], {}],
    [["b", "into"], {}],
    [["b", "with", "a"], {}],
    [["b", "into", "a", "c"], {}],
    [["b", "into", "a"], { keep: ["overture"] }],
    [["b", "into", "a"], { keep: ["overture:"] }],
    [["b", "into", "a"], { keep: [":one"] }],
    [["b", "into", "a"], { id: "keep" }],
  ])
    assert.equal(readPair(args, values), null, args.join(" "));
});

test("an answer is one existing venue or a new one", () => {
  assert.deepEqual(readSettlement(["new", "r"], {}), {
    reviewId: "r",
    choice: "new",
  });
  assert.deepEqual(readSettlement(["existing", "r", "p"], { id: "replace" }), {
    reviewId: "r",
    choice: "existing",
    placeId: "p",
    id: "replace",
  });
  for (const [args, values] of [
    [["new"], {}],
    [["new", "r", "p"], {}],
    [["new", "r"], { id: "keep" }],
    [["existing", "r"], {}],
    [["existing", "r", "p", "q"], {}],
    [["existing", "r", "p"], { id: "both" }],
    [["existing", "r", "p"], { keep: ["overture:one"] }],
    [["dismiss", "r"], {}],
  ])
    assert.equal(readSettlement(args, values), null, args.join(" "));
});

test("settle and merge need a confirmation and a reason", () => {
  for (const args of [
    [],
    ["constructor"],
    PAIR,
    [...PAIR, "--confirm=abc"],
    [...PAIR, "--reason=Same place"],
    [...PAIR, "--confirm=abc", "--reason= "],
    ["settle", "new", "r", "--confirm=abc"],
    ["settle", "new", "r", "--confirm=", "--reason=Checked"],
    ["preview", "b", "into", "a"],
    ["resume"],
    ["audit", "extra"],
    ["status", "m", "n"],
    ["status", "--unknown"],
  ])
    assert.equal(readCommand(args), null, args.join(" "));
  for (const args of [
    [...PAIR, ...CONFIRMED],
    ["settle", "new", "r", ...CONFIRMED],
    ["preview", ...PAIR],
    ["preview", "existing", "r", "p"],
    ["status"],
    ["find", "two", "words"],
  ])
    assert.notEqual(readCommand(args), null, args.join(" "));
  assert.equal(runTool(TOOL, PAIR).status, 2);
});

test("every command that writes needs both production flags", () => {
  const env = { CONVEX_DEPLOYMENT: "dev:example" };
  for (const args of [
    [...PAIR, ...CONFIRMED],
    ["settle", "new", "r", ...CONFIRMED],
    ["resume", "m"],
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

test("a merge is driven until it closes, over lost answers", async () => {
  const calls = [];
  const states = ["reviews", "links", "completed"];
  let failed = false;
  const call = async (name, args) => {
    calls.push([name, args]);
    if (!failed) {
      failed = true;
      throw new Error("The answer was lost");
    }
    return name === "placeMerges:start"
      ? { mergeId: "m" }
      : { state: states.shift() };
  };
  const pair = { survivorId: "a", loserId: "b" };
  const options = { confirm: "abc", reason: "Same place", call, wait };
  assert.equal((await merge(pair, options)).state, "completed");
  const started = { ...pair, confirmation: "abc", reason: "Same place" };
  assert.deepEqual(calls, [
    ["placeMerges:start", started],
    ["placeMerges:start", started],
    ...Array(3).fill(["placeMerges:drive", { mergeId: "m" }]),
  ]);
});

test("an answer is sent once more when its result was lost", async () => {
  const calls = [];
  const call = async (name, args) => {
    calls.push([name, args]);
    if (calls.length === 1) throw new Error("The answer was lost");
    return { decisionId: "d" };
  };
  const options = { confirm: "abc", reason: "Checked", call, wait };
  const settlement = { reviewId: "r", choice: "new" };
  assert.deepEqual(await settle(settlement, options), { decisionId: "d" });
  const sent = { ...settlement, confirmation: "abc", reason: "Checked" };
  assert.deepEqual(calls, Array(2).fill(["placeIdentityReviews:settle", sent]));
});

test("a call that keeps failing stops the tool", async () => {
  let calls = 0;
  const call = async () => {
    calls++;
    throw new Error("Down");
  };
  await assert.rejects(resume("m", { call, wait }), /Down/);
  assert.equal(calls, 3);
});
