import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import { setProviderRef } from "./model/providerRefs";
import { cafe, seedLisbon } from "./placeImportPreview.test.helpers";
import {
  activeRefs,
  catalogOf,
  datasetOf,
  finishImport,
  importAll,
  named,
  previewDataset,
  RELEASES,
  sendBatch,
  startImport,
  venues,
} from "./placeImports.test.helpers";
import { catalog, insertPlace } from "./placeRefs.test.helpers";
import {
  advance,
  cancelOperation,
  changesOf,
  confirmed,
  expectAuditsClean,
  finishOperation,
  hideRun,
  hideVenues,
  importRun,
  previewOf,
  restoreOf,
  run,
  searcher,
  startOf,
  statuses,
  type Target,
  venueNamed,
  wholeDatabase,
  withoutVisibility,
} from "./placeVisibility.test.helpers";
import schema from "./schema";
import {
  insertSave,
  newConvexTest,
  signedInUser,
  type TestBackend,
} from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  vi.useRealTimers();
});

const { placeVisibility, placeImports } = internal;
const ALL_TABLES = Object.keys(schema.tables) as TableNames[];

const several = (count: number, prefix = "Venue") =>
  Array.from({ length: count }, (_, i) =>
    named(`${prefix}-${i}`.toLowerCase(), `${prefix} ${i}`),
  );

const patchPlace = (
  t: TestBackend,
  id: Id<"places">,
  fields: Partial<Doc<"places">>,
) => t.run((ctx) => ctx.db.patch(id, fields));

const editorNames = (t: TestBackend, placeId: Id<"places">, name: string) =>
  t.mutation(internal.placeProvenance.propose, {
    placeId,
    source: "editor",
    observedAt: Date.now(),
    groups: [{ field: "identity", name }],
  });

const reasonFor = async (t: TestBackend, placeId: string) => {
  const report = await previewOf(t, hideVenues(placeId));
  expect(report.confirmation === undefined).toBe(report.eligible === 0);
  return report.protected[0]?.reason;
};

describe("the import run that created a venue", () => {
  it("is stored with the venue and never moves to a later import", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const first = await importRun(t, several(2), { release: RELEASES.middle });
    const repeat = await importRun(t, several(2), { release: RELEASES.middle });
    const later = await importRun(
      t,
      [...several(2), named("new", "New Venue")],
      { release: RELEASES.newer },
    );
    expect(repeat).not.toBe(first);
    expect(
      (await venues(t)).map(({ name, importRunId }) => [name, importRunId]),
    ).toEqual([
      ["Venue 0", first],
      ["Venue 1", first],
      ["New Venue", later],
    ]);
  });

  it("survives a stopped, repeated and resumed import", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const dataset = await datasetOf(several(6), { size: 2 });
    const { runId } = await startImport(t, dataset);
    await sendBatch(t, runId, dataset, 0);
    await sendBatch(t, runId, dataset, 0);
    await t.mutation(placeImports.fail, { runId, batch: 1, record: 0 });
    await t.mutation(placeImports.resume, {
      runId,
      checksum: dataset.checksum,
    });
    await finishImport(t, runId, dataset);
    const stored = await venues(t);
    expect(stored).toHaveLength(6);
    expect(new Set(stored.map((place) => place.importRunId))).toEqual(
      new Set([runId]),
    );
  });

  it("is not claimed for a venue that the import only matched", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await t.mutation(internal.places.storeCatalog, {
      release: RELEASES.middle,
      places: [catalog("old", undefined, "Old Venue")],
    });
    const runId = await importRun(t, [
      cafe("old", { name: "Old Venue" }),
      named("new", "New Venue"),
    ]);
    expect((await venueNamed(t, "Old Venue")).importRunId).toBeUndefined();
    const report = await previewOf(t, hideRun(runId));
    expect(report).toMatchObject({ venues: 1, eligible: 1 });
  });
});

describe("previewing", () => {
  it("writes nothing", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const runId = await importRun(t, several(5));
    const before = await wholeDatabase(t, ALL_TABLES);
    const [first] = await venues(t);
    await previewOf(t, hideRun(runId), 2);
    await previewOf(t, hideVenues(first._id));
    expect(await wholeDatabase(t, ALL_TABLES)).toEqual(before);
    const hidden = await run(t, hideRun(runId));
    const after = await wholeDatabase(t, ALL_TABLES);
    await previewOf(t, restoreOf(hidden.operationId), 2);
    expect(await wholeDatabase(t, ALL_TABLES)).toEqual(after);
  });

  it("gives one confirmation whatever the page size, and goes on from a checkpoint", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const target = hideRun(await importRun(t, several(7)));
    const whole = await previewOf(t, target);
    expect(whole).toMatchObject({ venues: 7, eligible: 7 });
    expect((await previewOf(t, target, 1)).confirmation).toBe(
      whole.confirmation,
    );
    const part = await t.action(placeVisibility.preview, {
      ...target,
      pageSize: 2,
      pages: 2,
    });
    expect(part.confirmation).toBeUndefined();
    expect(part.venues).toBe(4);
    const rest = await t.action(placeVisibility.preview, {
      ...target,
      from: part.next,
    });
    expect(rest).toMatchObject({
      venues: 7,
      confirmation: whole.confirmation,
    });
  });

  it("names ids that are invalid or missing and confirms nothing", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importRun(t, several(1));
    const [place] = await venues(t);
    const gone = await insertPlace(t, "Gone");
    await t.run((ctx) => ctx.db.delete(gone));
    const report = await previewOf(
      t,
      hideVenues(place._id, gone, "not an id", place._id),
    );
    expect(report).toMatchObject({
      venues: 3,
      planned: { eligible: 1, missing: 2 },
    });
    expect(report.protected.map(({ placeId }) => placeId).sort()).toEqual(
      [gone, "not an id"].sort(),
    );
    expect(report.confirmation).toBeUndefined();
  });

  it("refuses a target that is not one import, one operation or chosen venues", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const runId = await importRun(t, several(1));
    const [{ _id }] = await venues(t);
    const refused = (target: Parameters<typeof previewOf>[1], text: string) =>
      expect(previewOf(t, target)).rejects.toThrow(text);
    await refused({ action: "hide" }, "Hide either");
    await refused({ action: "restore" }, "Hide either");
    await refused({ action: "hide", runId, placeIds: [_id] }, "Hide either");
    await refused(hideVenues(), "from 1 to 100");
    await refused(
      hideVenues(...Array.from({ length: 101 }, (_, i) => `id${i}`)),
      "from 1 to 100",
    );
    const { operationId } = await run(t, hideVenues(_id));
    const restored = await run(t, restoreOf(operationId));
    await refused(
      restoreOf(restored.operationId),
      "Only an operation that hid",
    );
    await refused({ ...restoreOf(operationId), runId }, "Hide either");
  });
});

