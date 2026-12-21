// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { recordReview, setProviderRef } from "./model/providerRefs";
import { expectProviderRefsConsistent, newConvexTest } from "./test.setup";

type Provider = "overture" | "apple";
type Held = "active" | "retired" | "retiredInPlace" | "legacy";
type IdState = { kind: "missing" | "shared" } | { kind: Held; at: 0 | 1 };
type World = {
  statuses: ["catalog" | "live", "catalog" | "live"];
  overture: IdState;
  apple: IdState;
  appleInImport: boolean;
  writer: "storeCatalog" | "store";
};

const REF: Record<Provider, string> = { overture: "ox", apple: "ax" };
const MIRROR = { overture: "overtureId", apple: "appleId" } as const;

const idState: fc.Arbitrary<IdState> = fc.oneof(
  fc.constantFrom<IdState>({ kind: "missing" }, { kind: "shared" }),
  fc.record({
    kind: fc.constantFrom<Held>(
      "active",
      "retired",
      "retiredInPlace",
      "legacy",
    ),
    at: fc.constantFrom<0 | 1>(0, 1),
  }),
);

const world: fc.Arbitrary<World> = fc.record({
  statuses: fc.tuple(
    fc.constantFrom<"catalog" | "live">("catalog", "live"),
    fc.constantFrom<"catalog" | "live">("catalog", "live"),
  ),
  overture: idState,
  apple: idState,
  appleInImport: fc.boolean(),
  writer: fc.constantFrom<World["writer"]>("storeCatalog", "store"),
});

async function seed(
  ctx: MutationCtx,
  places: Id<"places">[],
  provider: Provider,
  state: IdState,
) {
  const ref = REF[provider];
  if (!("at" in state)) {
    if (state.kind === "missing") return;
    for (const placeId of places)
      await ctx.db.patch(placeId, { [MIRROR[provider]]: ref });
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
  const request = { placeId, provider, matchedBy: "editor" as const };
  await setProviderRef(ctx, { ...request, ref, mode: "attach" });
  if (state.kind === "retired")
    await setProviderRef(ctx, { ...request, ref: `${ref}2`, mode: "replace" });
  if (state.kind === "retiredInPlace")
    await setProviderRef(ctx, { ...request, ref, mode: "retire" });
}

function importIds(w: World): Provider[] {
  if (w.writer === "store") return ["apple"];
  return w.appleInImport ? ["overture", "apple"] : ["overture"];
}

const isCurrent = (state: IdState) =>
  state.kind === "active" || state.kind === "legacy";
const heldAt = (state: IdState) => ("at" in state ? state.at : undefined);

async function run(w: World) {
  const t = newConvexTest();
  const places = await t.run(async (ctx) => {
    const ids = [];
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
    await seed(ctx, ids, "overture", w.overture);
    await seed(ctx, ids, "apple", w.apple);
    return ids;
  });
  const read = () =>
    t.run(async (ctx) => ({
      places: await Promise.all(places.map((id) => ctx.db.get(id))),
      all: await ctx.db.query("places").collect(),
      refs: await ctx.db.query("placeProviderRefs").collect(),
    }));
  const before = await read();
  const imported = {
    name: "Imported",
    city: "Porto",
    lat: 10,
    lng: 10,
  };
  const report =
    w.writer === "store"
      ? await t.mutation(internal.places.store, {
          city: "Porto",
          places: [
            {
              name: imported.name,
              lat: imported.lat,
              lng: imported.lng,
              appleId: REF.apple,
            },
          ],
        })
      : await t.mutation(internal.places.storeCatalog, {
          places: [
            {
              ...imported,
              kind: "coffee" as const,
              overtureId: REF.overture,
              ...(w.appleInImport ? { appleId: REF.apple } : {}),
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

const refsOf = (refs: Doc<"placeProviderRefs">[], placeId: Id<"places">) =>
  refs
    .filter((row) => row.placeId === placeId)
    .map(({ provider, ref, state }) => ({ provider, ref, state }));

describe("catalog writers and retired ids", () => {
  it("only an id current on a venue lets an import write to it", async () => {
    await fc.assert(
      fc.asyncProperty(world, async (w) => {
        const { places, before, after, report } = await run(w);
        const ids = importIds(w).map((provider) => w[provider]);
        const authorized = (venue: 0 | 1) =>
          ids.some((state) => isCurrent(state) && heldAt(state) === venue);
        for (const venue of [0, 1] as const) {
          const changed =
            JSON.stringify(after.places[venue]) !==
              JSON.stringify(before.places[venue]) ||
            JSON.stringify(refsOf(after.refs, places[venue])) !==
              JSON.stringify(refsOf(before.refs, places[venue]));
          if (changed) expect(authorized(venue)).toBe(true);
        }
        const free = ids.every((state) => state.kind === "missing");
        expect(after.all.length > before.all.length).toBe(free);
        if (ids.some((state) => state.kind === "shared")) {
          expect(report.conflicts).toBe(1);
          return;
        }
        const venues = new Set(
          ids.map(heldAt).filter((at) => at !== undefined),
        );
        const stale = ids.some(
          (state) => heldAt(state) !== undefined && !isCurrent(state),
        );
        if (venues.size === 2 && stale) expect(report.conflicts).toBe(1);
        if (venues.size === 1 && !ids.some(isCurrent))
          expect(report).toEqual({ added: 0, existing: 1, conflicts: 0 });
      }),
      { numRuns: 200 },
    );
  });

  it("a current id, legacy mirrors included, still writes its venue", async () => {
    await fc.assert(
      fc.asyncProperty(
        world.filter((w) => {
          const [first, second] = importIds(w).map((provider) => w[provider]);
          const venue = heldAt(first);
          return (
            isCurrent(first) &&
            w.statuses[venue ?? 0] === "catalog" &&
            (second === undefined ||
              second.kind === "missing" ||
              (isCurrent(second) && heldAt(second) === venue))
          );
        }),
        async (w) => {
          const { before, after, report } = await run(w);
          const venue = heldAt(w[importIds(w)[0]]) ?? 0;
          expect(report.conflicts).toBe(0);
          expect(after.all.length).toBe(before.all.length);
          expect(after.places[venue]).toMatchObject(
            w.writer === "store"
              ? { status: "live", city: "Porto" }
              : { status: "catalog", name: "Imported" },
          );
        },
      ),
      { numRuns: 100 },
    );
  });
});
