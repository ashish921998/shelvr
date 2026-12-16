import { describe, expect, it } from "vitest";

import type { Id } from "../_generated/dataModel";
import { nameWithin, samePlace } from "./placeIdentity";
import { distanceKm } from "./trip";
import {
  balanceSuggestions,
  chainNames,
  GENERIC_QUERIES,
  INTEREST_CATEGORIES,
  interestOfCategory,
  isKnownChain,
  keepSuggestion,
  dayKm,
  dayRhythm,
  layoutTripPlan,
  mergeSavedNamesakes,
  namesake,
  LODGING_CATEGORIES,
  nextBatch,
  OUT_OF_TOWN_MIN_KM,
  dayTripRoom,
  dayTripSearches,
  planDayTrips,
  routeKm,
  rhythmNeeds,
  rhythmSuggestions,
  routeOrder,
  saveWhy,
  searchPoints,
  searchQueues,
  spreadSaves,
  SUGGEST_RADIUS_KM,
  tasteQueries,
  tasteWord,
  type PlannedStop,
  type Suggestion,
} from "./tripSuggest";
import { TRIP_INTERESTS, type TripInterest } from "./tripPlan";
import type { PlanPlace, PlanSource } from "./plan";

const LISBON = { lat: 38.7223, lng: -9.1393 };

/** Apple Maps Server API PoiCategory values (developer.apple.com/documentation/applemapsserverapi/poicategory). */
const APPLE_POI_CATEGORIES = new Set([
  "Airport",
  "AmusementPark",
  "Aquarium",
  "Bakery",
  "Beach",
  "Brewery",
  "Cafe",
  "Campground",
  "Castle",
  "Distillery",
  "FoodMarket",
  "Fortress",
  "Hotel",
  "Landmark",
  "Library",
  "Marina",
  "Museum",
  "MusicVenue",
  "NationalMonument",
  "NationalPark",
  "Nightlife",
  "Park",
  "Planetarium",
  "Restaurant",
  "RVPark",
  "Store",
  "Theater",
  "Winery",
  "Zoo",
]);

function suggestion(
  name: string,
  fields: Partial<Suggestion> = {},
): Suggestion {
  return { name, ...LISBON, interest: "food", ...fields };
}

describe("interest categories", () => {
  it("searches only real Apple categories, each under one interest", () => {
    const all = TRIP_INTERESTS.flatMap((i) => [...INTEREST_CATEGORIES[i]]);
    expect(all.filter((c) => !APPLE_POI_CATEGORIES.has(c))).toEqual([]);
    expect(new Set(all).size).toBe(all.length);
    expect(interestOfCategory("Cafe")).toBe("coffee");
    expect(interestOfCategory("Nightlife")).toBe("drinks");
    expect(interestOfCategory("Hospital")).toBeUndefined();
    expect(interestOfCategory(undefined)).toBeUndefined();
  });

  it("names only real Apple categories as lodging", () => {
    expect(
      [...LODGING_CATEGORIES].filter((c) => !APPLE_POI_CATEGORIES.has(c)),
    ).toEqual([]);
  });

  it("never searches the bare word landmark", () => {
    const words = TRIP_INTERESTS.flatMap((i) => [...GENERIC_QUERIES[i]]);
    expect(words).not.toContain("landmark");
    expect(words).not.toContain("landmarks");
  });
});

describe("tasteQueries", () => {
  it("files a save's specific tags under its pins' interests, most frequent first", () => {
    const taste = tasteQueries(
      [
        { tags: ["ramen", "food", "Lisbon"], categories: ["Restaurant"] },
        { tags: ["ramen", "natural wine"], categories: ["Restaurant"] },
        { tags: ["speakeasy bar", "cocktails"], categories: ["Nightlife"] },
        { tags: ["vintage"], categories: [] },
        { tags: ["matcha", "coffee"], categories: [] },
        { tags: ["sunset"], categories: [] },
      ],
      ["food", "drinks", "coffee", "shopping"],
      "Lisbon",
    );
    expect(taste).toEqual({
      food: ["ramen", "natural wine"],
      drinks: ["speakeasy bar", "cocktails"],
      coffee: ["matcha"],
      shopping: ["vintage"],
    });
  });

  it("leaves out interests that were not chosen", () => {
    const taste = tasteQueries(
      [{ tags: ["ramen"], categories: ["Restaurant"] }],
      ["coffee"],
      "Tokyo",
    );
    expect(taste).toEqual({ coffee: [] });
  });

  it("rejects generic, long, numeric and city tags", () => {
    expect(tasteWord("Food", "Lisbon")).toBeNull();
    expect(tasteWord("landmark", "Lisbon")).toBeNull();
    expect(tasteWord("lisbon eats", "Lisbon")).toBeNull();
    expect(tasteWord("top 10", "Lisbon")).toBeNull();
    expect(tasteWord("the best views in the city", "Lisbon")).toBeNull();
    expect(tasteWord("  Pastel  de nata ", "Lisbon")).toBe("pastel de nata");
  });
});

describe("searchQueues", () => {
  it("searches taste words, then plain words, at the centre, then spreads out", () => {
    const [food, sights] = searchQueues(
      ["food", "sights"],
      { food: ["ramen"] },
      LISBON,
    );
    expect(food.map((s) => s.query)).toEqual([
      "ramen",
      "restaurants",
      "bakery",
      "local food",
      "ramen",
      "restaurants",
      "bakery",
      "local food",
    ]);
    expect(food.slice(0, 4).every((s) => s.at === food[0].at)).toBe(true);
    expect(sights[0]).toMatchObject({
      interest: "sights",
      query: "attractions",
      categories: INTEREST_CATEGORIES.sights,
    });
  });

  it("spreads points a few km from the centre", () => {
    const [centre, ...spread] = searchPoints(LISBON);
    expect(centre).toEqual(LISBON);
    for (const point of spread) {
      const km = distanceKm(LISBON, point);
      expect(km).toBeGreaterThan(4);
      expect(km).toBeLessThan(7);
    }
  });

  it("takes one search per wanted interest per batch", () => {
    const queues = searchQueues(["food", "coffee", "drinks"], {}, LISBON);
    const first = nextBatch(queues, (i) => i !== "coffee", 5);
    expect(first.map((s) => [s.interest, s.query])).toEqual([
      ["food", "restaurants"],
      ["drinks", "bars"],
    ]);
    const second = nextBatch(queues, () => true, 2);
    expect(second.map((s) => [s.interest, s.query])).toEqual([
      ["food", "bakery"],
      ["coffee", "coffee"],
    ]);
  });
});

