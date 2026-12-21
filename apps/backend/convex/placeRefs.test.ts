// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import type { WithoutSystemFields } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { Provider } from "./model/placeRefFields";
import {
  canonicalPlace,
  ownership,
  type RefMode,
  setProviderRef,
} from "./model/providerRefs";
import {
  expectProviderRefsConsistent,
  newConvexTest,
  type TestBackend,
} from "./test.setup";

afterEach(() => {
  vi.useRealTimers();
});

type PlaceFields = Partial<WithoutSystemFields<Doc<"places">>>;

const LISBON = { lat: 38.72, lng: -9.14 };

async function insertPlace(
  t: TestBackend,
  name: string,
  fields: PlaceFields = {},
) {
  return await t.run((ctx) =>
    ctx.db.insert("places", {
      name,
      city: "Lisbon",
      ...LISBON,
      status: "live",
      addedAt: 0,
      ...fields,
    }),
  );
}

async function setRef(
  t: TestBackend,
  placeId: Id<"places">,
  provider: Provider,
  ref: string,
  mode: RefMode = "attach",
) {
  return await t.run(async (ctx) => {
    const place = await ctx.db.get(placeId);
    if (place === null) throw new Error("no place");
    return await setProviderRef(ctx, {
      place,
      provider,
      ref,
      mode,
      matchedBy: "editor",
    });
  });
}

async function snapshot(t: TestBackend) {
  return await t.run(async (ctx) => ({
    places: await ctx.db.query("places").collect(),
    refs: await ctx.db.query("placeProviderRefs").collect(),
    reviews: await ctx.db.query("placeMatchReviews").collect(),
  }));
}

const brief = (refs: Doc<"placeProviderRefs">[]) =>
  refs.map(({ placeId, provider, ref, state }) => ({
    placeId,
    provider,
    ref,
    state,
  }));

