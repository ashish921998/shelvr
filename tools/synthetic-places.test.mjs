import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { prepare, validate } from "./place-import.mjs";
import {
  SYNTHETIC_COVERAGE,
  syntheticPlaces,
  writeSyntheticPlaces,
} from "./synthetic-places.mjs";

test("the same options always make the same places", () => {
  const options = { venues: 200, crowd: 20 };
  assert.deepEqual(syntheticPlaces(options), syntheticPlaces(options));
  assert.notDeepEqual(
    syntheticPlaces(options),
    syntheticPlaces({ ...options, seed: 2 }),
  );
});

test("the importer's own tool accepts every place", async () => {
  const directory = mkdtempSync(join(tmpdir(), "synthetic-places-"));
  try {
    const input = join(directory, "places.geojsonl");
    assert.equal(writeSyntheticPlaces(input, { venues: 200, crowd: 20 }), 220);
    assert.equal(readFileSync(input, "utf8").trim().split("\n").length, 220);
    const output = join(directory, "prepared");
    await prepare({
      provider: "overture",
      release: "2026-12-16.0",
      input,
      output,
      coverage: SYNTHETIC_COVERAGE,
    });
    const { status, dataset } = await validate(output);
    assert.equal(status, "valid");
    assert.equal(dataset.kept, 220);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
