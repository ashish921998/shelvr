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
import {
  finish,
  prepare,
  preview,
  resume,
  savePreview,
  start,
  validate,
} from "./place-import.mjs";
import { assertCancelRefused, localCall } from "./verify-place-import.mjs";
import { chooseTarget, configuredEnv } from "./place-import-run.mjs";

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
  next: total,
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
  const options = workspace(t, [
    feature("a", { names: { primary: "Cafe\u2028Bar" } }),
    feature("b", {
      sources: [{ ...source, dataset: "meta", record_id: odd }],
    }),
    feature("c", { sources: [{ ...source, dataset: odd, record_id: "1" }] }),
  ]);
  const { read, kept, unidentified } = await prepare(options);
  assert.deepEqual(
    { read, kept, unidentified },
    { read: 3, kept: 3, unidentified: 1 },
  );
  assert.equal((await validate(options.output)).status, "valid");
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
    feature("unlicensed", { sources: [{ property: "", dataset: "meta" }] }),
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
  const { checksum, ...rest } = manifest;
  const area = { south: 38.72, west: -9.14, north: 38.72, east: -9.14 };
  assert.match(checksum, /^[0-9a-f]{64}$/);
  assert.deepEqual(rest, {
    provider: "overture",
    release: RELEASE,
    batches: 2,
    read: 110,
    kept: 106,
    duplicateIds: 1,
    sharedSourceRecords: 1,
    outsideCoverage: 0,
    skipped: 3,
    unidentified: 1,
    keptUnidentified: 0,
    coverage: area,
    bounds: area,
    rejected: { unsupported_type: 1, unlicensed: 1, not_a_place: 1 },
    unsupportedTypes: { hospital: 1 },
  });
  const batches = batchesIn(options.output);
  assert.deepEqual(
    batches.map(({ places }) => places.length),
    [100, 9],
  );
  const refs = batches.flatMap(({ places }) =>
    places.filter(({ skipped }) => skipped).map(({ ref }) => ref),
  );
  assert.deepEqual(refs, ["id-0", "hospital", "unlicensed"]);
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

const COVERAGE = { west: -10, south: 38, east: -9, north: 39 };
const many = (count) =>
  Array.from({ length: count }, (_, i) => feature(`id-${i}`));
const TOOL = fileURLToPath(new URL("./place-import.mjs", import.meta.url));
const runTool = (args, env = {}) =>
  spawnSync(process.execPath, [TOOL, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });

const ZERO = await preview(
  await (async () => {
    const directory = mkdtempSync(join(tmpdir(), "shelvr-place-import-"));
    process.on("exit", () => rmSync(directory, { recursive: true }));
    const input = join(directory, "none.jsonl");
    writeFileSync(input, "");
    const output = join(directory, "out");
    await prepare({ provider: "overture", release: RELEASE, input, output });
    return output;
  })(),
  () => assert.fail("An empty dataset has nothing to ask"),
);
const whole = (request) => {
  const { places } = JSON.parse(request);
  const counts = structuredClone(ZERO.counts);
  counts.records.total = places.length;
  return { ...counts, next: places.length, changed: [] };
};

function fakeServer({ failures = 0, lost = 0, stopAt, pages = 1 } = {}) {
  const calls = [];
  let run = {
    runId: "run",
    state: "running",
    nextBatch: 0,
    nextRecord: 0,
    batches: 0,
  };
  let left = failures;
  let unanswered = lost;
  let cleaned = 0;
  let finishFailures = pages > 1 ? 3 : 0;
  const call = async (name, args) => {
    const step = name.split(":")[1];
    calls.push(step);
    if (step === "status") return [run];
    if (step === "start") run = { ...run, batches: args.batches };
    if (step === "importBatch" && left > 0) {
      left--;
      throw new Error("private content");
    }
    if (step === "importBatch" && args.batch === run.nextBatch)
      run = {
        ...run,
        nextBatch: args.batch + 1,
        state: args.batch === stopAt ? "paused" : "running",
      };
    if (step === "importBatch" && unanswered > 0) {
      unanswered--;
      throw new Error("No answer");
    }
    if (step === "resume" && run.state !== "finalizing")
      run = { ...run, state: "running" };
    if (step === "finish") {
      if (cleaned === 1 && finishFailures > 0) {
        finishFailures--;
        throw new Error("No answer");
      }
      cleaned++;
      run = { ...run, state: cleaned < pages ? "finalizing" : "completed" };
    }
    if (step === "fail" && run.state === "finalizing")
      run = { ...run, failure: { batch: args.batch } };
    else if (step === "fail" && args.batch === run.nextBatch)
      run = { ...run, state: "failed", failure: { batch: args.batch } };
    return run;
  };
  return { call, calls, wait: async () => {}, target: "dev" };
}

