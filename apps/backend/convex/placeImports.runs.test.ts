import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { cafe, seedLisbon } from "./placeImportPreview.test.helpers";
import {
  AREA,
  catalogOf,
  datasetOf,
  type Dataset,
  expectCatalogSound,
  finishImport,
  importDataset,
  previewDataset,
  named,
  RELEASES,
  reviews,
  sendBatch,
  startImport,
  venues,
} from "./placeImports.test.helpers";
import { insertPlace } from "./placeRefs.test.helpers";
import { newConvexTest, type TestBackend } from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  vi.useRealTimers();
});

const six = () =>
  datasetOf(
    Array.from({ length: 6 }, (_, i) => named(`o${i}`, `Venue ${i}`)),
    { size: 2 },
  );

type Run = Id<"placeImportRuns">;
const { placeImports } = internal;
const pause = (t: TestBackend, runId: Run) =>
  t.mutation(placeImports.pause, { runId });
const cancel = (t: TestBackend, runId: Run) =>
  t.mutation(placeImports.cancel, { runId });
const finish = (t: TestBackend, runId: Run) =>
  t.mutation(placeImports.finish, { runId });
const fail = (t: TestBackend, runId: Run, batch: number) =>
  t.mutation(placeImports.fail, { runId, batch, record: 0 });
const resume = (t: TestBackend, runId: Run, { checksum }: Dataset) =>
  t.mutation(placeImports.resume, { runId, checksum });

const withoutTimes = async (t: TestBackend) => {
  const { places, placeProviderRefs, placeFieldSources } = await catalogOf(t);
  return JSON.parse(
    JSON.stringify(
      { places, placeProviderRefs, placeFieldSources },
      (key, value: unknown) =>
        ["_creationTime", "addedAt", "matchedAt", "updatedAt"].includes(key)
          ? undefined
          : value,
    ),
  ) as unknown;
};

describe("starting an import", () => {
  it("waits until every venue has a search name", async () => {
    const t = newConvexTest();
    const placeId = await insertPlace(t, "Bar", { searchName: undefined });
    const dataset = await six();
    await expect(startImport(t, dataset)).rejects.toThrow("search name");
    await expect(previewDataset(t, dataset)).rejects.toThrow("search name");
    await t.mutation(internal.places.backfillSearchName, { cursor: null });
    expect((await t.run((ctx) => ctx.db.get(placeId)))?.searchName).toBe("bar");
    await startImport(t, dataset);
  });

  it("refuses an empty dataset, a bad area, a bad release and a wrong checksum", async () => {
    const t = newConvexTest();
    const good = await six();
    const refused = async (dataset: Dataset, message: string) =>
      expect(startImport(t, dataset)).rejects.toThrow(message);
    await refused(await datasetOf([]), "at least one record");
    await refused(
      await datasetOf([cafe("a")], {
        coverage: { ...AREA, south: 50, north: 40 },
      }),
      "coverage",
    );
    await refused(
      await datasetOf([cafe("a")], { release: "latest" }),
      "release",
    );
    await refused(
      await datasetOf([cafe("a")], { release: "2027-01-20.0" }),
      "release",
    );
    await refused({ ...good, checksum: "0".repeat(64) }, "checksum");
    await refused(
      { ...good, header: { ...good.header, records: 7 } },
      "checksum",
    );
    expect(await t.query(placeImports.status, {})).toEqual([]);
  });

  it("joins the open import of the same dataset and refuses another one", async () => {
    const t = newConvexTest();
    const dataset = await six();
    const first = await startImport(t, dataset);
    const second = await startImport(t, dataset);
    expect(second.runId).toBe(first.runId);
    const other = await datasetOf([cafe("a")]);
    await expect(startImport(t, other)).rejects.toThrow("still running");
    await pause(t, first.runId);
    await expect(startImport(t, other)).rejects.toThrow("still paused");
    await cancel(t, first.runId);
    expect((await startImport(t, other)).runId).not.toBe(first.runId);
  });
});