describe("setProviderRef", () => {
  it("creates a reference, mirrors it, and writes nothing on an identical repeat", async () => {
    const t = newConvexTest();
    const id = await insertPlace(t, "Example Sushi");
    expect(await setRef(t, id, "apple", "apple_123")).toMatchObject({
      kind: "written",
    });
    const before = await snapshot(t);
    expect(before.places[0].appleId).toBe("apple_123");
    expect(brief(before.refs)).toEqual([
      { placeId: id, provider: "apple", ref: "apple_123", state: "active" },
    ]);
    expect(await setRef(t, id, "apple", "apple_123")).toMatchObject({
      kind: "unchanged",
    });
    expect(await snapshot(t)).toEqual(before);
    await expectProviderRefsConsistent(t);
  });

  it("holds one active id per provider across four providers, with mirrors only for Apple and Overture", async () => {
    const t = newConvexTest();
    const id = await insertPlace(t, "Example Sushi");
    for (const [provider, ref] of [
      ["apple", "apple_123"],
      ["overture", "overture_456"],
      ["google", "google_789"],
      ["foursquare", "fsq_1"],
    ] as const)
      await setRef(t, id, provider, ref);
    const { places, refs } = await snapshot(t);
    expect(places[0]).toMatchObject({
      appleId: "apple_123",
      overtureId: "overture_456",
    });
    expect(Object.keys(places[0])).not.toContain("googleId");
    expect(refs.every((ref) => ref.state === "active")).toBe(true);
    expect(refs).toHaveLength(4);
    await expectProviderRefsConsistent(t);
  });

  it("replaces an active id atomically, keeping the old one retired on the same place", async () => {
    const t = newConvexTest();
    const id = await insertPlace(t, "Example Sushi");
    await setRef(t, id, "apple", "apple_old_123");
    await setRef(t, id, "apple", "apple_123", "replace");
    const { places, refs } = await snapshot(t);
    expect(places[0]._id).toBe(id);
    expect(places[0].appleId).toBe("apple_123");
    expect(brief(refs)).toEqual([
      {
        placeId: id,
        provider: "apple",
        ref: "apple_old_123",
        state: "retired",
      },
      { placeId: id, provider: "apple", ref: "apple_123", state: "active" },
    ]);
    const own = await t.run((ctx) => ownership(ctx, "apple", "apple_old_123"));
    expect(own).toMatchObject({ kind: "owned", place: { _id: id } });
    await expectProviderRefsConsistent(t);
  });

  it("retires an id without clearing its mirror", async () => {
    const t = newConvexTest();
    const id = await insertPlace(t, "Example Sushi");
    await setRef(t, id, "apple", "apple_123");
    await setRef(t, id, "apple", "apple_123", "retire");
    const { places, refs } = await snapshot(t);
    expect(places[0].appleId).toBe("apple_123");
    expect(refs[0].state).toBe("retired");
    expect(await setRef(t, id, "apple", "apple_123")).toMatchObject({
      kind: "unchanged",
    });
    await expectProviderRefsConsistent(t);
  });

  it("records a retired id from a mirror-only place before replacing it", async () => {
    const t = newConvexTest();
    const id = await insertPlace(t, "Example Sushi", { appleId: "apple_old" });
    await setRef(t, id, "apple", "apple_new", "replace");
    const { places, refs } = await snapshot(t);
    expect(places[0].appleId).toBe("apple_new");
    expect(brief(refs)).toEqual([
      { placeId: id, provider: "apple", ref: "apple_new", state: "active" },
      { placeId: id, provider: "apple", ref: "apple_old", state: "retired" },
    ]);
  });

  it.each(["attach", "replace", "retire"] as const)(
    "refuses to move a retired id to another venue (%s) and records one review",
    async (mode) => {
      const t = newConvexTest();
      const a = await insertPlace(t, "Example Sushi");
      const b = await insertPlace(t, "Other Sushi");
      await setRef(t, a, "apple", "apple_old");
      await setRef(t, a, "apple", "apple_new", "replace");
      const before = await snapshot(t);
      const first = await setRef(t, b, "apple", "apple_old", mode);
      const again = await setRef(t, b, "apple", "apple_old", mode);
      expect(first).toMatchObject({ kind: "conflict" });
      expect(again).toEqual(first);
      const after = await snapshot(t);
      expect(after.places).toEqual(before.places);
      expect(after.refs).toEqual(before.refs);
      expect(after.reviews).toMatchObject([
        {
          reason: "possible_duplicate",
          provider: "apple",
          ref: "apple_old",
          placeIds: [b, a],
          status: "open",
        },
      ]);
    },
  );

  it("treats a legacy mirror on another venue as ownership before any backfill", async () => {
    const t = newConvexTest();
    const a = await insertPlace(t, "Example Sushi", { appleId: "apple_123" });
    const b = await insertPlace(t, "Other Sushi");
    expect(await setRef(t, b, "apple", "apple_123")).toMatchObject({
      kind: "conflict",
    });
    const { places, refs } = await snapshot(t);
    expect(refs).toEqual([]);
    expect(places.find((place) => place._id === b)?.appleId).toBeUndefined();
    expect(places.find((place) => place._id === a)?.appleId).toBe("apple_123");
  });

  it("refuses a second active id under attach, keeping the first", async () => {
    const t = newConvexTest();
    const id = await insertPlace(t, "Example Sushi", { appleId: "apple_123" });
    expect(await setRef(t, id, "apple", "apple_999")).toMatchObject({
      kind: "conflict",
    });
    const { places, refs, reviews } = await snapshot(t);
    expect(places[0].appleId).toBe("apple_123");
    expect(refs).toEqual([]);
    expect(reviews).toMatchObject([
      { reason: "provider_conflict", ref: "apple_999", placeIds: [id] },
    ]);
  });

  it("calls an id held by two venues a possible duplicate and picks no owner", async () => {
    const t = newConvexTest();
    const a = await insertPlace(t, "Branch A", { appleId: "shared" });
    const b = await insertPlace(t, "Branch B", { appleId: "shared" });
    expect(await setRef(t, a, "apple", "shared")).toMatchObject({
      kind: "conflict",
    });
    const { refs, reviews } = await snapshot(t);
    expect(refs).toEqual([]);
    expect(reviews).toMatchObject([
      { reason: "possible_duplicate", placeIds: [a, b] },
    ]);
  });

  it("lets only one of two concurrent claims own an id", async () => {
    const t = newConvexTest();
    const a = await insertPlace(t, "Example Sushi");
    const b = await insertPlace(t, "Other Sushi");
    const outcomes = await Promise.all([
      setRef(t, a, "google", "google_789"),
      setRef(t, b, "google", "google_789"),
    ]);
    expect(outcomes.map((outcome) => outcome.kind).sort()).toEqual([
      "conflict",
      "written",
    ]);
    const { refs } = await snapshot(t);
    expect(refs).toHaveLength(1);
    await expectProviderRefsConsistent(t);
  });

  it("refuses a reference past the per-provider cap and leaves the place as it was", async () => {
    const t = newConvexTest();
    const id = await insertPlace(t, "Example Sushi");
    await t.run(async (ctx) => {
      for (let n = 0; n < 50; n++)
        await ctx.db.insert("placeProviderRefs", {
          placeId: id,
          provider: "apple",
          ref: `old_${n}`,
          state: "retired",
          matchedBy: "import",
          matchedAt: 0,
        });
    });
    const before = await snapshot(t);
    expect(await setRef(t, id, "apple", "apple_new", "replace")).toMatchObject({
      kind: "conflict",
    });
    const after = await snapshot(t);
    expect(after.refs).toEqual(before.refs);
    expect(after.places).toEqual(before.places);
    expect(await setRef(t, id, "apple", "old_3", "retire")).toMatchObject({
      kind: "unchanged",
    });
  });

  it("refuses an invalid id and a merged place", async () => {
    const t = newConvexTest();
    const a = await insertPlace(t, "Example Sushi");
    const b = await insertPlace(t, "Merged", {
      mergedInto: a,
      status: "hidden",
    });
    for (const bad of ["", " padded", "x".repeat(201)])
      await expect(setRef(t, a, "apple", bad)).rejects.toThrow(
        "Invalid provider reference",
      );
    await expect(setRef(t, b, "apple", "apple_1")).rejects.toThrow(
      "surviving place",
    );
    expect((await snapshot(t)).refs).toEqual([]);
  });

  it.each(["owned by the survivor", "shared", "chained", "deleted"] as const)(
    "refuses a place that was %s after it was read, and writes nothing",
    async (shape) => {
      const t = newConvexTest();
      const survivor = await insertPlace(t, "Survivor", {
        appleId: shape === "owned by the survivor" ? "apple_1" : undefined,
      });
      await insertPlace(t, "Other", {
        appleId: shape === "shared" ? "apple_1" : undefined,
      });
      const target =
        shape === "chained"
          ? await insertPlace(t, "Middle", {
              mergedInto: survivor,
              status: "hidden",
            })
          : survivor;
      const stale = await insertPlace(t, "Stale");
      const before = await snapshot(t);
      await expect(
        t.run(async (ctx) => {
          const place = await ctx.db.get(stale);
          if (place === null) throw new Error("no place");
          if (shape === "deleted") await ctx.db.delete(stale);
          else
            await ctx.db.patch(stale, { mergedInto: target, status: "hidden" });
          return await setProviderRef(ctx, {
            place,
            provider: "apple",
            ref: "apple_1",
            mode: "attach",
            matchedBy: "editor",
          });
        }),
      ).rejects.toThrow("surviving place");
      expect(await snapshot(t)).toEqual(before);
    },
  );

  it("leaves nothing behind when the mutation fails after writing a reference", async () => {
    const t = newConvexTest();
    const id = await insertPlace(t, "Example Sushi");
    await expect(
      t.run(async (ctx) => {
        const place = await ctx.db.get(id);
        if (place === null) throw new Error("no place");
        await setProviderRef(ctx, {
          place,
          provider: "apple",
          ref: "apple_123",
          mode: "attach",
          matchedBy: "editor",
        });
        throw new Error("later step failed");
      }),
    ).rejects.toThrow("later step failed");
    const { places, refs } = await snapshot(t);
    expect(refs).toEqual([]);
    expect(places[0].appleId).toBeUndefined();
  });
});