test("prepare keeps only the records inside the declared coverage", async (t) => {
  const options = workspace(t, [
    feature("in"),
    feature("out", {}),
    { ...feature("far"), geometry: { type: "Point", coordinates: [5, 38.72] } },
  ]);
  const manifest = await prepare({ ...options, coverage: COVERAGE });
  assert.equal(manifest.kept, 2);
  assert.equal(manifest.outsideCoverage, 1);
  assert.equal(manifest.skipped, 1);
  assert.deepEqual(manifest.coverage, COVERAGE);
  await assert.rejects(
    prepare({ ...options, output: `${options.output}2`, coverage: {} }),
    /coverage/,
  );
});

test("the checksum changes with the data, the batches, the release and the coverage", async (t) => {
  const rows = many(3);
  const checksums = new Set();
  for (const [data, changes] of [
    [rows, {}],
    [rows.slice(1), {}],
    [rows.toReversed(), {}],
    [rows, { release: "2026-10-21.0" }],
    [rows, { coverage: { ...COVERAGE, north: 40 } }],
  ]) {
    const options = { ...workspace(t, data), coverage: COVERAGE, ...changes };
    checksums.add((await prepare(options)).checksum);
  }
  assert.equal(checksums.size, 5);
});

test("validate names what is wrong and never prints a record", async (t) => {
  const options = { ...workspace(t, many(150)), coverage: COVERAGE };
  await prepare(options);
  assert.equal((await validate(options.output)).status, "valid");
  const file = join(options.output, "batches.jsonl");
  const manifestFile = join(options.output, "manifest.json");
  const good = readFileSync(file, "utf8");
  const goodManifest = readFileSync(manifestFile, "utf8");
  const [first, second] = good.split("\n");
  for (const [text, manifest, problem] of [
    [good.replace("Cafe", "Private"), {}, /checksum/],
    [`${second}\n${first}\n`, {}, /checksum/],
    [`${first}\n`, {}, /counts other/],
    [`${first}\n{"places`, {}, /cannot be read/],
    [good.replace("38.72", "91"), {}, /not valid/],
    [good.replace(RELEASE, "2026-10-21.0"), {}, /another provider/],
    [good, { coverage: { ...COVERAGE, north: 38.5 } }, /outside/],
    [good, { rejected: { not_a_place: 1 } }, /could not be read/],
    ["", { batches: 0, kept: 0 }, /empty/],
  ]) {
    writeFileSync(file, text);
    writeFileSync(
      manifestFile,
      JSON.stringify({ ...JSON.parse(goodManifest), ...manifest }),
    );
    const { status, problems } = await validate(options.output);
    assert.equal(status, "invalid");
    assert.match(problems.join("\n"), problem);
    assert.ok(!problems.join().includes("Private"));
  }
});