describe("keeping suggestions", () => {
  const context = { centre: LISBON, been: new Set<string>(), taken: [] };

  it("drops results beyond the distance cutoff, matched on distance not locality", () => {
    const far = suggestion("Café Porto", {
      lat: 41.1579,
      lng: -8.6291,
      area: "Lisbon",
    });
    expect(distanceKm(LISBON, far)).toBeGreaterThan(SUGGEST_RADIUS_KM);
    expect(keepSuggestion(far, context)).toBe(false);
    const near = suggestion("Taberna", {
      lat: LISBON.lat + 0.1,
      area: "Somewhere else",
    });
    expect(keepSuggestion(near, context)).toBe(true);
  });

  it("drops known chains and branch labels", () => {
    expect(isKnownChain("Starbucks")).toBe(true);
    expect(isKnownChain("McDonald's Rossio")).toBe(true);
    expect(isKnownChain("KFC")).toBe(true);
    expect(isKnownChain("KFC Museum of Fried Things")).toBe(false);
    expect(isKnownChain("Manteigaria")).toBe(false);
    expect(keepSuggestion(suggestion("Starbucks"), context)).toBe(false);
  });

  it("finds chains by one name under several Apple ids", () => {
    const chains = chainNames([
      { name: "Padaria Portuguesa", appleId: "a" },
      { name: "Padaria Portuguesa", appleId: "b" },
      { name: "padaria portuguesa", appleId: "c" },
      { name: "Manteigaria", appleId: "d" },
      { name: "Manteigaria", appleId: "d" },
      { name: "Manteigaria", appleId: "e" },
    ]);
    expect([...chains]).toEqual(["padariaportuguesa"]);
  });

  it("drops visited places, saved places, and results of another interest's kind", () => {
    expect(
      keepSuggestion(suggestion("Time Out Market"), {
        ...context,
        been: new Set(["timeoutmarket"]),
      }),
    ).toBe(false);
    expect(
      keepSuggestion(suggestion("Anything", { appleId: "x" }), {
        ...context,
        taken: [{ name: "Another name", ...LISBON, appleId: "x" }],
      }),
    ).toBe(false);
    expect(
      keepSuggestion(suggestion("Time Out Market"), {
        ...context,
        taken: [
          { name: "Time Out market", lat: LISBON.lat + 0.001, lng: LISBON.lng },
        ],
      }),
    ).toBe(false);
    expect(
      keepSuggestion(suggestion("A bar", { category: "Nightlife" }), context),
    ).toBe(false);
  });

  it("drops lodging, whatever interest searched it", () => {
    for (const category of ["Hotel", "Campground", "RVPark"]) {
      expect(
        keepSuggestion(
          suggestion("Somewhere to sleep", { category, interest: "food" }),
          context,
        ),
      ).toBe(false);
    }
    expect(
      keepSuggestion(
        suggestion("Taberna", { category: "Restaurant" }),
        context,
      ),
    ).toBe(true);
  });

  it("drops a result whose name holds a saved place's name a few doors away, like its hotel", () => {
    const saved = { name: "Santa Joana", ...LISBON };
    const nextDoor = { lat: LISBON.lat + 0.001, lng: LISBON.lng };
    expect(
      keepSuggestion(suggestion("Locke de Santa Joana", nextDoor), {
        ...context,
        taken: [saved],
      }),
    ).toBe(false);
    expect(
      keepSuggestion(suggestion("Santa", nextDoor), {
        ...context,
        taken: [{ name: "Café Santa Joana", ...LISBON }],
      }),
    ).toBe(false);
    // Far apart, a one-word name is another venue.
    expect(
      keepSuggestion(suggestion("Prado Bar", { lat: 38.74 }), {
        ...context,
        taken: [{ name: "Prado", ...LISBON }],
      }),
    ).toBe(true);
    // Only whole words count.
    expect(
      keepSuggestion(suggestion("Santa Joanas", nextDoor), {
        ...context,
        taken: [saved],
      }),
    ).toBe(true);
  });

  it("matches names inside names by whole words, ignoring case and accents", () => {
    expect(nameWithin("Santa Joana", "Locke de Santa Joana")).toBe(true);
    expect(nameWithin("LOCKE DE SANTA JOANA", "santa joana")).toBe(true);
    expect(nameWithin("Cafe Sao Bento", "Café São Bento Lisboa")).toBe(true);
    expect(nameWithin("O'Kilo", "Okilo Bar")).toBe(true);
    expect(nameWithin("Santa Joana", "Santa Joanas")).toBe(false);
    expect(nameWithin("Joana Santa", "Santa Joana")).toBe(false);
    expect(nameWithin("", "Santa Joana")).toBe(false);
    expect(
      samePlace(
        { name: "Santa Joana", ...LISBON },
        {
          name: "Locke de Santa Joana",
          lat: LISBON.lat + 0.002,
          lng: LISBON.lng,
        },
      ),
    ).toBe(true);
    expect(
      samePlace(
        { name: "Santa Joana", ...LISBON },
        {
          name: "Locke de Santa Joana",
          lat: LISBON.lat + 0.01,
          lng: LISBON.lng,
        },
      ),
    ).toBe(false);
  });

  it("drops a saved place's namesake anywhere in the city, but not one-word matches", () => {
    // The saved pin is a lookup miss 8 km away, so the 300 m rule alone would keep the hotel.
    const savedFar = {
      name: "Santa Joana",
      lat: LISBON.lat + 0.07,
      lng: LISBON.lng,
    };
    const hotel = suggestion("Locke de Santa Joana");
    expect(namesake(savedFar, hotel)).toBe(true);
    expect(keepSuggestion(hotel, { ...context, taken: [savedFar] })).toBe(
      false,
    );
    const oneWord = { name: "Prado", lat: LISBON.lat + 0.07, lng: LISBON.lng };
    expect(namesake(oneWord, suggestion("Museo do Prado"))).toBe(false);
    expect(
      keepSuggestion(suggestion("Museo do Prado"), {
        ...context,
        taken: [oneWord],
      }),
    ).toBe(true);
  });

  it("balances across interests in turn and never repeats a venue", () => {
    const lists = new Map([
      [
        "food" as const,
        [
          suggestion("F1", { appleId: "1" }),
          suggestion("F2", { appleId: "2" }),
          suggestion("F3", { appleId: "3" }),
        ],
      ],
      [
        "coffee" as const,
        [
          suggestion("C1", { appleId: "1", interest: "coffee" }),
          suggestion("C2", { appleId: "4", interest: "coffee" }),
        ],
      ],
      ["sights" as const, []],
    ]);
    const picked = balanceSuggestions(lists, ["food", "coffee", "sights"], 4);
    expect(picked.map((p) => p.name)).toEqual(["F1", "C2", "F2", "F3"]);
    expect(
      balanceSuggestions(lists, ["food", "coffee"], 9, new Set(["f1"])).map(
        (p) => p.name,
      ),
    ).toEqual(["F2", "C1", "F3", "C2"]);
  });
});

describe("saveWhy", () => {
  const itemId = "items|1" as Id<"items">;
  const place: PlanPlace = {
    name: "Santa Joana",
    why: "A curated list of top-rated Lisbon eateries",
    itemId,
  };
  const source = (fields: Partial<PlanSource>): PlanSource => ({
    itemId,
    savedAt: 0,
    description: "A curated list of top-rated Lisbon eateries",
    places: ["Santa Joana"],
    ...fields,
  });

  it("keeps a single-place save's own reason", () => {
    expect(saveWhy(place, source({ title: "Santa Joana review" }))).toBe(
      place.why,
    );
    expect(
      saveWhy(
        place,
        source({ places: ["Santa Joana", "Santa Joana, Lisbon"] }),
      ),
    ).toBe(place.why);
    expect(saveWhy(place, undefined)).toBe(place.why);
  });

  it("names a guide by its title, not its description, for each of its places", () => {
    const guide = source({
      title: "The best restaurants in Lisbon",
      siteName: "Condé Nast Traveler",
      places: ["Santa Joana", "Prado", "Taberna da Rua das Flores, Lisbon"],
    });
    expect(saveWhy(place, guide)).toBe("The best restaurants in Lisbon");
    expect(saveWhy(place, { ...guide, title: undefined })).toBe(
      "Condé Nast Traveler",
    );
    expect(
      saveWhy(place, { ...guide, title: "  ", siteName: undefined }),
    ).toBeUndefined();
    const long = saveWhy(place, { ...guide, title: "word ".repeat(60) });
    expect(long).toHaveLength(140);
    expect(long?.endsWith("…")).toBe(true);
  });
});

