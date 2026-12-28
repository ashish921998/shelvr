import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import type { Provider } from "./model/placeRefFields";
import {
  finishMerge,
  importAsPreviewed,
  importedPair,
  insertLinks,
  linksOf,
  merge,
  METRES,
  openReviewOf,
  type Pair,
  pairConfirmed,
  placeById,
  previewPair,
  reasonsOf,
  refsByKey,
  settle,
  startMerge,
} from "./placeIdentity.test.helpers";
import { seedLisbon } from "./placeImportPreview.test.helpers";
import {
  catalogOf,
  datasetOf,
  importAll,
  named,
  RELEASES,
  reviews,
  startImport,
  venues,
} from "./placeImports.test.helpers";
import { insertPlace } from "./placeRefs.test.helpers";
import {
  confirmed,
  expectAuditsClean,
  hideRun,
  hideVenues,
  previewOf,
  restoreOf,
  run,
  searcher,
  startOf,
  venueNamed,
  wholeDatabase,
} from "./placeVisibility.test.helpers";
import schema from "./schema";
import { newConvexTest, signedInUser, type TestBackend } from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  vi.useRealTimers();
});

const { placeMerges } = internal;
const ALL_TABLES = Object.keys(schema.tables) as TableNames[];
const CASTELO = named("a", "Castelo Sintetico", { address: "Rua do Castelo" });
const CASTLE = named("b", "Synthetic Castle", {
  lat: 38.72 + 200 * METRES,
  address: "Castle Street",
});
const KEEP_A = [{ provider: "overture" as const, ref: "a" }];
const KEEP_B = [{ provider: "overture" as const, ref: "b" }];

async function castles() {
  const t = newConvexTest();
  await seedLisbon(t);
  const pair = await importedPair(t, CASTELO, CASTLE);
  return { t, ...pair, pair: { ...pair, keep: KEEP_A } };
}

const insertRow = <T extends "placeProviderRefs" | "placeMatchReviews">(
  t: TestBackend,
  table: T,
  row: Omit<Doc<T>, "_id" | "_creationTime">,
) => t.run((ctx) => ctx.db.insert(table, row as never));

const attachRef = (
  t: TestBackend,
  placeId: Id<"places">,
  provider: Provider,
  ref: string,
  state: "active" | "retired" = "active",
) =>
  insertRow(t, "placeProviderRefs", {
    placeId,
    provider,
    ref,
    state,
    matchedBy: "import",
    matchedAt: 1,
  });

const SELECTIONS = [{ approved: true }, { approved: false, pickedAt: 1 }];

const select = (
  t: TestBackend,
  placeId: Id<"places">,
  chosen: (typeof SELECTIONS)[number],
) =>
  t.run(async (ctx) => {
    const [city] = await ctx.db.query("cities").collect();
    await ctx.db.insert("placeSelections", {
      placeId,
      cityId: city._id,
      vibes: [],
      occasions: [],
      groups: [],
      dayparts: [],
      updatedAt: 1,
      ...chosen,
    });
  });

describe("previewing a merge", () => {
  it("shows both venues, needs a choice of id and writes nothing", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    const before = await wholeDatabase(t, ALL_TABLES);
    const undecided = await previewPair(t, { survivorId, loserId });
    expect(undecided.collisions).toEqual([
      { provider: "overture", survivor: "a", loser: "b" },
    ]);
    expect(reasonsOf(undecided.blocks)).toEqual(["choose_ids"]);
    expect(undecided.confirmation).toBeUndefined();
    const ready = await previewPair(t, pair);
    expect(ready).toMatchObject({
      survivor: { name: "Castelo Sintetico" },
      loser: { name: "Synthetic Castle" },
      warnings: [],
      moved: [
        { provider: "overture", ref: "b", was: "active", now: "retired" },
      ],
      blocks: [],
    });
    expect(ready.km).toBeCloseTo(0.2, 2);
    expect(await wholeDatabase(t, ALL_TABLES)).toEqual(before);
    await expect(
      previewPair(t, { ...pair, keep: [{ provider: "google", ref: "x" }] }),
    ).rejects.toThrow("do not collide");
    const wrong = await previewPair(t, {
      ...pair,
      keep: [{ provider: "overture", ref: "c" }],
    });
    expect(reasonsOf(wrong.blocks)).toEqual(["choose_ids"]);
  });

  it("warns about a different kind and a long distance", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const pair = await importedPair(
      t,
      CASTELO,
      named("b", "Synthetic Hotel", {
        lat: 38.73,
        path: ["lodging", "hotel"],
      }),
    );
    expect((await previewPair(t, { ...pair, keep: KEEP_A })).warnings).toEqual([
      "far_apart",
      "different_kind",
    ]);
  });
});

