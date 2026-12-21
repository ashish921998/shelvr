// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { WithoutSystemFields } from "convex/server";
import { indexPlace } from "./model/placeIndex";
import { newConvexTest } from "./test.setup";

const WORLD = { west: -180, south: -85, east: 180, north: 85 };
const ADDED = 1765843200000;
const REVIEWED = 1766102400000;

type City = WithoutSystemFields<Doc<"cities">>;
type Place = WithoutSystemFields<Doc<"places">>;

const exampleCities: Record<string, City> = {
  pdx: {
    name: "Portland",
    region: "Oregon",
    regionCode: "US-OR",
    countryCode: "US",
    lat: 45.5152,
    lng: -122.6784,
    timezone: "America/Los_Angeles",
    slug: "portland-oregon",
    addedAt: ADDED,
  },
  pwm: {
    name: "Portland",
    region: "Maine",
    regionCode: "US-ME",
    countryCode: "US",
    lat: 43.6591,
    lng: -70.2568,
    timezone: "America/New_York",
    slug: "portland-maine",
    addedAt: ADDED,
  },
  lax: {
    name: "Los Angeles",
    region: "California",
    regionCode: "US-CA",
    countryCode: "US",
    lat: 34.0522,
    lng: -118.2437,
    timezone: "America/Los_Angeles",
    addedAt: ADDED,
  },
  lis: {
    name: "Lisbon",
    countryCode: "PT",
    lat: 38.7223,
    lng: -9.1393,
    timezone: "Europe/Lisbon",
    addedAt: ADDED,
  },
  opo: {
    name: "Porto",
    countryCode: "PT",
    lat: 41.1579,
    lng: -8.6291,
    timezone: "Europe/Lisbon",
    addedAt: ADDED,
  },
};

type CityIds = Record<keyof typeof exampleCities, Id<"cities">>;

const examplePlaces = (city: CityIds): Record<string, Place> => ({
  nami: {
    name: "Nami Counter",
    slug: "nami-counter-los-angeles",
    city: "Los Angeles",
    cityId: city.lax,
    region: "California",
    countryCode: "US",
    neighborhood: "Sawtelle",
    address: "100 Example Blvd",
    postalCode: "90025",
    lat: 34.0401,
    lng: -118.4432,
    timezone: "America/Los_Angeles",
    kind: "food",
    type: "sushi_restaurant",
    sourceType: "japanese_restaurant",
    cuisine: "sushi",
    cuisines: ["sushi", "japanese"],
    priceLevel: 3,
    features: ["counter seating"],
    status: "live",
    pickedAt: REVIEWED,
    verification: "editor",
    verifiedAt: REVIEWED,
    operatingStatus: "open",
    appleId: "I-example-nami",
    overtureId: "08f0-example-nami",
    addedAt: ADDED,
    updatedAt: REVIEWED,
  },
  cafe: {
    name: "Café Exemplo",
    city: "Lisbon",
    cityId: city.lis,
    countryCode: "PT",
    neighborhood: "Príncipe Real",
    lat: 38.7166,
    lng: -9.1488,
    timezone: "Europe/Lisbon",
    kind: "coffee",
    type: "cafe",
    sourceType: "cafe",
    status: "catalog",
    verification: "matched",
    overtureId: "08f0-example-cafe",
    addedAt: ADDED,
  },
  museum: {
    name: "Museu do Exemplo",
    city: "Porto",
    cityId: city.opo,
    countryCode: "PT",
    lat: 41.1496,
    lng: -8.611,
    kind: "activities",
    type: "museum",
    status: "live",
    timezone: "Europe/Lisbon",
    appleId: "I-example-museum",
    addedAt: ADDED,
  },
  park: {
    name: "Jardim do Exemplo",
    city: "Lisbon",
    cityId: city.lis,
    countryCode: "PT",
    lat: 38.7139,
    lng: -9.1335,
    kind: "activities",
    type: "park",
    features: ["view"],
    status: "live",
    appleId: "I-example-park",
    addedAt: ADDED,
  },
});

async function insertPlace(ctx: MutationCtx, place: Place) {
  const _id = await ctx.db.insert("places", place);
  await indexPlace(ctx, { _id, ...place });
  return _id;
}

async function seedExamples(t: ReturnType<typeof newConvexTest>) {
  return await t.run(async (ctx) => {
    const ids = {} as CityIds;
    for (const [key, city] of Object.entries(exampleCities))
      ids[key] = await ctx.db.insert("cities", city);
    for (const key of ["pdx", "pwm", "lax"])
      await ctx.db.insert("cityNames", {
        cityId: ids[key],
        name: exampleCities[key].name,
        folded: exampleCities[key].name.toLowerCase().replace(/\s/g, ""),
        countryCode: "US",
      });
    const places: Record<string, Id<"places">> = {};
    for (const [key, place] of Object.entries(examplePlaces(ids)))
      places[key] = await insertPlace(ctx, place);
    return { cities: ids, places };
  });
}