describe("importing a batch", () => {
  it("moves the checkpoint and the venues together", async () => {
    const t = newConvexTest();
    const dataset = await six();
    const { runId } = await startImport(t, dataset);
    const run = await sendBatch(t, runId, dataset, 0);
    expect(run).toMatchObject({ nextBatch: 1, nextRecord: 0 });
    expect(run.counts.records.total).toBe(2);
    expect(await venues(t)).toHaveLength(2);
    await expectCatalogSound(t);
  });

  it("ignores a batch it already has, whoever sends it", async () => {
    const t = newConvexTest();
    const dataset = await six();
    const { runId } = await startImport(t, dataset);
    const runs = await Promise.all([
      sendBatch(t, runId, dataset, 0),
      sendBatch(t, runId, dataset, 0),
    ]);
    expect(runs.map(({ nextBatch }) => nextBatch)).toEqual([1, 1]);
    const before = await catalogOf(t);
    const late = await sendBatch(t, runId, dataset, 0);
    expect(late).toMatchObject({
      nextBatch: 1,
      counts: { records: { total: 2 } },
    });
    expect(await catalogOf(t)).toEqual(before);
  });

  it("refuses a batch out of order, altered, swapped, resized or outside the area", async () => {
    const t = newConvexTest();
    const dataset = await six();
    const { runId } = await startImport(t, dataset);
    const send = (
      batch: number,
      places = dataset.batches[batch],
      next = batch,
    ) =>
      t.mutation(placeImports.importBatch, {
        runId,
        batch,
        places,
        rest: dataset.chain[next + 1],
      });
    await expect(send(1)).rejects.toThrow("out of order");
    await expect(send(0, dataset.batches[1])).rejects.toThrow("does not match");
    await expect(send(0, dataset.batches[0], 1)).rejects.toThrow(
      "does not match",
    );
    const [first, second] = dataset.batches[0];
    await expect(
      send(0, [{ ...first, name: "Changed" }, second]),
    ).rejects.toThrow("does not match");
    await expect(send(0, [])).rejects.toThrow("size");
    await expect(
      send(
        0,
        Array.from({ length: 101 }, () => first),
      ),
    ).rejects.toThrow("size");
    expect(await venues(t)).toEqual([]);
    await cancel(t, runId);
    const outside = await datasetOf([cafe("a", { lng: 5 })]);
    const run = await startImport(t, outside);
    await expect(sendBatch(t, run.runId, outside, 0)).rejects.toThrow(
      "outside the coverage",
    );
  });

  it("writes nothing when one record of the batch fails", async () => {
    const t = newConvexTest();
    await insertPlace(t, "Many", { overtureId: "b", status: "catalog" });
    const [{ _id: placeId }] = await venues(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 51; i++)
        await ctx.db.insert("placeProviderRefs", {
          placeId,
          provider: "overture",
          ref: `old ${i}`,
          state: "retired",
          matchedBy: "import",
          matchedAt: 1,
        });
    });
    const before = await catalogOf(t);
    const dataset = await datasetOf([named("a", "First"), cafe("b")]);
    const { runId } = await startImport(t, dataset);
    await expect(sendBatch(t, runId, dataset, 0)).rejects.toThrow("Too many");
    expect(await catalogOf(t)).toEqual(before);
    expect(await t.query(placeImports.status, { runId })).toMatchObject([
      { state: "running", nextBatch: 0, nextRecord: 0 },
    ]);
  });

  it("splits a batch that is too large for one transaction and loses nothing", async () => {
    const t = newConvexTest({ transactionLimits: true });
    const dataset = await datasetOf(
      Array.from({ length: 100 }, (_, i) =>
        named(`o${i}`, `Venue ${i}`, {
          foursquareRef: String(i).padStart(24, "a"),
          address: `Rua ${i}`,
          operatingStatus: "open",
        }),
      ),
    );
    const { runId } = await startImport(t, dataset);
    const partial = await sendBatch(t, runId, dataset, 0);
    expect(partial.nextBatch).toBe(0);
    expect(partial.nextRecord).toBeGreaterThan(25);
    expect(await fail(t, runId, 0)).toMatchObject({ state: "running" });
    const run = await finishImport(t, runId, dataset);
    expect(run).toMatchObject({
      state: "completed",
      counts: { records: { total: 100 }, venues: { created: 100 } },
    });
    const again = await importDataset(t, dataset);
    expect(again.counts.venues.existing).toBe(100);
    await expectCatalogSound(t);
  }, 30_000);
});