describe("merging", () => {
  it("moves the ids, hides the loser and keeps the facts of both", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    const survivor = await placeById(t, survivorId);
    const loser = await placeById(t, loserId);
    const facts = () =>
      t.run((ctx) => ctx.db.query("placeFieldSources").collect());
    const before = await facts();
    const refs = await refsByKey(t);
    const search = await searcher(t);
    expect(await search("castle")).toEqual(["Synthetic Castle"]);
    const done = await merge(t, pair);
    expect(done).toMatchObject({
      state: "completed",
      reason: "The same place",
      moved: [
        {
          provider: "overture",
          ref: "b",
          from: loserId,
          was: "active",
          now: "retired",
          matchedBy: "import",
          matchedAt: refs["overture b"].matchedAt,
        },
      ],
    });
    expect(await placeById(t, survivorId)).toEqual(survivor);
    const { overtureId: _, ...kept } = loser;
    expect(await placeById(t, loserId)).toEqual({
      ...kept,
      mergedInto: survivorId,
      status: "hidden",
    });
    expect(await facts()).toEqual(before);
    expect(await refsByKey(t)).toMatchObject({
      "overture a": { placeId: survivorId, state: "active" },
      "overture b": {
        placeId: survivorId,
        state: "retired",
        newestRelease: refs["overture b"].newestRelease,
      },
    });
    expect(await search("castle")).toEqual([]);
    expect(await search("castelo")).toEqual(["Castelo Sintetico"]);
    await expectAuditsClean(t);
  });

  it("makes the loser's id current when the operator keeps that one", async () => {
    const { t, pair, survivorId } = await castles();
    const done = await merge(t, { ...pair, keep: KEEP_B });
    expect(done.replaced).toEqual([{ provider: "overture", ref: "a" }]);
    expect((await placeById(t, survivorId)).overtureId).toBe("b");
    expect(await refsByKey(t)).toMatchObject({
      "overture a": { state: "retired", matchedBy: "editor" },
      "overture b": { state: "active" },
    });
    await expectAuditsClean(t);
  });

  it("carries over an id that only the loser has, and needs no choice", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [CASTELO]);
    const survivorId = (await venueNamed(t, "Castelo Sintetico"))._id;
    await importAll(t, [{ ...CASTLE, ref: "4".repeat(24) }], {
      provider: "foursquare",
    });
    const loserId = (await venueNamed(t, "Synthetic Castle"))._id;
    const pair = { survivorId, loserId };
    expect((await previewPair(t, pair)).collisions).toEqual([]);
    await merge(t, pair);
    expect((await refsByKey(t))[`foursquare ${"4".repeat(24)}`]).toMatchObject({
      placeId: survivorId,
      state: "active",
    });
    await expectAuditsClean(t);
  });

  it("keeps retired ids retired", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    await attachRef(t, loserId, "overture", "old", "retired");
    await merge(t, pair);
    expect((await refsByKey(t))["overture old"]).toMatchObject({
      placeId: survivorId,
      state: "retired",
    });
  });

  it("keeps one hop when the loser already stands for others", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    await importAll(t, [named("c", "Chateau", { lat: 38.725 })]);
    await importAll(t, [named("d", "Burg", { lat: 38.726 })]);
    const third = (await venueNamed(t, "Chateau"))._id;
    const fourth = (await venueNamed(t, "Burg"))._id;
    await merge(t, { survivorId: loserId, loserId: third, keep: KEEP_B });
    const second = await merge(t, pair);
    expect(second.redirects).toEqual([third]);
    await merge(t, {
      survivorId: fourth,
      loserId: survivorId,
      keep: [{ provider: "overture", ref: "d" }],
    });
    for (const id of [survivorId, loserId, third])
      expect((await placeById(t, id)).mergedInto).toBe(fourth);
    const refs = await refsByKey(t);
    for (const ref of ["a", "b", "c", "d"])
      expect(refs[`overture ${ref}`]).toMatchObject({
        placeId: fourth,
        state: ref === "d" ? "active" : "retired",
      });
    await expectAuditsClean(t);
  });

  it("keeps the survivor's locks and carries deadlines and proposals over", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    const propose = (
      placeId: Id<"places">,
      source: "editor" | "official",
      group: { field: string; priceLevel?: number; name?: string },
      expiresAt?: number,
    ) =>
      t.mutation(internal.placeProvenance.propose, {
        placeId,
        source,
        observedAt: Date.now(),
        ...(expiresAt === undefined ? {} : { expiresAt }),
        groups: [group],
      });
    await propose(survivorId, "editor", {
      field: "identity",
      name: "Castelo Certo",
    });
    await propose(
      loserId,
      "official",
      { field: "price", priceLevel: 2 },
      Date.now() + 1000,
    );
    const conflict = await insertRow(t, "placeMatchReviews", {
      reason: "value_conflict",
      placeIds: [loserId],
      placeId: loserId,
      field: "hours",
      proposedSource: "official",
      proposedObservedAt: 5,
      proposedExpiresAt: Date.now() + 1000,
      status: "open",
      createdAt: 5,
    });
    await merge(t, pair);
    await importAll(t, [CASTELO, CASTLE]);
    expect(await placeById(t, survivorId)).toMatchObject({
      name: "Castelo Certo",
    });
    const history = await t.run((ctx) =>
      ctx.db.query("placeFieldExpirations").collect(),
    );
    expect(
      history
        .filter(({ placeId }) => placeId === survivorId)
        .map(({ field, source }) => `${field} ${source}`),
    ).toEqual(expect.arrayContaining(["price official", "hours official"]));
    expect((await t.run((ctx) => ctx.db.get(conflict)))?.status).toBe(
      "resolved",
    );
  });

  it("settles an id that only the two venues shared", async () => {
    const t = newConvexTest();
    const survivorId = await insertPlace(t, "Bar", {
      status: "catalog",
      overtureId: "shared",
    });
    const loserId = await insertPlace(t, "Bar Dois", {
      status: "catalog",
      overtureId: "shared",
    });
    const thirdId = await insertPlace(t, "Bar Tres", {
      status: "catalog",
      overtureId: "shared",
    });
    await t.mutation(internal.placeRefs.backfillPage, { cursor: null });
    await openReviewOf(t, "shared", "possible_duplicate");
    const first = await merge(t, { survivorId, loserId });
    expect(first.moved).toMatchObject([{ ref: "shared", now: "shared" }]);
    expect(
      new Set((await openReviewOf(t, "shared", "possible_duplicate")).placeIds),
    ).toEqual(new Set([survivorId, thirdId]));
    await merge(t, { survivorId, loserId: thirdId });
    expect((await reviews(t)).map(({ status }) => status)).toEqual([
      "resolved",
    ]);
    expect((await refsByKey(t))["overture shared"]).toMatchObject({
      placeId: survivorId,
      state: "active",
    });
    expect(
      (await venues(t)).map(({ overtureId }) => overtureId ?? null),
    ).toEqual(["shared", null, null]);
    await expectAuditsClean(t);
  });
});

