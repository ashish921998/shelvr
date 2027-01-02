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
  validate,
} from "./place-import.mjs";

const TARGET = "local verification";
const OLDER = "2026-10-21.0";
const NEWER = "2026-11-18.0";
const LATEST = "2026-12-16.0";
const FOURSQUARE_RELEASE = "2026-12-10";
const VENUES = 120;
const LISTED = VENUES + 3;
const UNLISTED = 101;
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

export const city = (name, shift, wikidataId, other = {}) => ({
  name,
  countryCode: "PT",
  lat: SOUTH + 0.05,
  lng: round(WEST + 0.05 + shift),
  timezone: "Europe/Lisbon",
  wikidataId,
  names: [{ name: "Verification City" }],
  ...other,
});

export function feature(area, index, properties = {}) {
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

const unlisted = (area) =>
  Array.from({ length: UNLISTED }, (_, index) =>
    feature(area, index, {
      names: { primary: `Verification Kiosk ${index}` },
      addresses: [{ freeform: `Rua ${index}`, locality: "Unlisted Village" }],
    }),
  );

const unreadable = (row) => ({
  ...row,
  geometry: { type: "Point", coordinates: [row.geometry.coordinates[0], 141] },
});

const foursquareCafe = {
  fsq_place_id: "a".repeat(24),
  name: "Verification Cafe 0",
  latitude: SOUTH,
  longitude: WEST,
  locality: "Border City",
  country: "ES",
  fsq_category_labels: [
    "Dining and Drinking > Cafe, Coffee, and Tea House > Café",
  ],
};

export async function dataset(
  directory,
  name,
  release,
  area,
  rows,
  provider = "overture",
) {
  const input = join(directory, `${name}.jsonl`);
  writeFileSync(input, rows.map((row) => JSON.stringify(row)).join("\n"));
  const output = join(directory, name);
  await prepare({
    provider,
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
        ...strip(
          place,
          ...["_id", "_creationTime", "addedAt", "updatedAt", "importRunId"],
        ),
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
  const remote = { name: "remote", shift: 2 * SHIFT };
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
  const imported = async (...args) => {
    const output = await dataset(directory, ...args);
    await preview(output);
    return await start(output, options);
  };
  const openReviews = async (ref) =>
    (await rows("placeMatchReviews")).filter(
      (row) => row.status === "open" && row.ref === ref,
    );
  const audit = async () => {
    for (const name of ["placeImports:audit", "placeRefs:audit"]) {
      const { readiness, scanComplete } = await call(name, WHOLE_CATALOG);
      assert.equal(scanComplete, true, `${name} did not finish`);
      assert.deepEqual(readiness.blocking, [], `${name} found problems`);
      assert.equal(readiness.ready, true, `${name} is not ready`);
    }
  };
  try {
    await assertEmpty(rows, [...CATALOG_TABLES, "placeImportRuns", "cities"]);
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
    await call(
      "cityIdentity:seedCity",
      city("Border City", 0, "Q990000003", {
        countryCode: "ES",
        timezone: "Europe/Madrid",
        names: [],
      }),
    );
    log("2. Three synthetic cities and one synthetic dataset are ready");

    const before = await snapshot();
    const planned = await preview(first);
    assert.deepEqual(await snapshot(), before);
    log("3. The preview is complete, ready and wrote nothing");

    const run = await start(first, options);
    assert.equal(run.state, "completed");
    assert.equal(run.counts.venues.created, LISTED);
    assert.deepEqual(run.counts, decisions(planned.counts));
    log("4. The import completed with exactly the previewed counts");

    await audit();
    log("5. Both audits pass");

    const kept = await snapshot();
    const repeated = await preview(first);
    assert.equal(repeated.counts.cost.projectedWrites, 0);
    const again = await start(first, options);
    assert.equal(again.state, "completed");
    assert.notEqual(again.runId, run.runId);
    assert.equal(again.counts.venues.existing, LISTED);
    log("6. The same dataset imported a second time");

    assert.deepEqual(await snapshot(), kept);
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

    assert.deepEqual(await snapshot(), kept);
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

    const both = await snapshot();
    assert.deepEqual(settled(both, interrupted), settled(both, plain));
    assert.deepEqual(resumed.counts, run.counts);
    log("11. The interrupted import ended like the uninterrupted one");

    const damaged = await dataset(directory, "damaged", LATEST, plain, [
      ...features(plain),
      null,
    ]);
    assert.equal((await validate(damaged)).status, "invalid");
    const refused = await savePreview(damaged, TARGET, (request) =>
      call(PREVIEW, request),
    );
    assert.equal(refused.status, "complete");
    assert.equal(refused.readiness.ready, false);
    await assert.rejects(start(damaged, options), /cannot be imported/);
    log("12. A file with an unreadable row was never ready and never started");

    const village = `${plain.name}-130`;
    assert.equal((await openReviews(village)).length, 1);
    const partial = await imported(
      "partial",
      LATEST,
      plain,
      features(plain).map((row) =>
        row.id === village ? unreadable(row) : row,
      ),
    );
    assert.equal(partial.counts.records.skipped, 1);
    assert.equal(partial.dismissedReviews, 0);
    assert.equal((await openReviews(village)).length, 1);
    log("13. A rejected row kept the open review of its venue");

    await imported("remote", NEWER, remote, unlisted(remote));
    const emptied = await dataset(directory, "emptied", LATEST, remote, [
      feature(remote, UNLISTED),
    ]);
    await preview(emptied);
    let cleaned = 0;
    const halfway = await start(emptied, {
      ...options,
      call: async (name, args) => {
        if (name === "placeImports:finish" && ++cleaned > 1)
          throw new Error("Interrupted");
        return await call(name, args);
      },
    });
    assert.equal(halfway.state, "finalizing");
    assert.ok(halfway.dismissedReviews > 0);
    const { runId } = halfway;
    await assertCancelRefused(call, runId);
    const ended = await resume(emptied, runId, options);
    assert.equal(ended.state, "completed");
    assert.equal(ended.dismissedReviews, UNLISTED);
    log("14. A cleanup stopped halfway refused to be cancelled, then finished");

    const border = await imported(
      "border",
      FOURSQUARE_RELEASE,
      plain,
      [foursquareCafe],
      "foursquare",
    );
    assert.equal(border.counts.venues.matched, 0);
    assert.equal(border.counts.venues.needsReview, 1);
    log("15. A venue of another country at the same point went to review");

    const final = await snapshot();
    assert.equal(final.places.length, 2 * LISTED + UNLISTED + 1);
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
    log("16. Every imported venue is catalog-only and both audits pass");
  } finally {
    rmSync(directory, { recursive: true });
  }
}

export const assertCancelRefused = (call, runId) =>
  assert.rejects(
    async () => await call("placeImports:cancel", { runId }),
    /Cannot cancel an import that is finalizing/,
  );

export async function assertEmpty(rows, tables) {
  for (const table of tables)
    assert.deepEqual(
      await rows(table),
      [],
      `${table} is not empty. Use a new local deployment`,
    );
}

export function localCall(name, args) {
  try {
    return convexCall(name, args, false, "pipe");
  } catch (error) {
    process.stderr.write(error.stderr ?? "");
    throw error;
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

export function convexRows(table) {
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

export async function runLocally(moduleUrl, workflow, verify) {
  if (!isMainModule(moduleUrl)) return;
  try {
    requireLocal();
    await verify({
      call: localCall,
      rows: convexRows,
      log: (line) => process.stdout.write(`${line}\n`),
    });
    process.stdout.write(`The ${workflow} workflow passed\n`);
  } catch (error) {
    process.stderr.write(`FAILED: ${error.message}\n`);
    process.exitCode = 1;
  }
}

await runLocally(import.meta.url, "place import", verifyPlaceImport);
