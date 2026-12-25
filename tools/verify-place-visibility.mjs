import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isMainModule } from "./main-module.mjs";
import {
  checkedDataset,
  PREVIEW,
  savePreview,
  start,
} from "./place-import.mjs";
import { BACKEND, WHOLE_CATALOG } from "./place-import-run.mjs";
import { execute, preview, resume } from "./place-visibility.mjs";
import {
  city,
  convexRows,
  dataset,
  feature,
  localCall,
  requireLocal,
} from "./verify-place-import.mjs";

const TARGET = "local verification";
const RELEASE = "2026-11-18.0";
const NEWER = "2026-12-16.0";
const VENUES = 230;
const PAGE = 60;
const REASON = "Local verification";
const AREA = { name: "visible", shift: 0 };
const LIVE = ["Um", "Dois", "Tres", "Quatro"].map(
  (name) => `Hospedaria ${name}`,
);
const FAMOUS = "Miradouro Sintetico";
const DUPLICATE = `${LIVE[0]} Lisboa`;
const TABLES = [
  "places",
  "placeProviderRefs",
  "placeFieldSources",
  "placeFieldExpirations",
  "placeMatchReviews",
  "placeDetails",
  "placeImportRuns",
  "placeVisibilityOperations",
  "placeVisibilityChanges",
  "items",
  "savePlaces",
];

const named = (primary) => ({ names: { primary } });
const venueRows = () =>
  Array.from({ length: VENUES }, (_, index) =>
    feature(
      AREA,
      index,
      named(index === 117 ? FAMOUS : `Verification Venue ${index}`),
    ),
  );
const without = (row, ...keys) =>
  Object.fromEntries(
    Object.entries(row).filter(([key]) => !keys.includes(key)),
  );
const isOpen = ({ state }) => state === "checking" || state === "running";