describe("pausing, resuming and cancelling", () => {
  it("stops at once and ends like an import that never stopped", async () => {
    const plain = newConvexTest();
    const stopped = newConvexTest();
    const dataset = await six();
    await importDataset(plain, dataset);
    const { runId } = await startImport(stopped, dataset);
    await sendBatch(stopped, runId, dataset, 0);
    await pause(stopped, runId);
    const held = await catalogOf(stopped);
    expect(await sendBatch(stopped, runId, dataset, 1)).toMatchObject({
      state: "paused",
      nextBatch: 1,
    });
    expect(await finish(stopped, runId)).toMatchObject({ state: "paused" });
    expect(await catalogOf(stopped)).toEqual(held);
    await resume(stopped, runId, dataset);
    await sendBatch(stopped, runId, dataset, 1);
    expect(await fail(stopped, runId, 2)).toMatchObject({
      state: "failed",
      failure: { batch: 2 },
    });
    const resumed = await resume(stopped, runId, dataset);
    expect(resumed.failure).toBeUndefined();
    const run = await finishImport(stopped, runId, dataset);
    expect(run.state).toBe("completed");
    expect(await withoutTimes(stopped)).toEqual(await withoutTimes(plain));
    await expectCatalogSound(stopped);
  });

  it("refuses to resume with another dataset", async () => {
    const t = newConvexTest();
    const dataset = await six();
    const { runId } = await startImport(t, dataset);
    await pause(t, runId);
    const places = dataset.batches.flat();
    for (const changed of [
      await datasetOf(places, { size: 2, release: RELEASES.middle }),
      await datasetOf(places, { size: 2, coverage: { ...AREA, east: -8 } }),
      await datasetOf(places, { size: 3 }),
      await datasetOf(places.slice(1), { size: 2 }),
    ])
      await expect(resume(t, runId, changed)).rejects.toThrow(
        "different dataset",
      );
    expect(await t.query(placeImports.status, { runId })).toMatchObject([
      { state: "paused" },
    ]);
  });

  it("never leaves a finished state", async () => {
    const t = newConvexTest();
    const dataset = await six();
    const done = await importDataset(t, dataset);
    const { runId } = await startImport(t, dataset);
    await sendBatch(t, runId, dataset, 0);
    const stopped = await cancel(t, runId);
    expect(stopped).toMatchObject({ state: "cancelled", nextBatch: 1 });
    expect(stopped.finishedAt).toBeDefined();
    for (const [id, state] of [
      [done.runId, "completed"],
      [runId, "cancelled"],
    ] as const) {
      await expect(resume(t, id, dataset)).rejects.toThrow(state);
      await expect(pause(t, id)).rejects.toThrow(state);
      expect(await sendBatch(t, id, dataset, 1)).toMatchObject({ state });
      expect(await finish(t, id)).toMatchObject({ state });
      expect(await fail(t, id, 1)).toMatchObject({ state });
    }
    await expect(cancel(t, done.runId)).rejects.toThrow("completed");
    expect(await venues(t)).toHaveLength(6);
  });

  it("lets a late failure report change nothing", async () => {
    const t = newConvexTest();
    const dataset = await six();
    const { runId } = await startImport(t, dataset);
    await sendBatch(t, runId, dataset, 0);
    expect(await fail(t, runId, 0)).toMatchObject({ state: "running" });
  });
});