describe("hiding one venue", () => {
  it("lets search fold the older pair again that the hidden copy had split", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const search = await searcher(t);
    const runId = await importRun(t, several(1));
    const [{ name, city, lat, lng }] = await venues(t);
    const twin = { city, lat, lng };
    await insertPlace(t, name, { ...twin, appleId: "apple" });
    await insertPlace(t, name, {
      ...twin,
      overtureId: "older",
      source: "overture",
      status: "catalog",
    });
    expect(await search(name)).toEqual([name, name, name]);
    const { operationId } = await run(t, hideRun(runId));
    expect(await search(name)).toEqual([name]);
    await run(t, restoreOf(operationId));
    expect(await search(name)).toEqual([name, name, name]);
  });

  it("removes it from search and restores it, and touches nothing else", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const search = await searcher(t);
    const save = await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {});
      return await insertSave(ctx, {
        userId,
        type: "link",
        status: "ready",
        tags: [],
        places: ["Venue 0"],
        searchText: "venue 0",
      });
    });
    await importRun(t, several(2));
    const before = await catalogOf(t);
    const { _id } = await venueNamed(t, "Venue 0");
    const others = ["items", "savePlaces", "users"] as TableNames[];
    const saves = await wholeDatabase(t, others);
    expect(await search("Venue")).toEqual(["Venue 0", "Venue 1"]);

    const hidden = await run(t, hideVenues(_id));
    expect(hidden).toMatchObject({
      state: "completed",
      eligible: 1,
      changed: 1,
      skipped: 0,
    });
    expect(await search("Venue")).toEqual(["Venue 1"]);
    const after = await catalogOf(t);
    expect({ ...after, places: [] }).toEqual({ ...before, places: [] });
    expect((await venues(t)).map(withoutVisibility)).toEqual(
      (before.places as Doc<"places">[]).map(withoutVisibility),
    );
    expect(await t.run((ctx) => ctx.db.get(_id))).toMatchObject({
      status: "hidden",
      hiddenBy: hidden.operationId,
    });
    await expectAuditsClean(t);

    const restored = await run(t, restoreOf(hidden.operationId));
    expect(restored).toMatchObject({ state: "completed", changed: 1 });
    expect(await catalogOf(t)).toEqual(before);
    expect(await search("Venue")).toEqual(["Venue 0", "Venue 1"]);
    expect(await wholeDatabase(t, others)).toEqual(saves);
    expect(await t.run((ctx) => ctx.db.get(save))).not.toBeNull();
    await expectAuditsClean(t);
  });

  it("stays out of search and Discover when places are indexed again", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 22) });
    const t = newConvexTest();
    await seedLisbon(t);
    const search = await searcher(t);
    const { t: user } = await signedInUser(t);
    await importRun(t, several(1));
    const [{ _id }] = await venues(t);
    const { operationId } = await run(t, hideVenues(_id));
    const reindex = async () => {
      await t.mutation(internal.places.reindexPage, { cursor: null });
      await t.mutation(internal.places.backfillSearchName, { cursor: null });
      await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    };
    const onMap = async () =>
      (
        await user.query(api.places.inArea, {
          box: { west: -10, south: 38, east: -9, north: 39 },
        })
      ).places;
    await reindex();
    expect(await search("Venue")).toEqual([]);
    expect(await onMap()).toEqual([]);
    await run(t, restoreOf(operationId));
    await reindex();
    expect(await search("Venue")).toEqual(["Venue 0"]);
    expect(await onMap()).toEqual([]);
  });

  it("can take a venue that a later release of the same provider changed", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const runId = await importRun(t, [named("a", "First Name")], {
      release: RELEASES.middle,
    });
    await importRun(t, [named("a", "Second Name")]);
    const { _id } = await venueNamed(t, "Second Name");
    expect(await previewOf(t, hideRun(runId))).toMatchObject({
      eligible: 0,
      protected: [{ placeId: _id, reason: "changed_since_import" }],
    });
    expect(await run(t, hideVenues(_id))).toMatchObject({ changed: 1 });
  });
});

