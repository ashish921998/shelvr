import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { type MatchRecord, matchVenue } from "./model/placeMatcher";
import { foldedSearchName } from "./model/placeName";
import { distanceKm, SAME_PLACE_KM } from "./model/trip";
import {
  addCity,
  addPointSource,
  addRef,
  addVenue,
  addVenues,
  CAP,
  compareMatchers,
  decisionOf,
  northOf,
  recordOf,
  RUN,
} from "./placeMatcher.test.helpers";
import { newConvexTest } from "./test.setup";

const NAMES = ["Cafe", "Café", "Cafe Bar", "Кафе", "東京 カフェ"] as const;
const LATITUDES = [38.72, 38.72, 0, 70, 89.4, -89.4];
const KILOMETRES = [
  0, 0, 0.03, 0.049, 0.051, 0.2, 0.299, 0.301, 2, 49.9, 50.1, 50.5, 50.6, 400,
];
const CITIES = ["Lisboa", "Lisbon", "Porto", "Nowhere"] as const;

const direction = fc.constantFrom(-1, 1);
const offset = fc.record({
  north: fc.tuple(fc.constantFrom(...KILOMETRES), direction),
  east: fc.oneof(
    { weight: 4, arbitrary: fc.constant(0) },
    { weight: 1, arbitrary: fc.constantFrom(0.0003, 0.002, 1, 90, 180) },
  ),
});

const venue = fc.record({
  offset,
  name: fc.constantFrom("Cafe", ...NAMES),
  city: fc.constantFrom(...CITIES),
  cityId: fc.option(fc.nat(1), { nil: undefined }),
  apple: fc.constantFrom("none", "none", "point", "sourced"),
  kind: fc.constantFrom("coffee", "food", "stay", undefined),
  status: fc.constantFrom("live", "hidden", "catalog"),
  countryCode: fc.constantFrom(undefined, "PT", "ES"),
  mergedInto: fc.option(fc.nat(7), { nil: undefined, freq: 3 }),
  ref: fc.option(
    fc.record({
      provider: fc.constantFrom("overture", "foursquare"),
      state: fc.constantFrom("active", "retired"),
      newestRelease: fc.constantFrom(undefined, 1, RUN.observedAt + 1),
    }),
    { nil: undefined },
  ),
});

const crowd = fc.option(
  fc.record({
    count: fc.constantFrom(CAP - 2, CAP - 1, CAP, CAP + 1, CAP + 20),
    apple: fc.boolean(),
    spreadKm: fc.constantFrom(0, 0.001, 0.05, 0.5),
    east: fc.constantFrom(0, 0.01, 90),
    south: fc.constantFrom(0, 3, 20),
    beyond: fc.boolean(),
  }),
  { nil: undefined, freq: 2 },
);

const scene = fc.record({
  lat: fc.constantFrom(...LATITUDES),
  venues: fc.array(venue, { maxLength: 7 }),
  crowd,
  cityId: fc.option(fc.nat(1), { nil: undefined }),
  locality: fc.constantFrom("Lisboa", "Porto", undefined),
  linked: fc.boolean(),
});
type Scene = typeof scene extends fc.Arbitrary<infer T> ? T : never;