describe("finishing an import", () => {
  it("refuses until every batch was read", async () => {
    const t = newConvexTest();
    const dataset = await six();
    const { runId } = await startImport(t, dataset);
    await sendBatch(t, runId, dataset, 0);
    await expect(finish(t, runId)).rejects.toThrow("whole dataset");
  });

  it("refuses when the dataset has more batches than its manifest says", async () => {
    const t = newConvexTest();
    const whole = await six();
    const header = { ...whole.header, batches: 2, records: 4 };
    const short = await datasetOf(whole.batches.flat().slice(0, 4), {
      size: 2,
    });
    const { runId } = await startImport(t, short);
    await expect(sendBatch(t, runId, { ...whole, header }, 0)).rejects.toThrow(
      "does not match",
    );
  });
});

describe("removing reviews", () => {
  const goneReviews = (t: TestBackend, count: number) =>
    t.run(async (ctx) => {
      for (let i = 0; i < count; i++)
        await ctx.db.insert("placeMatchReviews", {
          reason: "ambiguous_match",
          placeIds: [],
          provider: "overture",
          ref: `gone ${i}`,
          lat: 38.5,
          lng: -9.5,
          proposedSource: "overture",
          proposedObservedAt: 1,
          status: "open",
          createdAt: i,
        });
    });

  const readyToFinish = async (
    count: number,
    options?: Parameters<typeof datasetOf>[1],
  ) => {
    const t = newConvexTest();
    await seedLisbon(t);
    await goneReviews(t, count);
    const dataset = await datasetOf([cafe("a")], options);
    const { runId } = await startImport(t, dataset);
    await sendBatch(t, runId, dataset, 0);
    return { t, runId, dataset };
  };
  const openReviews = async (t: TestBackend) =>
    (await reviews(t)).filter(({ status }) => status === "open").length;

  it("takes as many pages as it needs, and repeating it changes nothing", async () => {
    const { t, runId } = await readyToFinish(250);
    for (const [state, dismissedReviews] of [
      ["finalizing", 100],
      ["finalizing", 200],
      ["completed", 250],
      ["completed", 250],
    ] as const)
      expect(await finish(t, runId)).toMatchObject({ state, dismissedReviews });
    expect(await openReviews(t)).toBe(0);
    await expectCatalogSound(t);
  });

  it("never starts in an import that was cancelled, paused or cut short", async () => {
    const { t, runId, dataset } = await readyToFinish(101);
    await pause(t, runId);
    expect(await finish(t, runId)).toMatchObject({ state: "paused" });
    await resume(t, runId, dataset);
    await fail(t, runId, 1);
    expect(await finish(t, runId)).toMatchObject({ state: "failed" });
    await resume(t, runId, dataset);
    await cancel(t, runId);
    expect(await finish(t, runId)).toMatchObject({
      state: "cancelled",
      dismissedReviews: 0,
    });
    const next = await startImport(t, await six());
    await sendBatch(t, next.runId, await six(), 0);
    await expect(finish(t, next.runId)).rejects.toThrow("whole dataset");
    await cancel(t, next.runId);
    expect(await openReviews(t)).toBe(101);
  });

  it("cannot be cancelled or paused once it began", async () => {
    const { t, runId } = await readyToFinish(101);
    expect(await finish(t, runId)).toMatchObject({
      state: "finalizing",
      dismissedReviews: 100,
    });
    await expect(cancel(t, runId)).rejects.toThrow("Cannot cancel");
    await expect(pause(t, runId)).rejects.toThrow("Cannot pause");
    const other = await datasetOf([cafe("b")]);
    await expect(startImport(t, other)).rejects.toThrow("still finalizing");
    expect((await t.action(placeImports.audit, {})).readiness).toMatchObject({
      ready: true,
    });
    expect(await finish(t, runId)).toMatchObject({
      state: "completed",
      dismissedReviews: 101,
    });
  });

  it("goes on after a failure, with the same dataset only", async () => {
    const { t, runId, dataset } = await readyToFinish(101);
    await finish(t, runId);
    expect(await fail(t, runId, 1)).toMatchObject({
      state: "finalizing",
      dismissedReviews: 100,
      failure: { batch: 1 },
    });
    await expect(cancel(t, runId)).rejects.toThrow("Cannot cancel");
    const other = await datasetOf([cafe("b")]);
    await expect(resume(t, runId, other)).rejects.toThrow("different dataset");
    await t.run((ctx) => ctx.db.patch(runId, { reviewCursor: "unusable" }));
    const resumed = await resume(t, runId, dataset);
    expect(resumed).toMatchObject({ state: "finalizing" });
    expect(resumed.failure).toBeUndefined();
    expect((await startImport(t, dataset)).runId).toBe(runId);
    expect(await sendBatch(t, runId, dataset, 0)).toMatchObject({
      state: "finalizing",
    });
    expect(await finishImport(t, runId, dataset)).toMatchObject({
      state: "completed",
      dismissedReviews: 101,
    });
    expect(await openReviews(t)).toBe(0);
  });

  it("survives a finish and a cancel at the same time, in either order", async () => {
    for (const order of ["finish", "cancel"]) {
      const { t, runId, dataset } = await readyToFinish(101);
      const both = [finish, cancel];
      if (order === "cancel") both.reverse();
      await Promise.allSettled(both.map((step) => step(t, runId)));
      const run = await finishImport(t, runId, dataset);
      expect(run).toMatchObject(
        run.state === "cancelled"
          ? { dismissedReviews: 0 }
          : { state: "completed", dismissedReviews: 101 },
      );
      expect(await openReviews(t)).toBe(101 - run.dismissedReviews);
    }
  });

  it("counts each review once when two workers finish together", async () => {
    const { t, runId, dataset } = await readyToFinish(150);
    await Promise.all([finish(t, runId), finish(t, runId)]);
    expect(await finishImport(t, runId, dataset)).toMatchObject({
      state: "completed",
      dismissedReviews: 150,
    });
  });

  it("never happens while the source has rows that nobody can name", async () => {
    const { t, runId, dataset } = await readyToFinish(3, { unidentified: 1 });
    expect(await finishImport(t, runId, dataset)).toMatchObject({
      state: "completed",
      unidentified: 1,
      dismissedReviews: 0,
    });
    expect(await openReviews(t)).toBe(3);
  });

  it("already protects its area from an older release", async () => {
    const { t, runId } = await readyToFinish(101);
    await finish(t, runId);
    const report = await t.mutation(internal.places.storeCatalog, {
      release: RELEASES.older,
      places: [
        {
          overtureId: "late",
          name: "Late",
          city: "Lisboa",
          lat: 38.72,
          lng: -9.14,
          kind: "coffee",
        },
      ],
    });
    expect(report).toMatchObject({ added: 0, stale: 1 });
  });
});