describe.each([
  { written: "later", offset: 1000 },
  { written: "in the same millisecond", offset: 0 },
  { written: "by a write that overlapped its start", offset: -1000 },
])(
  "a venue changed $written, after its operation was checked",
  ({ offset }) => {
    const setup = async () => {
      const t = newConvexTest();
      await seedLisbon(t);
      await importRun(t, several(2), { release: RELEASES.middle });
      return { t, ids: (await venues(t)).map(({ _id }) => _id) };
    };
    const checkedStart = async (
      t: TestBackend,
      target: Target,
      pageSize?: number,
    ) => {
      const { operationId } = await startOf(
        t,
        target,
        await confirmed(t, target),
      );
      while ((await advance(t, operationId, pageSize)).state === "checking");
      vi.setSystemTime(Date.now() + offset);
      return operationId;
    };

    it("is not hidden, although it was chosen", async () => {
      const { t, ids } = await setup();
      const operationId = await checkedStart(t, hideVenues(...ids));
      await importRun(t, [named("venue-0", "Better Name")]);
      expect(await finishOperation(t, operationId)).toMatchObject({
        state: "completed",
        eligible: 2,
        changed: 1,
        results: { hidden: 1, changed_since_preview: 1 },
      });
      expect(await changesOf(t)).toContainEqual(
        expect.objectContaining({
          operationId,
          placeId: ids[0],
          outcome: "changed_since_preview",
        }),
      );
      expect(await statuses(t)).toEqual({
        "Better Name": "catalog",
        "Venue 1": "hidden",
      });
      await expectAuditsClean(t);
    });

    it("is not restored either, until it is previewed again", async () => {
      const { t, ids } = await setup();
      const { operationId: hide } = await run(t, hideVenues(...ids));
      const operationId = await checkedStart(t, restoreOf(hide));
      await editorNames(t, ids[0], "Better Name");
      expect(await finishOperation(t, operationId)).toMatchObject({
        results: { restored: 1, changed_since_preview: 1 },
      });
      expect(await changesOf(t)).toContainEqual(
        expect.objectContaining({
          operationId,
          placeId: ids[0],
          outcome: "changed_since_preview",
        }),
      );
      expect(await run(t, restoreOf(hide))).toMatchObject({ changed: 1 });
      expect(new Set(Object.values(await statuses(t)))).toEqual(
        new Set(["catalog"]),
      );
      await expectAuditsClean(t);
    });

    it("is not hidden when an earlier change was already checked", async () => {
      const { t, ids } = await setup();
      await importRun(t, [named("venue-0", "Better Name")]);
      const operationId = await checkedStart(t, hideVenues(...ids));
      await importRun(t, [named("venue-0", "Best Name")], {
        release: RELEASES.newer,
      });
      expect(await finishOperation(t, operationId)).toMatchObject({
        results: { hidden: 1, changed_since_preview: 1 },
      });
      expect(await statuses(t)).toEqual({
        "Best Name": "catalog",
        "Venue 1": "hidden",
      });
      await expectAuditsClean(t);
    });

    it("is not restored on a later page of a restore", async () => {
      const { t, ids } = await setup();
      const { operationId: hide } = await run(t, hideVenues(...ids));
      await editorNames(t, ids[0], "Better Name");
      const operationId = await checkedStart(t, restoreOf(hide), 1);
      expect(await advance(t, operationId, 1)).toMatchObject({
        state: "running",
        results: { restored: 1 },
      });
      await editorNames(t, ids[1], "Other Name");
      expect(await finishOperation(t, operationId)).toMatchObject({
        results: { restored: 1, changed_since_preview: 1 },
      });
      expect(await statuses(t)).toEqual({
        "Better Name": "catalog",
        "Other Name": "hidden",
      });
      await expectAuditsClean(t);
    });

    it("is not restored when the check had more pages to read", async () => {
      const { t, ids } = await setup();
      const { operationId: hide } = await run(t, hideVenues(...ids));
      const target = restoreOf(hide);
      const { operationId } = await startOf(
        t,
        target,
        await confirmed(t, target),
      );
      expect(await advance(t, operationId, 1)).toMatchObject({
        state: "checking",
      });
      vi.setSystemTime(Date.now() + offset);
      await editorNames(t, ids[0], "Better Name");
      expect(await finishOperation(t, operationId)).toMatchObject({
        results: { restored: 1, changed_since_preview: 1 },
      });
      await expectAuditsClean(t);
    });

    it("makes a preview stale when it was not started yet", async () => {
      const { t, ids } = await setup();
      await importRun(t, [named("venue-0", "Better Name")]);
      const confirmation = await confirmed(t, hideVenues(...ids));
      vi.setSystemTime(Date.now() + offset);
      await importRun(t, [named("venue-0", "Best Name")], {
        release: RELEASES.newer,
      });
      const { operationId } = await startOf(
        t,
        hideVenues(...ids),
        confirmation,
      );
      expect(await finishOperation(t, operationId)).toMatchObject({
        state: "stale",
        changed: 0,
      });
    });
  },
);

