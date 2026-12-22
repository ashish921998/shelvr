// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { Provider } from "./model/placeRefFields";
import {
  canonicalPlace,
  ownership,
  recordReview,
  type RefMode,
  setProviderRef,
} from "./model/providerRefs";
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

async function setRef(
  t: TestBackend,
  placeId: Id<"places">,
  provider: Provider,
  ref: string,
  mode: RefMode = "attach",
) {
  return await t.run((ctx) =>
    setProviderRef(ctx, { placeId, provider, ref, mode, matchedBy: "editor" }),
  );
}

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

  it("refuses an invalid id and a merged, chained or deleted place", async () => {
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
    const chained = await insertPlace(t, "Chained", {
      mergedInto: b,
      status: "hidden",
    });
    const deleted = await insertPlace(t, "Deleted");
    await t.run((ctx) => ctx.db.delete(deleted));
    const before = await snapshot(t);
    for (const id of [b, chained, deleted])
      await expect(setRef(t, id, "apple", "apple_1")).rejects.toThrow(
        "surviving place",
      );
    expect(await snapshot(t)).toEqual(before);
  });

  it("leaves nothing behind when the mutation fails after writing a reference", async () => {
    const t = newConvexTest();
    const id = await insertPlace(t, "Example Sushi");
    await expect(
      t.run(async (ctx) => {
        await setProviderRef(ctx, {
          placeId: id,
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
      release: OVERTURE_RELEASE,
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
      release: OVERTURE_RELEASE,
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
    const batch = {
      release: OVERTURE_RELEASE,
      places: [catalog("o_1", "apple_1"), catalog("o_2")],
    };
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
        release: OVERTURE_RELEASE,
        places: [catalog("o_1", "apple_1"), { ...catalog("o_2"), lat: 91 }],
      }),
    ).rejects.toThrow("Invalid catalog place");
    expect(await snapshot(t)).toEqual({ places: [], refs: [], reviews: [] });
  });

  it("refuses an Overture record whose Apple id another venue holds, keeping both", async () => {
    const t = newConvexTest();
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [catalog("o_1", "apple_1"), catalog("o_2", "apple_2")],
    });
    const before = await snapshot(t);
    expect(
      await t.mutation(internal.places.storeCatalog, {
        release: OVERTURE_RELEASE,
        places: [catalog("o_2", "apple_1"), catalog("o_3")],
      }),
    ).toEqual({ added: 1, existing: 0, conflicts: 1 });
    const after = await snapshot(t);
    expect(after.places.slice(0, 2)).toEqual(before.places);
    expect(after.refs.slice(0, 4)).toEqual(before.refs);
    await expectProviderRefsConsistent(t);
  });
});

