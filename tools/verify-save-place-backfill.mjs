import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { isMainModule } from "./main-module.mjs";
import { requireLocal } from "./verify-place-import.mjs";
import {
  addWithJobs,
  assertShared,
  cafe,
  letter,
  local,
  savedItem as save,
  spot,
  UNPROVEN,
  VENUES,
} from "./verify-save-place-links.mjs";

const TABLES = [
  "users",
  "items",
  "places",
  "savePlaceLinks",
  "savePlaceLinkRuns",
  "restrictedVenues",
];
const BACKFILL = "SAVE_PLACE_BACKFILL_ENABLED";
const PRIVATE = "Synthetic private wording";
const FILLERS = 22;
const SHARED_IDS = 4;
const NEXT_BATCH = { from: 3, to: 12 };
const YEAR = 365 * 24 * 60 * 60_000;
const WAITS = 120;
const SAMPLES = 20;
const USUAL_MS = 60_000;

const isRaced = (index) => index >= NEXT_BATCH.from && index <= NEXT_BATCH.to;

const refOfFiller = (index) =>
  isRaced(index) ? `N${index}` : `F${index % SHARED_IDS}`;

const raced = Array.from({ length: FILLERS }, (_, index) => index).filter(
  isRaced,
);

const venue = (name, appleId, status, north = 0) => ({
  ...spot(name, appleId, north),
  searchName: name.toLowerCase(),
  status,
  addedAt: 0,
});

const writes = ({ counts }) => counts.inserts + counts.updates + counts.removes;

const stored = ({ _id, _creationTime, resolvedAt: _, ...fields }) => fields;

