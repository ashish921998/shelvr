// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { recordReview, setProviderRef } from "./model/providerRefs";
import { OVERTURE_RELEASE } from "./placeRefs.test.helpers";
import { expectProviderRefsConsistent, newConvexTest } from "./test.setup";

type Provider = "overture" | "apple";
type Venue = 0 | 1;
type Held = "active" | "retired" | "retiredInPlace" | "legacy" | "other";
type IdState = { kind: "missing" | "shared" } | { kind: Held; at: Venue };
type Status = "catalog" | "live";
type Writer = "store" | "storeCatalog" | "storeCatalogWithApple";
type World = {
  statuses: [Status, Status];
  overture: IdState;
  apple: IdState;
  writer: Writer;
};

const REF: Record<Provider, string> = { overture: "ox", apple: "ax" };
const MIRROR = { overture: "overtureId", apple: "appleId" } as const;
const CATALOG_FIELDS = [
  "name",
  "searchName",
  "city",
  "lat",
  "lng",
  "kind",
] as const;
const LISTING_FIELDS = ["status", "sources", "category", "mergedInto"] as const;

const STATES: IdState[] = [
  { kind: "missing" },
  { kind: "shared" },
  ...(
    ["active", "retired", "retiredInPlace", "legacy", "other"] as const
  ).flatMap((kind) => [0, 1].map((at) => ({ kind, at: at as Venue }))),
];
const STATUSES: [Status, Status][] = [
  ["catalog", "catalog"],
  ["catalog", "live"],
  ["live", "catalog"],
  ["live", "live"],
];
const WORLDS: World[] = STATUSES.flatMap((statuses) =>
  STATES.flatMap((overture) =>
    STATES.flatMap((apple) =>
      (["store", "storeCatalog", "storeCatalogWithApple"] as const).map(
        (writer) => ({ statuses, overture, apple, writer }),
      ),
    ),
  ),
);

const importProviders = (w: World): Provider[] =>
  w.writer === "store"
    ? ["apple"]
    : w.writer === "storeCatalog"
      ? ["overture"]
      : ["overture", "apple"];
const heldAt = (state: IdState) =>
  "at" in state && state.kind !== "other" ? state.at : undefined;
const isCurrent = (state: IdState) =>
  state.kind === "active" || state.kind === "legacy";
const currentOn = (state: IdState, venue: Venue) =>
  isCurrent(state) && heldAt(state) === venue;
const isFree = (state: IdState) =>
  state.kind === "missing" || state.kind === "other";

async function seed(
  ctx: MutationCtx,
  places: Id<"places">[],
  provider: Provider,
  state: IdState,
  imported: boolean,
) {
  const ref = REF[provider];
  if (!("at" in state)) {
    if (state.kind === "missing") return;
    for (const placeId of places)
      await ctx.db.patch(placeId, { [MIRROR[provider]]: ref });
    if (!imported)
      await recordReview(ctx, {
        reason: "possible_duplicate",
        provider,
        ref,
        placeIds: places,
      });
    return;
  }
  const placeId = places[state.at];
  if (state.kind === "legacy") {
    await ctx.db.patch(placeId, { [MIRROR[provider]]: ref });
    return;
  }
  const request = { placeId, provider, matchedBy: "import" as const };
  if (state.kind === "other") {
    await setProviderRef(ctx, { ...request, ref: `${ref}9`, mode: "attach" });
    return;
  }
  await setProviderRef(ctx, { ...request, ref, mode: "attach" });
  if (state.kind === "retired")
    await setProviderRef(ctx, { ...request, ref: `${ref}2`, mode: "replace" });
  if (state.kind === "retiredInPlace")
    await setProviderRef(ctx, { ...request, ref, mode: "retire" });
}