export async function verifyPlaceVisibility({
  call,
  rows,
  seed,
  search,
  log,
  wait,
}) {
  const directory = mkdtempSync(join(tmpdir(), "shelvr-verify-visibility-"));
  const options = { target: TARGET, call, wait };
  const snapshot = async (tables = TABLES) => {
    const held = {};
    for (const table of tables)
      held[table] = (await rows(table)).sort((a, b) =>
        a._id.localeCompare(b._id),
      );
    return held;
  };
  const importRows = async (name, release, features) => {
    const output = await dataset(directory, name, release, AREA, features);
    const report = await savePreview(output, TARGET, (request) =>
      call(PREVIEW, request),
    );
    assert.equal(report.readiness.ready, true);
    return output;
  };
  const imported = async (...args) => {
    const run = await start(await importRows(...args), options);
    assert.equal(run.state, "completed");
    return run;
  };
  const refuses = (name, args, message) =>
    assert.rejects(async () => await call(name, args), message);
  const confirmed = async (target) => {
    const { confirmation } = await preview(target, options);
    assert.ok(confirmation, "The preview confirmed nothing");
    return { confirm: confirmation, reason: REASON };
  };
  const perform = async (target) => {
    const done = await execute(target, await confirmed(target), options);
    assert.equal(done.state, "completed");
    return done;
  };
  const audit = async () => {
    for (const name of [
      "placeVisibility:audit",
      "placeImports:audit",
      "placeRefs:audit",
    ]) {
      const { readiness, scanComplete } = await call(name, WHOLE_CATALOG);
      assert.equal(scanComplete, true, `${name} did not finish`);
      assert.deepEqual(readiness.blocking, [], `${name} found problems`);
      assert.equal(readiness.ready, true, `${name} is not ready`);
    }
  };
  const places = async () =>
    new Map((await rows("places")).map((place) => [place.name, place]));
  const inState = async (status) =>
    [...(await places()).values()].filter((place) => place.status === status)
      .length;
  try {
    for (const table of [...TABLES, "cities", "users"])
      assert.deepEqual(
        await rows(table),
        [],
        `${table} is not empty. Use a new local deployment`,
      );
    log("1. The local deployment is empty");

    await call("cityIdentity:seedCity", city("Plain City", 0, "Q990000001"));
    await call("places:store", {
      city: "Plain City",
      places: LIVE.map((name, index) => ({
        name,
        lat: 38.79 + index / 1_000,
        lng: -9.15,
        appleId: `verification-apple-${index}`,
      })),
    });
    await seed("users", { name: "Verification Reader" });
    const [{ _id: userId }] = await rows("users");
    await seed("items", {
      userId,
      type: "link",
      status: "ready",
      tags: [],
      places: [FAMOUS],
      searchText: "miradouro sintetico",
    });
    const curated = await snapshot(["places", "placeProviderRefs", "items"]);
    const finds = async (name) =>
      (await search(userId, name)).filter((found) => found.name === name)
        .length;
    const liveUnchanged = async () => {
      const now = await snapshot(["places", "placeProviderRefs", "items"]);
      for (const [table, held] of Object.entries(curated))
        for (const row of held)
          assert.deepEqual(
            now[table].find(({ _id }) => _id === row._id),
            row,
          );
    };
    log("2. Four live venues and one private save are ready");

    const { runId } = await imported("first", RELEASE, [
      ...venueRows(),
      feature(AREA, 300, {
        ...named(DUPLICATE),
      }),
    ]);
    const catalog = [...(await places()).values()].filter(
      ({ status }) => status === "catalog",
    );
    assert.equal(catalog.length, VENUES + 1);
    assert.ok(catalog.every((place) => place.importRunId === runId));
    assert.equal(await finds(FAMOUS), 1);
    assert.equal(await finds(DUPLICATE), 1);
    await liveUnchanged();
    log("3. Every imported venue names its import, and no live venue changed");

    const byRun = { action: "hide", runId };
    const before = await snapshot();
    const early = await confirmed(byRun);
    assert.deepEqual(await snapshot(), before);
    log("4. A preview of the whole import wrote nothing");

    const duplicate = (await places()).get(DUPLICATE);
    const one = await perform({ action: "hide", placeIds: [duplicate._id] });
    assert.equal(one.changed, 1);
    assert.equal(await finds(DUPLICATE), 0);
    assert.equal(await finds(LIVE[0]), 1);
    assert.equal(await inState("hidden"), 1);
    await liveUnchanged();
    log("5. Only the duplicate was hidden, and search no longer returns it");

    const stale = await execute(byRun, early, options);
    assert.equal(stale.state, "stale");
    assert.equal(stale.changed, 0);
    assert.equal(await inState("hidden"), 1);
    log("6. The older preview was refused before it changed a venue");

    const { operationId } = await call("placeVisibility:start", {
      ...byRun,
      confirmation: (await confirmed(byRun)).confirm,
      reason: REASON,
    });
    const step = async (pageSize = PAGE) =>
      await call("placeVisibility:advance", { operationId, pageSize });
    let progress;
    do {
      progress = await step();
      assert.equal(progress.changed, 0);
    } while (progress.state === "checking");
    progress = await step();
    assert.equal(progress.state, "running");
    assert.ok(progress.changed > 0 && progress.changed < VENUES);
    assert.equal(await inState("hidden"), progress.changed + 1);
    await refuses(
      "placeVisibility:preview",
      { action: "restore", restores: one.operationId },
      /still running/,
    );
    await audit();
    log("7. A rollback stopped halfway kept its place and kept others out");

    let lost = false;
    const rollback = await resume(operationId, {
      wait,
      call: async (name, args) => {
        const answer = await call(name, args);
        if (lost) return answer;
        lost = true;
        throw new Error("The answer was lost");
      },
    });
    assert.equal(rollback.state, "completed");
    assert.equal(rollback.changed, VENUES);
    const hides = (await rows("placeVisibilityChanges")).filter(
      (row) => row.operationId === operationId && row.outcome === "hidden",
    );
    assert.equal(new Set(hides.map(({ placeId }) => placeId)).size, VENUES);
    assert.equal(hides.length, VENUES);
    assert.equal(await inState("hidden"), VENUES + 1);
    assert.equal(await finds(FAMOUS), 0);
    await liveUnchanged();
    log("8. The rollback resumed and hid every venue exactly once");

    const again = await imported("again", RELEASE, venueRows());
    assert.equal(again.counts.venues.created, 0);
    assert.equal(await inState("catalog"), 0);
    log("9. The same release created nothing and showed nothing");

    const unhidden = ["status", "hiddenBy"];
    const { places: hidden, ...held } = await snapshot(Object.keys(before));
    assert.deepEqual(
      hidden.map((place) => without(place, ...unhidden)),
      before.places.map((place) => without(place, ...unhidden)),
    );
    for (const table of [
      "placeProviderRefs",
      "placeFieldSources",
      "placeMatchReviews",
      "items",
      "savePlaces",
    ])
      assert.deepEqual(held[table], before[table]);
    log("10. References, facts and the private save are as they were");

    const wrong = await preview(
      { action: "restore", restores: operationId, placeIds: [duplicate._id] },
      options,
    );
    assert.equal(wrong.eligible, 0);
    assert.equal(wrong.confirmation, undefined);
    const byRollback = { action: "restore", restores: operationId };
    const restoring = await call("placeVisibility:start", {
      ...byRollback,
      confirmation: (await confirmed(byRollback)).confirm,
      reason: REASON,
    });
    do
      progress = await call("placeVisibility:advance", {
        operationId: restoring.operationId,
        pageSize: PAGE,
      });
    while (isOpen(progress) && progress.changed === 0);
    const partial = await call("placeVisibility:cancel", {
      operationId: restoring.operationId,
    });
    assert.equal(partial.state, "cancelled");
    assert.equal(await inState("catalog"), partial.changed);
    const rest = await perform(byRollback);
    assert.equal(rest.changed + partial.changed, VENUES);
    assert.equal(rest.skipped, partial.changed);
    log("11. A cancelled restore was finished by a second one");

    const restored = new Map(
      (await rows("places")).map((place) => [place._id, place]),
    );
    for (const place of before.places)
      if (place._id !== duplicate._id)
        assert.deepEqual(restored.get(place._id), place);
    assert.equal(restored.get(duplicate._id).hiddenBy, one.operationId);
    assert.equal(await finds(FAMOUS), 1);
    assert.equal(await finds(DUPLICATE), 0);
    await audit();
    log("12. The import is searchable again and the duplicate stayed hidden");

    const second = await perform(byRun);
    const newer = await imported("newer", NEWER, [
      feature(AREA, 0, {
        ...named("Verification Venue 0"),
        operating_status: "temporarily_closed",
      }),
      feature(AREA, 301, named("Verification Newcomer")),
    ]);
    assert.equal(newer.counts.venues.created, 1);
    assert.equal(await inState("catalog"), 1);
    assert.equal((await rows("places")).length, VENUES + 1 + LIVE.length + 1);
    const old = await preview(byRollback, options);
    assert.equal(old.eligible, 0);
    await perform({ action: "restore", restores: second.operationId });
    log("13. A second cycle and a newer release kept the venues hidden");

    const { runId: openId } = await call("placeImports:start", {
      ...(await headerOf(
        await importRows("open", NEWER, [
          feature(AREA, 302, named("Verification Late")),
        ]),
      )),
    });
    await refuses(
      "placeVisibility:preview",
      { action: "hide", runId: openId },
      /is running/,
    );
    await call("placeImports:pause", { runId: openId });
    await refuses(
      "placeVisibility:preview",
      { action: "hide", runId: openId },
      /is paused/,
    );
    await call("placeImports:cancel", { runId: openId });
    const none = await preview({ action: "hide", runId: openId }, options);
    assert.equal(none.venues, 0);
    log("14. An open import could not be rolled back until it was cancelled");

    const history = await call("placeVisibility:venue", {
      placeId: duplicate._id,
    });
    assert.equal(history.importRunId, runId);
    assert.equal(history.hiddenBy, one.operationId);
    assert.ok(history.changes.every(({ reason }) => reason === REASON));
    await liveUnchanged();
    await audit();
    log("15. The live venues never changed and all three audits pass");
  } finally {
    rmSync(directory, { recursive: true });
  }
}

