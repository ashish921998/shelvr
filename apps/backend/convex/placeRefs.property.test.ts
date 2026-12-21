// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MatchReviewReason, Provider } from "./model/placeRefFields";
import { type RefMode, setProviderRef } from "./model/providerRefs";
import { expectProviderRefsConsistent, newConvexTest } from "./test.setup";

const PLACES = 3;
const REFS: Record<"apple" | "google", string[]> = {
  apple: ["a1", "a2", "a3"],
  google: ["g1", "g2"],
};

type Op = {
  place: number;
  provider: "apple" | "google";
  ref: string;
  mode: RefMode;
};
type Row = { place: number; state: "active" | "retired" };
type Outcome = "unchanged" | "written" | "conflict";

const op: fc.Arbitrary<Op> = fc
  .record({
    place: fc.nat({ max: PLACES - 1 }),
    provider: fc.constantFrom("apple" as const, "google" as const),
    pick: fc.nat({ max: 2 }),
    mode: fc.constantFrom<RefMode>("attach", "attach", "replace", "retire"),
  })
  .map(({ place, provider, pick, mode }) => ({
    place,
    provider,
    ref: REFS[provider][pick % REFS[provider].length],
    mode,
  }));

class Model {
  rows = new Map<string, Row>();
  mirrors: (string | undefined)[];
  reviews = new Set<string>();

  constructor(mirrors: (string | undefined)[]) {
    this.mirrors = [...mirrors];
  }

  key(provider: string, ref: string) {
    return `${provider}|${ref}`;
  }

  claimants(provider: Op["provider"], ref: string) {
    const owners = new Set<number>();
    const row = this.rows.get(this.key(provider, ref));
    if (row) owners.add(row.place);
    if (provider === "apple")
      this.mirrors.forEach(
        (mirror, place) => mirror === ref && owners.add(place),
      );
    return owners;
  }

  placeRows(place: number, provider: Op["provider"]) {
    return [...this.rows.entries()]
      .filter(
        ([key, row]) => key.startsWith(`${provider}|`) && row.place === place,
      )
      .map(([key, row]) => ({
        ref: key.slice(provider.length + 1),
        state: row.state,
      }));
  }

  active(place: number, provider: Op["provider"]) {
    const rows = this.placeRows(place, provider);
    const active = rows
      .filter((row) => row.state === "active")
      .map((row) => row.ref);
    if (active.length || provider !== "apple") return active;
    const mirror = this.mirrors[place];
    return mirror === undefined || rows.some((row) => row.ref === mirror)
      ? []
      : [mirror];
  }

  review(provider: string, ref: string, reason: MatchReviewReason): Outcome {
    this.reviews.add(`${provider}|${ref}|${reason}`);
    return "conflict";
  }

  apply({ place, provider, ref, mode }: Op): Outcome {
    const claimants = this.claimants(provider, ref);
    claimants.add(place);
    if (claimants.size > 1)
      return this.review(provider, ref, "possible_duplicate");
    const existing = this.rows.get(this.key(provider, ref));
    const active = this.active(place, provider);
    let state: Row["state"];
    if (mode === "retire") state = "retired";
    else if (mode === "replace") state = "active";
    else if (existing) state = existing.state;
    else if (active.some((value) => value !== ref))
      return this.review(provider, ref, "provider_conflict");
    else state = "active";

    const own = this.placeRows(place, provider);
    const implied = active.find(
      (value) => value !== ref && !own.some((row) => row.ref === value),
    );
    if (
      state === "active" &&
      implied !== undefined &&
      this.claimants(provider, implied).size > 1
    )
      return this.review(provider, implied, "possible_duplicate");

    let changed = existing?.state !== state;
    this.rows.set(this.key(provider, ref), { place, state });
    if (state === "active") {
      for (const row of own)
        if (row.state === "active" && row.ref !== ref) {
          this.rows.set(this.key(provider, row.ref), {
            place,
            state: "retired",
          });
          changed = true;
        }
      if (implied !== undefined) {
        this.rows.set(this.key(provider, implied), { place, state: "retired" });
        changed = true;
      }
      if (provider === "apple" && this.mirrors[place] !== ref) {
        this.mirrors[place] = ref;
        changed = true;
      }
    }
    return changed ? "written" : "unchanged";
  }
}

describe("setProviderRef against an independent model", () => {
  it("keeps refs, mirrors and reviews where the model puts them, and a backfill afterwards leaves every id owned or reviewed", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom(undefined, ...REFS.apple), {
          minLength: PLACES,
          maxLength: PLACES,
        }),
        fc.array(op, { minLength: 1, maxLength: 12 }),
        async (mirrors, ops) => {
          const t = newConvexTest();
          const ids: Id<"places">[] = [];
          for (const [index, appleId] of mirrors.entries())
            ids.push(
              await t.run((ctx) =>
                ctx.db.insert("places", {
                  name: `Place ${index}`,
                  city: "Lisbon",
                  lat: 38.72,
                  lng: -9.14,
                  status: "live",
                  addedAt: 0,
                  ...(appleId ? { appleId } : {}),
                }),
              ),
            );
          const model = new Model(mirrors);
          for (const step of ops) {
            const expected = model.apply(step);
            const outcome = await t.run(async (ctx) => {
              const place = await ctx.db.get(ids[step.place]);
              if (place === null) throw new Error("no place");
              return await setProviderRef(ctx, {
                place,
                provider: step.provider as Provider,
                ref: step.ref,
                mode: step.mode,
                matchedBy: "editor",
              });
            });
            expect(outcome.kind, JSON.stringify(step)).toBe(expected);
          }
          const actual = await t.run(async (ctx) => ({
            places: await ctx.db.query("places").collect(),
            refs: await ctx.db.query("placeProviderRefs").collect(),
            reviews: await ctx.db.query("placeMatchReviews").collect(),
          }));
          expect(actual.places.map((place) => place.appleId)).toEqual(
            model.mirrors,
          );
          expect(
            Object.fromEntries(
              actual.refs.map((row) => [
                `${row.provider}|${row.ref}`,
                { place: ids.indexOf(row.placeId), state: row.state },
              ]),
            ),
          ).toEqual(Object.fromEntries(model.rows));
          expect(
            actual.reviews
              .map((row) => `${row.provider}|${row.ref}|${row.reason}`)
              .sort(),
          ).toEqual([...model.reviews].sort());
          await t.mutation(internal.placeRefs.backfillPage, {
            cursor: null,
            pageSize: 100,
          });
          await expectProviderRefsConsistent(t);
          const backfilled = await t.run(async (ctx) => ({
            places: await ctx.db.query("places").collect(),
            refs: await ctx.db.query("placeProviderRefs").collect(),
            reviews: await ctx.db.query("placeMatchReviews").collect(),
          }));
          await t.mutation(internal.placeRefs.backfillPage, {
            cursor: null,
            pageSize: 100,
          });
          expect(
            await t.run(async (ctx) => ({
              places: await ctx.db.query("places").collect(),
              refs: await ctx.db.query("placeProviderRefs").collect(),
              reviews: await ctx.db.query("placeMatchReviews").collect(),
            })),
          ).toEqual(backfilled);
        },
      ),
      { numRuns: 150 },
    );
  });
});