test("no command accepts a dataset that is not whole and valid", async (t) => {
  const options = { ...workspace(t, many(150)), coverage: COVERAGE };
  await prepare(options);
  const batchesFile = join(options.output, "batches.jsonl");
  const manifestFile = join(options.output, "manifest.json");
  const good = readFileSync(batchesFile, "utf8");
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  const [first, second] = good.trim().split("\n");
  const batch = JSON.parse(first);
  const altered = (change) =>
    good.replace(first, JSON.stringify({ ...batch, ...change }));
  await savePreview(options.output, "dev", whole);
  const cases = {
    "unreadable source": [good, { rejected: { not_a_place: 1 } }],
    "uncounted rejection": [good, { rejected: { invalid_point: 1 } }],
    "hidden unidentified rows": [good, { unidentified: 1, read: 151 }],
    "no coverage": [good, { coverage: undefined }],
    "coverage upside down": [
      good,
      { coverage: { ...COVERAGE, south: 39, north: 38 } },
    ],
    "coverage with text": [good, { coverage: { ...COVERAGE, west: "-10" } }],
    "unknown release": [good, { release: "latest" }],
    "future release": [good, { release: "2999-01-01.0" }],
    "unknown provider": [good, { provider: "other" }],
    "wrong checksum": [good, { checksum: "0".repeat(64) }],
    "other record": [good.replace("Cafe", "Other"), {}],
    "null record": [altered({ places: [null, ...batch.places.slice(1)] }), {}],
    "record of the wrong shape": [
      altered({ places: [{ ref: "id-0", name: 1 }, ...batch.places.slice(1)] }),
      {},
    ],
    "swapped batches": [`${second}\n${first}\n`, {}],
    "missing batch": [`${first}\n`, {}],
    "cut last batch": [`${first}\n${second.slice(0, 40)}`, {}],
    "text after the last batch": [`${good}{"places`, {}],
    "batch after the last one": [`${good}${second}\n`, {}],
    "empty dataset": ["", { batches: 0, kept: 0, read: 0 }],
  };
  for (const [name, [text, change]] of Object.entries(cases)) {
    writeFileSync(batchesFile, text);
    writeFileSync(manifestFile, JSON.stringify({ ...manifest, ...change }));
    const { status, problems } = await validate(options.output);
    assert.equal(status, "invalid", name);
    assert.ok(problems.every(Boolean), name);
    const report = await preview(options.output, whole);
    assert.equal(report.readiness.ready, false, name);
    assert.ok(
      report.readiness.blocking.some((key) => key.startsWith("dataset.")),
      name,
    );
    const server = fakeServer();
    const refused = /cannot be imported/;
    await assert.rejects(start(options.output, server), refused, name);
    await assert.rejects(resume(options.output, "run", server), refused, name);
    assert.deepEqual(server.calls, [], name);
  }
  writeFileSync(batchesFile, good);
  writeFileSync(manifestFile, JSON.stringify(manifest));
  assert.equal((await validate(options.output)).status, "valid");
  assert.equal((await start(options.output, fakeServer())).state, "completed");
});

test("a source row that cannot be read is a finished scan and not ready", async (t) => {
  for (const row of ["null", "not json", '{"type":"Feat']) {
    const options = workspace(t, [feature("a"), row]);
    await prepare(options);
    const report = await preview(options.output, whole);
    assert.equal(report.status, "complete");
    assert.equal(report.readiness.ready, false);
    assert.deepEqual(report.readiness.blocking, ["dataset.unreadableSource"]);
  }
});

test("rejected rows with an id do not stop an import, and rows without one are reported", async (t) => {
  const options = workspace(t, [
    feature("a"),
    feature("b", { sources: [{ property: "", dataset: "meta" }] }),
    feature(" "),
  ]);
  const manifest = await prepare(options);
  assert.equal(manifest.skipped, 1);
  assert.equal(manifest.unidentified, 1);
  assert.equal((await validate(options.output)).status, "valid");
  const report = await savePreview(options.output, "dev", whole);
  assert.equal(report.readiness.ready, true);
  assert.deepEqual(report.readiness.investigate, ["dataset.unidentified"]);
  assert.equal((await start(options.output, fakeServer())).state, "completed");
});

test("the checksum changes when a row could no longer be identified", async (t) => {
  const checksums = new Set();
  for (const rows of [
    [feature("a")],
    [feature("a"), feature(" ")],
    [
      feature("a"),
      feature("b", { sources: [{ property: "", dataset: "meta" }] }),
    ],
  ])
    checksums.add((await prepare(workspace(t, rows))).checksum);
  assert.equal(checksums.size, 3);
});

test("preview carries what earlier batches changed and asks again for the rest", async (t) => {
  const options = workspace(t, many(150));
  await prepare(options);
  const sizes = [];
  const carried = [];
  const report = await preview(options.output, (request) => {
    const { places, carried: rows } = JSON.parse(request);
    sizes.push(places.length);
    carried.push(rows.length);
    const next = Math.min(places.length, 60);
    const counts = whole(JSON.stringify({ places: places.slice(0, next) }));
    const row = { _id: `~${sizes.length}`, name: "Cafe", searchName: "cafe" };
    return { ...counts, changed: [{ table: "places", row }] };
  });
  assert.deepEqual(sizes, [100, 40, 50]);
  assert.deepEqual(carried, [0, 1, 2]);
  assert.equal(report.status, "complete");
  assert.equal(report.readiness.ready, true);
});

