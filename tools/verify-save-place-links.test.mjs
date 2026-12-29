import assert from "node:assert/strict";
import { test } from "node:test";
import { assertShared } from "./verify-save-place-links.mjs";

const venues = [{ _id: "venue", provider: "apple", ref: "I1" }];
const candidate = { resolution: "candidate", category: "Cafe", appleId: "I1" };

test("an unshared link must not retain even a dangling venue ID", () => {
  const link = { resolution: "missing_id" };
  assertShared(venues, [link]);
  for (const restrictedVenueId of ["venue", "missing"]) {
    assert.throws(
      () => assertShared(venues, [{ ...link, restrictedVenueId }]),
      assert.AssertionError,
    );
  }
});

test("a shared candidate must reference an existing venue with its Apple ID", () => {
  assertShared(venues, [{ ...candidate, restrictedVenueId: "venue" }]);
  for (const link of [
    candidate,
    { ...candidate, restrictedVenueId: "missing" },
    { ...candidate, restrictedVenueId: "venue", appleId: "I2" },
    { ...candidate, appleId: undefined },
  ]) {
    assert.throws(() => assertShared(venues, [link]), assert.AssertionError);
  }
});