describe("a protected venue", () => {
  const setup = async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const runId = await importRun(t, several(1));
    const [place] = await venues(t);
    return { t, runId, id: place._id };
  };
  const attachRef = (
    t: TestBackend,
    placeId: Id<"places">,
    provider: "apple" | "google" | "foursquare",
    fields: { matchedBy?: "editor"; newestRelease?: number } = {},
  ) =>
    t.run((ctx) =>
      ctx.db.insert("placeProviderRefs", {
        placeId,
        provider,
        ref: `${provider}-1`,
        state: "active",
        matchedBy: "import",
        matchedAt: 1,
        ...fields,
      }),
    );

  it("is live", async () => {
    const { t, id } = await setup();
    await patchPlace(t, id, { status: "live" });
    expect(await reasonFor(t, id)).toBe("live");
  });

  it("was promoted to Discover through its Apple id", async () => {
    const { t, runId, id } = await setup();
    await t.run((ctx) =>
      setProviderRef(ctx, {
        placeId: id,
        provider: "apple",
        ref: "apple-1",
        mode: "attach",
        matchedBy: "import",
      }),
    );
    expect(await reasonFor(t, id)).toBe("apple_backed");
    await t.mutation(internal.places.store, {
      city: "Lisbon",
      places: [{ name: "Venue 0", lat: 38.72, lng: -9.14, appleId: "apple-1" }],
    });
    expect(await previewOf(t, hideRun(runId))).toMatchObject({
      eligible: 0,
      planned: { live: 1 },
    });
  });

  it("holds an Apple reference without the mirror", async () => {
    const { t, id } = await setup();
    await attachRef(t, id, "apple");
    expect(await reasonFor(t, id)).toBe("apple_backed");
  });

  it("was hidden before for another reason", async () => {
    const { t, id } = await setup();
    await patchPlace(t, id, { status: "hidden" });
    expect(await reasonFor(t, id)).toBe("hidden_elsewhere");
  });

  it("was merged, or stands for a merged venue", async () => {
    const { t, id } = await setup();
    const loser = await insertPlace(t, "Loser", {
      status: "hidden",
      mergedInto: id,
    });
    expect(await reasonFor(t, loser)).toBe("merged");
    expect(await reasonFor(t, id)).toBe("redirect_target");
  });

  it("has no import run on record", async () => {
    const { t } = await setup();
    await t.mutation(internal.places.storeCatalog, {
      release: RELEASES.newer,
      places: [{ ...catalog("legacy"), lat: 38.75 }],
    });
    const { _id } = await venueNamed(t, "legacy");
    expect(await reasonFor(t, _id)).toBe("unknown_origin");
    const curated = await insertPlace(t, "Curated", { appleId: "a" });
    expect(await reasonFor(t, curated)).toBe("live");
  });

  it("was picked, verified or given a source by an editor", async () => {
    for (const fields of [
      { pickedAt: 1 },
      { verification: "editor" as const },
      { sources: [{ url: "https://example.com" }] },
    ]) {
      const { t, id } = await setup();
      await patchPlace(t, id, fields);
      expect(await reasonFor(t, id)).toBe("editorial");
    }
  });

  it("has a fact an editor locked, even one that changed no value", async () => {
    const { t, runId, id } = await setup();
    await editorNames(t, id, "Venue 0");
    expect((await t.run((ctx) => ctx.db.get(id)))?.updatedAt).toBeUndefined();
    expect(await reasonFor(t, id)).toBe("editorial");
    expect(await previewOf(t, hideRun(runId))).toMatchObject({
      planned: { editorial: 1 },
    });
  });

  it("has a reference an editor matched", async () => {
    const { t, id } = await setup();
    await attachRef(t, id, "foursquare", { matchedBy: "editor" });
    expect(await reasonFor(t, id)).toBe("editorial");
  });

  it("was confirmed by an import of another provider", async () => {
    const { t, id } = await setup();
    await importAll(t, [cafe("f1", { name: "Venue 0" })], {
      provider: "foursquare",
    });
    expect(await activeRefs(t, id)).toHaveLength(2);
    expect(await reasonFor(t, id)).toBe("other_source");
  });

  it("holds a fact or an id of another source", async () => {
    const official = await setup();
    await official.t.mutation(internal.placeProvenance.propose, {
      placeId: official.id,
      source: "official",
      observedAt: Date.now(),
      groups: [{ field: "contact", website: "https://example.com" }],
    });
    expect(await reasonFor(official.t, official.id)).toBe("other_source");
    const google = await setup();
    await attachRef(google.t, google.id, "google");
    expect(await reasonFor(google.t, google.id)).toBe("other_source");
  });

  it("is not made by the Foursquare id its own record named", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importRun(t, [cafe("o1", { foursquareRef: "f".repeat(24) })]);
    const [{ _id }] = await venues(t);
    expect(await activeRefs(t, _id)).toHaveLength(2);
    expect(await previewOf(t, hideVenues(_id))).toMatchObject({ eligible: 1 });
  });
});

describe("hiding what an import created", () => {
  it("changes every venue once across batches, without skipping one", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const search = await searcher(t);
    const runId = await importRun(t, several(11));
    await importRun(t, several(3, "Other"), { release: "2026-12-16.1" });
    const target = hideRun(runId);
    const started = await startOf(t, target, await confirmed(t, target));
    const done = await finishOperation(t, started.operationId, 2);
    expect(done).toMatchObject({ state: "completed", changed: 11, skipped: 0 });
    const changes = await changesOf(t);
    expect(changes).toHaveLength(11);
    expect(new Set(changes.map(({ placeId }) => placeId)).size).toBe(11);
    expect(await search("Venue")).toEqual([]);
    expect(await search("Other")).toHaveLength(3);
    await run(t, restoreOf(started.operationId), 3);
    expect(await search("Venue")).toHaveLength(11);
    await expectAuditsClean(t);
  });

  it("keeps two runs of one release apart", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const first = await importRun(t, several(2, "First"));
    const second = await importRun(t, [
      ...several(2, "First"),
      ...several(2, "Second"),
    ]);
    expect(await run(t, hideRun(second))).toMatchObject({ changed: 2 });
    expect(await statuses(t)).toEqual({
      "First 0": "catalog",
      "First 1": "catalog",
      "Second 0": "hidden",
      "Second 1": "hidden",
    });
    expect(await run(t, hideRun(first))).toMatchObject({ changed: 2 });
  });

  it("leaves alone what a later import updated, and still owns what it only confirmed", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const first = await importRun(t, several(2), { release: RELEASES.middle });
    const second = await importRun(t, [
      named("venue-0", "Venue 0"),
      named("venue-1", "Venue 1", { operatingStatus: "open" }),
    ]);
    expect(await previewOf(t, hideRun(second))).toMatchObject({ venues: 0 });
    expect(await run(t, hideRun(first))).toMatchObject({
      changed: 1,
      results: { hidden: 1, changed_since_import: 1 },
    });
    expect(await statuses(t)).toEqual({
      "Venue 0": "hidden",
      "Venue 1": "catalog",
    });
  });

  it("works on a cancelled import, and refuses one that is open", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const dataset = await datasetOf(several(4), { size: 2 });
    const { runId } = await startImport(t, dataset);
    await sendBatch(t, runId, dataset, 0);
    const refused = async (state: string) => {
      await expect(previewOf(t, hideRun(runId))).rejects.toThrow(`is ${state}`);
      await expect(startOf(t, hideRun(runId), "0".repeat(64))).rejects.toThrow(
        `is ${state}`,
      );
    };
    await refused("running");
    await t.mutation(placeImports.pause, { runId });
    await refused("paused");
    await t.mutation(placeImports.resume, {
      runId,
      checksum: dataset.checksum,
    });
    await t.mutation(placeImports.fail, { runId, batch: 1, record: 0 });
    await refused("failed");
    await t.run((ctx) => ctx.db.patch(runId, { state: "finalizing" }));
    await refused("finalizing");
    await t.run((ctx) => ctx.db.patch(runId, { state: "failed" }));
    await t.mutation(placeImports.cancel, { runId });
    const [before] = await t.query(placeImports.status, { runId });
    expect(await run(t, hideRun(runId))).toMatchObject({ changed: 2 });
    await expect(
      t.mutation(placeImports.resume, { runId, checksum: dataset.checksum }),
    ).rejects.toThrow("Cannot resume");
    expect(await t.query(placeImports.status, { runId })).toEqual([before]);
  });

  it("hides a chosen venue while its import is still open", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const dataset = await datasetOf(several(4), { size: 2 });
    const { runId } = await startImport(t, dataset);
    await sendBatch(t, runId, dataset, 0);
    const { _id } = await venueNamed(t, "Venue 0");
    await run(t, hideVenues(_id));
    await finishImport(t, runId, dataset);
    expect(await venues(t)).toHaveLength(4);
    expect((await statuses(t))["Venue 0"]).toBe("hidden");
  });
});