describe("catalog import regressions", () => {
  const loc = { name: "Juniper", city: "Lisbon", lat: 38.72, lng: -9.14 };
  const juniper = { ...loc, overtureId: "o1", kind: "coffee" as const };

  it("legacy verified pair writes both refs on first call", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      await ctx.db.insert("places", {
        ...loc,
        status: "live",
        addedAt: 1,
        appleId: "a1",
      });
    });
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [juniper],
    });
    const args = {
      release: OVERTURE_RELEASE,
      places: [{ ...juniper, appleId: "a1" }],
    };
    await t.mutation(internal.places.storeCatalog, args);
    const a = await t.action(internal.placeRefs.audit, {});
    await t.mutation(internal.places.storeCatalog, args);
    const b = await t.action(internal.placeRefs.audit, {});
    expect([a.places.uniqueIdsWithoutRef, a.refs.refs, b.refs.refs]).toEqual([
      0, 2, 2,
    ]);
  });

  it("a capped target queues a conflict without throwing away the batch", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      const placeId = await ctx.db.insert("places", {
        ...loc,
        status: "live",
        addedAt: 1,
        appleId: "a1",
      });
      for (let i = 0; i < 50; i++)
        await ctx.db.insert("placeProviderRefs", {
          placeId,
          provider: "overture",
          ref: "historical" + i,
          state: "retired",
          matchedBy: "editor",
          matchedAt: 1,
        });
    });
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [juniper],
    });
    const result = await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [
        { ...juniper, overtureId: "other" },
        { ...juniper, appleId: "a1" },
      ],
    });
    expect(result).toMatchObject({ added: 1, conflicts: 1 });
  });

  it("merges into a place at the cap that already holds the pair's Apple id", async () => {
    const t = newConvexTest();
    const curated = await t.run(async (ctx) => {
      const placeId = await ctx.db.insert("places", {
        ...loc,
        status: "live",
        addedAt: 1,
        appleId: "a1",
      });
      await ctx.db.insert("placeProviderRefs", {
        placeId,
        provider: "apple",
        ref: "a1",
        state: "active",
        matchedBy: "editor",
        matchedAt: 1,
      });
      for (let i = 1; i < 50; i++)
        await ctx.db.insert("placeProviderRefs", {
          placeId,
          provider: "apple",
          ref: "historical" + i,
          state: "retired",
          matchedBy: "editor",
          matchedAt: 1,
        });
      return placeId;
    });
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [juniper],
    });
    const result = await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...juniper, appleId: "a1" }],
    });
    expect(result).toEqual({ added: 0, existing: 1, conflicts: 0 });
    const { places, reviews } = await snapshot(t);
    expect(places.find((place) => place.overtureId === "o1")?._id).toBe(
      curated,
    );
    expect(reviews).toEqual([]);
    await expectProviderRefsConsistent(t);
  });

  it("refuses a merge that would leave two active Overture ids on the curated place", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      await ctx.db.insert("places", {
        ...loc,
        status: "live",
        addedAt: 1,
        appleId: "a1",
      });
      const row = await ctx.db.insert("places", {
        ...loc,
        status: "catalog",
        source: "overture",
        addedAt: 1,
        kind: "coffee",
        overtureId: "o2",
      });
      await ctx.db.insert("placeProviderRefs", {
        placeId: row,
        provider: "overture",
        ref: "o1",
        state: "active",
        matchedBy: "import",
        matchedAt: 1,
      });
    });
    const before = await snapshot(t);
    const result = await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...juniper, appleId: "a1" }],
    });
    expect(result).toEqual({ added: 0, existing: 0, conflicts: 1 });
    const after = await snapshot(t);
    expect(after.places).toEqual(before.places);
    expect(after.refs).toEqual(before.refs);
  });

  it("names both places when a merge plan is refused, and undoes the merge", async () => {
    const t = newConvexTest();
    const { curated, row } = await t.run(async (ctx) => {
      const curated = await ctx.db.insert("places", {
        ...loc,
        status: "live",
        addedAt: 1,
        appleId: "a1",
      });
      await ctx.db.insert("placeProviderRefs", {
        placeId: curated,
        provider: "overture",
        ref: "oc",
        state: "active",
        matchedBy: "editor",
        matchedAt: 1,
      });
      const row = await ctx.db.insert("places", {
        ...loc,
        status: "catalog",
        source: "overture",
        addedAt: 1,
        kind: "coffee",
        overtureId: "o1",
      });
      return { curated, row };
    });
    const before = await snapshot(t);
    const result = await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...juniper, appleId: "a1" }],
    });
    expect(result).toEqual({ added: 0, existing: 0, conflicts: 1 });
    const after = await snapshot(t);
    expect(after.places).toEqual(before.places);
    expect(after.refs).toEqual(before.refs);
    expect(after.reviews).toMatchObject([
      { provider: "overture", ref: "o1", placeIds: [curated, row] },
    ]);
  });

  it("adds both places to an open review when a merge plan is refused", async () => {
    const t = newConvexTest();
    const { curated, row, other } = await t.run(async (ctx) => {
      const curated = await ctx.db.insert("places", {
        ...loc,
        status: "live",
        addedAt: 1,
        appleId: "a1",
      });
      await ctx.db.insert("placeProviderRefs", {
        placeId: curated,
        provider: "overture",
        ref: "oc",
        state: "active",
        matchedBy: "editor",
        matchedAt: 1,
      });
      const row = await ctx.db.insert("places", {
        ...loc,
        status: "catalog",
        source: "overture",
        addedAt: 1,
        kind: "coffee",
        overtureId: "o1",
      });
      const other = await ctx.db.insert("places", {
        ...loc,
        status: "live",
        addedAt: 1,
      });
      await ctx.db.insert("placeMatchReviews", {
        reason: "provider_conflict",
        provider: "overture",
        ref: "o1",
        placeIds: [other],
        status: "open",
        createdAt: 1,
      });
      return { curated, row, other };
    });
    const result = await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...juniper, appleId: "a1" }],
    });
    expect(result).toEqual({ added: 0, existing: 0, conflicts: 1 });
    const { reviews } = await snapshot(t);
    expect(reviews).toHaveLength(1);
    expect(new Set(reviews[0]?.placeIds)).toEqual(
      new Set([other, curated, row]),
    );
  });

  it("keeps the refused pair in a full open review", async () => {
    const t = newConvexTest();
    const { curated, row } = await t.run(async (ctx) => {
      const curated = await ctx.db.insert("places", {
        ...loc,
        status: "live",
        addedAt: 1,
        appleId: "a1",
      });
      await ctx.db.insert("placeProviderRefs", {
        placeId: curated,
        provider: "overture",
        ref: "oc",
        state: "active",
        matchedBy: "editor",
        matchedAt: 1,
      });
      const row = await ctx.db.insert("places", {
        ...loc,
        status: "catalog",
        source: "overture",
        addedAt: 1,
        kind: "coffee",
        overtureId: "o1",
      });
      const others = [];
      for (let i = 0; i < 5; i++)
        others.push(
          await ctx.db.insert("places", { ...loc, status: "live", addedAt: 1 }),
        );
      await ctx.db.insert("placeMatchReviews", {
        reason: "provider_conflict",
        provider: "overture",
        ref: "o1",
        placeIds: others,
        status: "open",
        createdAt: 1,
      });
      return { curated, row };
    });
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...juniper, appleId: "a1" }],
    });
    const { reviews } = await snapshot(t);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.placeIds).toHaveLength(5);
    expect(reviews[0]?.placeIds).toEqual(
      expect.arrayContaining([curated, row]),
    );
  });

  it("repeating a refusal that names more places than a review keeps writes nothing", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      const placeIds = [];
      for (let i = 0; i < 7; i++)
        placeIds.push(
          await ctx.db.insert("places", { ...loc, status: "live", addedAt: 1 }),
        );
      const draft = {
        reason: "possible_duplicate" as const,
        provider: "overture" as const,
        ref: "o1",
        placeIds,
      };
      await recordReview(ctx, draft);
      const patch = vi.spyOn(ctx.db, "patch");
      const insert = vi.spyOn(ctx.db, "insert");
      await recordReview(ctx, draft);
      expect(patch).not.toHaveBeenCalled();
      expect(insert).not.toHaveBeenCalled();
    });
  });

  it("a replay of an id retired in place leaves catalog data alone", async () => {
    const t = newConvexTest();
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [juniper],
    });
    await t.run(async (ctx) => {
      const place = await ctx.db.query("places").first();
      if (place === null) throw new Error("no place");
      await setProviderRef(ctx, {
        placeId: place._id,
        provider: "overture",
        ref: "o1",
        mode: "retire",
        matchedBy: "editor",
      });
    });
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...juniper, name: "Replayed" }],
    });
    expect((await t.run((ctx) => ctx.db.query("places").first()))?.name).toBe(
      "Juniper",
    );
  });

  it("retired overture replay cannot overwrite active catalog data", async () => {
    const t = newConvexTest();
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [juniper],
    });
    await t.run(async (ctx) => {
      const place = await ctx.db.query("places").first();
      if (place === null) throw new Error("no place");
      await setProviderRef(ctx, {
        placeId: place._id,
        provider: "overture",
        ref: "o2",
        mode: "replace",
        matchedBy: "editor",
      });
    });
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...juniper, overtureId: "o2", name: "New Name" }],
    });
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [juniper],
    });
    expect((await t.run((ctx) => ctx.db.query("places").first()))?.name).toBe(
      "New Name",
    );
  });
});