async function run(w: World) {
  const t = newConvexTest();
  const providers = importProviders(w);
  const places = await t.run(async (ctx) => {
    const ids: Id<"places">[] = [];
    for (const [i, status] of w.statuses.entries())
      ids.push(
        await ctx.db.insert("places", {
          name: `Venue ${i}`,
          city: "Lisbon",
          lat: 38.72 + i,
          lng: -9.14,
          status,
          addedAt: 1,
          ...(status === "catalog"
            ? { source: "overture" as const, kind: "coffee" as const }
            : {}),
        }),
      );
    for (const provider of ["overture", "apple"] as const)
      await seed(ctx, ids, provider, w[provider], providers.includes(provider));
    return ids;
  });
  const read = () =>
    t.run(async (ctx) => ({
      all: await ctx.db.query("places").collect(),
      refs: await ctx.db.query("placeProviderRefs").collect(),
      reviews: await ctx.db.query("placeMatchReviews").collect(),
    }));
  const before = await read();
  const imported = { name: "Imported", lat: 10, lng: 10 };
  const report =
    w.writer === "store"
      ? await t.mutation(internal.places.store, {
          city: "Porto",
          source: "https://example.com/list",
          places: [{ ...imported, appleId: REF.apple }],
        })
      : await t.mutation(internal.places.storeCatalog, {
          release: OVERTURE_RELEASE,
          places: [
            {
              ...imported,
              city: "Porto",
              kind: "drinks" as const,
              overtureId: REF.overture,
              ...(providers.includes("apple") ? { appleId: REF.apple } : {}),
            },
          ],
        });
  const after = await read();
  await expectProviderRefsConsistent(t, {
    backfilled: ![w.overture, w.apple].some(
      (state) => state.kind === "legacy" || state.kind === "shared",
    ),
  });
  return { places, before, after, report };
}

type Result = Awaited<ReturnType<typeof run>>;
type Snapshot = Result["before"];

const placeOf = (snap: Snapshot, id: Id<"places">) =>
  snap.all.find((row) => row._id === id);
const refsOf = (snap: Snapshot, id: Id<"places">) =>
  JSON.stringify(
    snap.refs
      .filter((row) => row.placeId === id)
      .map(({ provider, ref, state }) => ({ provider, ref, state })),
  );
const changed = (
  a: Doc<"places"> | undefined,
  b: Doc<"places"> | undefined,
  fields: readonly (keyof Doc<"places">)[],
) =>
  fields.some(
    (field) => JSON.stringify(a?.[field]) !== JSON.stringify(b?.[field]),
  );
const openReview = (snap: Snapshot, provider: Provider) =>
  snap.reviews.some(
    (row) =>
      row.status === "open" &&
      row.provider === provider &&
      row.ref === REF[provider],
  );

type Expected = "added" | "existing" | "conflict" | "pair" | "write";

function expected(w: World): { outcome: Expected; reviewed?: Provider } {
  const ids = importProviders(w).map((provider) => ({
    provider,
    state: w[provider],
  }));
  const shared = ids.find(({ state }) => state.kind === "shared");
  if (shared) return { outcome: "conflict", reviewed: shared.provider };
  const held = ids.filter(({ state }) => heldAt(state) !== undefined);
  const venues = new Set(held.map(({ state }) => heldAt(state)));
  const stale = held.find(({ state }) => !isCurrent(state));
  if (venues.size === 0) return { outcome: "added" };
  if (venues.size === 2)
    return stale
      ? { outcome: "conflict", reviewed: stale.provider }
      : { outcome: "pair" };
  if (held.some(({ state }) => isCurrent(state))) {
    const venue = heldAt(held[0].state);
    const blocked = ids.find(
      ({ state }) => state.kind === "other" && state.at === venue,
    );
    return blocked
      ? { outcome: "conflict", reviewed: blocked.provider }
      : { outcome: "write" };
  }
  if (stale && ids.some(({ state }) => isFree(state)))
    return { outcome: "conflict", reviewed: stale.provider };
  return { outcome: "existing" };
}

