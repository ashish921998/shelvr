// @vitest-environment edge-runtime
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { newConvexTest } from "../test.setup";
import {
  type CatalogRankRequest,
  MAX_RANKED_VENUES,
  rankCatalogCandidates,
  type RankedCatalogCandidate,
} from "./catalogRanking";
import {
  CHECKED_AT,
  CITY,
  daily,
  LISBON_ZONE,
  placeId,
  venue,
} from "./catalogRanking.test.helpers";
import type { EditorialCandidate } from "./editorialCandidates";
import { resolvePlannerCity } from "./plannerCity";
import { catalogDateSlot, venueInterest } from "./venueRoles";
import { visitWindow } from "./venueTiming";

const EVENING = Date.parse("2026-12-14T19:00Z");
const DAY = 24 * 60 * 60_000;

const rank = (
  candidates: readonly EditorialCandidate[],
  request: Partial<CatalogRankRequest> = {},
) =>
  rankCatalogCandidates(candidates, {
    mode: "trip",
    cityId: CITY,
    limit: 50,
    ...request,
  });
const ids = (ranked: readonly RankedCatalogCandidate[]) =>
  ranked.map(({ place }) => place._id as string);
const date = (request: Partial<CatalogRankRequest> = {}) => ({
  mode: "date" as const,
  timezone: LISBON_ZONE,
  ...request,
});
const kinds = {
  dinner: { kind: "food", type: "restaurant" },
  bar: { kind: "drinks", type: "cocktail_bar" },
  dessert: { kind: "dessert", type: "bakery" },
  cafe: { kind: "coffee", type: "cafe" },
  park: { kind: "activities", type: "park" },
  museum: { kind: "activities", type: "museum" },
  shop: { kind: "shopping", type: "market" },
  hotel: { kind: "stay", type: "hotel" },
} as const;

