import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { prepare, preview } from "./place-import.mjs";

const RELEASE = "2026-11-18.0";

const feature = (id, properties = {}) => ({
  type: "Feature",
  id,
  geometry: { type: "Point", coordinates: [-9.14, 38.72] },
  properties: {
    names: { primary: "Cafe" },
    taxonomy: { hierarchy: ["food_and_drink", "casual_eatery", "cafe"] },
    confidence: 0.9,
    emails: ["private email"],
    sources: [
      {
        property: "",
        dataset: "meta",
        license: "CDLA-Permissive-2.0",
        record_id: id,
      },
    ],
    ...properties,
  },
});

function workspace(t, rows) {
  const directory = mkdtempSync(join(tmpdir(), "shelvr-place-import-"));
  t.after(() => rmSync(directory, { recursive: true }));
  const input = join(directory, "places.jsonl");
  writeFileSync(
    input,
    rows
      .map((row) => (typeof row === "string" ? row : JSON.stringify(row)))
      .join("\n"),
  );
  return {
    provider: "overture",
    release: RELEASE,
    input,
    output: join(directory, "out"),
  };
}

const batchesIn = (directory) =>
  readFileSync(join(directory, "batches.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

const counts = (total) => ({
  records: { total, duplicate: 0, invalid: 0 },
  venues: {},
  fields: {},
  cost: {},
});
const answer = (batch) => counts(JSON.parse(batch).places.length);

test("prepare keeps each batch small enough to pass as one argument", async (t) => {
  const common = Array.from({ length: 10 }, (_, i) => [
    `l${i}`,
    `${i}${"カ".repeat(150)}`,
  ]);
  const options = workspace(
    t,
    Array.from({ length: 100 }, (_, i) =>
      feature(`id-${i}`, { names: { primary: "Cafe", common } }),
    ),
  );
  const { batches, kept } = await prepare(options);
  const written = readFileSync(join(options.output, "batches.jsonl"), "utf8")
    .trim()
    .split("\n");
  assert.equal(kept, 100);
  assert.equal(written.length, batches);
  assert.ok(written.every((line) => Buffer.byteLength(line) < 128 * 1024));
  assert.equal(written.flatMap((line) => JSON.parse(line).places).length, 100);
});

test("prepare reads one row a line whatever the row holds", async (t) => {
  const odd = { toString: null };
  const source = { property: "", license: "CDLA-Permissive-2.0" };
  const { read, kept } = await prepare(
    workspace(t, [
      feature("a", { names: { primary: "Cafe\u2028Bar" } }),
      feature("b", {
        sources: [{ ...source, dataset: "meta", record_id: odd }],
      }),
      feature("c", { sources: [{ ...source, dataset: odd, record_id: "1" }] }),
    ]),
  );
  assert.deepEqual({ read, kept }, { read: 3, kept: 3 });
});

test("prepare counts every row once and writes batches of at most 100", async (t) => {
  const options = workspace(t, [
    ...Array.from(
      { length: 105 },
      (_, i) => `\x1e${JSON.stringify(feature(`id-${i}`))}`,
    ),
    feature("id-0"),
    feature("hospital", {
      taxonomy: { hierarchy: ["health_care", "hospital"] },
    }),
    feature("unlicensed", { sources: [] }),
    feature("twin", {
      sources: [
        {
          property: "",
          dataset: "meta",
          license: "CC0-1.0",
          record_id: "id-1",
        },
      ],
    }),
    "not json",
    "",
  ]);
  const manifest = await prepare(options);
  assert.deepEqual(
    JSON.parse(readFileSync(join(options.output, "manifest.json"), "utf8")),
    manifest,
  );
  assert.deepEqual(manifest, {
    provider: "overture",
    release: RELEASE,
    batches: 2,
    read: 110,
    kept: 106,
    duplicateIds: 1,
    sharedSourceRecords: 1,
    bounds: { south: 38.72, west: -9.14, north: 38.72, east: -9.14 },
    rejected: { unsupported_type: 1, unlicensed: 1, not_a_place: 1 },
    unsupportedTypes: { hospital: 1 },
  });
  const batches = batchesIn(options.output);
  assert.deepEqual(
    batches.map(({ places }) => places.length),
    [100, 6],
  );
  assert.ok(batches.every(({ release }) => release === RELEASE));
  assert.ok(!JSON.stringify(batches).includes("private"));
});

test("prepare refuses a bad release and never overwrites a directory", async (t) => {
  const options = workspace(t, [feature("a")]);
  await assert.rejects(prepare({ ...options, release: "latest" }), /release/);
  assert.ok(!existsSync(options.output));
  await prepare(options);
  await assert.rejects(prepare(options), /EEXIST/);
});

test("preview is complete when every batch answers, and still not ready", async (t) => {
  const options = workspace(t, [feature("a"), feature("b")]);
  await prepare(options);
  const report = await preview(options.output, answer);
  assert.equal(report.status, "complete");
  assert.equal(report.counts.records.total, 2);
  assert.equal(report.readiness.ready, false);
  assert.ok(report.readiness.missing.includes("matching.ambiguousMatches"));
});

test("preview stops at a failed batch and reports itself incomplete", async (t) => {
  const options = workspace(
    t,
    Array.from({ length: 250 }, (_, i) => feature(`id-${i}`)),
  );
  await prepare(options);
  let calls = 0;
  const report = await preview(options.output, (batch) => {
    calls++;
    if (calls === 2) throw new Error("private content");
    return answer(batch);
  });
  assert.equal(calls, 2);
  assert.equal(report.status, "incomplete");
  assert.equal(report.failedBatch, 2);
  assert.equal(report.readiness.ready, false);
  assert.ok(!JSON.stringify(report).includes("private"));
});

for (const [name, line, calls] of [
  ["a malformed trailing batch", '{"provider":"overture"}', 2],
  ["corrupted JSON after the last batch", '{"provider":"over', 2],
  ["an extra batch of real records", null, 2],
])
  test(`preview is incomplete after ${name}`, async (t) => {
    const options = workspace(
      t,
      Array.from({ length: 150 }, (_, i) => feature(`id-${i}`)),
    );
    await prepare(options);
    const file = join(options.output, "batches.jsonl");
    const [first] = readFileSync(file, "utf8").split("\n");
    appendFileSync(file, `${line ?? first}\n`);
    let ran = 0;
    const report = await preview(options.output, (batch) => {
      ran++;
      return answer(batch);
    });
    assert.equal(ran, calls);
    assert.equal(report.status, "incomplete");
    assert.equal(report.failedBatch, 3);
    assert.equal(report.batchesRead, 2);
    assert.equal(report.counts.records.total, 150);
    assert.equal(report.readiness.ready, false);
  });

test("preview is incomplete when a batch is missing, corrupted or half answered", async (t) => {
  const options = workspace(
    t,
    Array.from({ length: 150 }, (_, i) => feature(`id-${i}`)),
  );
  await prepare(options);
  const file = join(options.output, "batches.jsonl");
  const [first, second] = readFileSync(file, "utf8").split("\n");
  const reportOn = (text, run = answer) => {
    writeFileSync(file, text);
    return preview(options.output, run);
  };
  const missing = await reportOn(`${first}\n`);
  assert.equal(missing.failedBatch, undefined);
  assert.equal(missing.batchesRead, 1);
  const corrupted = await reportOn(`${first.slice(0, 40)}\n${second}\n`);
  assert.equal(corrupted.failedBatch, 1);
  assert.equal(corrupted.batchesRead, 0);
  const partial = await reportOn(`${first}\n${second}\n`, () => counts(75));
  assert.equal(partial.failedBatch, 1);
  for (const report of [missing, corrupted, partial]) {
    assert.equal(report.status, "incomplete");
    assert.equal(report.readiness.ready, false);
  }
});

test("the preview command exits 1 when a batch fails after the expected ones", async (t) => {
  const options = workspace(t, []);
  await prepare(options);
  const tool = fileURLToPath(new URL("./place-import.mjs", import.meta.url));
  const command = () =>
    spawnSync(process.execPath, [tool, "preview", options.output], {
      encoding: "utf8",
    });
  assert.equal(command().status, 0);
  appendFileSync(join(options.output, "batches.jsonl"), "{\n");
  const failed = command();
  assert.equal(failed.status, 1);
  const report = JSON.parse(failed.stdout);
  assert.equal(report.status, "incomplete");
  assert.equal(report.failedBatch, 1);
  assert.equal(report.readiness.ready, false);
});

test("preview needs the manifest that prepare writes last", async (t) => {
  const options = workspace(t, [feature("a")]);
  await prepare(options);
  rmSync(join(options.output, "manifest.json"));
  await assert.rejects(preview(options.output, answer), /manifest/);
});