describe("an operation", () => {
  const setup = async (count = 5) => {
    const t = newConvexTest();
    await seedLisbon(t);
    const target = hideRun(await importRun(t, several(count)));
    return { t, target, confirmation: await confirmed(t, target) };
  };

  it("is started once however often it is confirmed", async () => {
    const { t, target, confirmation } = await setup();
    const [a, b] = await Promise.all([
      startOf(t, target, confirmation),
      startOf(t, target, confirmation),
    ]);
    expect(b.operationId).toBe(a.operationId);
    const done = await finishOperation(t, a.operationId);
    expect(await startOf(t, target, confirmation)).toEqual(done);
    expect(await advance(t, a.operationId)).toEqual(done);
    expect(await changesOf(t)).toHaveLength(5);
  });

  it("changes nothing before its whole target is checked", async () => {
    const { t, target, confirmation } = await setup();
    const { operationId } = await startOf(t, target, confirmation);
    for (let page = 0; page < 2; page++)
      expect(await advance(t, operationId, 2)).toMatchObject({
        state: "checking",
        changed: 0,
      });
    expect(new Set(Object.values(await statuses(t)))).toEqual(
      new Set(["catalog"]),
    );
  });

  it("goes on from where it stopped, also with two operators", async () => {
    const { t, target, confirmation } = await setup();
    const { operationId } = await startOf(t, target, confirmation);
    while ((await advance(t, operationId, 2)).state === "checking");
    await advance(t, operationId, 2);
    expect(Object.values(await statuses(t)).sort()).toEqual([
      "catalog",
      "catalog",
      "catalog",
      "hidden",
      "hidden",
    ]);
    const [again] = await t.query(placeVisibility.status, { operationId });
    expect(again).toMatchObject({ state: "running", changed: 2 });
    await expectAuditsClean(t);
    await Promise.all([
      finishOperation(t, operationId, 1),
      finishOperation(t, operationId, 2),
    ]);
    expect(await changesOf(t)).toHaveLength(5);
    await expectAuditsClean(t);
  });

  it("can be cancelled halfway, and what it hid restored", async () => {
    const { t, target, confirmation } = await setup();
    const { operationId } = await startOf(t, target, confirmation);
    while ((await advance(t, operationId, 2)).state === "checking");
    await advance(t, operationId, 2);
    await expect(previewOf(t, restoreOf(operationId))).rejects.toThrow(
      "still running",
    );
    const cancelled = await cancelOperation(t, operationId);
    expect(cancelled).toMatchObject({ state: "cancelled", changed: 2 });
    expect(await advance(t, operationId)).toEqual(cancelled);
    expect(await cancelOperation(t, operationId)).toEqual(cancelled);
    await expectAuditsClean(t);
    expect(await run(t, restoreOf(operationId))).toMatchObject({ changed: 2 });
    expect(new Set(Object.values(await statuses(t)))).toEqual(
      new Set(["catalog"]),
    );
  });

  it("keeps every other operation out while it is open", async () => {
    const { t, target, confirmation } = await setup();
    const { operationId } = await startOf(t, target, confirmation);
    const [{ _id }] = await venues(t);
    const other = hideVenues(_id);
    await expect(previewOf(t, other)).rejects.toThrow("still checking");
    await expect(startOf(t, other, "0".repeat(64))).rejects.toThrow(
      "still checking",
    );
    await finishOperation(t, operationId);
    await expect(cancelOperation(t, operationId)).rejects.toThrow(
      "Cannot cancel an operation that is completed",
    );
  });

  it("refuses a confirmation or a reason it cannot use", async () => {
    const { t, target, confirmation } = await setup();
    await expect(startOf(t, target, "yes")).rejects.toThrow("confirmation");
    await expect(startOf(t, target, confirmation, " ")).rejects.toThrow(
      "reason",
    );
    await expect(
      startOf(t, target, confirmation, "x".repeat(201)),
    ).rejects.toThrow("reason");
    expect(await t.query(placeVisibility.status, {})).toEqual([]);
  });

  const drift: [string, (t: TestBackend) => Promise<void>][] = [
    [
      "a venue became protected",
      async (t) => {
        const { _id } = await venueNamed(t, "Venue 3");
        await patchPlace(t, _id, { status: "live" });
      },
    ],
    [
      "a fact changed",
      async (t) => {
        await importAll(t, [
          named("venue-3", "Venue 3", { operatingStatus: "open" }),
        ]);
      },
    ],
    [
      "another operation ran",
      async (t) => {
        const { operationId } = await run(
          t,
          hideVenues((await venueNamed(t, "Venue 3"))._id),
        );
        await run(t, restoreOf(operationId));
      },
    ],
  ];
  it.each(drift)(
    "hides nothing when after the preview %s",
    async (_, change) => {
      const { t, target, confirmation } = await setup();
      await change(t);
      const before = await venues(t);
      const { operationId } = await startOf(t, target, confirmation);
      expect(await finishOperation(t, operationId, 2)).toMatchObject({
        state: "stale",
        changed: 0,
        results: {},
      });
      expect(await venues(t)).toEqual(before);
      await expectAuditsClean(t);
      expect((await previewOf(t, target)).confirmation).not.toBe(confirmation);
    },
  );

  it("does not accept the confirmation of another target", async () => {
    const { t, confirmation } = await setup();
    const [{ _id }] = await venues(t);
    const { operationId } = await startOf(t, hideVenues(_id), confirmation);
    expect(await finishOperation(t, operationId)).toMatchObject({
      state: "stale",
    });
  });

  it("refuses a used confirmation for another target, open or finished", async () => {
    const { t, target, confirmation } = await setup();
    const [{ _id }] = await venues(t);
    const { operationId } = await startOf(t, target, confirmation);
    const others = [hideVenues(_id), restoreOf(operationId)];
    for (const other of others)
      await expect(startOf(t, other, confirmation)).rejects.toThrow(
        "another target",
      );
    await finishOperation(t, operationId);
    const hidden = await venues(t);
    for (const other of others)
      await expect(startOf(t, other, confirmation)).rejects.toThrow(
        "another target",
      );
    expect(await venues(t)).toEqual(hidden);
  });

  it("refuses a used confirmation once another operation ran", async () => {
    const { t, target, confirmation } = await setup();
    const { operationId } = await startOf(t, target, confirmation);
    await finishOperation(t, operationId);
    await run(t, restoreOf(operationId));
    await expect(startOf(t, target, confirmation)).rejects.toThrow(
      "Preview again",
    );
    expect(new Set(Object.values(await statuses(t)))).toEqual(
      new Set(["catalog"]),
    );
  });

  it("checks each venue again when it changes it", async () => {
    const { t, target, confirmation } = await setup();
    const { operationId } = await startOf(t, target, confirmation);
    while ((await advance(t, operationId)).state === "checking");
    const { _id } = await venueNamed(t, "Venue 3");
    await editorNames(t, _id, "Venue Three");
    const done = await finishOperation(t, operationId);
    expect(done).toMatchObject({
      state: "completed",
      eligible: 5,
      changed: 4,
      skipped: 1,
      results: { hidden: 4, editorial: 1 },
    });
    const { changes } = await t.query(placeVisibility.results, {
      operationId,
      outcome: "editorial",
      cursor: null,
    });
    expect(changes).toMatchObject([{ placeId: _id, outcome: "editorial" }]);
  });
});