describe("spreadSaves", () => {
  const itemId = "items|1" as Id<"items">;
  const at = (
    source: PlannedStop["source"],
    name: string,
    lat: number,
  ): PlannedStop => ({
    source,
    name,
    lat,
    lng: -9.14,
    ...(source === "save" ? { itemId } : {}),
  });
  const counts = (days: PlannedStop[][]) =>
    days.map((day) => day.filter((s) => s.source === "save").length);

  it("moves the nearest spare save to a short day and swaps a suggestion back", () => {
    const days = [
      [
        at("save", "N1", 38.8),
        at("save", "N2", 38.801),
        at("save", "N3", 38.802),
        at("save", "N4", 38.803),
        at("suggested", "N5", 38.804),
      ],
      [
        at("save", "M1", 38.75),
        at("save", "M2", 38.751),
        at("save", "M3", 38.752),
        at("suggested", "M4", 38.753),
        at("suggested", "M5", 38.754),
      ],
      [
        at("save", "S1", 38.7),
        at("suggested", "S2", 38.701),
        at("suggested", "S3", 38.702),
        at("suggested", "S4", 38.703),
        at("suggested", "S5", 38.704),
      ],
    ];
    const spread = spreadSaves(days);
    expect(counts(spread)).toEqual([4, 2, 2]);
    expect(spread.map((day) => day.length)).toEqual([5, 5, 5]);
    // The middle day is nearer the south than the north, so it gives the save.
    expect(spread[2].map((s) => s.name)).toContain("M1");
    expect(spread[1].map((s) => s.name)).toContain("S5");
    expect(counts(days)).toEqual([4, 3, 1]);
  });

  it("leaves days alone with fewer saves than days, or already even", () => {
    const few = [
      [at("save", "A", 38.8), at("suggested", "B", 38.8)],
      [at("suggested", "C", 38.7)],
    ];
    expect(spreadSaves([...few, []])).toEqual([...few, []]);
    const even = [[at("save", "A", 38.8)], [at("save", "B", 38.7)]];
    expect(spreadSaves(even)).toEqual(even);
  });

  it("fills an empty day from the day with the most saves", () => {
    const spread = spreadSaves([
      [at("save", "A", 38.8), at("save", "B", 38.8)],
      [at("save", "C", 38.7), at("save", "D", 38.7), at("save", "E", 38.7)],
      [],
    ]);
    expect(counts(spread)).toEqual([2, 2, 1]);
  });
});