describe("expectProviderRefsConsistent", () => {
  it("fails on a reference whose place was deleted", async () => {
    const t = newConvexTest();
    const id = await insertPlace(t, "Gone");
    await t.run(async (ctx) => {
      await ctx.db.insert("placeProviderRefs", {
        placeId: id,
        provider: "google",
        ref: "g",
        state: "active",
        matchedBy: "import",
        matchedAt: 0,
      });
      await ctx.db.delete(id);
    });
    await expect(expectProviderRefsConsistent(t)).rejects.toThrow(
      "on an existing place",
    );
  });
});

describe("canonical resolution", () => {
  it("follows one merge, and reports self, missing, chained and circular merges as broken", async () => {
    const t = newConvexTest();
    const target = await insertPlace(t, "Target", { status: "hidden" });
    const merged = await insertPlace(t, "Merged", {
      mergedInto: target,
      status: "hidden",
    });
    const chained = await insertPlace(t, "Chained", {
      mergedInto: merged,
      status: "hidden",
    });
    const self = await insertPlace(t, "Self", { status: "hidden" });
    await t.run((ctx) => ctx.db.patch(self, { mergedInto: self }));
    const gone = await insertPlace(t, "Gone");
    const orphaned = await insertPlace(t, "Orphaned", {
      mergedInto: gone,
      status: "hidden",
    });
    await t.run((ctx) => ctx.db.delete(gone));
    const loopA = await insertPlace(t, "Loop A", { status: "hidden" });
    const loopB = await insertPlace(t, "Loop B", {
      mergedInto: loopA,
      status: "hidden",
    });
    await t.run((ctx) => ctx.db.patch(loopA, { mergedInto: loopB }));

    const resolve = (id: Id<"places">) =>
      t.run(async (ctx) => {
        const result = await canonicalPlace(ctx, id);
        return result.kind === "place" ? result.place._id : result.kind;
      });
    expect(await resolve(target)).toBe(target);
    expect(await resolve(merged)).toBe(target);
    for (const broken of [chained, self, orphaned, loopA, loopB])
      expect(await resolve(broken)).toBe("broken_merge");
    expect(await resolve(gone)).toBe("missing");
  });

  it("moves a reference from a merged row to its target and clears the merged row's mirror", async () => {
    const t = newConvexTest();
    const a = await insertPlace(t, "Survivor");
    const b = await insertPlace(t, "Duplicate", { overtureId: "o_1" });
    await setRef(t, b, "overture", "o_1");
    await t.run((ctx) => ctx.db.patch(b, { mergedInto: a, status: "hidden" }));
    const own = await t.run((ctx) => ownership(ctx, "overture", "o_1"));
    expect(own).toMatchObject({ kind: "owned", place: { _id: a } });
    expect(await setRef(t, a, "overture", "o_1")).toMatchObject({
      kind: "written",
    });
    const { places, refs } = await snapshot(t);
    expect(brief(refs)).toEqual([
      { placeId: a, provider: "overture", ref: "o_1", state: "active" },
    ]);
    expect(places.find((place) => place._id === a)?.overtureId).toBe("o_1");
    expect(places.find((place) => place._id === b)?.overtureId).toBeUndefined();
    await expectProviderRefsConsistent(t);
  });

  it("refuses to claim an id whose holder has a broken merge", async () => {
    const t = newConvexTest();
    const a = await insertPlace(t, "Claimant");
    const gone = await insertPlace(t, "Gone");
    await insertPlace(t, "Orphaned", {
      mergedInto: gone,
      status: "hidden",
      appleId: "x",
    });
    await t.run((ctx) => ctx.db.delete(gone));
    expect(await setRef(t, a, "apple", "x")).toMatchObject({
      kind: "conflict",
    });
    expect((await snapshot(t)).reviews).toMatchObject([
      { reason: "provider_conflict" },
    ]);
  });

  it("still folds a new Apple and Overture pair beside sixteen merged Overture rows", async () => {
    const t = newConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const user = t.withIdentity({ subject: `${userId}|session-1` });
    const curated = await insertPlace(t, "Juniper Cafe", {
      appleId: "apple_old",
      overtureId: "o_old",
    });
    for (let n = 0; n < 16; n++)
      await insertPlace(t, "Juniper", {
        status: "hidden",
        source: "overture",
        searchName: "juniper",
        mergedInto: curated,
      });
    await t.mutation(internal.places.store, {
      city: "Lisbon",
      places: [{ name: "Juniper", ...LISBON, appleId: "apple_new" }],
    });
    await t.mutation(internal.places.storeCatalog, {
      places: [{ ...catalog("o_new", undefined, "Juniper"), ...LISBON }],
    });
    const results = await user.query(api.places.searchCatalog, {
      text: "Juniper",
    });
    expect(
      results.filter((row) => row.name === "Juniper").map((row) => row.appleId),
    ).toEqual(["apple_new"]);
  });

  it("never shows a merged row in search or Discover, even when it is left live", async () => {
    const t = newConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const user = t.withIdentity({ subject: `${userId}|session-1` });
    const target = await insertPlace(t, "Hidden Target", {
      status: "hidden",
      appleId: "t",
    });
    await insertPlace(t, "Merged Sushi", {
      mergedInto: target,
      appleId: "m",
      searchName: "merged sushi",
    });
    expect(
      await user.query(api.places.searchCatalog, { text: "Merged" }),
    ).toEqual([]);
    expect(
      await user.query(api.places.searchCatalog, { text: "Hidden" }),
    ).toEqual([]);
  });
});