describe("the import audit", () => {
  it("passes after an import and names what is broken", async () => {
    const t = newConvexTest();
    await importDataset(t, await six());
    const clean = await t.action(placeImports.audit, { pageSize: 2 });
    expect(clean).toMatchObject({
      scanComplete: true,
      readiness: { ready: true, blocking: [], investigate: [] },
      venues: { catalogVenues: 6, liveVenues: 0 },
      runs: { runs: 1, openRuns: 0 },
    });
    await t.run(async (ctx) => {
      const [first, second] = await ctx.db.query("places").take(2);
      const [fact] = await ctx.db
        .query("placeFieldSources")
        .withIndex("by_place_and_field", (q) => q.eq("placeId", second._id))
        .take(1);
      const { _id, _creationTime, ...copy } = fact;
      await ctx.db.insert("placeFieldSources", copy);
      await ctx.db.insert("placeDetails", {
        placeId: second._id,
        updatedAt: 1,
      });
      await ctx.db.delete(first._id);
      const run = await ctx.db.query("placeImportRuns").first();
      if (run) await ctx.db.patch(run._id, { nextBatch: 2 });
    });
    const broken = await t.action(placeImports.audit, {});
    expect(broken.readiness).toMatchObject({
      ready: false,
      blocking: [
        "facts.orphanFacts",
        "facts.duplicateFacts",
        "details.emptyDetails",
        "runs.invalidCheckpoints",
      ],
    });
  });
});