describe("layoutTripPlan", () => {
  const itemId = "items|1" as Id<"items">;
  const stop = (
    name: string,
    lat: number,
    fields: Partial<PlannedStop> = {},
  ): PlannedStop => ({
    source: "suggested",
    name,
    lat,
    lng: -9.14,
    ...fields,
  });

  it("puts saves first, groups nearby stops, and leaves the rest unplanned", () => {
    const stops = [
      stop("Saved", 38.7, { source: "save", itemId, why: "From a reel" }),
      stop("North A", 38.8),
      stop("North B", 38.801),
      stop("South A", 38.7005),
      stop("North C", 38.79),
    ];
    const trip = layoutTripPlan(stops, { days: 2, pace: "easy" });
    expect(trip.days.map((day) => day.map((s) => s.name).sort())).toEqual([
      ["Saved", "South A"],
      ["North A", "North B", "North C"],
    ]);
    expect(trip.unplanned).toEqual([]);

    const short = layoutTripPlan(stops, { days: 1, pace: "easy" });
    expect(short.days[0].map((s) => s.name).sort()).toEqual([
      "Saved",
      "South A",
    ]);
    expect(short.unplanned.map((s) => s.name)).toEqual([
      "North A",
      "North B",
      "North C",
    ]);
  });

  it("orders the day as a walking route, then gives slots that agree with it", () => {
    // The day used to run in slot order (cafe, lunch, afternoon, dinner, bar) whatever the
    // map said; now it walks the shortest way from the cafe to the bar, and only slots
    // consistent with that order are kept.
    const trip = layoutTripPlan(
      [
        stop("Bar", 38.7, { category: "Nightlife" }),
        stop("Meal 1", 38.7001, { category: "Restaurant" }),
        stop("Museum", 38.7002, { category: "Museum" }),
        stop("Meal 2", 38.7003, { category: "Restaurant" }),
        stop("Cafe", 38.7004, { category: "Cafe" }),
        stop("Meal 3", 38.7005, { category: "Restaurant" }),
      ],
      { days: 1, pace: "packed" },
    );
    expect(trip.days[0].map((s) => [s.name, s.slot])).toEqual([
      ["Cafe", "morning"],
      ["Meal 3", "lunch"],
      ["Meal 2", undefined],
      ["Museum", undefined],
      ["Meal 1", "dinner"],
      ["Bar", "evening"],
    ]);
  });

  it("drops slots the route contradicts (a second cafe, a bar before the end) and recomputes a stale one", () => {
    const trip = layoutTripPlan(
      [
        stop("Bakery", 38.7, { category: "Bakery" }),
        stop("Cafe", 38.7001, { category: "Cafe" }),
        stop("Bar", 38.7002, { category: "Nightlife" }),
        stop("Winery", 38.7003, { category: "Winery" }),
        stop("Meal", 38.7004, { category: "Restaurant", slot: "lunch" }),
      ],
      { days: 1, pace: "balanced" },
    );
    expect(trip.days[0].map((s) => [s.name, s.slot])).toEqual([
      ["Bakery", "morning"],
      ["Cafe", undefined],
      ["Bar", undefined],
      ["Meal", "dinner"],
      ["Winery", "evening"],
    ]);
  });

  it("spreads saves so no day is all suggestions", () => {
    const saves = Array.from({ length: 9 }, (_, i) =>
      stop(`Save ${i}`, 38.8 + i * 0.001, { source: "save", itemId }),
    );
    const suggested = Array.from({ length: 6 }, (_, i) =>
      stop(`Suggested ${i}`, 38.8005 + i * 0.0015),
    );
    const trip = layoutTripPlan([...saves, ...suggested], {
      days: 3,
      pace: "balanced",
    });
    const savesPerDay = trip.days.map(
      (day) => day.filter((s) => s.source === "save").length,
    );
    expect(savesPerDay.every((n) => n >= 3)).toBe(true);
    expect(trip.days.map((day) => day.length)).toEqual([5, 5, 5]);
    expect(trip.unplanned).toEqual([]);
  });

  it("leaves suggestions far from every day unplanned rather than stretching a day across town", () => {
    const saves = [0, 1, 2].map((i) =>
      stop(`Save ${i}`, 38.8 + i * 0.001, { source: "save", itemId }),
    );
    const near = stop("Near", 38.8015);
    const far = stop("Far", 38.7);
    const trip = layoutTripPlan([...saves, far, near], {
      days: 1,
      pace: "balanced",
    });
    expect(trip.days[0].map((s) => s.name).sort()).toEqual([
      "Near",
      "Save 0",
      "Save 1",
      "Save 2",
    ]);
    expect(trip.unplanned.map((s) => s.name)).toEqual(["Far"]);
  });

  it("gives a far save a day trip between city days, filled only from near it", () => {
    const paris = (name: string, lat: number, lng: number): PlannedStop => ({
      source: "save",
      itemId,
      name,
      lat,
      lng,
    });
    const saves = [
      paris("Louvre", 48.8606, 2.3376),
      paris("Versailles", 48.8049, 2.1204),
      paris("Orsay", 48.86, 2.3266),
      paris("Sainte-Chapelle", 48.8554, 2.345),
      paris("Sacré-Cœur", 48.8867, 2.3431),
    ];
    const suggested = [
      stop("Pompidou", 48.8607, { lng: 2.3522 }),
      stop("Rodin", 48.8553, { lng: 2.3158 }),
      stop("Gardens", 48.8067, { lng: 2.1164, category: "Park" }),
      stop("Ore", 48.8045, { lng: 2.1212, category: "Restaurant" }),
    ];
    const trip = layoutTripPlan([...saves, ...suggested], {
      days: 3,
      pace: "balanced",
    });
    expect(trip.days[1].map((s) => s.name).sort()).toEqual([
      "Gardens",
      "Ore",
      "Versailles",
    ]);
    const town = [trip.days[0], trip.days[2]].flat().map((s) => s.name);
    expect(town.sort()).toEqual([
      "Louvre",
      "Orsay",
      "Pompidou",
      "Rodin",
      "Sacré-Cœur",
      "Sainte-Chapelle",
    ]);
    for (const day of trip.days)
      expect(routeKm(day)).toBeLessThan(OUT_OF_TOWN_MIN_KM);
    expect(trip.unplanned).toEqual([]);
  });

  it("keeps suggestions near a day trip for that day, not to seed an empty city day", () => {
    const at = (
      name: string,
      lat: number,
      lng: number,
      source: PlannedStop["source"],
    ) =>
      stop(name, lat, {
        lng,
        source,
        ...(source === "save" ? { itemId } : {}),
      });
    const trip = layoutTripPlan(
      [
        at("Louvre", 48.8606, 2.3376, "save"),
        at("Orsay", 48.86, 2.3266, "save"),
        at("Place des Vosges", 48.8556, 2.3655, "save"),
        at("Versailles", 48.8049, 2.1204, "save"),
        at("Ore", 48.8045, 2.1212, "suggested"),
        at("Gardens", 48.8067, 2.1164, "suggested"),
      ],
      { days: 5, pace: "balanced" },
    );
    const versaillesDay = trip.days.find((day) =>
      day.some((s) => s.name === "Versailles"),
    );
    expect(versaillesDay?.map((s) => s.name).sort()).toEqual([
      "Gardens",
      "Ore",
      "Versailles",
    ]);
    const onlyOre = layoutTripPlan(
      [
        at("Louvre", 48.8606, 2.3376, "save"),
        at("Orsay", 48.86, 2.3266, "save"),
        at("Versailles", 48.8049, 2.1204, "save"),
        at("Ore", 48.8045, 2.1212, "suggested"),
      ],
      { days: 4, pace: "balanced" },
    );
    expect(
      onlyOre.days
        .find((day) => day.some((s) => s.name === "Versailles"))
        ?.map((s) => s.name)
        .sort(),
    ).toEqual(["Ore", "Versailles"]);
  });

  it("starts and ends each day at the stay when it has a point", () => {
    const at = (name: string, x: number, y: number) =>
      stop(name, 38.7 + y * 0.01, { lng: -9.14 + x * 0.0128 });
    const stops = [at("A", 0, 0), at("B", 2, 0), at("C", 1, 1)];
    const stay = { lat: 38.73, lng: -9.14 + 0.0128 };
    const open = layoutTripPlan(stops, { days: 1, pace: "easy" }).days[0];
    expect(open.map((s) => s.name)).toEqual(["A", "C", "B"]);
    const loop = layoutTripPlan(stops, { days: 1, pace: "easy", stay }).days[0];
    expect([loop[0].name, loop[2].name]).toContain("C");
    expect(dayKm(loop, stay)).toBeLessThan(dayKm(open, stay) - 0.5);
  });

  it("fills a city day only from near the city's saves, however far the search results reach", () => {
    const saves = [
      stop("Save A", 38.71, { lng: -9.14, source: "save", itemId }),
      stop("Save B", 38.7115, { lng: -9.141, source: "save", itemId }),
      stop("Save C", 38.712, { lng: -9.1395, source: "save", itemId }),
    ];
    const north = stop("12.6 km north", 38.8235, { lng: -9.14 });
    const distant = [0.15, 0.16, 0.17, 0.18, 0.19, 0.2].map((d, i) =>
      stop(`Distant ${i}`, 38.71 - d, { lng: -9.14 + (i % 2 ? d : -d) }),
    );
    const trip = layoutTripPlan([...saves, north, ...distant], {
      days: 1,
      pace: "balanced",
    });
    expect(trip.days[0].map((s) => s.name).sort()).toEqual([
      "Save A",
      "Save B",
      "Save C",
    ]);
    expect(trip.unplanned).toHaveLength(7);
  });

  it("keeps a day trip's places on one day even with an empty city day to seed", () => {
    const sintra = (name: string, lat: number, lng: number, save = false) =>
      stop(name, lat, { lng, ...(save ? { source: "save", itemId } : {}) });
    const trip = layoutTripPlan(
      [
        sintra("Ramen Shop", 38.712, -9.14, true),
        sintra("Miradouro", 38.7155, -9.1305, true),
        sintra("Pena Palace", 38.7876, -9.3906, true),
        sintra("Regaleira gardens", 38.7963, -9.396),
        sintra("Tascantiga", 38.7975, -9.3893),
      ],
      { days: 4, pace: "balanced" },
    );
    const sintraDays = trip.days.filter((day) => day.some((s) => s.lng < -9.3));
    expect(sintraDays).toHaveLength(1);
    expect(sintraDays[0].map((s) => s.name).sort()).toEqual([
      "Pena Palace",
      "Regaleira gardens",
      "Tascantiga",
    ]);
  });

  it("moves an earlier suggestion to another day when that lets a later one fit", () => {
    const saves = [
      stop("North 1", 38.73, { source: "save", itemId }),
      stop("North 2", 38.7305, { source: "save", itemId }),
      stop("South 1", 38.7, { source: "save", itemId }),
      stop("South 2", 38.7005, { source: "save", itemId }),
    ];
    const either = stop("Either day", 38.714);
    const southOnly = stop("South only", 38.68);
    const trip = layoutTripPlan([...saves, either, southOnly], {
      days: 2,
      pace: "easy",
    });
    expect(trip.unplanned).toEqual([]);
    const south = trip.days.find((day) =>
      day.some((s) => s.name === "South 1"),
    );
    expect(south?.map((s) => s.name)).toContain("South only");
  });

  it("keeps empty days when there are fewer stops than days", () => {
    const trip = layoutTripPlan([stop("Only", 38.7)], {
      days: 3,
      pace: "balanced",
    });
    expect(trip.days.map((d) => d.length)).toEqual([1, 0, 0]);
  });
});