describe("which venues can be suggested", () => {
  it("gives an empty list for a city with no reviewed venues", () => {
    expect(rank([])).toEqual([]);
    expect(rank([], date({ startAtMs: EVENING }))).toEqual([]);
  });

  it.each<[string, Partial<Doc<"places">>]>([
    ["another city", { cityId: "city-other" as Id<"cities"> }],
    ["no city", { cityId: undefined }],
    ["hidden", { status: "hidden" }],
    [
      "held by a hide operation",
      { hiddenBy: "op" as Id<"placeVisibilityOperations"> },
    ],
    ["merged away", { mergedInto: placeId("target") }],
    ["closed", { operatingStatus: "closed" }],
    ["closed for now", { operatingStatus: "temporarily_closed" }],
    ["no point on the globe", { lat: 91 }],
    ["no name", { name: " " }],
    ["a place to stay", kinds.hotel],
    ["a type the catalog refuses", { type: "betting_center" }],
    ["unchecked for years", { addedAt: EVENING - 731 * DAY }],
  ])("leaves out a venue that is %s", (_, place) => {
    const candidates = [venue("good"), venue("bad", { place })];
    expect(ids(rank(candidates, { startAtMs: EVENING }))).toEqual(["good"]);
  });

  it("accepts both catalog and live rows, since the reader approved them", () => {
    const live = venue("live", { place: { status: "live" } });
    expect(ids(rank([venue("catalog"), live])).sort()).toEqual([
      "catalog",
      "live",
    ]);
  });

  it("leaves out an excluded venue under every row it has", () => {
    const point = { name: "Casa Synthetic", lat: 20, lng: 20 };
    const candidates = [
      venue("excluded", { place: { ...point, mergedInto: placeId("target") } }),
      venue("target"),
      venue("twin", { place: { ...point, name: "casa synthetic" } }),
      venue("other"),
    ];
    expect(
      ids(rank(candidates, { excludedPlaceIds: [placeId("excluded")] })),
    ).toEqual(["other"]);
  });

  it("leaves out a twin of the row an excluded one was merged into", () => {
    const point = { name: "New Synthetic", lat: 20, lng: 20 };
    const candidates = [
      venue("excluded", { place: { mergedInto: placeId("target") } }),
      venue("target", { place: point }),
      venue("twin", { place: point }),
    ];
    expect(
      ids(rank(candidates, { excludedPlaceIds: [placeId("excluded")] })),
    ).toEqual([]);
  });

  it("follows an excluded row through every merge, in any order", () => {
    const first = venue("first", { place: { mergedInto: placeId("second") } });
    const second = venue("second", { place: { mergedInto: placeId("last") } });
    const last = venue("last");
    const excludedPlaceIds = [placeId("first")];
    expect(rank([first, second, last], { excludedPlaceIds })).toEqual([]);
    expect(rank([last, second, first], { excludedPlaceIds })).toEqual([]);
  });

  it("lets a closure on one row speak for its unchecked twin only", () => {
    const at = (id: string, place: Partial<Doc<"places">>) =>
      venue(id, { place: { name: "Museu Cafe", lat: 20, lng: 20, ...place } });
    const closed = at("closed", { operatingStatus: "temporarily_closed" });
    expect(ids(rank([closed, at("unchecked", {})]))).toEqual([]);
    expect(
      ids(rank([closed, at("reopened", { operatingStatus: "open" })])),
    ).toEqual(["reopened"]);
    expect(ids(rank([closed, at("host", { name: "Museu" })]))).toEqual([
      "host",
    ]);
  });

  it("does not let twins crowd another venue out of the pool", () => {
    const twins = Array.from({ length: 250 }, (_, i) =>
      venue(`twin-${i}`, {
        place: { name: "Twin", lat: 20, lng: 20 },
        isPick: true,
      }),
    );
    expect(ids(rank([...twins, venue("other")]))).toEqual(["twin-0", "other"]);
  });

  it("keeps the better of two rows for one venue, and both real branches", () => {
    const point = { name: "Casa Synthetic", lat: 20, lng: 20 };
    const plain = venue("a-plain", { place: point });
    const pick = venue("b-pick", {
      place: { ...point, lat: 20.0001 },
      isPick: true,
    });
    expect(ids(rank([plain, pick, plain]))).toEqual(["b-pick"]);
    const branch = (id: string) =>
      venue(id, { place: { ...point, appleId: `apple-${id}` } });
    expect(ids(rank([branch("a"), branch("b")]))).toEqual(["a", "b"]);
  });

  it("drops a known price over the limit and ranks an unknown one below a known match", () => {
    const priced = (id: string, priceLevel?: number) =>
      venue(id, { place: { priceLevel } });
    const candidates = [
      priced("a-unknown"),
      priced("b-dear", 4),
      priced("c-fits", 2),
      priced("d-invalid", 9),
    ];
    expect(ids(rank(candidates, { maxPriceLevel: 2 }))).toEqual([
      "c-fits",
      "a-unknown",
      "d-invalid",
    ]);
    expect(ids(rank(candidates))).toContain("b-dear");
  });
});