async function seed(ctx: MutationCtx, sent: Scene): Promise<MatchRecord> {
  const cities = [
    await addCity(ctx, "Lisbon", "PT", ["Lisbon", "Lisboa"]),
    await addCity(ctx, "Porto", "PT", ["Porto"]),
  ];
  const cityOf = (index: number | undefined) =>
    index === undefined ? undefined : cities[index];
  const move = ({ north: [km, way], east }: Scene["venues"][0]["offset"]) => ({
    lat: Math.max(-90, Math.min(90, northOf(sent.lat, km * way))),
    lng: -9.14 + east,
  });
  const ids: Id<"places">[] = [];
  for (const [i, row] of sent.venues.entries()) {
    const { name, city, kind, status, countryCode, apple, ref } = row;
    const placeId = await addVenue(ctx, {
      ...move(row.offset),
      ...{ name, city, kind, status, countryCode },
      searchName: foldedSearchName(name),
      cityId: cityOf(row.cityId),
      ...(apple === "none" ? {} : { appleId: `A${i}` }),
    });
    if (apple === "sourced") await addPointSource(ctx, placeId);
    if (ref !== undefined) await addRef(ctx, placeId, `held-${i}`, ref);
    ids.push(placeId);
  }
  for (const [i, { mergedInto }] of sent.venues.entries())
    if (mergedInto !== undefined && mergedInto < ids.length)
      await ctx.db.patch(ids[i], { mergedInto: ids[mergedInto] });
  const many = sent.crowd;
  if (many !== undefined)
    await addVenues(ctx, many.count, (i) => ({
      lat: many.beyond
        ? sent.lat / 2 + 5
        : Math.max(
            -90,
            Math.min(
              90,
              northOf(
                sent.lat,
                (i - many.count / 2) * many.spreadKm - many.south,
              ),
            ),
          ),
      lng: -9.14 + many.east,
      city: "Elsewhere",
      ...(many.apple ? { appleId: `C${i}` } : {}),
    }));
  return recordOf({
    lat: sent.lat,
    locality: sent.locality,
    cityId: cityOf(sent.cityId),
    ids: [
      { provider: "overture", ref: "sent" },
      ...(sent.linked
        ? [{ provider: "foursquare" as const, ref: "linked" }]
        : []),
    ],
  });
}

function expectNearestListed(
  venues: Doc<"places">[],
  record: MatchRecord,
  placeIds: Id<"places">[],
) {
  const named = venues.filter(
    ({ searchName }) => searchName === record.searchName,
  );
  const byId = new Map(named.map((place) => [place._id, place]));
  const listed = placeIds.map((id) => byId.get(id));
  expect(new Set(placeIds).size).toBe(placeIds.length);
  const distances = listed.map((place) => {
    if (place === undefined) throw new Error("Listed another name");
    return place.appleId === undefined ? distanceKm(place, record) : Infinity;
  });
  expect(distances).toEqual([...distances].sort((a, b) => a - b));
  const reach = SAME_PLACE_KM / 109;
  const strip = named.filter(({ lat }) => Math.abs(lat - record.lat) <= reach);
  if (strip.length >= CAP) return;
  const near = strip
    .filter(({ appleId }) => appleId === undefined)
    .map((place) => distanceKm(place, record))
    .filter((km) => km <= SAME_PLACE_KM)
    .sort((a, b) => a - b)
    .slice(0, 5);
  expect(distances.slice(0, near.length)).toEqual(near);
}

describe("any catalog", () => {
  it("gets the decision the text searches gave, and only a full index changes a list", async () => {
    const seen = new Map<string, number>();
    const count = (key: string) => seen.set(key, (seen.get(key) ?? 0) + 1);
    await fc.assert(
      fc.asyncProperty(scene, async (sent) => {
        await newConvexTest().run(async (ctx) => {
          const record = await seed(ctx, sent);
          const { previous, current, crowded } = await compareMatchers(
            ctx,
            record,
          );
          expect(decisionOf(current)).toEqual(decisionOf(previous));
          const full = crowded.band || crowded.apple;
          expect(current.reason === "incomplete_candidates").toBe(full);
          count(current.reason ?? current.kind);
          if (!full) {
            expect(current).toEqual(previous);
            return;
          }
          const again = await matchVenue(ctx, record, RUN);
          expect(again).toEqual(current);
          expectNearestListed(
            await ctx.db.query("places").collect(),
            record,
            current.placeIds ?? [],
          );
          const same =
            JSON.stringify(current.placeIds) ===
            JSON.stringify(previous.placeIds);
          count(same ? "same list" : "another list");
        });
      }),
    );
    expect([...seen.keys()].sort()).toEqual([
      "ambiguous_match",
      "another list",
      "incomplete_candidates",
      "match",
      "new",
      "outdated",
      "provider_conflict",
      "same list",
    ]);
    if (process.env.MATCHER_REPORT) console.log(Object.fromEntries(seen));
  }, 120_000);
});
