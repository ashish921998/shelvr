import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isMainModule } from "./main-module.mjs";
import {
  BACKEND,
  configuredEnv,
  convexCall,
  deployKeyOf,
  WHOLE_CATALOG,
} from "./place-import-run.mjs";
import {
  PREVIEW,
  prepare,
  resume,
  savePreview,
  start,
} from "./place-import.mjs";

const TARGET = "local verification";
const OLDER = "2026-10-21.0";
const NEWER = "2026-11-18.0";
const VENUES = 120;
const SHIFT = 20;
const WEST = -9.2;
const SOUTH = 38.7;
const MAX_ROWS = 5_000;
const CATALOG_TABLES = [
  "places",
  "placeProviderRefs",
  "placeFieldSources",
  "placeFieldExpirations",
  "placeMatchReviews",
  "placeDetails",
];

const round = (degrees) => Number(degrees.toFixed(6));

const city = (name, shift, wikidataId) => ({
  name,
  countryCode: "PT",
  lat: SOUTH + 0.05,
  lng: round(WEST + 0.05 + shift),
  timezone: "Europe/Lisbon",
  wikidataId,
  names: [{ name: "Verification City" }],
});

function feature(area, index, properties = {}) {
  const id = `${area.name}-${index}`;
  return {
    type: "Feature",
    id,
    geometry: {
      type: "Point",
      coordinates: [
        round(WEST + (index % 20) * 0.004 + area.shift),
        round(SOUTH + Math.floor(index / 20) * 0.004),
      ],
    },
    properties: {
      names: { primary: `Verification Cafe ${index}` },
      taxonomy: { hierarchy: ["food_and_drink", "casual_eatery", "cafe"] },
      confidence: 0.95,
      operating_status: "open",
      addresses: [{ freeform: `Rua ${index}`, locality: "Verification City" }],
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
  };
}

function features(area, rename = (name) => name) {
  const named = (primary) => ({ names: { primary: rename(primary) } });
  return [
    ...Array.from({ length: VENUES }, (_, index) =>
      feature(area, index, named(`Verification Cafe ${index}`)),
    ),
    feature(area, 121, named("Verification Chain")),
    feature(area, 129, named("Verification Chain")),
    feature(area, 130, {
      ...named("Verification Bar"),
      addresses: [{ freeform: "Rua 130", locality: "Unlisted Village" }],
    }),
    feature(area, 131, { confidence: 0.2 }),
    feature(area, 132, { operating_status: "permanently_closed" }),
  ];
}

const coverageOf = ({ shift }) => ({
  west: round(WEST - 0.01 + shift),
  south: SOUTH - 0.01,
  east: round(WEST + 0.1 + shift),
  north: SOUTH + 0.1,
});

async function dataset(directory, name, release, area, rows) {
  const input = join(directory, `${name}.jsonl`);
  writeFileSync(input, rows.map((row) => JSON.stringify(row)).join("\n"));
  const output = join(directory, name);
  await prepare({
    provider: "overture",
    release,
    input,
    output,
    coverage: coverageOf(area),
  });
  return output;
}

const decisions = ({ cost: _, ...counts }) => counts;

const strip = (row, ...keys) =>
  Object.fromEntries(
    Object.entries(row).filter(([key]) => !keys.includes(key)),
  );

function settled(
  { places, placeProviderRefs, placeFieldSources, ...rest },
  area,
) {
  const mine = `${area.name}-`;
  const local = (ref) => ref?.replace(mine, "");
  return places
    .filter(({ overtureId }) => overtureId?.startsWith(mine))
    .map((place) => {
      const own = (rows, ...keys) =>
        rows
          .filter(({ placeId }) => placeId === place._id)
          .map((row) => strip(row, "_id", "_creationTime", "placeId", ...keys));
      return {
        ...strip(place, "_id", "_creationTime", "addedAt", "updatedAt"),
        overtureId: local(place.overtureId),
        cityId: place.cityId === undefined ? "none" : "resolved",
        lng: round(place.lng - area.shift),
        refs: own(placeProviderRefs, "matchedAt").map((row) => ({
          ...row,
          ref: local(row.ref),
        })),
        facts: own(placeFieldSources, "sourceUrl", "summary").sort((a, b) =>
          a.field.localeCompare(b.field),
        ),
        reviews: rest.placeMatchReviews
          .filter(({ placeIds }) => placeIds.includes(place._id))
          .map(({ reason, status }) => ({ reason, status })),
      };
    })
    .sort((a, b) => a.overtureId.localeCompare(b.overtureId));
}

export async function verifyPlaceImport({ call, rows, log, wait }) {
  const directory = mkdtempSync(join(tmpdir(), "shelvr-verify-import-"));
  const plain = { name: "plain", shift: 0 };
  const interrupted = { name: "interrupted", shift: SHIFT };
  const snapshot = async () => {
    const tables = {};
    for (const table of CATALOG_TABLES)
      tables[table] = (await rows(table)).sort((a, b) =>
        a._id.localeCompare(b._id),
      );
    return tables;
  };
  const options = { target: TARGET, call, wait };
  const preview = async (output) => {
    const report = await savePreview(output, TARGET, (request) =>
      call(PREVIEW, request),
    );
    assert.equal(report.status, "complete");
    assert.equal(report.readiness.ready, true);
    return report;
  };
  const audit = async () => {
    for (const name of ["placeImports:audit", "placeRefs:audit"]) {
      const { readiness, scanComplete } = await call(name, WHOLE_CATALOG);
      assert.equal(scanComplete, true, `${name} did not finish`);
      assert.deepEqual(readiness.blocking, [], `${name} found problems`);
      assert.equal(readiness.ready, true, `${name} is not ready`);
    }
  };
  try {
    for (const table of [...CATALOG_TABLES, "placeImportRuns", "cities"])
      assert.deepEqual(
        await rows(table),
        [],
        `${table} is not empty. Use a new local deployment`,
      );
    log("1. The local deployment is empty");

    await call("cityIdentity:seedCity", city("Plain City", 0, "Q990000001"));
    await call(
      "cityIdentity:seedCity",
      city("Interrupted City", SHIFT, "Q990000002"),
    );
    const first = await dataset(
      directory,
      "first",
      NEWER,
      plain,
      features(plain),
    );
    log("2. Two synthetic cities and one synthetic dataset are ready");

    const before = await snapshot();
    const planned = await preview(first);
    assert.deepEqual(await snapshot(), before);
    log("3. The preview is complete, ready and wrote nothing");

    const run = await start(first, options);
    assert.equal(run.state, "completed");
    assert.equal(run.counts.venues.created, VENUES + 3);
    assert.deepEqual(run.counts, decisions(planned.counts));
    log("4. The import completed with exactly the previewed counts");

    await audit();
    log("5. Both audits pass");

    const imported = await snapshot();
    const repeated = await preview(first);
    assert.equal(repeated.counts.cost.projectedWrites, 0);
    const again = await start(first, options);
    assert.equal(again.state, "completed");
    assert.notEqual(again.runId, run.runId);
    assert.equal(again.counts.venues.existing, VENUES + 3);
    log("6. The same dataset imported a second time");

    assert.deepEqual(await snapshot(), imported);
    log("7. The second import changed no venue, reference, fact or review");

    const older = await dataset(directory, "older", OLDER, plain, [
      ...features(plain, (name) => `${name} Old`),
      feature(plain, 133, { names: { primary: "Verification Vanished" } }),
    ]);
    await preview(older);
    const replay = await start(older, options);
    assert.equal(replay.state, "completed");
    assert.equal(replay.counts.venues.created, 0);
    log("8. An older release was replayed");

    assert.deepEqual(await snapshot(), imported);
    log("9. The older release changed nothing newer");

    const second = await dataset(
      directory,
      "second",
      NEWER,
      interrupted,
      features(interrupted),
    );
    await preview(second);
    let lost = false;
    const unreliable = async (name, args) => {
      if (name !== "placeImports:importBatch") return await call(name, args);
      if (args.batch > 0) throw new Error("Interrupted");
      const answer = await call(name, args);
      if (lost) return answer;
      lost = true;
      throw new Error("The answer was lost");
    };
    const stopped = await start(second, { ...options, call: unreliable });
    assert.equal(stopped.state, "failed");
    assert.equal(stopped.nextBatch, 1);
    const altered = join(directory, "altered");
    cpSync(second, altered, { recursive: true });
    appendFileSync(join(altered, "batches.jsonl"), "{}\n");
    await assert.rejects(resume(altered, stopped.runId, options), /dataset/);
    await assert.rejects(resume(first, stopped.runId, options));
    const resumed = await resume(second, stopped.runId, options);
    assert.equal(resumed.state, "completed");
    log("10. An interrupted import refused other data, then resumed");

    const final = await snapshot();
    assert.deepEqual(settled(final, interrupted), settled(final, plain));
    assert.deepEqual(resumed.counts, run.counts);
    log("11. The interrupted import ended like the uninterrupted one");

    assert.equal(final.places.length, 2 * (VENUES + 3));
    assert.ok(final.places.every(({ status }) => status === "catalog"));
    assert.ok(final.places.every(({ pickedAt }) => pickedAt === undefined));
    const placeId = final.places[0]._id;
    const website = "https://verification.example";
    assert.deepEqual(
      await call("placeProvenance:propose", {
        placeId,
        source: "editor",
        observedAt: Date.now(),
        groups: [{ field: "contact", website }],
      }),
      ["apply"],
    );
    const details = await rows("placeDetails");
    assert.deepEqual(
      details.map((row) => [row.placeId, row.website]),
      [[placeId, website]],
    );
    await audit();
    log("12. Every imported venue is catalog-only and both audits pass");
  } finally {
    rmSync(directory, { recursive: true });
  }
}

function requireLocal() {
  const env = configuredEnv();
  const local = /^(local|anonymous):/.test(env.CONVEX_DEPLOYMENT ?? "");
  if (!local || deployKeyOf(env) || env.CONVEX_SELF_HOSTED_URL)
    throw new Error(
      "This check only runs on a local Convex deployment. See the runbook in docs/architecture/place-catalog.md",
    );
}

function convexRows(table) {
  const output = execFileSync(
    "pnpm",
    [
      ...["exec", "convex", "data", table],
      ...["--format", "jsonLines", "--limit", String(MAX_ROWS)],
    ],
    {
      cwd: BACKEND,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  return output
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
}

if (isMainModule(import.meta.url)) {
  try {
    requireLocal();
    await verifyPlaceImport({
      call: convexCall,
      rows: convexRows,
      log: (line) => process.stdout.write(`${line}\n`),
    });
    process.stdout.write("The place import workflow passed\n");
  } catch (error) {
    process.stderr.write(`FAILED: ${error.message}\n`);
    process.exitCode = 1;
  }
}