describe("restoring", () => {
  it("brings back only what its own operation hid", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const runId = await importRun(t, several(4));
    const one = await venueNamed(t, "Venue 0");
    const two = await venueNamed(t, "Venue 1");
    const single = await run(t, hideVenues(one._id));
    const bulk = await run(t, hideRun(runId));
    expect(bulk.results).toEqual({ hidden: 3, hidden_by_operation: 1 });
    const wrong = await previewOf(t, restoreOf(bulk.operationId, one._id));
    expect(wrong).toMatchObject({
      eligible: 0,
      protected: [{ placeId: one._id, reason: "hidden_by_operation" }],
    });
    expect(wrong.confirmation).toBeUndefined();
    const chosen = restoreOf(bulk.operationId, one._id, two._id);
    expect(await run(t, chosen)).toMatchObject({
      changed: 1,
      results: { restored: 1, hidden_by_operation: 1 },
    });
    expect(await run(t, restoreOf(bulk.operationId))).toMatchObject({
      changed: 2,
      results: { restored: 2, not_hidden: 1 },
    });
    expect(await statuses(t)).toEqual({
      "Venue 0": "hidden",
      "Venue 1": "catalog",
      "Venue 2": "catalog",
      "Venue 3": "catalog",
    });
    const [stored] = await t.query(placeVisibility.status, {
      operationId: bulk.operationId,
    });
    expect(stored).toMatchObject({ changed: 3, restored: 3 });
    expect((await previewOf(t, restoreOf(bulk.operationId))).eligible).toBe(0);
    await run(t, restoreOf(single.operationId));
    await expectAuditsClean(t);
  });

  it("never touches a venue that was merged, published or hidden otherwise since", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const runId = await importRun(t, several(4));
    const { operationId } = await run(t, hideRun(runId));
    const [a, b, c] = await venues(t);
    await patchPlace(t, a._id, { mergedInto: b._id, hiddenBy: undefined });
    await patchPlace(t, b._id, { status: "live", hiddenBy: undefined });
    await patchPlace(t, c._id, { hiddenBy: undefined });
    const before = (await venues(t)).slice(0, 3);
    expect(await run(t, restoreOf(operationId))).toMatchObject({
      results: { merged: 1, not_hidden: 1, hidden_elsewhere: 1, restored: 1 },
    });
    expect((await venues(t)).slice(0, 3)).toEqual(before);
  });

  it("keeps what changed while the venue was hidden", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const { operationId } = await run(
      t,
      hideRun(await importRun(t, several(1))),
    );
    const [{ _id }] = await venues(t);
    await editorNames(t, _id, "Better Name");
    await run(t, restoreOf(operationId));
    expect(await t.run((ctx) => ctx.db.get(_id))).toMatchObject({
      name: "Better Name",
      status: "catalog",
    });
    expect(await reasonFor(t, _id)).toBe("editorial");
  });

  it("goes stale when the venue changed after the preview", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const { operationId } = await run(
      t,
      hideRun(await importRun(t, several(2))),
    );
    const target = restoreOf(operationId);
    const confirmation = await confirmed(t, target);
    const [{ _id }] = await venues(t);
    await patchPlace(t, _id, { hiddenBy: undefined });
    const restore = await startOf(t, target, confirmation);
    expect(await finishOperation(t, restore.operationId)).toMatchObject({
      state: "stale",
    });
    expect(new Set(Object.values(await statuses(t)))).toEqual(
      new Set(["hidden"]),
    );
  });

  it("is safe over repeated cycles, and an old operation restores nothing", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const runId = await importRun(t, several(3));
    const before = await venues(t);
    const hides = [];
    for (let cycle = 0; cycle < 3; cycle++) {
      const { operationId } = await run(t, hideRun(runId), 2);
      hides.push(operationId);
      if (cycle < 2) await run(t, restoreOf(operationId), 2);
    }
    for (const old of hides.slice(0, 2))
      expect(await previewOf(t, restoreOf(old))).toMatchObject({
        planned: { hidden_by_operation: 3 },
      });
    await expectAuditsClean(t);
    await run(t, restoreOf(hides[2]));
    expect(await venues(t)).toEqual(before);
    const history = await t.query(placeVisibility.venue, {
      placeId: before[0]._id,
    });
    expect(history).toMatchObject({
      status: "catalog",
      importRunId: runId,
      changes: [
        { outcome: "restored" },
        { outcome: "hidden", operationId: hides[2], reason: "Wrong venues" },
        { outcome: "restored" },
        { outcome: "hidden", operationId: hides[1] },
        { outcome: "restored" },
        { outcome: "hidden", operationId: hides[0] },
      ],
    });
    await expectAuditsClean(t);
  });
});