describe("retired ids in a catalog import", () => {
  const c = {
    name: "Juniper",
    city: "Lisbon",
    lat: 38.72,
    lng: -9.14,
    overtureId: "o1",
    kind: "coffee" as const,
  };

  it("a retired id with no replacement cannot refresh the catalog", async () => {
    const t = newConvexTest();
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [c],
    });
    await t.run(async (ctx) => {
      const place = await ctx.db.query("places").first();
      if (!place) throw Error();
      await setProviderRef(ctx, {
        placeId: place._id,
        provider: "overture",
        ref: "o1",
        mode: "retire",
        matchedBy: "editor",
      });
    });
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...c, name: "Stale", lat: 41 }],
    });
    expect(await t.run((ctx) => ctx.db.query("places").first())).toMatchObject({
      name: c.name,
      lat: c.lat,
    });
  });

  it("a retired overture id cannot merge the current catalog venue into a different Apple venue", async () => {
    const t = newConvexTest();
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [c],
    });
    await t.run(async (ctx) => {
      const place = await ctx.db.query("places").first();
      if (!place) throw Error();
      await setProviderRef(ctx, {
        placeId: place._id,
        provider: "overture",
        ref: "o2",
        mode: "replace",
        matchedBy: "editor",
      });
    });
    await t.mutation(internal.places.store, {
      city: "Porto",
      places: [{ name: "Other", lat: 41, lng: -8, appleId: "a1" }],
    });
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...c, appleId: "a1" }],
    });
    const owner = await t.run((ctx) =>
      ctx.db
        .query("places")
        .withIndex("by_overture_id", (q) => q.eq("overtureId", "o2"))
        .unique(),
    );
    expect(owner?.name).toBe("Juniper");
  });

  it("retired Overture replay cannot attach an unclaimed Apple ID", async () => {
    const t = newConvexTest();
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [c],
    });
    await t.run(async (ctx) => {
      const place = await ctx.db.query("places").first();
      if (!place) throw Error();
      await setProviderRef(ctx, {
        placeId: place._id,
        provider: "overture",
        ref: "o2",
        mode: "replace",
        matchedBy: "editor",
      });
    });
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...c, appleId: "newApple" }],
    });
    expect(
      (await t.run((ctx) => ctx.db.query("places").first()))?.appleId,
    ).toBeUndefined();
  });

  it("a retired Apple ID cannot promote a catalog venue and move it", async () => {
    const t = newConvexTest();
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...c, appleId: "a1" }],
    });
    await t.run(async (ctx) => {
      const place = await ctx.db.query("places").first();
      if (!place) throw Error();
      await setProviderRef(ctx, {
        placeId: place._id,
        provider: "apple",
        ref: "a2",
        mode: "replace",
        matchedBy: "editor",
      });
    });
    await t.mutation(internal.places.store, {
      city: "Porto",
      places: [{ name: "Other", lat: 41, lng: -8, appleId: "a1" }],
    });
    expect(await t.run((ctx) => ctx.db.query("places").first())).toMatchObject({
      name: "Juniper",
      city: "Lisbon",
      status: "catalog",
      appleId: "a2",
    });
  });

  it("a current Apple id cannot carry catalog fields for a retired Overture id", async () => {
    const t = newConvexTest();
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...c, appleId: "a1" }],
    });
    await t.run(async (ctx) => {
      const place = await ctx.db.query("places").first();
      if (!place) throw Error();
      await setProviderRef(ctx, {
        placeId: place._id,
        provider: "overture",
        ref: "o2",
        mode: "replace",
        matchedBy: "editor",
      });
    });
    const report = await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [
        {
          ...c,
          appleId: "a1",
          name: "Stale",
          lat: 41,
          lng: -8,
          city: "Porto",
          kind: "drinks",
        },
      ],
    });
    expect(report).toEqual({ added: 0, existing: 1, conflicts: 0 });
    expect(await t.run((ctx) => ctx.db.query("places").first())).toMatchObject({
      name: "Juniper",
      city: "Lisbon",
      lat: 38.72,
      kind: "coffee",
      overtureId: "o2",
      appleId: "a1",
    });
    await expectProviderRefsConsistent(t);
  });

  it("a retired id that would drop a new id records it for review", async () => {
    const t = newConvexTest();
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...c, appleId: "a1" }],
    });
    await t.run(async (ctx) => {
      const place = await ctx.db.query("places").first();
      if (!place) throw Error();
      await setProviderRef(ctx, {
        placeId: place._id,
        provider: "apple",
        ref: "a2",
        mode: "replace",
        matchedBy: "editor",
      });
    });
    const before = await snapshot(t);
    const report = await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...c, overtureId: "oNew", appleId: "a1" }],
    });
    expect(report).toEqual({ added: 0, existing: 0, conflicts: 1 });
    const after = await snapshot(t);
    expect(after.places).toEqual(before.places);
    expect(after.refs).toEqual(before.refs);
    expect(after.reviews).toMatchObject([
      {
        reason: "provider_conflict",
        provider: "apple",
        ref: "a1",
        placeIds: before.places.map((place) => place._id),
      },
    ]);
  });

  it("keeps both venues and records the retired Overture id for review", async () => {
    const t = newConvexTest();
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [c],
    });
    await t.run(async (ctx) => {
      const place = await ctx.db.query("places").first();
      if (!place) throw Error();
      await setProviderRef(ctx, {
        placeId: place._id,
        provider: "overture",
        ref: "o2",
        mode: "replace",
        matchedBy: "editor",
      });
    });
    await t.mutation(internal.places.store, {
      city: "Porto",
      places: [{ name: "Other", lat: 41, lng: -8, appleId: "a1" }],
    });
    const before = await snapshot(t);
    const result = await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...c, appleId: "a1" }],
    });
    expect(result).toEqual({ added: 0, existing: 0, conflicts: 1 });
    const after = await snapshot(t);
    expect(after.places).toEqual(before.places);
    expect(after.refs).toEqual(before.refs);
    expect(after.reviews).toMatchObject([
      {
        reason: "provider_conflict",
        provider: "overture",
        ref: "o1",
        placeIds: expect.arrayContaining(
          before.places.map((place) => place._id),
        ),
      },
    ]);
    await expectProviderRefsConsistent(t);
  });

  it("a retired Apple id cannot merge a catalog venue into the curated venue that retired it", async () => {
    const t = newConvexTest();
    const curated = await t.run(async (ctx) => {
      const placeId = await ctx.db.insert("places", {
        name: "Other",
        city: "Porto",
        lat: 41,
        lng: -8,
        status: "live",
        addedAt: 1,
        appleId: "a1",
      });
      await setProviderRef(ctx, {
        placeId,
        provider: "apple",
        ref: "a2",
        mode: "replace",
        matchedBy: "editor",
      });
      return placeId;
    });
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [c],
    });
    const before = await snapshot(t);
    const result = await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...c, appleId: "a1" }],
    });
    expect(result).toEqual({ added: 0, existing: 0, conflicts: 1 });
    const after = await snapshot(t);
    expect(after.places).toEqual(before.places);
    expect(after.refs).toEqual(before.refs);
    const juniper = after.places.find((place) => place.overtureId === "o1");
    expect(juniper).toMatchObject({ name: "Juniper", status: "catalog" });
    expect(juniper?.mergedInto).toBeUndefined();
    expect(after.reviews).toMatchObject([
      {
        reason: "provider_conflict",
        provider: "apple",
        ref: "a1",
        placeIds: expect.arrayContaining([curated, juniper?._id]),
      },
    ]);
    await expectProviderRefsConsistent(t);
  });
});