describe("open reviews", () => {
  it("point to the survivor in every page, and keep their question", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    const other = await insertPlace(t, "Other", { status: "catalog" });
    const review = (placeIds: Id<"places">[], ref: string, reason: string) =>
      insertRow(t, "placeMatchReviews", {
        reason: reason as "ambiguous_match",
        placeIds,
        provider: "overture",
        ref,
        status: "open",
        createdAt: 1,
      });
    for (let i = 0; i < 120; i++)
      await review([other], `noise-${i}`, "ambiguous_match");
    const both = await review(
      [loserId, other, survivorId],
      "r1",
      "ambiguous_match",
    );
    const partial = await review([other], "r2", "incomplete_candidates");
    const city = await review([loserId], "b", "unknown_city");
    const { mergeId } = await startMerge(t, pair, await pairConfirmed(t, pair));
    const step = await t.mutation(placeMerges.advance, { mergeId });
    expect(step).toMatchObject({
      state: "reviews",
      results: { reviewsRead: 100 },
    });
    const done = await finishMerge(t, mergeId);
    expect(done.results).toMatchObject({ reviewsRead: 123, reviewsMoved: 2 });
    const held = async (id: Id<"placeMatchReviews">) =>
      await t.run((ctx) => ctx.db.get(id));
    expect(await held(both)).toMatchObject({
      placeIds: [survivorId, other],
      status: "open",
    });
    expect(await held(partial)).toMatchObject({
      placeIds: [other],
      status: "open",
    });
    expect(await held(city)).toMatchObject({
      placeIds: [survivorId],
      status: "open",
    });
  });

  it("of a duplicate whose five suggestions leave the loser out still close", async () => {
    const { t, pair, loserId } = await castles();
    const others: Id<"places">[] = [];
    for (let i = 0; i < 5; i++)
      others.push(await insertPlace(t, `Other ${i}`, { status: "catalog" }));
    const id = await insertRow(t, "placeMatchReviews", {
      reason: "possible_duplicate",
      placeIds: others,
      provider: "overture",
      ref: "b",
      status: "open",
      createdAt: 1,
    });
    expect(others).not.toContain(loserId);
    await merge(t, pair);
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe("resolved");
  });

  it("can be settled with the survivor after the merge", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const pair = await importedPair(t, CASTELO, CASTLE);
    await importAll(t, [CASTELO, CASTLE, { ...CASTLE, ref: "c" }]);
    const review = await openReviewOf(t, "c", "provider_conflict");
    await merge(t, { ...pair, keep: KEEP_A });
    await settle(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: pair.survivorId,
      id: "keep",
    });
    const before = await catalogOf(t);
    await importAll(t, [CASTELO, CASTLE, { ...CASTLE, ref: "c" }]);
    expect(await catalogOf(t)).toEqual(before);
    await expectAuditsClean(t);
  });
});