test("preview does not send reviews that name no record", async (t) => {
  const options = workspace(t, many(150));
  await prepare(options);
  const carried = [];
  await preview(options.output, (request) => {
    carried.push(JSON.parse(request).carried.length);
    const row = { _id: `~${carried.length}`, placeId: "~far" };
    return {
      ...whole(request),
      changed: [{ table: "placeMatchReviews", row }],
    };
  });
  assert.deepEqual(carried, [0, 0]);
});

test("preview is not ready when the data no longer matches its checksum", async (t) => {
  const options = workspace(t, many(2));
  await prepare(options);
  const file = join(options.output, "batches.jsonl");
  writeFileSync(file, readFileSync(file, "utf8").replace("Cafe", "Other"));
  const report = await preview(options.output, whole);
  assert.equal(report.status, "incomplete");
  assert.deepEqual(report.readiness.blocking, ["dataset.altered"]);
});

test("preview stops at a batch of another release and at a repeated id", async (t) => {
  const options = workspace(t, many(2));
  await prepare(options);
  const file = join(options.output, "batches.jsonl");
  const original = readFileSync(file, "utf8");
  for (const [from, to] of [
    [RELEASE, "2026-10-21.0"],
    ["id-1", "id-0"],
  ]) {
    writeFileSync(file, original.replace(from, to));
    let asked = 0;
    const report = await preview(options.output, (request) => {
      asked++;
      return whole(request);
    });
    assert.equal(asked, 0);
    assert.equal(report.failedBatch, 1);
    assert.equal(report.readiness.ready, false);
  }
});

test("start needs a ready preview of the same data on the same deployment", async (t) => {
  const options = workspace(t, many(2));
  await prepare(options);
  const server = fakeServer();
  await assert.rejects(start(options.output, server), /Preview this dataset/);
  await savePreview(options.output, "production", whole);
  await assert.rejects(start(options.output, server), /Preview this dataset/);
  await savePreview(options.output, "dev", (request) => {
    const part = whole(request);
    part.records.invalid = 1;
    return part;
  });
  await assert.rejects(start(options.output, server), /not ready/);
  assert.deepEqual(server.calls, []);
  await savePreview(options.output, "dev", whole);
  assert.equal((await start(options.output, server)).state, "completed");
  assert.deepEqual(server.calls, ["start", "importBatch", "finish"]);
});

test("start retries a batch, then records the failure without its content", async (t) => {
  const options = workspace(t, many(150));
  await prepare(options);
  await savePreview(options.output, "dev", whole);
  const twice = fakeServer({ failures: 2 });
  assert.equal((await start(options.output, twice)).state, "completed");
  const always = fakeServer({ failures: 9 });
  const run = await start(options.output, always);
  assert.deepEqual(run.failure, { batch: 0 });
  assert.equal(run.state, "failed");
  assert.equal(always.calls.filter((c) => c === "importBatch").length, 3);
  assert.ok(!JSON.stringify(run).includes("private"));
});

test("start goes on when the server took a batch but every answer was lost", async (t) => {
  const options = workspace(t, many(250));
  await prepare(options);
  await savePreview(options.output, "dev", whole);
  const server = fakeServer({ lost: 3 });
  const run = await start(options.output, server);
  assert.equal(run.state, "completed");
  assert.equal(run.nextBatch, 3);
  assert.equal(server.calls.filter((call) => call === "fail").length, 1);
});

test("a cleanup that stops halfway is reported and goes on with resume", async (t) => {
  const options = workspace(t, many(2));
  await prepare(options);
  await savePreview(options.output, "dev", whole);
  const server = fakeServer({ pages: 3 });
  const stopped = await start(options.output, server);
  assert.equal(stopped.state, "finalizing");
  assert.deepEqual(stopped.failure, { batch: 1 });
  server.calls.length = 0;
  const run = await resume(options.output, "run", server);
  assert.equal(run.state, "completed");
  assert.deepEqual(server.calls, ["resume", "finish", "finish"]);
});

test("finish ends a cleanup without the prepared files", async (t) => {
  const options = workspace(t, many(2));
  await prepare(options);
  await savePreview(options.output, "dev", whole);
  const server = fakeServer({ pages: 3 });
  await start(options.output, server);
  rmSync(options.output, { recursive: true });
  server.calls.length = 0;
  assert.equal((await finish("run", server)).state, "completed");
  assert.deepEqual(server.calls, ["status", "resume", "finish", "finish"]);
});

