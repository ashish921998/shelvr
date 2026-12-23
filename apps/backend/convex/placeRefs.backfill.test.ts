// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  brief,
  catalog,
  insertPlace,
  LISBON,
  snapshot,
  store,
  OVERTURE_RELEASE,
} from "./placeRefs.test.helpers";
import {
  expectProviderRefsConsistent,
  newConvexTest,
  type TestBackend,
} from "./test.setup";

afterEach(() => {
  vi.useRealTimers();
});

const backfill = async (
  t: TestBackend,
  args: { pageSize?: number; pages?: number } = {},
) => {
  vi.useFakeTimers();
  await t.mutation(internal.placeRefs.backfillPage, { cursor: null, ...args });
  await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
  vi.useRealTimers();
};

async function seedLegacy(t: TestBackend) {
  const ids = {
    appleOnly: await insertPlace(t, "Apple Only", { appleId: "a1" }),
    overtureOnly: await insertPlace(t, "Overture Only", {
      overtureId: "o1",
      source: "overture",
      status: "catalog",
    }),
    both: await insertPlace(t, "Both", { appleId: "a2", overtureId: "o2" }),
    none: await insertPlace(t, "No Ids", { status: "hidden" }),
    dupA: await insertPlace(t, "Dup A", { appleId: "dup" }),
    dupB: await insertPlace(t, "Dup B", { appleId: "dup", status: "catalog" }),
  };
  return ids;
}