describe("planDayTrips", () => {
  const itemId = "items|1" as Id<"items">;
  const save = (name: string, lat: number, lng: number): PlannedStop => ({
    source: "save",
    itemId,
    name,
    lat,
    lng,
  });
  const louvre = save("Louvre", 48.8606, 2.3376);
  const orsay = save("Orsay", 48.86, 2.3266);
  const marais = save("Place des Vosges", 48.8556, 2.3655);
  const versailles = save("Versailles", 48.8049, 2.1204);
  const trianon = save("Petit Trianon", 48.8159, 2.1098);
  const disney = save("Disneyland", 48.8722, 2.7758);
  const names = (stops: PlannedStop[]) => stops.map((s) => s.name);

  it("puts far saves near each other on one day trip and keeps the rest in town", () => {
    const plan = planDayTrips([louvre, versailles, orsay, trianon, marais], {
      days: 3,
      pace: "balanced",
    });
    expect(plan.dayTrips.map((o) => names(o.stops))).toEqual([
      ["Versailles", "Petit Trianon"],
    ]);
    expect(names(plan.city)).toEqual(["Louvre", "Orsay", "Place des Vosges"]);
    expect(distanceKm(plan.dayTrips[0].anchor, versailles)).toBeLessThan(2);
  });

  it("goes out of town on at most half the days, the biggest trips first", () => {
    const plan = planDayTrips(
      [louvre, disney, versailles, orsay, trianon, marais],
      { days: 3, pace: "balanced" },
    );
    expect(plan.dayTrips.map((o) => names(o.stops))).toEqual([
      ["Versailles", "Petit Trianon"],
    ]);
    expect(names(plan.city)).toEqual([
      "Louvre",
      "Disneyland",
      "Orsay",
      "Place des Vosges",
    ]);
    const one = planDayTrips([louvre, versailles, orsay], {
      days: 1,
      pace: "balanced",
    });
    expect(one.dayTrips).toEqual([]);
    expect(names(one.city)).toEqual(["Louvre", "Versailles", "Orsay"]);
  });

  it("plans no day trip when the city's saves would not fit in the days left", () => {
    const lisbon = Array.from({ length: 7 }, (_, i) =>
      save(`Lisbon ${i}`, 38.71 + i * 0.002, -9.14),
    );
    const pena = save("Pena Palace", 38.7876, -9.3906);
    const saves = [...lisbon, pena];
    const plan = planDayTrips(saves, { days: 2, pace: "balanced" });
    expect(plan.dayTrips).toEqual([]);
    const sintra = [
      {
        ...pena,
        source: "suggested" as const,
        itemId: undefined,
        name: "Tascantiga",
      },
    ];
    const trip = layoutTripPlan([...saves, ...sintra], {
      days: 2,
      pace: "balanced",
    });
    expect(
      trip.days.flat().filter((stop) => stop.source === "save"),
    ).toHaveLength(8);
    expect(names(trip.unplanned)).toEqual(["Tascantiga"]);
  });

  it("keeps every save of a day trip up to the pace, leaving no room for suggestions", () => {
    const more = [1, 2].map((i) =>
      save(`Versailles ${i}`, 48.8049 + i * 0.002, 2.1204),
    );
    const plan = planDayTrips([louvre, orsay, marais, versailles, ...more], {
      days: 2,
      pace: "easy",
      stay: { lat: 48.859, lng: 2.362 },
    });
    expect(dayTripRoom("easy")).toBe(2);
    expect(names(plan.dayTrips[0].stops)).toEqual([
      "Versailles",
      "Versailles 1",
      "Versailles 2",
    ]);
    expect(dayTripSearches(plan.dayTrips, ["food"], "easy")).toEqual([]);
  });

  it("tells the city from the day trip by the stay when two saves alone can't", () => {
    const pair = [louvre, disney];
    expect(planDayTrips(pair, { days: 2, pace: "balanced" }).dayTrips).toEqual(
      [],
    );
    const plan = planDayTrips(pair, {
      days: 2,
      pace: "balanced",
      stay: { lat: 48.859, lng: 2.362 },
    });
    expect(plan.dayTrips.map((o) => names(o.stops))).toEqual([["Disneyland"]]);
    expect(names(plan.city)).toEqual(["Louvre"]);
    const [search] = dayTripSearches(plan.dayTrips, ["food"], "balanced");
    expect(search.at).toEqual({ lat: disney.lat, lng: disney.lng });
  });

  it("plans no day trip when the saves are all in town", () => {
    const plan = planDayTrips([louvre, orsay, marais], {
      days: 4,
      pace: "balanced",
    });
    expect(plan.dayTrips).toEqual([]);
    expect(plan.city).toHaveLength(3);
  });

  it("searches for a meal near each day trip first, then the next interest, within a budget", () => {
    const dayTrips = [
      { anchor: versailles, stops: [versailles] },
      { anchor: disney, stops: [disney] },
      { anchor: trianon, stops: [trianon, versailles, disney] },
    ];
    const asked = dayTripSearches(
      dayTrips,
      ["culture", "food", "coffee"],
      "balanced",
    );
    expect(asked.map((s) => [s.dayTrip, s.interest, s.query])).toEqual([
      [0, "food", "restaurants"],
      [1, "food", "restaurants"],
      [0, "culture", "museums"],
      [1, "culture", "museums"],
    ]);
    expect(asked[1].at).toEqual(disney);
  });
});

describe("routeOrder", () => {
  const at = (
    name: string,
    lat: number,
    lng: number,
    category?: string,
  ): PlannedStop => ({
    source: "suggested",
    name,
    lat,
    lng,
    ...(category !== undefined ? { category } : {}),
  });

  // Planar enough over a few km: longitude scaled to the latitude.
  const xy = (p: PlannedStop) => [
    p.lng * Math.cos((p.lat * Math.PI) / 180),
    p.lat,
  ];
  const turn = (a: number[], b: number[], c: number[]) =>
    Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  function crossings(route: PlannedStop[]): number {
    let count = 0;
    for (let i = 0; i + 1 < route.length; i++) {
      for (let j = i + 2; j + 1 < route.length; j++) {
        const [a, b, c, d] = [
          route[i],
          route[i + 1],
          route[j],
          route[j + 1],
        ].map(xy);
        if (
          turn(a, b, c) * turn(a, b, d) < 0 &&
          turn(c, d, a) * turn(c, d, b) < 0
        )
          count++;
      }
    }
    return count;
  }
  function permutations<T>(items: T[]): T[][] {
    if (items.length <= 1) return [items];
    return items.flatMap((item, i) =>
      permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(
        (rest) => [item, ...rest],
      ),
    );
  }
  const shortest = (orders: PlannedStop[][]) =>
    Math.min(...orders.map(routeKm));

  it("uncrosses a square visited corner to opposite corner", () => {
    const square = [
      at("South west", 38.71, -9.15),
      at("North east", 38.72, -9.137),
      at("South east", 38.71, -9.137),
      at("North west", 38.72, -9.15),
    ];
    expect(crossings(square)).toBe(1);
    const route = routeOrder(square);
    expect(route.map((s) => s.name).sort()).toEqual(
      square.map((s) => s.name).sort(),
    );
    expect(crossings(route)).toBe(0);
    expect(routeKm(route)).toBeCloseTo(shortest(permutations(square)), 9);
  });

  it("starts at the morning stop and ends at the evening stop, shortest between them", () => {
    const stops = [
      at("Museum", 38.71, -9.15),
      at("Bar", 38.715, -9.143, "Nightlife"),
      at("Park", 38.72, -9.137),
      at("Cafe", 38.7155, -9.1435, "Cafe"),
      at("Market", 38.71, -9.137),
      at("Gallery", 38.72, -9.15),
    ];
    const route = routeOrder(stops);
    expect(route[0].name).toBe("Cafe");
    expect(route[route.length - 1].name).toBe("Bar");
    const cafe = stops[3];
    const bar = stops[1];
    const middle = stops.filter((s) => s !== cafe && s !== bar);
    expect(routeKm(route)).toBeCloseTo(
      shortest(permutations(middle).map((order) => [cafe, ...order, bar])),
      9,
    );
    expect(crossings(route)).toBe(0);
  });

  it("leaves one-stop and two-stop days in their order", () => {
    const one = [at("Only", 38.71, -9.14)];
    expect(routeOrder(one)).toEqual(one);
    const two = [at("Far", 38.75, -9.1), at("Near", 38.71, -9.14)];
    expect(routeOrder(two)).toEqual(two);
  });

  it("gives the same uncrossed route for the same day every time", () => {
    // A fixed scatter of seven stops across central Lisbon.
    const stops = [
      [38.7139, -9.1334],
      [38.7071, -9.1355],
      [38.7223, -9.1393],
      [38.7097, -9.1428],
      [38.7169, -9.1399],
      [38.7036, -9.1366],
      [38.7114, -9.126],
    ].map(([lat, lng], i) => at(`Stop ${i}`, lat, lng));
    const first = routeOrder(stops);
    expect(routeOrder(stops)).toEqual(first);
    expect(routeOrder([...stops])).toEqual(first);
    expect(crossings(first)).toBe(0);
    expect(routeKm(first)).toBeLessThanOrEqual(routeKm(stops));
  });
});