async function headerOf(directory) {
  const { header, checksum, first } = await checkedDataset(directory);
  return { ...header, checksum, first };
}

export function seedRows(table, ...rows) {
  const directory = mkdtempSync(join(tmpdir(), "shelvr-verify-seed-"));
  try {
    const file = join(directory, `${table}.jsonl`);
    writeFileSync(file, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
    execFileSync(
      "pnpm",
      [
        ...["exec", "convex", "import"],
        ...["--table", table, "--append", "-y", file],
      ],
      { cwd: BACKEND, stdio: ["ignore", "ignore", "inherit"] },
    );
  } finally {
    rmSync(directory, { recursive: true });
  }
}

export function searchAs(userId, text) {
  const identity = {
    subject: `${userId}|verification`,
    issuer: "https://verification.example",
  };
  const output = execFileSync(
    "pnpm",
    [
      ...["exec", "convex", "run", "--identity", JSON.stringify(identity)],
      ...["places:searchCatalog", JSON.stringify({ text })],
    ],
    { cwd: BACKEND, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  return JSON.parse(output);
}

if (isMainModule(import.meta.url)) {
  try {
    requireLocal();
    await verifyPlaceVisibility({
      call: localCall,
      rows: convexRows,
      seed: seedRows,
      search: searchAs,
      log: (line) => process.stdout.write(`${line}\n`),
    });
    process.stdout.write("The place visibility workflow passed\n");
  } catch (error) {
    process.stderr.write(`FAILED: ${error.message}\n`);
    process.exitCode = 1;
  }
}