describe("what cannot be merged", () => {
  const blocked = async (t: TestBackend, pair: Pair) => {
    const before = await wholeDatabase(t, ALL_TABLES);
    const { blocks, confirmation } = await previewPair(t, pair);
    expect(confirmation).toBeUndefined();
    await expect(startMerge(t, pair, "0".repeat(64))).rejects.toThrow(
      blocks[0].reason,
    );
    expect(await wholeDatabase(t, ALL_TABLES)).toEqual(before);
    return blocks.map(({ venue, reason }) => `${venue} ${reason}`);
  };
  const patch = (
    t: TestBackend,
    id: Id<"places">,
    fields: Partial<Doc<"places">>,
  ) => t.run((ctx) => ctx.db.patch(id, fields));

  it("a venue into itself or into its own duplicate", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    expect(await blocked(t, { survivorId, loserId: survivorId })).toContain(
      "pair same_venue",
    );
    await merge(t, pair);
    expect(
      await blocked(t, { survivorId: loserId, loserId: survivorId }),
    ).toEqual(["survivor merged"]);
    expect(await blocked(t, { survivorId, loserId })).toEqual(["loser merged"]);
  });

  it.each([
    ["live", { status: "live" }],
    ["hidden_elsewhere", { status: "hidden" }],
    ["apple_pending", { appleId: "I-1" }],
    ["apple_pending", { category: "Restaurant" }],
    ["editorial", { pickedAt: 1 }],
    ["editorial", { verification: "editor" }],
    ["editorial", { sources: [{ url: "https://example.com" }] }],
  ] as const)("a venue that is %s", async (reason, fields) => {
    for (const side of ["survivor", "loser"] as const) {
      const { t, pair } = await castles();
      await patch(t, pair[`${side}Id`], fields as Partial<Doc<"places">>);
      expect(await blocked(t, pair)).toEqual([`${side} ${reason}`]);
    }
  });

  it("a venue with a retired Apple id, an Apple fact or an Apple redirect", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    const ref = await attachRef(t, loserId, "apple", "I-1", "retired");
    expect(await blocked(t, pair)).toEqual(["loser apple_pending"]);
    await t.run((ctx) => ctx.db.delete(ref));
    const fact = await t.run((ctx) =>
      ctx.db.insert("placeFieldSources", {
        placeId: survivorId,
        field: "price",
        source: "apple",
        observedAt: 1,
      }),
    );
    expect(await blocked(t, pair)).toEqual(["survivor apple_pending"]);
    await t.run((ctx) => ctx.db.delete(fact));
    await insertPlace(t, "Once Apple", {
      status: "hidden",
      mergedInto: loserId,
      appleId: "I-2",
    });
    expect(await blocked(t, pair)).toEqual(["loser apple_pending"]);
  });

  it("an editor's venue away, though it may survive", async () => {
    const { t, survivorId, loserId } = await castles();
    await t.mutation(internal.placeProvenance.propose, {
      placeId: loserId,
      source: "editor",
      observedAt: Date.now(),
      groups: [{ field: "identity", name: "Checked Castle" }],
    });
    expect(await blocked(t, { survivorId, loserId, keep: KEEP_A })).toEqual([
      "loser editorial",
    ]);
    await merge(t, {
      survivorId: loserId,
      loserId: survivorId,
      keep: KEEP_B,
    });
  });

  it.each(SELECTIONS)("a loser that an editor selected: %o", async (chosen) => {
    const { t, pair, survivorId, loserId } = await castles();
    await select(t, loserId, chosen);
    expect(await blocked(t, pair)).toEqual(["loser editorial"]);
    await merge(t, {
      survivorId: loserId,
      loserId: survivorId,
      keep: KEEP_B,
    });
  });

  it("an id that a third venue also claims, or a broken merge", async () => {
    const { t, pair, loserId } = await castles();
    const third = await insertPlace(t, "Third", {
      status: "catalog",
      overtureId: "b",
    });
    expect(await blocked(t, pair)).toEqual(["pair id_claimed_elsewhere"]);
    await patch(t, third, { mergedInto: third, status: "hidden" });
    expect(await blocked(t, pair)).toEqual(["pair broken_owner"]);
    expect((await placeById(t, loserId)).status).toBe("catalog");
  });

  it("with an id to retire that a third venue also claims", async () => {
    const { t, pair } = await castles();
    await t.run(async (ctx) => {
      for (const ref of await ctx.db.query("placeProviderRefs").collect())
        if (ref.ref === "a") await ctx.db.delete(ref._id);
    });
    await insertPlace(t, "Third", { status: "catalog", overtureId: "a" });
    const seen = await previewPair(t, { ...pair, keep: KEEP_B });
    expect(reasonsOf(seen.blocks)).toEqual(["id_claimed_elsewhere"]);
    expect(seen.confirmation).toBeUndefined();
  });

  it("venues in different places or with too many rows", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    await patch(t, loserId, { lat: 41.15 });
    expect(await blocked(t, pair)).toEqual(["pair too_far"]);
    await patch(t, loserId, { lat: 38.72 });
    for (let i = 0; i < 48; i++)
      await attachRef(t, survivorId, "overture", `old-${i}`, "retired");
    await pairConfirmed(t, pair);
    await attachRef(t, survivorId, "overture", "old-48", "retired");
    expect(await blocked(t, pair)).toEqual(["pair too_many_references"]);
    for (let i = 0; i < 51; i++)
      await insertPlace(t, `Redirect ${i}`, {
        status: "hidden",
        mergedInto: loserId,
      });
    expect(await blocked(t, pair)).toEqual(["loser unverifiable"]);
  });

  it("a survivor without room, counting an id that only the venue names", async () => {
    const { t, pair, survivorId } = await castles();
    const { _id } = (await refsByKey(t))["overture a"];
    await t.run((ctx) => ctx.db.delete(_id));
    for (let i = 0; i < 48; i++)
      await attachRef(t, survivorId, "overture", `old-${i}`, "retired");
    const last = await attachRef(t, survivorId, "overture", "last", "retired");
    expect(await blocked(t, pair)).toEqual(["pair too_many_references"]);
    await t.run((ctx) => ctx.db.delete(last));
    await merge(t, pair);
    expect((await refsByKey(t))["overture b"]).toMatchObject({
      placeId: survivorId,
      state: "retired",
    });
  });

  it("venues that together would leave the survivor too large to check", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    for (let i = 0; i < 49; i++)
      await insertPlace(t, `Redirect ${i}`, {
        status: "hidden",
        mergedInto: survivorId,
      });
    await pairConfirmed(t, pair);
    await insertPlace(t, "Last redirect", {
      status: "hidden",
      mergedInto: loserId,
    });
    expect(await blocked(t, pair)).toEqual(["pair too_many_redirects"]);
    await t.run(async (ctx) => {
      for (const [placeId, count] of [
        [survivorId, 200],
        [loserId, 1],
      ] as const)
        for (let i = 0; i < count; i++)
          await ctx.db.insert("placeFieldExpirations", {
            placeId,
            field: `${placeId} ${i}`,
            source: "overture",
            observedAt: 1,
          });
    });
    expect(await blocked(t, pair)).toEqual([
      "pair too_many_redirects",
      "pair too_much_history",
    ]);
  });
});