describe("date candidates", () => {
  const evening = Object.entries(kinds).map(([id, place]) =>
    venue(id, { place }),
  );

  it("offers only venues with a stop on that kind of date", () => {
    const offered = (dateKind?: CatalogRankRequest["dateKind"]) =>
      ids(rank(evening, date({ dateKind }))).sort();
    expect(offered("classic")).toEqual(["bar", "dessert", "dinner"]);
    expect(offered("lowkey")).toEqual(["cafe", "park"]);
    const both = ["bar", "cafe", "dessert", "dinner", "park"];
    expect(offered("surprise")).toEqual(both);
    expect(offered()).toEqual(both);
  });

  it("leaves room for both stops when one kind has all the best venues", () => {
    const dinners = Array.from({ length: 30 }, (_, i) =>
      venue(`dinner-${i}`, { isPick: true }),
    );
    const top = rank(
      [...dinners, venue("bar", { place: kinds.bar })],
      date({ dateKind: "classic", limit: 2 }),
    );
    expect(top.map(({ place }) => catalogDateSlot("classic", place))).toEqual([
      "first",
      "second",
    ]);
  });

  it("drops a closed first stop and ranks unknown hours below verified ones", () => {
    const at = (id: string, opens: number, isPick = false) =>
      venue(id, { details: { hours: daily(opens, 1440) }, isPick });
    const ranked = rank(
      [venue("unknown", { isPick: true }), at("open", 1080), at("late", 1200)],
      date({ dateKind: "classic", startAtMs: EVENING }),
    );
    expect(ids(ranked)).toEqual(["open", "unknown"]);
    expect(
      ranked.map(
        (candidate) => visitWindow(candidate, { fromMs: EVENING }).hours,
      ),
    ).toEqual(["open", "unknown"]);
  });

  it("never lets praise lift an unknown fact over a known match", () => {
    const praised = {
      isPick: true,
      vibes: ["romantic", "intimate", "cozy"],
      occasions: ["date_night", "first_visit"],
      dayparts: ["evening"],
    };
    const facts = {
      visitMinutes: { min: 60, max: 90 },
    };
    const hours = rank(
      [
        venue("praised", {
          ...praised,
          place: { priceLevel: 2, verification: "editor" },
          details: facts,
        }),
        venue("open", {
          details: { hours: daily(1080, 1440) },
          dayparts: ["morning"],
        }),
      ],
      date({ dateKind: "classic", startAtMs: EVENING, maxPriceLevel: 2 }),
    );
    expect(ids(hours)).toEqual(["open", "praised"]);
    const price = [
      venue("praised", praised),
      ...Array.from({ length: 12 }, (_, i) =>
        venue(`fits-${i}`, { place: { priceLevel: 2, brandKey: "one" } }),
      ),
    ];
    expect(ids(rank(price, { maxPriceLevel: 2 })).at(-1)).toBe("praised");
    const sort = [
      venue("praised", {
        ...praised,
        place: { kind: "activities", type: "synthetic_sort" },
      }),
      venue("museum", { place: kinds.museum }),
    ];
    expect(ids(rank(sort, { interests: ["culture"] }))).toEqual([
      "museum",
      "praised",
    ]);
  });

  it("finds a second stop behind any number of better dinners", () => {
    const dinners = Array.from({ length: 700 }, (_, i) =>
      venue(`dinner-${i}`, { isPick: true }),
    );
    const bar = venue("bar", { place: kinds.bar });
    expect(
      ids(rank([...dinners, bar], date({ dateKind: "classic", limit: 4 }))),
    ).toContain("bar");
  });

  it("keeps a bar that opens in time for the second stop", () => {
    const bar = (id: string, opens: number, closes: number) =>
      venue(id, {
        place: kinds.bar,
        details: { hours: daily(opens, closes) },
      });
    const ranked = rank(
      [
        bar("after-dinner", 21 * 60, 26 * 60),
        bar("too-late", 23 * 60, 27 * 60),
        bar("closing", 12 * 60, 20 * 60),
      ],
      date({ dateKind: "classic", startAtMs: EVENING }),
    );
    expect(ids(ranked)).toEqual(["after-dinner"]);
  });

  it("drops a venue closed for a holiday on the night of the date", () => {
    const closed = venue("closed", {
      details: {
        hours: {
          ...daily(1080, 1440),
          exceptions: [{ date: "2026-12-24", ranges: [] }],
        },
      },
    });
    const on = (startAtMs: number) =>
      ids(rank([closed], date({ dateKind: "classic", startAtMs })));
    expect(on(Date.parse("2026-12-24T19:00Z"))).toEqual([]);
    expect(on(Date.parse("2026-12-23T19:00Z"))).toEqual(["closed"]);
  });

  it("prefers reviewed words that suit the date, and ignores words it does not know", () => {
    const candidates = [
      venue("a-plain", { vibes: ["zany"] }),
      venue("b-romantic", { vibes: ["romantic"], groups: ["couple"] }),
      venue("c-family", { groups: ["family"] }),
    ];
    const ranked = rank(candidates, date({ dateKind: "classic" }));
    expect(ids(ranked)).toEqual(["b-romantic", "a-plain", "c-family"]);
    expect(ranked[1].score).toBe(ranked[2].score);
  });

  it("reads the time of day in the venue's own zone", () => {
    const words = (id: string, daypart: string) =>
      venue(id, {
        place: { timezone: "Asia/Tokyo" },
        dayparts: [daypart],
      });
    const ranked = rank(
      [words("a-evening", "evening"), words("b-morning", "morning")],
      date({ dateKind: "classic", startAtMs: Date.parse("2026-12-14T22:00Z") }),
    );
    expect(ids(ranked)).toEqual(["b-morning", "a-evening"]);
  });
});