test("finish reports a cleanup that stops halfway and goes on when repeated", async () => {
  const server = fakeServer({ pages: 3 });
  const stopped = await finish("run", server);
  assert.equal(stopped.state, "finalizing");
  assert.deepEqual(stopped.failure, { batch: 0 });
  assert.equal((await finish("run", server)).state, "completed");
});

test("finish starts the cleanup again when its stored place is unusable", async () => {
  let run = {
    runId: "run",
    state: "finalizing",
    checksum: "sum",
    reviewCursor: "unusable",
  };
  const call = async (name, args) => {
    if (name === "placeImports:status") return [run];
    if (name === "placeImports:resume" && args.checksum === run.checksum)
      run = { ...run, reviewCursor: undefined };
    if (name === "placeImports:finish") {
      if (run.reviewCursor !== undefined) throw new Error("Invalid cursor");
      run = { ...run, state: "completed" };
    }
    return run;
  };
  const wait = async () => {};
  assert.equal((await finish("run", { call, wait })).state, "completed");
});

test("finish does not fail an import that is still being sent", async () => {
  const calls = [];
  const call = async (name) => {
    calls.push(name);
    if (name === "placeImports:status")
      return [{ runId: "run", state: "running" }];
    throw new Error("The import has not read its whole dataset");
  };
  await assert.rejects(finish("run", { call }), /whole dataset/);
  assert.deepEqual(calls, ["placeImports:status", "placeImports:finish"]);
});

const REFUSAL = "Cannot cancel an import that is finalizing";

test("the local check takes only the refusal of a finalizing import", async () => {
  const thrown = (message) => () => {
    throw new Error(message);
  };
  const rejected = (message) => async () => {
    throw new Error(message);
  };
  for (const fail of [thrown, rejected]) {
    await assertCancelRefused(fail(`Uncaught Error: ${REFUSAL}`), "run");
    for (const other of [
      "fetch failed",
      "Cannot cancel an import that is failed",
    ])
      await assert.rejects(assertCancelRefused(fail(other), "run"));
  }
  await assert.rejects(
    assertCancelRefused(async () => ({ state: "cancelled" }), "run"),
    /Missing expected rejection/,
  );
});

test("the local check reads why the Convex command line failed", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "shelvr-place-import-"));
  const { PATH } = process.env;
  t.after(() => {
    process.env.PATH = PATH;
    rmSync(directory, { recursive: true });
  });
  const answer = (message) =>
    writeFileSync(
      join(directory, "pnpm"),
      `#!/bin/sh\necho "Uncaught Error: ${message}" >&2\nexit 1\n`,
      { mode: 0o755 },
    );
  process.env.PATH = `${directory}:${PATH}`;
  answer(REFUSAL);
  await assertCancelRefused(localCall, "run");
  answer("Could not reach the backend");
  await assert.rejects(assertCancelRefused(localCall, "run"));
});

test("the local check refuses a deploy key under either name", () => {
  const script = fileURLToPath(
    new URL("./verify-place-import.mjs", import.meta.url),
  );
  for (const name of ["CONVEX_DEPLOY_KEY", "CONVEX_DEPLOYMENT_TOKEN"]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script], {
      encoding: "utf8",
      env: {
        PATH: "",
        CONVEX_DEPLOYMENT: "anonymous:check",
        [name]: "prod:example|secret",
      },
    });
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.match(stderr, /only runs on a local/);
  }
});

test("a pause stops the driver, and resume sends only what is left", async (t) => {
  const options = workspace(t, many(250));
  await prepare(options);
  await savePreview(options.output, "dev", whole);
  const server = fakeServer({ stopAt: 0 });
  assert.equal((await start(options.output, server)).state, "paused");
  server.calls.length = 0;
  const run = await resume(options.output, "run", server);
  assert.equal(run.state, "completed");
  assert.deepEqual(server.calls, [
    "resume",
    "importBatch",
    "importBatch",
    "finish",
  ]);
});