describe("a hidden venue in a later import", () => {
  it.each([
    ["the same release", RELEASES.middle],
    ["a newer release", RELEASES.newer],
  ])("stays hidden and is not created again by %s", async (_, release) => {
    const t = newConvexTest();
    await seedLisbon(t);
    const search = await searcher(t);
    const runId = await importRun(t, several(2), { release: RELEASES.middle });
    const { operationId } = await run(t, hideRun(runId));
    const hidden = await venues(t);
    const changed = [
      named("venue-0", "Venue 0", { operatingStatus: "open" }),
      named("another-id", "Venue 1"),
    ];
    const dataset = await datasetOf(changed, { release });
    const planned = await previewDataset(t, dataset);
    const { runId: later } = await startImport(t, dataset);
    const report = await finishImport(t, later, dataset);
    expect(report.counts).toEqual(
      Object.fromEntries(
        Object.keys(report.counts).map((key) => [key, planned[key]]),
      ),
    );
    expect(report.counts.venues).toMatchObject({
      created: 0,
      existing: 1,
      conflict: 1,
    });
    expect(await venues(t)).toEqual(hidden);
    expect(await search("Venue")).toEqual([]);
    expect(await activeRefs(t, hidden[0]._id)).toEqual(["overture venue-0"]);
    await run(t, restoreOf(operationId));
    expect(await search("Venue")).toEqual(["Venue 0", "Venue 1"]);
    const again = await importRun(t, changed, { release });
    expect((await venueNamed(t, "Venue 0")).operatingStatus).toBe("open");
    expect(await previewOf(t, hideRun(again))).toMatchObject({ venues: 0 });
    await expectAuditsClean(t);
  });

  it("is not taken for a curated place by the other writers", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await run(t, hideRun(await importRun(t, [cafe("o1")])));
    const [{ _id }] = await venues(t);
    await expect(
      t.mutation(internal.places.curate, { id: _id, kind: "food" }),
    ).rejects.toThrow("Only Discover places");
    await t.mutation(internal.places.storeCatalog, {
      release: RELEASES.newer,
      places: [catalog("o1", "apple-1", "Cafe")],
    });
    await t.mutation(internal.places.store, {
      city: "Lisbon",
      places: [{ name: "Cafe", lat: 38.72, lng: -9.14, appleId: "apple-1" }],
    });
    expect(await venues(t)).toMatchObject([
      { _id, status: "hidden", appleId: "apple-1" },
    ]);
    await t.mutation(internal.places.storeCatalog, {
      release: RELEASES.newer,
      places: [{ ...catalog("o2", undefined, "Kiosk"), lat: 38.75 }],
    });
    await expect(
      t.mutation(internal.places.storeCatalog, {
        release: RELEASES.newer,
        places: [{ ...catalog("o2", "apple-1", "Kiosk"), lat: 38.75 }],
      }),
    ).resolves.toMatchObject({ conflicts: 1 });
    expect((await venueNamed(t, "Kiosk")).status).toBe("catalog");
    await expectAuditsClean(t);
  });

  it("is not merged into a curated place while it is hidden", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await run(t, hideRun(await importRun(t, [cafe("o1")])));
    await t.mutation(internal.places.store, {
      city: "Lisbon",
      places: [{ name: "Cafe", lat: 38.72, lng: -9.14, appleId: "apple-1" }],
    });
    const before = await venues(t);
    await expect(
      t.mutation(internal.places.storeCatalog, {
        release: RELEASES.newer,
        places: [catalog("o1", "apple-1", "Cafe")],
      }),
    ).resolves.toMatchObject({ conflicts: 1 });
    expect(await venues(t)).toEqual(before);
  });
});