const store = (
  t: TestBackend,
  appleId: string,
  name = appleId,
  source?: string,
) =>
  t.mutation(internal.places.store, {
    city: "Lisbon",
    places: [{ name, ...LISBON, appleId }],
    ...(source ? { source } : {}),
  });

const catalog = (overtureId: string, appleId?: string, name = overtureId) => ({
  overtureId,
  name,
  city: "Lisbon",
  ...LISBON,
  kind: "coffee" as const,
  ...(appleId ? { appleId } : {}),
});

describe("catalog writers", () => {
  it("adds a curated place with an active Apple reference", async () => {
    const t = newConvexTest();
    expect(await store(t, "apple_1", "Example Sushi")).toEqual({
      added: 1,
      existing: 0,
      conflicts: 0,
    });
    const { places, refs } = await snapshot(t);
    expect(brief(refs)).toEqual([
      {
        placeId: places[0]._id,
        provider: "apple",
        ref: "apple_1",
        state: "active",
      },
    ]);
    await expectProviderRefsConsistent(t);
  });

  it("writes the reference for a legacy place it touches, and nothing on the next import", async () => {
    const t = newConvexTest();
    const id = await insertPlace(t, "Legacy", { appleId: "apple_1" });
    await store(t, "apple_1", "Legacy");
    const first = await snapshot(t);
    expect(brief(first.refs)).toEqual([
      { placeId: id, provider: "apple", ref: "apple_1", state: "active" },
    ]);
    await store(t, "apple_1", "Legacy");
    expect(await snapshot(t)).toEqual(first);
  });

  it("keeps a hidden venue hidden and its curated fields as they were", async () => {
    const t = newConvexTest();
    const id = await insertPlace(t, "Hidden", {
      appleId: "apple_1",
      status: "hidden",
      kind: "drinks",
      features: ["outdoor"],
    });
    await store(t, "apple_1", "Renamed", "https://example.com/list");
    const [row] = (await snapshot(t)).places;
    expect(row).toMatchObject({
      _id: id,
      name: "Hidden",
      status: "hidden",
      kind: "drinks",
      features: ["outdoor"],
      sources: [{ url: "https://example.com/list" }],
    });
  });

  it("refuses an Apple id two legacy venues share, changing neither", async () => {
    const t = newConvexTest();
    await insertPlace(t, "Branch A", { appleId: "shared" });
    await insertPlace(t, "Branch B", { appleId: "shared" });
    const before = await snapshot(t);
    expect(
      await store(t, "shared", "Branch A", "https://example.com/s"),
    ).toEqual({
      added: 0,
      existing: 0,
      conflicts: 1,
    });
    const after = await snapshot(t);
    expect(after.places).toEqual(before.places);
    expect(after.refs).toEqual([]);
    expect(after.reviews).toMatchObject([
      {
        reason: "possible_duplicate",
        provider: "apple",
        ref: "shared",
        name: "Branch A",
      },
    ]);
  });

  it("promotes a catalog row through its reference and keeps one identity", async () => {
    const t = newConvexTest();
    await t.mutation(internal.places.storeCatalog, {
      places: [catalog("o_1", "apple_1")],
    });
    const [before] = (await snapshot(t)).places;
    await store(t, "apple_1", "Verified");
    const { places, refs } = await snapshot(t);
    expect(places).toHaveLength(1);
    expect(places[0]).toMatchObject({
      _id: before._id,
      status: "live",
      appleId: "apple_1",
    });
    expect(refs).toHaveLength(2);
    await expectProviderRefsConsistent(t);
  });

  it("finds a venue by its retired id instead of creating a duplicate", async () => {
    const t = newConvexTest();
    await store(t, "apple_old", "Example Sushi");
    const [place] = (await snapshot(t)).places;
    await setRef(t, place._id, "apple", "apple_new", "replace");
    expect(await store(t, "apple_old", "Example Sushi")).toEqual({
      added: 0,
      existing: 1,
      conflicts: 0,
    });
    const { places } = await snapshot(t);
    expect(places).toHaveLength(1);
    expect(places[0].appleId).toBe("apple_new");
  });

  it("writes nothing when the same Overture batch is imported again", async () => {
    const t = newConvexTest();
    const batch = { places: [catalog("o_1", "apple_1"), catalog("o_2")] };
    await t.mutation(internal.places.storeCatalog, batch);
    const first = await snapshot(t);
    expect(await t.mutation(internal.places.storeCatalog, batch)).toEqual({
      added: 0,
      existing: 2,
      conflicts: 0,
    });
    expect(await snapshot(t)).toEqual(first);
    await expectProviderRefsConsistent(t);
  });

  it("leaves no venue or reference behind when a later record in the batch is malformed", async () => {
    const t = newConvexTest();
    await expect(
      t.mutation(internal.places.storeCatalog, {
        places: [catalog("o_1", "apple_1"), { ...catalog("o_2"), lat: 91 }],
      }),
    ).rejects.toThrow("Invalid catalog place");
    expect(await snapshot(t)).toEqual({ places: [], refs: [], reviews: [] });
  });

  it("refuses an Overture record whose Apple id another venue holds, keeping both", async () => {
    const t = newConvexTest();
    await t.mutation(internal.places.storeCatalog, {
      places: [catalog("o_1", "apple_1"), catalog("o_2", "apple_2")],
    });
    const before = await snapshot(t);
    expect(
      await t.mutation(internal.places.storeCatalog, {
        places: [catalog("o_2", "apple_1"), catalog("o_3")],
      }),
    ).toEqual({ added: 1, existing: 0, conflicts: 1 });
    const after = await snapshot(t);
    expect(after.places.slice(0, 2)).toEqual(before.places);
    expect(after.refs.slice(0, 4)).toEqual(before.refs);
    await expectProviderRefsConsistent(t);
  });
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
    await t.mutation(internal.places.storeCatalog, { places: [catalog("o1")] });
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