describe("day rhythm", () => {
  const paris = (
    name: string,
    lat: number,
    lng: number,
    category: string,
    source: PlannedStop["source"] = "suggested",
  ): PlannedStop => ({
    source,
    name,
    lat,
    lng,
    category,
    ...(source === "save" ? { itemId: "items|1" as Id<"items"> } : {}),
  });
  const louvre = paris("Louvre", 48.8606, 2.3376, "Museum", "save");
  const orangerie = paris("Musée de l'Orangerie", 48.8638, 2.3227, "Museum");
  const stohrer = paris("Stohrer", 48.8645, 2.3466, "Bakery");
  const comptoir = paris(
    "Le Comptoir du Relais",
    48.8521,
    2.3389,
    "Restaurant",
  );
  const janou = paris("Chez Janou", 48.8582, 2.3672, "Restaurant");
  const bar = paris("Le Mary Celeste", 48.8627, 2.3631, "Nightlife");
  const pompidou = paris("Centre Pompidou", 48.8607, 2.3522, "Museum");
  const stay = { lat: 48.859, lng: 2.362 };
  const names = (day: PlannedStop[]) =>
    day.map((stop) => `${stop.name}${stop.slot ? ` (${stop.slot})` : ""}`);

  it("asks for breakfast, lunch and dinner only when food is chosen", () => {
    const counts = (rhythm: ReturnType<typeof dayRhythm>) =>
      Object.fromEntries(rhythm.quota);
    expect(counts(dayRhythm("balanced", ["culture", "food"]))).toEqual({
      breakfast: 1,
      activity: 2,
      meal: 2,
    });
    expect(dayRhythm("balanced", ["culture", "food"]).steps).toEqual([
      { kind: "breakfast", slot: "morning" },
      { kind: "activity" },
      { kind: "meal", slot: "lunch" },
      { kind: "activity" },
      { kind: "meal", slot: "dinner" },
    ]);
    expect(
      dayRhythm("packed", ["culture", "food", "drinks"]).steps.map(
        (step) => step.slot ?? step.kind,
      ),
    ).toEqual([
      "morning",
      "activity",
      "activity",
      "lunch",
      "activity",
      "evening",
      "dinner",
    ]);
    expect(counts(dayRhythm("packed", ["food", "drinks"]))).toEqual({
      breakfast: 1,
      activity: 3,
      meal: 2,
      drinks: 1,
    });
    expect(counts(dayRhythm("easy", ["culture", "food"]))).toEqual({
      breakfast: 1,
      activity: 1,
      meal: 1,
    });
    expect(counts(dayRhythm("balanced", ["culture", "sights"]))).toEqual({
      activity: 5,
    });
    expect(
      Object.fromEntries(
        rhythmNeeds(dayRhythm("balanced", ["culture", "sights"]), [], {
          days: 3,
          pace: "balanced",
        }),
      ),
    ).toEqual({});
  });

  it("runs a museum-and-food day as breakfast, a museum, lunch, a museum, then dinner", () => {
    const plan = layoutTripPlan(
      [louvre, janou, pompidou, comptoir, orangerie, stohrer],
      { days: 1, pace: "balanced", stay, interests: ["culture", "food"] },
    );
    expect(plan.days[0].map((stop) => stop.category)).toEqual([
      "Bakery",
      "Museum",
      "Restaurant",
      "Museum",
      "Restaurant",
    ]);
    expect(plan.days[0].map((stop) => stop.slot)).toEqual([
      "morning",
      undefined,
      "lunch",
      undefined,
      "dinner",
    ]);
    expect(plan.days[0].map((stop) => stop.name)).toContain("Louvre");
    expect(plan.unplanned.map((stop) => stop.category)).toEqual(["Museum"]);
  });

  it("puts drinks after the afternoon and before dinner, so the bar keeps its evening slot", () => {
    const plan = layoutTripPlan(
      [louvre, bar, janou, comptoir, orangerie, stohrer, pompidou],
      {
        days: 1,
        pace: "packed",
        stay,
        interests: ["culture", "food", "drinks"],
      },
    );
    expect(names(plan.days[0])).toEqual([
      "Stohrer (morning)",
      expect.any(String),
      expect.any(String),
      expect.stringContaining("(lunch)"),
      expect.any(String),
      "Le Mary Celeste (evening)",
      expect.stringContaining("(dinner)"),
    ]);
  });

  it("keeps the bar ahead of dinner even when the bar sits next to the stay", () => {
    const nearStay = { ...bar, lat: 48.86, lng: 2.35 };
    const plan = layoutTripPlan(
      [louvre, nearStay, janou, comptoir, orangerie, stohrer, pompidou],
      {
        days: 1,
        pace: "packed",
        stay: { lat: 48.859, lng: 2.35 },
        interests: ["culture", "food", "drinks"],
      },
    );
    const day = names(plan.days[0]);
    expect(day[5]).toBe("Le Mary Celeste (evening)");
    expect(day[6]).toMatch(/\(dinner\)$/);
  });

  it("opens a food-only day at the bakery and keeps dinner for the last restaurant", () => {
    const bouillon = paris("Bouillon Chartier", 48.872, 2.343, "Restaurant");
    const septime = paris("Septime", 48.8535, 2.381, "Restaurant");
    const plan = layoutTripPlan([comptoir, janou, bouillon, septime, stohrer], {
      days: 1,
      pace: "balanced",
      stay,
      interests: ["food"],
    });
    const day = plan.days[0];
    expect(names(day)[0]).toBe("Stohrer (morning)");
    expect(day[1].slot).toBe("lunch");
    expect(day[day.length - 1].slot).toBe("dinner");
    expect(day.slice(2, -1).every((stop) => stop.slot === undefined)).toBe(
      true,
    );
  });

  it("keeps the bar when saved restaurants already fill the day's meals", () => {
    const saved = (stop: PlannedStop): PlannedStop => ({
      ...stop,
      source: "save",
      itemId: "items|1" as Id<"items">,
    });
    const plan = layoutTripPlan(
      [
        saved(janou),
        saved(comptoir),
        paris("Musée Picasso", 48.8598, 2.3625, "Museum"),
        paris("Musée Carnavalet", 48.8576, 2.3626, "Museum"),
        pompidou,
        bar,
        stohrer,
      ],
      {
        days: 1,
        pace: "balanced",
        stay,
        interests: ["culture", "food", "drinks"],
      },
    );
    expect(plan.days[0].map((stop) => stop.name)).toContain("Le Mary Celeste");
  });

  it("calls an easy day's one restaurant lunch even when it ends the day", () => {
    const plan = layoutTripPlan([louvre, janou, stohrer], {
      days: 1,
      pace: "easy",
      stay,
      interests: ["culture", "food"],
    });
    expect(names(plan.days[0])).toEqual([
      "Stohrer (morning)",
      "Louvre",
      "Chez Janou (lunch)",
    ]);
  });

  it("keeps lunch ahead of drinks when a day has only one meal", () => {
    const plan = layoutTripPlan([louvre, bar, janou, orangerie, stohrer], {
      days: 1,
      pace: "balanced",
      stay,
      interests: ["culture", "food", "drinks"],
    });
    expect(names(plan.days[0])).toEqual([
      "Stohrer (morning)",
      expect.any(String),
      "Chez Janou (lunch)",
      expect.any(String),
      "Le Mary Celeste (evening)",
    ]);
  });

  it("moves an earlier pick to another day when a later stop fits only one day", () => {
    const museum = (name: string, lng: number) =>
      paris(name, 48.86, lng, "Museum", "save");
    const westBakery = paris("West Bakery", 48.86, 2.275, "Bakery");
    const eastBakery = paris("East Bakery", 48.86, 2.365, "Bakery");
    const plan = layoutTripPlan(
      [
        museum("West One", 2.3),
        museum("West Two", 2.301),
        museum("East", 2.34),
        paris("Between", 48.86, 2.318, "Restaurant"),
        westBakery,
        eastBakery,
      ],
      { days: 2, pace: "easy", interests: ["culture", "food"] },
    );
    expect(plan.unplanned).toEqual([]);
    expect(plan.days.map((day) => day[0].category)).toEqual([
      "Bakery",
      "Bakery",
    ]);
    expect(
      plan.days.map(
        (day) => day.filter((stop) => stop.slot === "lunch").length,
      ),
    ).toEqual([0, 1]);
  });

  it("counts breakfast per day, so two saved bakeries on one day leave the other day short", () => {
    const save = (name: string, lng: number, category: string) =>
      paris(name, 48.86, lng, category, "save");
    const needs = rhythmNeeds(
      dayRhythm("easy", ["culture", "food"]),
      [
        save("Stohrer", 2.3, "Bakery"),
        save("Poilâne", 2.301, "Bakery"),
        save("Picasso", 2.34, "Museum"),
      ],
      { days: 2, pace: "easy" },
    );
    expect(Object.fromEntries(needs)).toEqual({
      breakfast: 1,
      activity: 0,
      meal: 2,
    });
  });

  it("asks nothing for a day its saves already fill", () => {
    const save = (name: string, lng: number, category: string) =>
      paris(name, 48.86, lng, category, "save");
    const needs = rhythmNeeds(
      dayRhythm("easy", ["culture", "food"]),
      [
        save("Louvre", 2.3, "Museum"),
        save("Orsay", 2.301, "Museum"),
        save("Rodin", 2.302, "Museum"),
        save("Stohrer", 2.36, "Bakery"),
        save("Janou", 2.361, "Restaurant"),
      ],
      { days: 2, pace: "easy" },
    );
    expect(Object.fromEntries(needs)).toEqual({
      breakfast: 0,
      activity: 1,
      meal: 0,
    });
  });

  it("moves picks along a chain of days to fit a stop that reaches only one", () => {
    const at = (name: string, lng: number, category: string, save = false) =>
      paris(name, 48.86, lng, category, save ? "save" : "suggested");
    const plan = layoutTripPlan(
      [
        at("A one", 2.3, "Museum", true),
        at("A two", 2.301, "Museum", true),
        at("B one", 2.35, "Museum", true),
        at("B two", 2.351, "Museum", true),
        at("C one", 2.4, "Museum", true),
        at("C two", 2.401, "Museum", true),
        at("Between A and B", 2.32, "Restaurant"),
        at("Between B and C", 2.37, "Restaurant"),
        at("West Bakery", 2.29, "Bakery"),
      ],
      { days: 3, pace: "easy", interests: ["culture", "food"] },
    );
    expect(plan.unplanned).toEqual([]);
    expect(
      plan.days.map((day) => day.map((stop) => stop.category).sort()),
    ).toEqual([
      ["Bakery", "Museum", "Museum"],
      ["Museum", "Museum", "Restaurant"],
      ["Museum", "Museum", "Restaurant"],
    ]);
  });

  it("retries a day for a later stop after an earlier move through it failed", () => {
    const at = (name: string, lng: number, category: string, save = false) =>
      paris(name, 48.86, lng, category, save ? "save" : "suggested");
    const plan = layoutTripPlan(
      [
        at("A museum", 2.3, "Museum", true),
        at("B museum", 2.35, "Museum", true),
        at("C museum", 2.4, "Museum", true),
        at("First restaurant", 2.3125, "Restaurant"),
        at("Second restaurant", 2.31875, "Restaurant"),
        at("West bakery", 2.3125, "Bakery"),
        at("East bakery", 2.3625, "Bakery"),
        at("Far west museum", 2.2625, "Museum"),
      ],
      { days: 3, pace: "easy", interests: ["culture", "food"] },
    );
    expect(plan.unplanned).toEqual([]);
  });

  it("moves a restaurant past its meal quota to plan every stop when room is left", () => {
    const at = (name: string, lng: number, category: string, save = false) =>
      paris(name, 48.86, lng, category, save ? "save" : "suggested");
    const plan = layoutTripPlan(
      [
        at("East restaurant", 2.36, "Restaurant", true),
        at("West bakery", 2.3, "Bakery", true),
        at("Middle restaurant", 2.32, "Restaurant"),
        at("Far bakery", 2.29, "Bakery"),
        at("Farther bakery", 2.285, "Bakery"),
      ],
      { days: 2, pace: "easy", interests: ["food"] },
    );
    expect(plan.unplanned).toEqual([]);
  });

  it("moves a pick from the same pass along a chain to plan a later stop", () => {
    const at = (name: string, lng: number, category: string, save = false) =>
      paris(name, 48.86, lng, category, save ? "save" : "suggested");
    const plan = layoutTripPlan(
      [
        at("West bakery", 2.30125, "Bakery", true),
        at("Middle museum", 2.33875, "Museum", true),
        at("East restaurant", 2.4075, "Restaurant", true),
        at("First restaurant", 2.3325, "Restaurant"),
        at("Second restaurant", 2.33875, "Restaurant"),
        at("Third restaurant", 2.3575, "Restaurant"),
        at("Near museum", 2.3325, "Museum"),
        at("Far west bakery", 2.27, "Bakery"),
      ],
      { days: 3, pace: "easy", interests: ["culture", "food"] },
    );
    expect(plan.unplanned).toEqual([]);
  });

  it("moves restaurants along a chain so every day gets lunch", () => {
    const at = (name: string, lng: number, category: string, save = false) =>
      paris(name, 48.86, lng, category, save ? "save" : "suggested");
    const plan = layoutTripPlan(
      [
        at("West museum", 2.3, "Museum", true),
        at("Middle museum", 2.35, "Museum", true),
        at("East museum", 2.4, "Museum", true),
        at("First restaurant", 2.32, "Restaurant"),
        at("Second restaurant", 2.37, "Restaurant"),
        at("Third restaurant", 2.27, "Restaurant"),
      ],
      { days: 3, pace: "easy", interests: ["culture", "food"] },
    );
    expect(plan.unplanned).toEqual([]);
    expect(
      plan.days.map(
        (day) => day.filter((stop) => stop.category === "Restaurant").length,
      ),
    ).toEqual([1, 1, 1]);
  });

  it("gives every day a breakfast when the chain needs a day another branch passed through", () => {
    const at = (name: string, x: number, category: string, save = false) =>
      paris(
        name,
        48.86,
        2.3 + x * 0.0033,
        category,
        save ? "save" : "suggested",
      );
    const plan = layoutTripPlan(
      [
        at("Museum one", 4, "Museum", true),
        at("Museum two", 10, "Museum", true),
        at("Saved bakery", 19, "Bakery", true),
        at("Museum three", 21, "Museum", true),
        at("Museum four", 21, "Museum", true),
        at("First bakery", 16, "Bakery"),
        at("First restaurant", 21, "Restaurant"),
        at("Second bakery", 12, "Bakery"),
        at("Second restaurant", 15, "Restaurant"),
        at("Third bakery", 6.9, "Bakery"),
      ],
      { days: 4, pace: "easy", interests: ["culture", "food"] },
    );
    expect(plan.unplanned).toEqual([]);
    expect(
      plan.days.map((day) => day.some((stop) => stop.category === "Bakery")),
    ).toEqual([true, true, true, true]);
  });

  it("fits every restaurant when the last one needs a pick moved between two other days", () => {
    const at = (x: number, save = false) =>
      paris(
        `Restaurant ${x}${save ? "" : " suggested"}`,
        48.86,
        2.3 + x / 73.2,
        "Restaurant",
        save ? "save" : "suggested",
      );
    const saved = [0, 0.03, 0.06, 0.09, 0.12, 4.6, 7.4];
    const plan = layoutTripPlan(
      [
        ...saved.map((x) => at(x, true)),
        ...saved.slice(0, 5).flatMap((x) => [at(x), at(x + 0.004)]),
        ...[5.3, 5.4, 7.3, 1.9].map((x) => at(x)),
      ],
      { days: 7, pace: "easy", interests: ["food"] },
    );
    expect(plan.unplanned).toEqual([]);
    expect(plan.days.flat()).toHaveLength(21);
  });

  it("keeps a bakery first and the bar last when drinks are chosen without food", () => {
    const orsay = paris("Musée d'Orsay", 48.86, 2.3266, "Museum", "save");
    const rodin = paris("Musée Rodin", 48.8553, 2.3158, "Museum", "save");
    const picasso = paris("Musée Picasso", 48.8598, 2.3625, "Museum", "save");
    const at = { lat: 48.86, lng: 2.3 };
    const order = (
      stops: PlannedStop[],
      pace: "balanced" | "packed",
    ): string[] =>
      routeOrder(stops, at, dayRhythm(pace, ["culture", "drinks"]).steps).map(
        (stop) => stop.name,
      );
    expect(
      order(
        [louvre, orsay, { ...stohrer, source: "save" }, rodin, bar],
        "balanced",
      )[0],
    ).toBe("Stohrer");
    expect(order([louvre, orsay, rodin, bar, picasso], "packed").at(-1)).toBe(
      "Le Mary Celeste",
    );
    expect(dayRhythm("packed", ["culture", "drinks"]).steps.at(-1)).toEqual({
      kind: "drinks",
      slot: "evening",
    });
  });

  it("labels the first of two opening bakeries as the morning stop", () => {
    const poilane = paris("Poilâne", 48.8645, 2.3476, "Bakery", "save");
    const plan = layoutTripPlan(
      [louvre, { ...stohrer, source: "save" }, poilane, comptoir],
      { days: 1, pace: "easy", stay, interests: ["culture", "food"] },
    );
    const day = plan.days[0];
    expect(day.slice(0, 2).map((stop) => stop.category)).toEqual([
      "Bakery",
      "Bakery",
    ]);
    expect(day.map((stop) => stop.slot)[0]).toBe("morning");
    expect(day.filter((stop) => stop.slot === "morning")).toHaveLength(1);
  });

  it("puts two things to do before lunch on a packed day even when a straight line is shorter", () => {
    const along = (name: string, lng: number, category: string) =>
      paris(name, 48.86, 2.3 + lng / 200, category);
    const stops = [
      along("Stohrer", 0, "Bakery"),
      { ...along("Orsay", 1, "Museum"), source: "save" as const },
      along("Comptoir", 2, "Restaurant"),
      along("Rodin", 3, "Museum"),
      along("Picasso", 4, "Museum"),
      along("Mary Celeste", 5, "Nightlife"),
      along("Septime", 6, "Restaurant"),
    ];
    const steps = dayRhythm("packed", ["culture", "food", "drinks"]).steps;
    expect(
      routeOrder(stops, { lat: 48.86, lng: 2.29 }, steps).map(
        (stop) => stop.category,
      ),
    ).toEqual([
      "Bakery",
      "Museum",
      "Museum",
      "Restaurant",
      "Museum",
      "Nightlife",
      "Restaurant",
    ]);
    const plan = layoutTripPlan(stops, {
      days: 1,
      pace: "packed",
      stay: { lat: 48.86, lng: 2.29 },
      interests: ["culture", "food", "drinks"],
    });
    expect(plan.days[0].map((stop) => stop.slot)).toEqual([
      "morning",
      undefined,
      undefined,
      "lunch",
      undefined,
      "evening",
      "dinner",
    ]);
  });

  it("picks a café for breakfast when lunch already covers food and coffee is chosen too", () => {
    const as = (interest: TripInterest, stops: PlannedStop[]) =>
      stops.map((stop): Suggestion => ({ ...stop, interest }));
    const cafe: PlannedStop = {
      source: "suggested",
      name: "Café Kitsuné",
      lat: stohrer.lat,
      lng: stohrer.lng,
      category: "Cafe",
    };
    const lists = new Map<TripInterest, Suggestion[]>([
      ["food", as("food", [comptoir, stohrer])],
      ["coffee", as("coffee", [cafe])],
    ]);
    const needs = rhythmNeeds(dayRhythm("easy", ["food", "coffee"]), [louvre], {
      days: 1,
      pace: "easy",
    });
    expect(Object.fromEntries(needs)).toEqual({
      breakfast: 1,
      activity: 0,
      meal: 1,
    });
    expect(
      rhythmSuggestions(lists, ["food", "coffee"], 2, needs)
        .map((stop) => stop.name)
        .sort(),
    ).toEqual(["Café Kitsuné", "Le Comptoir du Relais"]);
  });

  it("picks a bakery and enough restaurants for the rhythm even when the lists put museums first", () => {
    const as = (interest: TripInterest, stops: PlannedStop[]) =>
      stops.map((stop): Suggestion => ({ ...stop, interest }));
    const lists = new Map<TripInterest, Suggestion[]>([
      ["culture", as("culture", [orangerie, pompidou])],
      ["food", as("food", [comptoir, janou, stohrer])],
    ]);
    const needs = rhythmNeeds(
      dayRhythm("balanced", ["culture", "food"]),
      [louvre],
      { days: 1, pace: "balanced" },
    );
    expect(Object.fromEntries(needs)).toEqual({
      breakfast: 1,
      activity: 1,
      meal: 2,
    });
    const picked = rhythmSuggestions(lists, ["culture", "food"], 4, needs);
    expect(picked.map((stop) => stop.name).sort()).toEqual([
      "Chez Janou",
      "Le Comptoir du Relais",
      "Musée de l'Orangerie",
      "Stohrer",
    ]);
    expect(
      balanceSuggestions(lists, ["culture", "food"], 4).map((s) => s.name),
    ).not.toContain("Stohrer");
  });
});

describe("merging saved namesakes", () => {
  const itemId = "item1" as Id<"items">;
  const restaurant = {
    source: "save" as const,
    itemId,
    name: "Santa Joana",
    lat: 38.7546,
    lng: -9.1365,
  };
  const hotel = {
    source: "save" as const,
    itemId,
    name: "Locke de Santa Joana",
    lat: 38.7254,
    lng: -9.1477,
    appleId: "hotel",
    category: "Hotel",
  };

  it("keeps the venue once, under the name that isn't lodging, at the matched pin", () => {
    for (const order of [
      [restaurant, hotel],
      [hotel, restaurant],
    ]) {
      expect(mergeSavedNamesakes(order)).toEqual([
        { ...restaurant, lat: hotel.lat, lng: hotel.lng },
      ]);
    }
  });

  it("leaves different venues and one-word names alone", () => {
    const prado = { ...restaurant, name: "Prado", lat: 38.71, lng: -9.13 };
    const pradoBar = { ...hotel, name: "Prado Bar", category: "Nightlife" };
    expect(mergeSavedNamesakes([restaurant, prado, pradoBar])).toEqual([
      restaurant,
      prado,
      pradoBar,
    ]);
  });
});