describe("trip candidates", () => {
  const all = Object.entries(kinds).map(([id, place]) => venue(id, { place }));

  it("keeps to the interests asked for", () => {
    const asked = (...interests: string[]) =>
      ids(rank(all, { interests })).sort();
    expect(asked("culture", "coffee")).toEqual(["cafe", "museum"]);
    expect(asked("food")).toEqual(["dessert", "dinner"]);
    expect(asked()).toHaveLength(7);
    expect(asked("something else")).toHaveLength(7);
  });

  it("keeps an activity of unknown sort below one known to fit", () => {
    const unknown = venue("a-unknown", {
      place: { kind: "activities", type: "synthetic_sort" },
    });
    const museum = venue("museum", { place: kinds.museum });
    expect(ids(rank([unknown, museum], { interests: ["culture"] }))).toEqual([
      "museum",
      "a-unknown",
    ]);
    expect(ids(rank([unknown], { interests: ["food"] }))).toEqual([]);
  });

  it("does not hide a venue because it is closed when the trip starts", () => {
    const dinner = venue("dinner", { details: { hours: daily(1140, 1380) } });
    const startAtMs = Date.parse("2026-12-14T08:00Z");
    expect(ids(rank([dinner], { startAtMs }))).toEqual(["dinner"]);
    expect(
      visitWindow(dinner, { fromMs: startAtMs, untilMs: startAtMs + DAY }),
    ).toMatchObject({
      hours: "open",
      startAtMs: Date.parse("2026-12-14T19:00Z"),
    });
  });

  it("takes interests in turn and spreads types inside each", () => {
    const typed = (id: string, type: string, isPick = false) =>
      venue(id, { place: { kind: "food", type }, isPick });
    const ranked = rank([
      typed("a1", "sushi_restaurant", true),
      typed("a2", "sushi_restaurant"),
      typed("b1", "tapas_bar"),
      venue("museum", { place: kinds.museum }),
    ]);
    expect(ids(ranked)).toEqual(["a1", "museum", "b1", "a2"]);
  });

  it("raises a venue that matches a finer taste", () => {
    const ranked = rank(
      [
        venue("a-plain"),
        venue("b-sushi", { place: { cuisine: "sushi" } }),
        venue("c-view", { place: { features: ["in hotel"] } }),
      ],
      { interests: ["Sushi", "In Hotel"] },
    );
    expect(ids(ranked)).toEqual(["b-sushi", "c-view", "a-plain"]);
  });

  it("ranks Picks and complete facts first, without a save or a count", () => {
    const ranked = rank([
      venue("a-bare"),
      venue("b-complete", {
        place: { priceLevel: 2 },
        details: {
          hours: daily(600, 1200),
          visitMinutes: { min: 30, max: 60 },
        },
      }),
      venue("c-pick", { isPick: true }),
    ]);
    expect(ids(ranked)).toEqual(["c-pick", "b-complete", "a-bare"]);
  });
});

describe("roles for rows with less on file", () => {
  it("falls back from kind to type to Apple's category, and then says nothing", () => {
    const { place } = venue("v", {
      place: { kind: undefined, type: undefined },
    });
    expect(catalogDateSlot("classic", place)).toBeNull();
    expect(venueInterest(place)).toBeUndefined();
    expect(
      catalogDateSlot("classic", { ...place, category: "Nightlife" }),
    ).toBe("second");
    expect(catalogDateSlot("lowkey", { ...place, category: "Park" })).toBe(
      "second",
    );
    expect(venueInterest({ ...place, type: "museum" })).toBe("culture");
    expect(
      catalogDateSlot("classic", { ...place, ...kinds.bar, category: "Hotel" }),
    ).toBe("second");
  });
});