describe("hiding and restoring around a merge", () => {
  it("refuses a hidden venue, and never brings a merged one back", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    const first = await run(t, hideVenues(loserId));
    expect((await previewPair(t, pair)).blocks).toMatchObject([
      { venue: "loser", reason: "hidden_by_operation" },
    ]);
    await run(t, restoreOf(first.operationId));
    await merge(t, pair);
    const again = await previewOf(t, restoreOf(first.operationId));
    expect(again).toMatchObject({ eligible: 0, planned: { merged: 1 } });
    const { importRunId } = await placeById(t, survivorId);
    if (importRunId === undefined) throw new Error("No import");
    expect(await previewOf(t, hideRun(importRunId))).toMatchObject({
      eligible: 0,
      planned: { merged: 1, redirect_target: 1 },
    });
    await expectAuditsClean(t);
  });
});

describe("overlapping work", () => {
  it("waits for an import and a visibility operation, and they wait for it", async () => {
    const { t, pair, survivorId } = await castles();
    const confirmation = await pairConfirmed(t, pair);
    const later = await datasetOf([named("z", "Later")]);
    const { runId } = await startImport(t, later);
    await t.mutation(internal.placeImports.pause, { runId });
    await expect(startMerge(t, pair, confirmation)).rejects.toThrow(
      "still paused",
    );
    await t.mutation(internal.placeImports.cancel, { runId });
    const target = hideVenues(survivorId);
    const hide = await confirmed(t, target);
    const { operationId } = await startOf(t, target, hide);
    await expect(startMerge(t, pair, confirmation)).rejects.toThrow(
      "still checking",
    );
    await t.mutation(internal.placeVisibility.cancel, { operationId });
    const { mergeId } = await startMerge(t, pair, confirmation);
    await expect(startImport(t, later)).rejects.toThrow("has not finished");
    await expect(previewOf(t, target)).rejects.toThrow("has not finished");
    await expect(previewPair(t, pair)).rejects.toThrow("has not finished");
    await finishMerge(t, mergeId);
    await startImport(t, later);
  });

  it("lets one of two operators win", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    const reversed = { survivorId: loserId, loserId: survivorId, keep: KEEP_A };
    const one = await pairConfirmed(t, pair);
    const two = await pairConfirmed(t, reversed);
    const settled = await Promise.allSettled([
      startMerge(t, pair, one),
      startMerge(t, reversed, two),
    ]);
    expect(settled.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(
      (await venues(t)).filter((place) => place.mergedInto === undefined),
    ).toHaveLength(1);
  });

  it("refuses a confirmation after a change, for another pair or without a reason", async () => {
    const { t, pair, survivorId } = await castles();
    const stale = await pairConfirmed(t, pair);
    await attachRef(t, survivorId, "google", "g-1");
    await expect(startMerge(t, pair, stale)).rejects.toThrow("Preview again");
    const fresh = await pairConfirmed(t, pair);
    await expect(
      startMerge(t, { ...pair, keep: KEEP_B }, fresh),
    ).rejects.toThrow("Preview again");
    await expect(startMerge(t, pair, fresh, " ")).rejects.toThrow(
      "Give a reason",
    );
    await expect(startMerge(t, pair, "yes")).rejects.toThrow(
      "Pass the confirmation",
    );
  });

  it("does not repeat a merge when its answer was lost", async () => {
    const { t, pair } = await castles();
    const confirmation = await pairConfirmed(t, pair);
    const first = await startMerge(t, pair, confirmation);
    const after = await wholeDatabase(t, ALL_TABLES);
    expect(await startMerge(t, pair, confirmation)).toEqual(first);
    expect(await wholeDatabase(t, ALL_TABLES)).toEqual(after);
    await expect(
      startMerge(t, { ...pair, keep: KEEP_B }, confirmation),
    ).rejects.toThrow("another merge");
    const done = await finishMerge(t, first.mergeId);
    expect(await finishMerge(t, first.mergeId)).toEqual(done);
  });
});