async function signedIn(t: ReturnType<typeof newConvexTest>) {
  const userId = await t.run((ctx) => ctx.db.insert("users", {}));
  return t.withIdentity({ subject: `${userId}|session-1` });
}

describe("places and cities schema", () => {
  it("stores every example record from the architecture", async () => {
    const t = newConvexTest();
    const { cities, places } = await seedExamples(t);
    const stored = await t.run(async (ctx) => ({
      nami: await ctx.db.get(places.nami),
      names: await ctx.db
        .query("cityNames")
        .withIndex("by_folded_and_country_code", (q) =>
          q.eq("folded", "portland").eq("countryCode", "US"),
        )
        .collect(),
    }));
    expect(stored.nami).toMatchObject({
      cityId: cities.lax,
      features: ["counter seating"],
      operatingStatus: "open",
    });
    expect(stored.names.map((row) => row.cityId).sort()).toEqual(
      [cities.pdx, cities.pwm].sort(),
    );
  });

  it("keeps a place written before the new fields valid", async () => {
    const t = newConvexTest();
    const legacy: Place = {
      name: "Old Spot",
      searchName: "old spot",
      city: "Lisbon",
      lat: 38.7,
      lng: -9.1,
      appleId: "legacy",
      category: "Cafe",
      features: ["rooftop"],
      sources: [{ url: "https://example.com/guide" }],
      status: "hidden",
      addedAt: ADDED,
    };
    const id = await t.run((ctx) => ctx.db.insert("places", legacy));
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject(legacy);
  });

  it.each([
    ["operatingStatus", "gone"],
    ["verification", "ai"],
    ["cityId", "not-an-id"],
    ["priceLevel", "cheap"],
  ])("refuses a place whose %s is %s", async (field, value) => {
    const t = newConvexTest();
    await expect(
      t.run((ctx) =>
        ctx.db.insert("places", {
          name: "Bad",
          city: "Lisbon",
          lat: 0,
          lng: 0,
          status: "catalog",
          addedAt: ADDED,
          [field]: value,
        } as Place),
      ),
    ).rejects.toThrow();
  });

  it("refuses a city name with no country", async () => {
    const t = newConvexTest();
    const { cities } = await seedExamples(t);
    await expect(
      t.run((ctx) =>
        ctx.db.insert("cityNames", {
          cityId: cities.lis,
          name: "Lisboa",
          folded: "lisboa",
        } as WithoutSystemFields<Doc<"cityNames">>),
      ),
    ).rejects.toThrow();
  });
});

describe("feature compatibility", () => {
  it("sends installed apps only the four features they decode", async () => {
    const t = newConvexTest();
    await seedExamples(t);
    await t.run((ctx) =>
      insertPlace(ctx, {
        name: "Mixed Rooftop",
        city: "Lisbon",
        lat: 38.71,
        lng: -9.14,
        appleId: "mixed",
        features: ["rooftop", "counter seating", "terrace", "dog friendly"],
        status: "live",
        addedAt: ADDED,
      }),
    );
    const user = await signedIn(t);
    const map = (await user.query(api.places.inArea, { box: WORLD })).places;
    const byName = new Map(map.map((place) => [place.name, place]));
    expect(byName.get("Mixed Rooftop")?.features).toEqual([
      "rooftop",
      "terrace",
    ]);
    expect(byName.get("Jardim do Exemplo")?.features).toEqual(["view"]);
    expect(byName.get("Nami Counter")).not.toHaveProperty("features");
    expect(byName.get("Nami Counter")).toEqual({
      _id: expect.any(String),
      name: "Nami Counter",
      lat: 34.0401,
      lng: -118.4432,
      city: "Los Angeles",
      cuisine: "sushi",
      kinds: ["food"],
      appleId: "I-example-nami",
    });

    const search = await user.query(api.places.searchCatalog, {
      text: "Exemplo",
    });
    expect(search.map((place) => place.name).sort()).toEqual([
      "Café Exemplo",
      "Jardim do Exemplo",
      "Museu do Exemplo",
    ]);
    expect(
      search.find((place) => place.name === "Jardim do Exemplo")?.features,
    ).toEqual(["view"]);
  });

  it("omits features when no known value remains", async () => {
    const t = newConvexTest();
    await t.run((ctx) =>
      insertPlace(ctx, {
        name: "Quiet Corner",
        city: "Lisbon",
        lat: 38.71,
        lng: -9.14,
        appleId: "quiet",
        features: ["counter seating"],
        status: "live",
        addedAt: ADDED,
      }),
    );
    const user = await signedIn(t);
    const [card] = (
      await user.query(api.places.searchCatalog, { text: "Quiet" })
    ).filter((place) => place.name === "Quiet Corner");
    expect(card).toBeDefined();
    expect(card).not.toHaveProperty("features");
  });
});