describe("limits, order and privacy", () => {
  const candidateArb = fc
    .record({
      n: fc.integer({ min: 0, max: 40 }),
      place: fc.constantFrom(...Object.values(kinds)),
      isPick: fc.boolean(),
      priceLevel: fc.option(fc.integer({ min: 1, max: 4 }), { nil: undefined }),
      hours: fc.option(
        fc.constantFrom(daily(1080, 1440), daily(480, 900), daily(1260, 1560)),
        { nil: undefined },
      ),
      vibes: fc.subarray(["romantic", "cozy", "buzzy"]),
    })
    .map(({ n, place, priceLevel, hours, ...words }) =>
      venue(`v${n}`, {
        place: { ...place, priceLevel },
        details: { hours },
        ...words,
      }),
    );
  const requestArb = fc.record({
    mode: fc.constantFrom("date" as const, "trip" as const),
    dateKind: fc.constantFrom(
      "classic" as const,
      "lowkey" as const,
      "surprise" as const,
    ),
    interests: fc.subarray(["food", "culture", "drinks", "sushi"]),
    startAtMs: fc.constantFrom(undefined, EVENING, Number.NaN),
    maxPriceLevel: fc.constantFrom(undefined, 1, 3),
    limit: fc.integer({ min: -1, max: 45 }),
  });

  it("gives one answer whatever order the rows arrive in, and changes no input", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(candidateArb, { selector: ({ place }) => place._id }),
        requestArb,
        fc.infiniteStream(fc.nat()),
        (candidates, request, keys) => {
          const before = structuredClone(candidates);
          const ranked = rank(candidates, request);
          const shuffled = candidates
            .map((candidate) => ({ candidate, key: keys.next().value ?? 0 }))
            .sort((a, b) => a.key - b.key)
            .map(({ candidate }) => candidate);
          expect(rank(shuffled, request)).toEqual(ranked);
          expect(candidates).toEqual(before);
          expect(ranked.length).toBeLessThanOrEqual(Math.max(0, request.limit));
          expect(new Set(ids(ranked)).size).toBe(ranked.length);
          for (const { place, score } of ranked) {
            expect(Number.isFinite(score)).toBe(true);
            expect(candidates.map((row) => row.place)).toContain(place);
          }
        },
      ),
    );
  });

  it("breaks a tie by id", () => {
    expect(ids(rank([venue("c"), venue("a"), venue("b")]))).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("caps a large city, and answers a senseless limit with nothing", () => {
    const many = Array.from({ length: 700 }, (_, i) => venue(`v${i}`));
    expect(rank(many, { limit: 5 })).toHaveLength(5);
    expect(rank(many, { limit: 1e9 })).toHaveLength(MAX_RANKED_VENUES);
    for (const limit of [0, -3, Number.NaN, 0.5])
      expect(rank(many, { limit })).toEqual([]);
  });

  it("returns the candidate's own fields and a score, and nothing else it was handed", () => {
    const extra = { ...venue("v"), savedBy: "someone", request: "private" };
    const [ranked] = rank([extra], { interests: ["food"] });
    const { score, ...candidate } = ranked;
    expect(candidate).toEqual(venue("v"));
    expect(score).toBeGreaterThan(0);
  });
});

describe("a synthetic first city, with zero saves", () => {
  it("goes from a typed city name to a ranked evening with stored rows", async () => {
    const t = newConvexTest();
    const { cityId } = await t.mutation(internal.cityIdentity.seedCity, {
      name: "Lisbon",
      countryCode: "PT",
      lat: 38.7223,
      lng: -9.1393,
      timezone: LISBON_ZONE,
      wikidataId: "Q900001",
      names: [{ name: "Lisboa" }],
    });
    const ranked = await t.run(async (ctx) => {
      for (const place of [kinds.dinner, kinds.bar, kinds.museum]) {
        const placeId = await ctx.db.insert("places", {
          name: `Synthetic ${place.type}`,
          city: "Lisbon",
          cityId,
          lat: 38.72,
          lng: -9.14,
          timezone: LISBON_ZONE,
          status: "catalog",
          addedAt: CHECKED_AT,
          ...place,
        });
        await ctx.db.insert("placeDetails", {
          placeId,
          hours: daily(1080, 1560),
          updatedAt: CHECKED_AT,
        });
      }
      const city = await resolvePlannerCity(ctx, "lisboa");
      if (city === null) throw new Error("Expected a city");
      const places = await ctx.db
        .query("places")
        .withIndex("by_city_id_and_type", (q) => q.eq("cityId", city))
        .take(10);
      const candidates: EditorialCandidate[] = [];
      for (const place of places) {
        const details = await ctx.db
          .query("placeDetails")
          .withIndex("by_place", (q) => q.eq("placeId", place._id))
          .unique();
        candidates.push({ ...venue("words"), place, details });
      }
      return rank(candidates, date({ cityId: city, startAtMs: EVENING }));
    });
    expect(ranked.map(({ place }) => place.name)).toEqual([
      "Synthetic restaurant",
      "Synthetic cocktail_bar",
    ]);
  });
});