describe("the audit", () => {
  it("reads smaller pages when merges moved many ids", async () => {
    const { t, pair } = await castles();
    await merge(t, pair);
    await t.run(async (ctx) => {
      const done = await ctx.db.query("placeMerges").first();
      if (done === null) throw new Error("No merge");
      const { _id, _creationTime, ...row } = done;
      const moved = Array.from({ length: 49 }, () => row.moved[0]);
      for (let i = 0; i < 24; i++)
        await ctx.db.insert("placeMerges", {
          ...row,
          moved,
          confirmation: `${_id} ${_creationTime} ${i}`,
        });
    });
    expect(
      await t.query(placeMerges.auditMergesPage, { cursor: null }),
    ).toEqual({ kind: "overBudget" });
    await expectAuditsClean(t);
  });
});

describe("the older catalog writer", () => {
  const storeVerified = (t: TestBackend) =>
    t.mutation(internal.places.storeCatalog, {
      release: RELEASES.newer,
      places: [
        {
          name: "Castelo Sintetico",
          city: "Lisbon",
          lat: 38.72,
          lng: -9.14,
          kind: "coffee",
          overtureId: "a",
          appleId: "I-1",
        },
      ],
    });

  it.each(SELECTIONS)(
    "never merges away a venue that an editor selected: %o",
    async (chosen) => {
      const { t, survivorId: selected } = await castles();
      await t.mutation(internal.places.store, {
        city: "Lisbon",
        places: [{ name: "Castelo", lat: 38.72, lng: -9.14, appleId: "I-1" }],
      });
      await select(t, selected, chosen);
      const before = await placeById(t, selected);
      expect(await storeVerified(t)).toMatchObject({ conflicts: 1 });
      expect(await placeById(t, selected)).toEqual(before);
    },
  );

  it("waits for a merge and never merges its survivor away", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    await t.mutation(internal.places.store, {
      city: "Lisbon",
      places: [{ name: "Castelo", lat: 38.72, lng: -9.14, appleId: "I-1" }],
    });
    const send = () => storeVerified(t);
    const { mergeId } = await startMerge(t, pair, await pairConfirmed(t, pair));
    await expect(send()).rejects.toThrow("has not finished");
    await finishMerge(t, mergeId);
    expect(await send()).toMatchObject({ conflicts: 1 });
    expect((await placeById(t, survivorId)).mergedInto).toBeUndefined();
    expect((await placeById(t, loserId)).mergedInto).toBe(survivorId);
    await expectAuditsClean(t);
  });
});

