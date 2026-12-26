import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyPlaceEnrichment } from "./verify-place-enrichment.mjs";

const deployment = (places, setMode) => ({
  rows: async () => places,
  call: async () => {
    throw new Error("the first step broke");
  },
  setMode,
  log: () => {},
});

test("a deployment that holds places is refused and its mode is kept", async () => {
  const modes = [];
  await assert.rejects(
    verifyPlaceEnrichment(
      deployment([{ _id: "p" }], (mode) => modes.push(mode)),
    ),
    /holds places/,
  );
  assert.deepEqual(modes, []);
});

test("a failed check turns the mode off and reports its own error", async () => {
  const modes = [];
  await assert.rejects(
    verifyPlaceEnrichment(deployment([], (mode) => modes.push(mode))),
    { message: "the first step broke" },
  );
  assert.deepEqual(modes, [undefined]);
});

test("a failed reset does not hide the failed check", async () => {
  const setMode = () => {
    throw new Error("the reset broke");
  };
  await assert.rejects(verifyPlaceEnrichment(deployment([], setMode)), {
    message: "the first step broke\nthe reset broke",
  });
});