test("production is only used when it is asked for, and written only when confirmed", () => {
  const dev = { CONVEX_DEPLOYMENT: "dev:example" };
  const PRODUCTION = "production of dev:example";
  assert.equal(chooseTarget({ writes: true }, dev), "dev:example");
  assert.equal(chooseTarget({ prod: true }, dev), PRODUCTION);
  assert.throws(
    () => chooseTarget({ prod: true, writes: true }, dev),
    /--confirm-production/,
  );
  assert.equal(
    chooseTarget({ prod: true, writes: true, confirmed: true }, dev),
    PRODUCTION,
  );
  for (const env of [
    { CONVEX_DEPLOY_KEY: "prod:example|secret" },
    { CONVEX_DEPLOYMENT: "prod:example" },
    { ...dev, CONVEX_DEPLOYMENT_TOKEN: "prod:example|secret" },
    { ...dev, CONVEX_DEPLOY_KEY: "example|secret" },
    { ...dev, CONVEX_DEPLOY_KEY: "secret" },
  ])
    assert.throws(
      () => chooseTarget({}, env),
      ({ message }) => /--prod/.test(message) && !/secret/.test(message),
    );
  assert.equal(
    chooseTarget({ prod: true }, { CONVEX_DEPLOY_KEY: "secret" }),
    "production of a deploy key",
  );
  assert.throws(
    () => chooseTarget({ prod: true }, { CONVEX_DEPLOY_KEY: "dev:one|secret" }),
    /not for production/,
  );
  assert.throws(
    () => chooseTarget({}, { CONVEX_SELF_HOSTED_URL: "https://one.example" }),
    /self-hosted/,
  );
  assert.notEqual(
    chooseTarget({ prod: true }, { CONVEX_DEPLOYMENT: "dev:other" }),
    PRODUCTION,
  );
  assert.equal(
    chooseTarget({}, { CONVEX_DEPLOY_KEY: "dev:example|secret" }),
    "dev:example",
  );
});

test("the deployment is read from the backend's env files, and the shell wins", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "shelvr-place-import-"));
  t.after(() => rmSync(directory, { recursive: true }));
  writeFileSync(join(directory, ".env.local"), "CONVEX_DEPLOYMENT=prod:one\n");
  const read = (env) => configuredEnv(directory, env).CONVEX_DEPLOYMENT;
  assert.equal(read({}), "prod:one");
  assert.equal(read({ CONVEX_DEPLOYMENT: "dev:two" }), "dev:two");
});

test("prepare rejects missing coverage coordinates before writing a dataset", (t) => {
  const { input, output } = workspace(t, [feature("a")]);
  const prepareWith = (coverage) =>
    runTool([
      "prepare",
      "overture",
      RELEASE,
      input,
      output,
      `--coverage=${coverage}`,
    ]);
  for (const box of [
    ",38,1,40",
    "-10,,1,40",
    "-10,38,  ,40",
    "-10,38,1,",
    "-10,38,1",
    "-10,38,1,40,0",
    "-10,38,Infinity,40",
  ]) {
    const result = prepareWith(box);
    assert.equal(result.status, 1, box);
    assert.match(result.stderr, /Pass coverage/);
    assert.equal(existsSync(output), false);
  }
  const result = prepareWith("170, 0, 0,40");
  assert.equal(result.status, 0, result.stderr);
  const manifest = JSON.parse(
    readFileSync(join(output, "manifest.json"), "utf8"),
  );
  assert.deepEqual(manifest.coverage, {
    west: 170,
    south: 0,
    east: 0,
    north: 40,
  });
  assert.equal(manifest.kept, 1);
});

test("the command line separates wrong usage from failure and guards production", (t) => {
  for (const args of [
    [],
    ["delete"],
    ["constructor"],
    ["start"],
    ["prepare", "overture", RELEASE, "in", "out"],
    ["status", "--everything"],
  ])
    assert.equal(runTool(args).status, 2, args.join(" "));
  const refused = runTool(["cancel", "run", "--prod"]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--confirm-production/);
  const guarded = runTool(["status"], { CONVEX_DEPLOYMENT: "prod:example" });
  assert.equal(guarded.status, 1);
  assert.match(guarded.stderr, /--prod/);
  const options = workspace(t, many(2));
  const prepared = runTool([
    "prepare",
    "overture",
    RELEASE,
    options.input,
    options.output,
    "--coverage=-10,38,-9,39",
  ]);
  assert.equal(prepared.status, 0, prepared.stderr);
  assert.equal(runTool(["validate", options.output]).status, 0);
  assert.equal(
    JSON.parse(runTool(["inspect", options.output]).stdout).dataset.kept,
    2,
  );
  appendFileSync(join(options.output, "batches.jsonl"), "{\n");
  assert.equal(runTool(["validate", options.output]).status, 1);
});