describe("placeRefs backfill", () => {
  it("does nothing on an empty catalog and the audit is ready", async () => {
    const t = newConvexTest();
    const dry = await t.action(internal.placeRefs.dryRun, {});
    expect(dry).toMatchObject({
      scanComplete: true,
      counts: { rows: 0, ids: 0 },
    });
    await backfill(t);
    expect(await snapshot(t)).toEqual({ places: [], refs: [], reviews: [] });
    const report = await t.action(internal.placeRefs.audit, {});
    expect(report.readiness).toEqual({
      ready: true,
      blocking: [],
      missing: [],
      investigate: [],
    });
  });

  it("gives four Lisbon Apple venues one active reference each and changes no venue", async () => {
    const t = newConvexTest();
    for (const n of [1, 2, 3, 4])
      await insertPlace(t, `Lisbon ${n}`, { appleId: `apple-${n}` });
    const before = await snapshot(t);
    expect(
      (await t.action(internal.placeRefs.audit, {})).readiness.blocking,
    ).toEqual(["places.uniqueIdsWithoutRef"]);
    await backfill(t);
    const after = await snapshot(t);
    expect(after.places).toEqual(before.places);
    expect(
      after.refs.map((ref) => [ref.ref, ref.state, ref.matchedBy]),
    ).toEqual([
      ["apple-1", "active", "import"],
      ["apple-2", "active", "import"],
      ["apple-3", "active", "import"],
      ["apple-4", "active", "import"],
    ]);
    const report = await t.action(internal.placeRefs.audit, {});
    expect(report.readiness.ready).toBe(true);
    expect(report.places).toMatchObject({
      places: 4,
      appleIds: 4,
      uniqueIdsWithoutRef: 0,
    });
    expect(report.refs).toMatchObject({ refs: 4, activeRefs: 4 });
    await expectProviderRefsConsistent(t);
  });

  it("matches its dry run, reviews a shared id once, and a second run writes nothing", async () => {
    const t = newConvexTest();
    const ids = await seedLegacy(t);
    const before = await snapshot(t);
    const dry = await t.action(internal.placeRefs.dryRun, { pageSize: 2 });
    expect(dry.counts).toMatchObject({
      rows: 6,
      rowsWithIds: 5,
      ids: 6,
      laterHolders: 1,
      refsActive: 4,
      reviewsNew: 1,
      conflicts: 0,
    });
    expect(await snapshot(t)).toEqual(before);
    await backfill(t, { pageSize: 2 });
    const after = await snapshot(t);
    expect(after.places).toEqual(before.places);
    expect(after.refs).toHaveLength(4);
    expect(after.reviews).toMatchObject([
      {
        reason: "possible_duplicate",
        provider: "apple",
        ref: "dup",
        placeIds: [ids.dupA, ids.dupB],
      },
    ]);
    expect(
      (await t.action(internal.placeRefs.dryRun, {})).counts,
    ).toMatchObject({
      refsActive: 0,
      reviewsNew: 0,
      refsExisting: 4,
      reviewsExisting: 1,
    });
    await backfill(t);
    expect(await snapshot(t)).toEqual(after);
    const report = await t.action(internal.placeRefs.audit, {});
    expect(report.readiness).toMatchObject({ ready: true, blocking: [] });
    expect(report.places).toMatchObject({ sharedIds: 1, sharedIdOwners: 2 });
    await expectProviderRefsConsistent(t);
  });

  it("lists the first five of seven holders and counts every distinct owner", async () => {
    const t = newConvexTest();
    const holders: Id<"places">[] = [];
    for (let n = 0; n < 7; n++)
      holders.push(await insertPlace(t, `Holder ${n}`, { appleId: "many" }));
    await backfill(t, { pageSize: 3 });
    const { reviews, refs } = await snapshot(t);
    expect(refs).toEqual([]);
    expect(reviews).toHaveLength(1);
    expect(reviews[0].placeIds).toEqual(holders.slice(0, 5));
    const report = await t.action(internal.placeRefs.audit, {});
    expect(report.places).toMatchObject({
      sharedIds: 1,
      sharedIdOwners: 7,
      sharedIdsWithoutReview: 0,
    });
    expect(report.readiness.ready).toBe(true);
  });

  it("reviews an id with more holders than it reads as a duplicate, once, and the audit accepts it", async () => {
    const t = newConvexTest();
    const survivor = await insertPlace(t, "Survivor");
    for (let n = 0; n < 26; n++)
      await insertPlace(t, `Old ${n}`, {
        appleId: "crowded",
        mergedInto: survivor,
        status: "hidden",
      });
    await backfill(t, { pageSize: 10 });
    expect((await snapshot(t)).reviews).toMatchObject([
      { reason: "possible_duplicate", ref: "crowded" },
    ]);
    expect(
      (await t.action(internal.placeRefs.dryRun, {})).counts,
    ).toMatchObject({
      reviewsNew: 0,
      reviewsExisting: 1,
    });
    expect((await t.action(internal.placeRefs.audit, {})).places).toMatchObject(
      {
        sharedIdsWithoutReview: 0,
      },
    );
  });

  it("reaches the same state whatever the page size", async () => {
    const results = [];
    for (const pageSize of [1, 3, 100]) {
      const t = newConvexTest();
      await seedLegacy(t);
      await backfill(t, { pageSize });
      results.push(brief((await snapshot(t)).refs));
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });

  it("pauses after a page budget, survives catalog writes in between, and finishes on restart", async () => {
    const t = newConvexTest();
    await seedLegacy(t);
    await backfill(t, { pageSize: 2, pages: 1 });
    expect((await snapshot(t)).refs.length).toBeLessThan(4);
    await store(t, "a1", "Apple Only", "https://example.com/new");
    await store(t, "a9", "Brand New");
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [catalog("o1")],
    });
    await backfill(t, { pageSize: 2 });
    const report = await t.action(internal.placeRefs.audit, {});
    expect(report.readiness).toMatchObject({ ready: true, blocking: [] });
    expect((await snapshot(t)).refs).toHaveLength(5);
    await expectProviderRefsConsistent(t);
  });

  it("records an id held by a merged row as retired on its target", async () => {
    const t = newConvexTest();
    const target = await insertPlace(t, "Target", { appleId: "current" });
    await insertPlace(t, "Old Row", {
      appleId: "previous",
      mergedInto: target,
      status: "hidden",
    });
    await backfill(t);
    const { places, refs } = await snapshot(t);
    expect(brief(refs)).toEqual([
      { placeId: target, provider: "apple", ref: "current", state: "active" },
      { placeId: target, provider: "apple", ref: "previous", state: "retired" },
    ]);
    expect(places.find((place) => place._id === target)?.appleId).toBe(
      "current",
    );
    expect(
      places.find((place) => place.name === "Old Row")?.appleId,
    ).toBeUndefined();
    expect((await t.action(internal.placeRefs.audit, {})).readiness.ready).toBe(
      true,
    );
  });

  it("counts a malformed legacy id for a look instead of stopping, and still finishes", async () => {
    const t = newConvexTest();
    await insertPlace(t, "Padded", { appleId: " apple_1" });
    await insertPlace(t, "Fine", { appleId: "apple_2" });
    expect(
      (await t.action(internal.placeRefs.dryRun, {})).counts,
    ).toMatchObject({
      invalidIds: 1,
      refsActive: 1,
    });
    await backfill(t);
    expect(brief((await snapshot(t)).refs).map((ref) => ref.ref)).toEqual([
      "apple_2",
    ]);
    const report = await t.action(internal.placeRefs.audit, {});
    expect(report.places).toMatchObject({
      invalidIds: 1,
      uniqueIdsWithoutRef: 0,
    });
    expect(report.readiness).toMatchObject({
      ready: true,
      investigate: ["places.invalidIds"],
    });
  });

  it("rejects a page budget that is not a positive integer", async () => {
    const t = newConvexTest();
    await expect(
      t.mutation(internal.placeRefs.backfillPage, { cursor: null, pages: 0 }),
    ).rejects.toThrow("pages must be a positive integer");
  });
});