export async function verifySavePlaceBackfill({
  call,
  rows,
  addRows,
  turn,
  settle,
  rest,
  later,
  log,
}) {
  for (const table of TABLES)
    assert.deepEqual(
      await rows(table),
      [],
      `${table} is not empty. Use a new local deployment`,
    );
  const run = (name, args = {}) => call(`savePlaceBackfill:${name}`, args);
  const verify = () => run("verify");
  const measure = (ms) =>
    addRows(
      "saveLatencies",
      ["ready", "linked"].flatMap((stage) =>
        Array.from({ length: SAMPLES }, () => ({
          stage,
          ms,
          measuredAt: Date.now(),
        })),
      ),
    );
  const begin = async () => {
    await later(100);
    await measure(USUAL_MS);
    await later(1000);
    await run("start");
  };
  await turn("true");
  await turn("true", VENUES);
  await turn("false", BACKFILL);
  await assert.rejects(run("start"));
  await turn("false", VENUES);
  await turn("true", BACKFILL);
  await assert.rejects(run("start"));
  await turn("false", BACKFILL);
  assert.deepEqual(await rows("savePlaceLinkRuns"), []);
  log("1. The local deployment is empty, and the backfill does not start");

  await addRows("users", [{ isAnonymous: true }, { isAnonymous: true }]);
  const [ana, ben] = (await rows("users")).map(({ _id }) => _id);
  const now = Date.now();
  await addRows(
    "subscriptions",
    [ana, ben].map((userId) => ({
      userId,
      status: "pro",
      expiresAt: now + YEAR,
      updatedAt: now,
    })),
  );
  await addRows("places", [
    venue("Synthetic Tea Room", "I1", "catalog"),
    venue("Synthetic Chain", "I2", "live", 0.02),
    venue("Synthetic Chain", "I3", "live", 0.04),
    venue("Hidden Synthetic Bar", "I4", "hidden"),
  ]);
  await addRows("items", [
    save(ana, "none", []),
    save(ana, "one", [spot(PRIVATE, "I1")]),
    save(ana, "many", [
      spot("Synthetic Chain", "I2", 0.02),
      spot("Synthetic Chain", "I3", 0.04),
      spot("No identifier"),
      cafe("Waiting", "I9"),
      spot("Rua Inventada 7", "I8"),
      { name: "Name only" },
    ]),
    save(ben, "shared", [spot("Synthetic Tea Room", "I1")]),
    save(ben, "hidden", [spot("Hidden Synthetic Bar", "I4")]),
    save(ben, "removed", [cafe("Gone", "I7")]),
    save(ben, "unproven", [cafe("Rose Cottage", UNPROVEN)]),
    ...Array.from({ length: FILLERS }, (_, index) =>
      save(index % 2 ? ana : ben, `filler ${index}`, [
        cafe(`Bar ${letter(index)}`, refOfFiller(index)),
      ]),
    ),
  ]);
  await addRows("placeRemovals", [
    { userId: ben, ...spot("Gone", "I7"), city: "Lisbon" },
  ]);
  await call("savePlaces:backfillPage", { cursor: null });
  const idOf = Object.fromEntries(
    (await rows("items")).map(({ _id, title }) => [title, _id]),
  );
  const places = await rows("places");
  const copies = await rows("savePlaces");
  const report = await run("preview");
  assert.equal(report.readiness.ready, true);
  assert.equal(report.saves.unlinkedSaves, FILLERS + 6);
  assert.equal(report.saves.inserts, FILLERS + 11);
  assert.equal(report.saves.newVenues, SHARED_IDS + raced.length + 1);
  assert.equal(report.saves.candidates_confirmed, FILLERS + 1);
  assert.equal(report.saves.candidates_category_untrusted, 1);
  assert.deepEqual(await rows("savePlaceLinks"), []);
  assert.deepEqual(await rows("restrictedVenues"), []);
  log("2. The preview counts every older save and writes nothing");

  await turn("true", VENUES);
  await turn("true", BACKFILL);
  await assert.rejects(run("start"), /baseline/);
  await begin();
  await run("pause");
  await run("resume", { batchSize: 100 });
  const first = await rest();
  assert.equal(first.pause, "first_batch");
  assert.equal(first.passes[0].counts.saves, 10);
  assert.equal((await verify()).complete, false);
  log("3. The run stops after ten saves, and is not called complete");

  const correct = async (person, itemId, name) => {
    const { version } = await call(
      "placeCorrections:getPlaces",
      { itemId },
      person,
    );
    const changed = [spot(name)];
    await call(
      "placeCorrections:savePlaces",
      { itemId, version, places: changed },
      person,
    );
  };
  const [{ _id: runId, step }] = await rows("savePlaceLinkRuns");
  const late = { runId, step: step + 1 };
  const racers = await addWithJobs(
    { rows, addRows },
    raced.map((index) =>
      save(index % 2 ? ben : ana, `racer ${index}`, [
        cafe(`Racer ${letter(index)}`, refOfFiller(index)),
        cafe("New", "I50"),
      ]),
    ),
  );
  const isRacedRef = ({ ref }) => /^(N|I50$)/.test(ref);
  assert.ok(!(await rows("restrictedVenues")).some(isRacedRef));
  await call("savePlaces:backfillPage", { cursor: null });
  await run("resume");
  const together = await Promise.allSettled([
    run("step", late),
    ...racers.map((itemId) => call("savePlaceLinks:reconcile", { itemId })),
    run("step", late),
    call("savePlaceLinks:recover", {}),
    correct(ana, idOf["filler 1"], "Corrected early"),
    correct(ana, idOf["filler 21"], "Corrected late"),
    call("items:deleteItem", { id: idOf["filler 0"] }, ben),
    call("items:deleteItem", { id: idOf["filler 20"] }, ben),
  ]);
  assert.deepEqual(
    together.filter(({ status }) => status === "rejected"),
    [],
  );
  const pass = await rest();
  assert.equal(pass.pause, "pass_done");
  await settle();
  const linksOf = async (title) =>
    (await rows("savePlaceLinks"))
      .filter(({ itemId }) => itemId === idOf[title])
      .sort((a, b) => a.order - b.order);
  for (const [title, name] of [
    ["filler 1", "Corrected early"],
    ["filler 21", "Corrected late"],
  ])
    assert.deepEqual(
      (await linksOf(title)).map((link) => [link.name, link.corrected]),
      [[name, true]],
    );
  for (const title of ["filler 0", "filler 20", "none"])
    assert.deepEqual(await linksOf(title), []);
  assertShared(await rows("restrictedVenues"), await rows("savePlaceLinks"));
  assert.equal(
    (await rows("restrictedVenues")).length,
    SHARED_IDS + raced.length + 2,
  );
  for (const index of raced) {
    const ref = refOfFiller(index);
    const identities = (await rows("restrictedVenues")).filter(
      (each) => each.ref === ref,
    );
    assert.equal(identities.length, 1);
    const [older] = await linksOf(`filler ${index}`);
    const [newer] = (await rows("savePlaceLinks")).filter(
      ({ appleId, itemId }) => appleId === ref && racers.includes(itemId),
    );
    assert.notEqual(older.userId, newer.userId);
    for (const { restrictedVenueId } of [older, newer])
      assert.equal(restrictedVenueId, identities[0]._id);
  }
  log(
    "4. A live save and the backfill racing to add an absent id share one record",
  );

  await run("resume");
  const done = await rest();
  assert.equal(done.state, "finished");
  assert.equal(writes(done.passes.at(-1)), 0);
  const verified = await verify();
  assert.deepEqual(verified.readiness.blocking, []);
  assert.equal(verified.complete, true);
  log("5. The second pass writes nothing, and both audits agree");

  const states = async (title) =>
    (await linksOf(title)).map(({ key, resolution }) => [key, resolution]);
  assert.deepEqual(await states("many"), [
    ["syntheticchain", "matched"],
    ["syntheticchain#2", "matched"],
    ["noidentifier", "missing_id"],
    ["waiting", "candidate"],
    ["ruainventada7", "excluded"],
    ["nameonly", "name_only"],
  ]);
  assert.deepEqual(await states("removed"), [["gone", "excluded"]]);
  assert.deepEqual(await states("hidden"), [["hiddensyntheticbar", "matched"]]);
  const [[mine], [theirs]] = [await linksOf("one"), await linksOf("shared")];
  assert.equal(mine.placeId, theirs.placeId);
  assert.deepEqual([mine.userId, theirs.userId], [ana, ben]);
  assert.deepEqual(await rows("places"), places);
  const kept = (await rows("savePlaces")).filter(({ itemId }) =>
    copies.some((copy) => copy.itemId === itemId),
  );
  const edited = new Set([idOf["filler 1"], idOf["filler 21"]]);
  for (const copy of kept.filter(({ itemId }) => !edited.has(itemId)))
    assert.deepEqual(
      copy,
      copies.find(({ _id }) => _id === copy._id),
    );
  for (const text of ["Hidden Synthetic", PRIVATE, "Waiting"])
    assert.deepEqual(await call("places:searchCatalog", { text }, ana), []);
  log("6. Two people share one venue, and nothing private became public");

  const [extra] = await linksOf("many");
  await addRows("savePlaceLinks", [
    { ...stored(extra), resolvedAt: 0 },
    { ...stored(extra), key: "wrongowner", userId: ben, resolvedAt: 0 },
    { ...stored(mine), itemId: idOf["filler 0"], userId: ben, resolvedAt: 0 },
  ]);
  await addRows("restrictedVenues", [{ provider: "apple", ref: "I50" }]);
  const broken = await verify();
  assert.equal(broken.complete, false);
  assert.equal(broken.links.duplicateLinks, 1);
  assert.equal(broken.links.wrongOwnerLinks, 1);
  assert.equal(broken.links.orphanLinks, 1);
  assert.equal(broken.venues.duplicateRestrictedVenues, 1);
  await call("savePlaceLinks:audit", {});
  await call("savePlaceLinks:sweepVenues", {});
  assert.equal((await verify()).complete, true);
  log("7. The reverse audit finds planted errors, and the sweep removes them");

  await begin();
  await rest();
  await turn("false", BACKFILL);
  await assert.rejects(run("resume"));
  await correct(ben, idOf["filler 2"], "Changed while stopped");
  await settle();
  assert.equal((await linksOf("filler 2"))[0].name, "Changed while stopped");
  await turn("true", BACKFILL);
  await run("cancel");
  await begin();
  await rest();
  await run("resume");
  await rest();
  await run("resume");
  const again = await rest();
  assert.equal(again.state, "finished");
  assert.deepEqual(again.passes.map(writes), [0, 0]);
  assert.equal((await linksOf("filler 2"))[0].name, "Changed while stopped");
  log("8. The run stops alone, live links go on, and a restart undoes nothing");

  await begin();
  await rest();
  let slowed = "latency_unknown";
  for (let i = 0; i < 3 && slowed === "latency_unknown"; i++) {
    await run("resume", { batchSize: 1 });
    await later(100);
    await measure(10 * USUAL_MS);
    await later(3000);
    slowed = (await rest()).pause;
  }
  assert.equal(slowed, "latency");
  await run("resume");
  assert.equal((await rest()).pause, "latency_unknown");
  await run("cancel");
  log("9. The run pauses when saves slow down, and when nothing measures them");

  await begin();
  await rest();
  await Promise.all([
    call("users:deleteCurrentUserAccount", {}, ana),
    run("resume"),
  ]);
  for (let i = 0; i < 10; i++)
    await call("users:processAccountDeletion", { userId: ana });
  let end = await rest();
  for (let i = 0; i < 5 && end.state !== "finished"; i++) {
    await run("resume");
    end = await rest();
  }
  assert.equal(end.state, "finished");
  assert.deepEqual(
    (await rows("users")).map(({ _id }) => _id),
    [ben],
  );
  assert.ok(
    (await rows("savePlaceLinks")).every(({ userId }) => userId === ben),
  );
  await call("savePlaceLinks:sweepVenues", {});
  const final = await verify();
  assert.equal(final.complete, true);
  assert.equal(final.venues.unlinkedRestrictedVenues, 0);
  log("10. An account deleted during a run leaves no link or record behind");
}

export const localRun = {
  ...local,
  later: (ms) => sleep(ms),
  async rest() {
    for (let i = 0; i < WAITS; i++) {
      const run = await local.call("savePlaceBackfill:status", {});
      if (run.state !== "running") return run;
      await sleep(500);
    }
    throw new Error("The backfill never stopped");
  },
};

if (isMainModule(import.meta.url)) {
  try {
    requireLocal();
    await verifySavePlaceBackfill(localRun);
    process.stdout.write("The save place backfill workflow passed\n");
  } catch (error) {
    process.stderr.write(`FAILED: ${error.message}\n`);
    process.exitCode = 1;
  }
}