describe("private links", () => {
  it("move in pages, change nothing else and survive an interruption", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    const { userId } = await signedInUser(t);
    const other = await signedInUser(t);
    const matchedRef = { provider: "overture" as const, ref: "b" };
    await insertLinks(t, userId, loserId, 70, { matchedRef });
    await insertLinks(t, other.userId, loserId, 5, {
      matchedRef: { provider: "overture", ref: "unknown" },
    });
    await insertLinks(t, other.userId, survivorId, 1);
    const before = await linksOf(t);
    const { mergeId } = await startMerge(t, pair, await pairConfirmed(t, pair));
    await t.mutation(placeMerges.advance, { mergeId });
    const partway = await t.mutation(placeMerges.advance, { mergeId });
    expect(partway).toMatchObject({
      state: "links",
      results: { linksMoved: 50 },
    });
    const done = await finishMerge(t, mergeId);
    expect(done.results).toMatchObject({
      linksMoved: 75,
      linksOfDeletedAccounts: 0,
      linksToCheck: 5,
    });
    expect(await linksOf(t)).toEqual(
      before.map((link) => ({ ...link, placeId: survivorId })),
    );
    await expectAuditsClean(t);
  });

  it("of an account that is being deleted are left to its deletion", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    const leaving = await signedInUser(t);
    const staying = await signedInUser(t);
    await insertLinks(t, leaving.userId, loserId, 60);
    await insertLinks(t, staying.userId, loserId, 60);
    await leaving.t.mutation(api.users.deleteCurrentUserAccount, {});
    const before = (await linksOf(t)).filter(
      ({ userId }) => userId === leaving.userId,
    );
    const done = await merge(t, pair);
    expect(done.results).toMatchObject({
      linksMoved: 60,
      linksOfDeletedAccounts: before.length,
    });
    const after = await linksOf(t);
    expect(after.filter(({ userId }) => userId === leaving.userId)).toEqual(
      before,
    );
    expect(after.filter(({ placeId }) => placeId === survivorId)).toHaveLength(
      60,
    );
    await expectAuditsClean(t);
    for (let pass = 0; pass < 20; pass++)
      await t.mutation(internal.users.processAccountDeletion, {
        userId: leaving.userId,
      });
    expect(
      (await linksOf(t)).every(({ userId }) => userId === staying.userId),
    ).toBe(true);
  });

  it("follow a venue that was merged before links existed", async () => {
    const { t, pair, survivorId, loserId } = await castles();
    const { userId } = await signedInUser(t);
    const old = await insertPlace(t, "Old", {
      status: "hidden",
      mergedInto: loserId,
    });
    await insertLinks(t, userId, old, 2);
    await insertLinks(t, userId, loserId, 1);
    expect((await merge(t, pair)).results.linksMoved).toBe(3);
    expect(
      (await linksOf(t)).every(({ placeId }) => placeId === survivorId),
    ).toBe(true);
  });

  it("never reach the preview, the result or the logs", async () => {
    const { t, pair, loserId } = await castles();
    const { userId } = await signedInUser(t);
    await insertLinks(t, userId, loserId, 3);
    const lines: string[] = [];
    const spy = vi
      .spyOn(console, "log")
      .mockImplementation((line: string) => void lines.push(line));
    const seen = await previewPair(t, pair);
    const done = await merge(t, pair);
    const status = await t.query(placeMerges.status, { placeId: loserId });
    spy.mockRestore();
    const said = JSON.stringify([seen, done, status, lines]);
    expect(lines.join()).toContain("place_merge_finished");
    expect(said).not.toContain(userId);
    expect(said).not.toContain("Private");
    expect(lines.join()).not.toContain("The same place");
    expect(lines.join()).not.toContain("Castle");
  });
});