describe("placeRefs audit", () => {
  it("fails readiness on orphaned, duplicated and conflicting references and broken merges", async () => {
    const t = newConvexTest();
    const a = await insertPlace(t, "A", { appleId: "a" });
    const b = await insertPlace(t, "B", { appleId: "b" });
    const gone = await insertPlace(t, "Gone");
    await t.run(async (ctx) => {
      await ctx.db.delete(gone);
      await ctx.db.insert("placeProviderRefs", {
        placeId: gone,
        provider: "google",
        ref: "g",
        state: "active",
        matchedBy: "import",
        matchedAt: 0,
      });
      for (const placeId of [a, b])
        await ctx.db.insert("placeProviderRefs", {
          placeId,
          provider: "apple",
          ref: "a",
          state: "active",
          matchedBy: "import",
          matchedAt: 0,
        });
      await ctx.db.insert("placeProviderRefs", {
        placeId: a,
        provider: "apple",
        ref: "z",
        state: "active",
        matchedBy: "import",
        matchedAt: 0,
      });
      await ctx.db.insert("places", {
        name: "Chain",
        city: "Lisbon",
        ...LISBON,
        status: "hidden",
        addedAt: 0,
        mergedInto: gone,
      });
    });
    const report = await t.action(internal.placeRefs.audit, { pageSize: 2 });
    expect(report.scanComplete).toBe(true);
    expect(report.readiness.ready).toBe(false);
    expect(report.readiness.blocking).toEqual(
      expect.arrayContaining([
        "places.missingMergeTargets",
        "places.multipleActiveRefs",
        "places.appleMirrorMismatches",
        "refs.orphanRefs",
        "refs.duplicateRefRows",
        "refs.activeRefConflicts",
      ]),
    );
    expect(report.refs).toMatchObject({ orphanRefs: 1, duplicateRefRows: 1 });
  });

  it("does not call a partial scan ready", async () => {
    const t = newConvexTest();
    for (let n = 0; n < 3; n++) await insertPlace(t, `P${n}`);
    const report = await t.action(internal.placeRefs.audit, {
      pageSize: 1,
      maxPages: 2,
    });
    expect(report.scanComplete).toBe(false);
    expect(report.readiness.ready).toBe(false);
  });

  it.each([
    ["one review from each provider", ["overture", "foursquare"], 0],
    ["two reviews from one provider", ["overture", "overture"], 1],
    [
      "a review with no source beside one that has it",
      [undefined, "overture"],
      0,
    ],
    ["two reviews with no source", [undefined, undefined], 1],
  ] as const)("counts %s of an id", async (_, sources, duplicates) => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      for (const proposedSource of sources)
        await ctx.db.insert("placeMatchReviews", {
          reason: "provider_conflict",
          placeIds: [],
          provider: "foursquare",
          ref: "f",
          proposedSource,
          status: "open",
          createdAt: 0,
        });
    });
    const { reviews } = await t.action(internal.placeRefs.audit, {});
    expect(reviews).toMatchObject({
      openReviews: 2,
      duplicateOpenReviews: duplicates,
    });
  });

  it("counts duplicate open reviews and flags a shared id with no review", async () => {
    const t = newConvexTest();
    const a = await insertPlace(t, "A", { overtureId: "o" });
    await insertPlace(t, "B", { overtureId: "o" });
    await t.run(async (ctx) => {
      for (let n = 0; n < 2; n++)
        await ctx.db.insert("placeMatchReviews", {
          reason: "provider_conflict",
          placeIds: [a],
          provider: "apple",
          ref: "x",
          status: "open",
          createdAt: n,
        });
    });
    const report = await t.action(internal.placeRefs.audit, {});
    expect(report.reviews).toMatchObject({
      openReviews: 2,
      open_provider_conflict: 2,
      duplicateOpenReviews: 1,
    });
    expect(report.readiness.blocking).toContain(
      "places.sharedIdsWithoutReview",
    );
    expect(report.readiness.investigate).toContain(
      "reviews.duplicateOpenReviews",
    );
  });
});