function checkOutcome(w: World, { places, before, after, report }: Result) {
  const { outcome, reviewed } = expected(w);
  const label = JSON.stringify(w);
  const [catalog, curated] = [heldAt(w.overture), heldAt(w.apple)];
  const mergeable =
    catalog !== undefined &&
    curated !== undefined &&
    w.statuses[catalog] === "catalog" &&
    w.statuses[curated] === "live";
  if (outcome === "pair" && mergeable) {
    expect(report, label).toEqual({ added: 0, existing: 1, conflicts: 0 });
    expect(placeOf(after, places[catalog]), label).toMatchObject({
      mergedInto: places[curated],
      status: "hidden",
    });
  }
  if (outcome === "pair" && !mergeable) {
    expect(report, label).toEqual({ added: 0, existing: 0, conflicts: 1 });
    expect(after.all, label).toEqual(before.all);
    expect(after.refs, label).toEqual(before.refs);
    const review = after.reviews.find(
      (row) =>
        row.status === "open" &&
        row.provider === "overture" &&
        row.ref === REF.overture,
    );
    expect(review?.reason, label).toBe("provider_conflict");
    expect(new Set(review?.placeIds), label).toEqual(new Set(places));
  }
  if (outcome === "added")
    expect(report, label).toEqual({ added: 1, existing: 0, conflicts: 0 });
  else expect(after.all.length, label).toBe(before.all.length);
  if (outcome === "existing" || outcome === "write")
    expect(report, label).toEqual({ added: 0, existing: 1, conflicts: 0 });
  if (outcome === "conflict") {
    expect(report, label).toEqual({ added: 0, existing: 0, conflicts: 1 });
    expect(after.all, label).toEqual(before.all);
    expect(after.refs, label).toEqual(before.refs);
  }
  if (reviewed) expect(openReview(after, reviewed), label).toBe(true);
  if (report.conflicts === 0)
    expect(after.reviews, label).toEqual(before.reviews);
  else
    expect(
      importProviders(w).some((provider) => openReview(after, provider)),
      label,
    ).toBe(true);
}

function checkVenue(w: World, result: Result, venue: Venue) {
  const { places, before, after } = result;
  const ids = importProviders(w);
  const label = `${JSON.stringify(w)} venue ${venue}`;
  const state = (provider: Provider): IdState =>
    ids.includes(provider) ? w[provider] : { kind: "missing" };
  const id = places[venue];
  const was = placeOf(before, id);
  const now = placeOf(after, id);
  const byAny = ids.some((provider) => currentOn(w[provider], venue));
  if (
    JSON.stringify(was) !== JSON.stringify(now) ||
    refsOf(before, id) !== refsOf(after, id)
  )
    expect(byAny, `${label} written`).toBe(true);
  const overture = state("overture");
  const apple = state("apple");
  const catalogBy =
    w.writer === "store"
      ? currentOn(apple, venue)
      : currentOn(overture, venue) ||
        (isFree(overture) &&
          !("at" in overture && overture.at === venue) &&
          currentOn(apple, venue));
  if (changed(was, now, CATALOG_FIELDS))
    expect(catalogBy, `${label} catalog fields`).toBe(true);
  const listingBy =
    w.writer === "store"
      ? currentOn(apple, venue)
      : expected(w).outcome === "pair" && byAny;
  if (changed(was, now, LISTING_FIELDS))
    expect(listingBy, `${label} listing fields`).toBe(true);
  if (expected(w).outcome !== "write") return;
  for (const provider of ids)
    if (currentOn(w[provider], venue))
      expect(
        after.refs.some(
          (row) =>
            row.placeId === id &&
            row.provider === provider &&
            row.ref === REF[provider] &&
            row.state === "active",
        ),
        `${label} ${provider} ref`,
      ).toBe(true);
  if (!byAny || w.statuses[venue] !== "catalog") return;
  if (w.writer === "store")
    expect(now, label).toMatchObject({
      status: "live",
      city: "Lisbon",
      name: was?.name,
    });
  else if (currentOn(w.overture, venue))
    expect(now, label).toMatchObject({
      status: "catalog",
      name: was?.name,
      city: "Lisbon",
      kind: "coffee",
    });
}

describe("catalog writers and retired ids", () => {
  it("every mix of current, retired, legacy, shared and missing ids", async () => {
    expect(WORLDS).toHaveLength(1728);
    for (const w of WORLDS) {
      const result = await run(w);
      checkOutcome(w, result);
      checkVenue(w, result, 0);
      checkVenue(w, result, 1);
    }
  }, 120_000);
});