it("rolls back a Lisbon import around four live venues", async () => {
  const t = newConvexTest();
  await seedLisbon(t);
  const search = await searcher(t);
  const live = [
    "Hotel Mundial",
    "Quiosque das Portas do Sol",
    "Memmo Alfama",
    "Verride Palácio Santa Catarina",
  ];
  await t.mutation(internal.places.store, {
    city: "Lisboa",
    places: live.map((name, i) => ({
      name,
      lat: 38.71 + i / 1000,
      lng: -9.13,
      appleId: `apple-${i}`,
    })),
  });
  const curated = await venues(t);
  const curatedRefs = await t.run((ctx) =>
    ctx.db.query("placeProviderRefs").collect(),
  );
  const runId = await importRun(t, [
    cafe("memmo", { name: "Memmo Alfama Hotel Lisboa", lat: 38.712 }),
    ...several(8, "Tasca"),
  ]);
  const duplicate = await venueNamed(t, "Memmo Alfama Hotel Lisboa");
  expect(await search("Memmo Alfama")).toHaveLength(2);

  const single = await run(t, hideVenues(duplicate._id));
  expect(await search("Memmo Alfama")).toEqual(["Memmo Alfama"]);
  expect((await venues(t)).slice(0, 4)).toEqual(curated);

  const bulk = await run(t, hideRun(runId), 3);
  expect(bulk.results).toEqual({ hidden: 8, hidden_by_operation: 1 });
  expect(await search("Tasca")).toEqual([]);
  expect((await venues(t)).slice(0, 4)).toEqual(curated);

  await run(t, restoreOf(bulk.operationId), 3);
  expect(await search("Tasca")).toHaveLength(8);
  expect(await search("Memmo Alfama")).toEqual(["Memmo Alfama"]);
  expect(await t.run((ctx) => ctx.db.get(duplicate._id))).toMatchObject({
    status: "hidden",
    hiddenBy: single.operationId,
  });
  expect((await venues(t)).slice(0, 4)).toEqual(curated);
  expect(
    (await t.run((ctx) => ctx.db.query("placeProviderRefs").collect())).slice(
      0,
      4,
    ),
  ).toEqual(curatedRefs);
  await expectAuditsClean(t);
});

describe("the audits", () => {
  const setup = async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const { operationId } = await run(
      t,
      hideRun(await importRun(t, several(2))),
    );
    const [{ _id }] = await venues(t);
    return { t, operationId, id: _id };
  };

  it("find a venue's hide behind any number of skipped attempts", async () => {
    const { t, operationId, id } = await setup();
    await t.run(async (ctx) => {
      const operation = await ctx.db.get(operationId);
      if (operation === null) throw new Error("No operation");
      const { _id, _creationTime, ...fields } = operation;
      for (let i = 0; i < 201; i++) {
        const results = { hidden_by_operation: 1 };
        const later = await ctx.db.insert("placeVisibilityOperations", {
          ...fields,
          confirmation: `later ${i}`,
          planned: results,
          results,
        });
        await ctx.db.insert("placeVisibilityChanges", {
          operationId: later,
          placeId: id,
          outcome: "hidden_by_operation",
        });
      }
    });
    await expectAuditsClean(t);
    await patchPlace(t, id, { status: "catalog", hiddenBy: undefined });
    const { changes } = await t.action(placeVisibility.audit, {});
    expect(changes.lostHides).toBe(1);
  });

  it("find a venue whose mark and status disagree", async () => {
    for (const fields of [
      { status: "catalog" as const },
      { status: "live" as const },
    ]) {
      const { t, id } = await setup();
      await patchPlace(t, id, fields);
      const { readiness } = await t.action(placeImports.audit, {});
      expect(readiness.blocking).toEqual(["venues.brokenHides"]);
    }
  });

  it("find a hide that was undone outside an operation", async () => {
    const { t, id } = await setup();
    await patchPlace(t, id, { status: "catalog", hiddenBy: undefined });
    const { readiness } = await t.action(placeVisibility.audit, {});
    expect(readiness).toMatchObject({
      ready: true,
      investigate: ["changes.lostHides"],
    });
  });

  it("find lost runs, orphans, repeats and wrong counts", async () => {
    const { t, operationId, id } = await setup();
    const run = await t.run(async (ctx) => {
      const place = await ctx.db.get(id);
      if (!place?.importRunId) throw new Error("No run");
      await ctx.db.delete(place.importRunId);
      await ctx.db.insert("placeVisibilityChanges", {
        operationId,
        placeId: id,
        outcome: "hidden",
      });
      const { _id, _creationTime, ...operation } =
        (await ctx.db.get(operationId)) ?? expect.fail("No operation");
      for (const state of ["checking", "running"] as const)
        await ctx.db.insert("placeVisibilityOperations", {
          ...operation,
          state,
        });
      await ctx.db.delete(
        (await ctx.db.query("places").order("desc").first())!._id,
      );
      return place.importRunId;
    });
    expect(run).toBeDefined();
    const imports = await t.action(placeImports.audit, {});
    expect(imports.readiness.blocking).toContain("venues.missingImportRuns");
    const { readiness } = await t.action(placeVisibility.audit, {});
    expect(readiness.blocking.sort()).toEqual([
      "changes.duplicateChanges",
      "changes.orphanChanges",
      "operations.brokenTargets",
      "operations.incompleteOperations",
      "operations.miscountedOperations",
      "operations.secondOpenOperations",
    ]);
  });
});

it.each(["approved", "pick"] as const)(
  "does not hide an extra venue when an editor removes %s after confirmation",
  async (key) => {
    const t = newConvexTest();
    await seedLisbon(t);
    const { runId } = await importAll(t, [
      named("one", "Selected"),
      named("two", "Plain", { lat: 38.73 }),
    ]);
    const { _id: placeId } = await venueNamed(t, "Selected");
    const change = async (on: boolean) => {
      const venue = await t.query(internal.placeEditor.venue, { placeId });
      if (venue === null) throw new Error("Missing venue");
      const result = await t.mutation(internal.placeEditor.savePlanning, {
        placeId,
        revision: venue.revision,
        [key]: on,
        words: on
          ? {
              vibes: ["cozy"],
              occasions: [],
              groups: ["couple"],
              dayparts: ["evening"],
            }
          : undefined,
      });
      expect(result.kind).toBe("saved");
    };
    await change(true);
    const target = hideRun(runId);
    const preview = await previewOf(t, target);
    expect(preview.eligible).toBe(1);
    if (preview.confirmation === undefined)
      throw new Error("Missing confirmation");
    const { operationId } = await startOf(t, target, preview.confirmation);
    expect((await advance(t, operationId)).state).toBe("running");
    await change(false);
    const result = await finishOperation(t, operationId);
    expect(result.changed).toBe(1);
    expect(result.results).toEqual({ hidden: 1, changed_since_preview: 1 });
    expect((await venueNamed(t, "Selected")).status).toBe("catalog");
    expect((await venueNamed(t, "Plain")).status).toBe("hidden");
  },
);