describe("importing after a merge", () => {
  const second = "5".repeat(24);

  it.each([
    ["the survivor's id", KEEP_A, "Rua do Castelo 9"],
    ["the loser's id", KEEP_B, "Castle Street 9"],
  ])("refreshes the survivor through %s only", async (_, keep, address) => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [CASTELO, { ...CASTLE, foursquareRef: second }], {
      release: RELEASES.middle,
    });
    const survivorId = (await venueNamed(t, "Castelo Sintetico"))._id;
    const loserId = (await venueNamed(t, "Synthetic Castle"))._id;
    await merge(t, { survivorId, loserId, keep });
    const newer = [
      { ...CASTELO, address: "Rua do Castelo 9" },
      { ...CASTLE, address: "Castle Street 9", foursquareRef: second },
    ];
    const lost = await placeById(t, loserId);
    await importAll(t, newer);
    expect(await placeById(t, survivorId)).toMatchObject({ address });
    expect(await placeById(t, loserId)).toEqual(lost);
    expect(await venues(t)).toHaveLength(2);
    expect((await reviews(t)).filter((row) => row.status === "open")).toEqual(
      [],
    );
    const before = await catalogOf(t);
    await importAll(t, newer);
    await importAll(t, [CASTELO, CASTLE], { release: RELEASES.older });
    expect(await catalogOf(t)).toEqual(before);
    await expectAuditsClean(t);
  });

  it("accepts the kept id at the point of a far merged venue", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const far = { ...CASTLE, lat: 38.72 + 1_000 * METRES };
    const pair = await importedPair(t, CASTELO, far);
    await merge(t, { ...pair, keep: KEEP_A });
    await importAsPreviewed(
      t,
      [{ ...CASTELO, lat: far.lat, address: "Moved Street 1" }],
      { release: RELEASES.newer },
    );
    expect(await placeById(t, pair.survivorId)).toMatchObject({
      address: "Moved Street 1",
    });
    expect((await reviews(t)).filter((row) => row.status === "open")).toEqual(
      [],
    );
  });

  it("accepts the point of a merged venue that is far from its survivor", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const far = { ...CASTLE, lat: 38.72 + 1_000 * METRES };
    const pair = await importedPair(t, CASTELO, far);
    await merge(t, { ...pair, keep: KEEP_B });
    await importAll(t, [CASTELO, { ...far, address: "Castle Street 9" }]);
    expect(await placeById(t, pair.survivorId)).toMatchObject({
      address: "Castle Street 9",
    });
    expect((await reviews(t)).filter((row) => row.status === "open")).toEqual(
      [],
    );
  });

  it("asks about a new name at the point of a far merged venue that carries its id", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const far = { ...CASTLE, lat: 38.72 + 1_000 * METRES };
    const pair = await importedPair(
      t,
      { ...CASTELO, foursquareRef: "4".repeat(24) },
      { ...far, foursquareRef: second },
    );
    await merge(t, {
      ...pair,
      keep: [...KEEP_A, { provider: "foursquare", ref: "4".repeat(24) }],
    });
    const renamed = { ...far, ref: "b3", name: "The Castle" };
    await importAll(t, [{ ...renamed, foursquareRef: second }]);
    expect(await venues(t)).toHaveLength(2);
    expect(await openReviewOf(t, "b3")).toMatchObject({
      reason: "provider_conflict",
      placeIds: [pair.survivorId],
    });
  });

  it("matches a third record by the loser's name and point", async () => {
    const { t, pair, survivorId } = await castles();
    await merge(t, pair);
    await importAll(t, [{ ...CASTLE, ref: "third" }]);
    expect(await openReviewOf(t, "third")).toMatchObject({
      reason: "provider_conflict",
      placeIds: [survivorId],
    });
    expect(await venues(t)).toHaveLength(2);
  });
});

it("cleans up a Lisbon-style catalog and leaves the four live venues alone", async () => {
  const t = newConvexTest();
  await seedLisbon(t);
  const live = ["Hotel Um", "Quiosque Dois", "Memmo Tres", "Palacio Quatro"];
  await t.mutation(internal.places.store, {
    city: "Lisbon",
    places: live.map((name, i) => ({
      name,
      lat: 38.71 + i / 1000,
      lng: -9.14,
      appleId: `I-${i}`,
    })),
  });
  const curated = await venues(t);
  const castleNames = ["Castelo", "Castle", "Castillo", "Chateau", "Burg"];
  const places = [
    ...castleNames.map((name, i) =>
      named(`castle-${i}`, name, { lat: 38.713 + i * 100 * METRES }),
    ),
    named("hotel", "Hotel Um", { lat: 38.71 }),
    named("memmo", "Memmo Tres Hotel Lisboa", { lat: 38.712 }),
    named("s1", "Star Coffee", { lat: 38.75 }),
    named("s2", "Star Coffee", { lat: 38.75 + 150 * METRES }),
  ];
  await importAll(t, places);
  const survivorId = (await venueNamed(t, "Castelo"))._id;
  for (const name of castleNames.slice(1))
    await merge(t, {
      survivorId,
      loserId: (await venueNamed(t, name))._id,
      keep: [{ provider: "overture", ref: "castle-0" }],
    });
  await settle(t, {
    reviewId: (await openReviewOf(t, "s2"))._id,
    choice: "new",
  });
  const hotel = await openReviewOf(t, "hotel");
  const { blocks } = await t.query(internal.placeIdentityReviews.inspect, {
    reviewId: hotel._id,
  });
  expect(reasonsOf(blocks)).toEqual(["apple_pending"]);
  const memmo = await venueNamed(t, "Memmo Tres Hotel Lisboa");
  const refused = await previewPair(t, {
    survivorId: curated[2]._id,
    loserId: memmo._id,
  });
  expect(refused.blocks).toMatchObject([{ venue: "survivor", reason: "live" }]);
  expect(refused.km).toBeUndefined();
  expect(refused.warnings).toEqual([]);
  const before = await catalogOf(t);
  await importAll(t, places);
  await importAll(t, places);
  const stable = await catalogOf(t);
  expect(stable.places).toHaveLength(before.places?.length ?? 0);
  for (const place of curated)
    expect(await placeById(t, place._id)).toEqual(place);
  const search = await searcher(t);
  expect(await search("castelo")).toEqual(["Castelo"]);
  expect(await search("castle")).toEqual([]);
  expect(await search("star")).toEqual(["Star Coffee", "Star Coffee"]);
  await expectAuditsClean(t);
});
