// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import { placeKey } from "./model/plan";
import { TRIP_PLAN_LEASE_MS, tripPlaceCap } from "./model/trip";
import type { Id } from "./_generated/dataModel";
import {
  insertConsentingUser,
  newConvexTest,
  setTestConsent,
  type TestBackend,
  insertSave,
} from "./test.setup";

type Save = {
  title: string;
  description?: string;
  places: string[];
  pins?: {
    name: string;
    lat: number;
    lng: number;
    appleId?: string;
    category?: string;
  }[];
  tags?: string[];
  city?: string;
};

const LISBON = { latitude: 38.7223, longitude: -9.1393 };
const FIRST_PAGE = { paginationOpts: { numItems: 50, cursor: null } };

const SAVES: Save[] = [
  {
    title: "Best ramen in town",
    places: ["Ramen Shop"],
    pins: [
      {
        name: "Ramen Shop",
        lat: 38.712,
        lng: -9.14,
        appleId: "A-ramen",
        category: "Restaurant",
      },
    ],
    tags: ["ramen", "food"],
  },
  {
    title: "Hidden speakeasy",
    places: ["Red Frog"],
    pins: [
      {
        name: "Red Frog",
        lat: 38.72,
        lng: -9.145,
        appleId: "A-frog",
        category: "Nightlife",
      },
    ],
    tags: ["speakeasy"],
  },
  { title: "Tiles museum", places: ["Museu do Azulejo"], tags: ["museum"] },
];

async function testKey(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", pair.privateKey),
  );
  return btoa(String.fromCharCode(...der));
}

async function addUser(
  base: TestBackend,
  saves: Save[],
  options: { pro?: boolean } = {},
) {
  const seeded = await base.run(async (ctx) => {
    const userId = await insertConsentingUser(ctx);
    if (options.pro !== false) {
      await ctx.db.insert("subscriptions", {
        userId,
        status: "pro",
        expiresAt: Date.now() + 60_000,
        updatedAt: Date.now(),
      });
    }
    const itemIds: Id<"items">[] = [];
    for (const save of saves) {
      itemIds.push(
        await insertSave(ctx, {
          userId,
          type: "link",
          status: "ready",
          title: save.title,
          ...(save.description !== undefined
            ? { description: save.description }
            : {}),
          cities: [save.city ?? "Lisbon"],
          places: save.places,
          placePins: save.pins?.map((pin) => ({
            ...pin,
            city: save.city ?? "Lisbon",
          })),
          url: "https://www.tiktok.com/@someone/video/1",
          tags: save.tags ?? [],
          searchText: save.title,
        }),
      );
    }
    return { userId, itemIds };
  });
  const t = base.withIdentity({ subject: `${seeded.userId}|session-1` });
  return { t, ...seeded };
}

async function setup(saves: Save[] = SAVES, options: { pro?: boolean } = {}) {
  const base = newConvexTest();
  return { base, ...(await addUser(base, saves, options)) };
}

async function stubMaps() {
  vi.stubEnv("APPLE_MAPS_PRIVATE_KEY", await testKey());
  vi.stubEnv("APPLE_MAPS_KEY_ID", "KEY1");
  vi.stubEnv("APPLE_MAPS_TEAM_ID", "TEAM1");
}

type Poi = {
  name: string;
  id?: string;
  poiCategory?: string;
  latitude: number;
  longitude: number;
};

function reply(pois: Poi[]) {
  return Response.json({
    results: pois.map(({ latitude, longitude, ...rest }) => ({
      ...rest,
      structuredAddress: { locality: "Lisbon", subLocality: "Baixa" },
      coordinate: { latitude, longitude },
    })),
  });
}

/** Apple stand-in: each category searched answers a few venues near the centre, plus a chain and a far namesake. */
function fakeApple() {
  let n = 0;
  return vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname === "/v1/token") {
      return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
    }
    if (url.pathname === "/v1/geocode") {
      return Response.json({ results: [{ coordinate: LISBON }] });
    }
    const categories = url.searchParams.get("includePoiCategories");
    if (categories === null) {
      // A single-place lookup: a saved place without a pin, or the stay.
      return Response.json({
        results: [{ coordinate: { latitude: 38.715, longitude: -9.13 } }],
      });
    }
    const category = categories.split(",")[0];
    const q = url.searchParams.get("q") ?? "";
    n++;
    return reply([
      {
        name: `${q} spot ${n}`,
        id: `${category}-${n}-a`,
        poiCategory: category,
        latitude: 38.71 + n * 0.001,
        longitude: -9.14,
      },
      {
        name: `${q} corner ${n}`,
        id: `${category}-${n}-b`,
        poiCategory: category,
        latitude: 38.73 - n * 0.001,
        longitude: -9.15,
      },
      {
        name: "Starbucks",
        id: `sb-${n}`,
        poiCategory: category,
        latitude: 38.72,
        longitude: -9.14,
      },
      {
        name: `${q} in Porto`,
        id: `porto-${n}`,
        poiCategory: category,
        latitude: 41.1579,
        longitude: -8.6291,
      },
    ]);
  });
}

function searches(fetchMock: ReturnType<typeof fakeApple>) {
  return fetchMock.mock.calls
    .map(([input]) => new URL(input))
    .filter((url) => url.searchParams.has("includePoiCategories"))
    .map((url) => ({
      q: url.searchParams.get("q"),
      categories: url.searchParams.get("includePoiCategories"),
    }));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("searchTripCities", () => {
  it("completes a city the user has not saved and keeps the region in its name", async () => {
    await stubMaps();
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token")
        return Response.json({ accessToken: "maps" });
      expect(url.pathname).toBe("/v1/searchAutocomplete");
      expect(url.searchParams.get("includeAddressCategories")).toBe("Locality");
      expect(url.searchParams.get("resultTypeFilter")).toBe("address");
      expect(url.searchParams.get("q")).toBe("New");
      return Response.json({
        results: [
          {
            displayLines: ["New York", "NY, United States"],
            location: { latitude: 40.71, longitude: -74.01 },
          },
          { displayLines: ["New Delhi", "Delhi, India"] },
          { displayLines: ["New York", "NY, United States"] },
          { displayLines: [null] },
        ],
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { t } = await setup([]);
    expect(
      await t.action(api.tripPlanner.searchTripCities, { query: " New " }),
    ).toEqual([
      {
        label: "New York, NY, United States",
        locality: "New York",
        location: { lat: 40.71, lng: -74.01 },
      },
      { label: "New Delhi, Delhi, India", locality: "New Delhi" },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("skips Apple Maps autocomplete after an AI consent decline", async () => {
    await stubMaps();
    const { base, t, userId } = await setup([]);
    await base.run((ctx) => setTestConsent(ctx, userId, "declined"));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(
      await t.action(api.tripPlanner.searchTripCities, { query: "New" }),
    ).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("claimTripPlanInternal", () => {
  it("refuses an account without Pro", async () => {
    const { t } = await setup(SAVES, { pro: false });
    await expect(
      t.action(api.tripPlanner.createTripPlan, {
        city: "Lisbon",
        days: 2,
        pace: "easy",
        interests: ["food"],
      }),
    ).rejects.toMatchObject({ data: { code: "pro_required" } });
    await expect(
      t.mutation(internal.tripPlannerData.claimTripPlanInternal, {
        city: "Lisbon",
        days: 2,
        interests: [],
      }),
    ).rejects.toMatchObject({ data: { code: "pro_required" } });
  });

  it("refuses a signed-out caller", async () => {
    const { base } = await setup();
    await expect(
      base.action(api.tripPlanner.createTripPlan, {
        city: "Lisbon",
        days: 2,
        pace: "easy",
        interests: [],
      }),
    ).rejects.toThrow("Not authenticated");
  });

  it("spends the createTripPlan rate limit", async () => {
    const { t } = await setup();
    const claim = () =>
      t.mutation(internal.tripPlannerData.claimTripPlanInternal, {
        city: "Lisbon",
        days: 2,
        interests: [],
      });
    for (let i = 0; i < 5; i++) await claim();
    await expect(claim()).rejects.toThrow();
  });

  it("hands the planner a long caption without splitting an emoji", async () => {
    const { base, t } = await setup();
    await base.run(async (ctx) => {
      for await (const item of ctx.db.query("items"))
        await ctx.db.patch(item._id, { content: `${"x".repeat(599)}🌉 Bay` });
    });
    const claim = await t.mutation(
      internal.tripPlannerData.claimTripPlanInternal,
      { city: "Lisbon", days: 2, interests: [] },
    );
    expect(JSON.stringify(claim)).toContain("x".repeat(599));
    expect(JSON.stringify(claim)).not.toMatch(/\\ud83c/);
  });

  it("keeps only a start date that is a real calendar day", async () => {
    const { t } = await setup();
    const startDate = async (date: string) => {
      const claim = await t.mutation(
        internal.tripPlannerData.claimTripPlanInternal,
        { city: "Lisbon", days: 2, interests: [], startDate: date },
      );
      if (claim.from !== "saves") throw new Error("expected a saves claim");
      return claim.startDate;
    };
    expect(await startDate("2026-02-30")).toBeUndefined();
    expect(await startDate("2026-13-01")).toBeUndefined();
    expect(await startDate(" 2028-02-29 ")).toBe("2028-02-29");
  });

  it("tidies the request and reads the city's saves, pins, visits and taste", async () => {
    const { base, t, userId, itemIds } = await setup();
    await base.run(async (ctx) => {
      await ctx.db.insert("placeVisits", {
        userId,
        key: "elsewhere",
        name: "Elsewhere",
        itemId: itemIds[0],
        visitedAt: Date.now(),
      });
    });
    const claim = await t.mutation(
      internal.tripPlannerData.claimTripPlanInternal,
      {
        city: "  Lisbon ",
        days: 40.4,
        interests: ["food", "food", "drinks"],
        startDate: "not a date",
        stay: "  Hotel   Avenida  ",
      },
    );
    expect(claim).toMatchObject({
      city: "Lisbon",
      days: 15,
      interests: ["food", "drinks"],
      stay: "Hotel Avenida",
      been: ["Elsewhere"],
      aiAllowed: true,
    });
    if (claim.from !== "saves") throw new Error("expected a saves claim");
    expect(claim.startDate).toBeUndefined();
    expect(claim.sources).toHaveLength(3);
    expect(claim.pins.map((pin) => pin.appleId).sort()).toEqual([
      "A-frog",
      "A-ramen",
    ]);
    expect(claim.tastes).toContainEqual({
      tags: ["ramen", "food"],
      categories: ["Restaurant"],
    });
    await expect(
      t.mutation(internal.tripPlannerData.claimTripPlanInternal, {
        city: "   ",
        days: 1,
        interests: [],
      }),
    ).rejects.toThrow("City required");
  });

  it("sends no taste to Apple for an account that declined AI", async () => {
    const { base, t, userId } = await setup();
    await base.run((ctx) => setTestConsent(ctx, userId, "declined"));
    const claim = await t.mutation(
      internal.tripPlannerData.claimTripPlanInternal,
      { city: "Lisbon", days: 1, interests: ["food"] },
    );
    if (claim.from !== "saves") throw new Error("expected a saves claim");
    expect(claim.aiAllowed).toBe(false);
    expect(claim.tastes).toEqual([]);
  });
});

describe("createTripPlan without Apple Maps", () => {
  it.each(["pin name", "qualified mark", "legacy qualified mark"] as const)(
    "excludes the visited branch of an address-qualified save with a %s",
    async (variant) => {
      const name = "Red Frog";
      const label = "Red Frog, 12 Rua do Ouro";
      const spot = { lat: 38.72, lng: -9.145 };
      const { base, t, userId, itemIds } = await setup([
        { title: label, places: [label], pins: [{ name, ...spot }] },
        {
          title: name,
          places: [name],
          pins: [{ name, lat: 38.721, lng: spot.lng, appleId: "other-branch" }],
        },
      ]);
      if (variant === "legacy qualified mark") {
        await base.run((ctx) =>
          ctx.db.insert("placeVisits", {
            userId,
            itemId: itemIds[0],
            name: label,
            key: placeKey(label),
            visitedAt: Date.now(),
          }),
        );
      } else {
        await t.mutation(api.placeVisits.setVisited, {
          itemId: itemIds[0],
          name: variant === "pin name" ? name : label,
          visited: true,
          spot,
        });
      }
      const result = await t.action(api.tripPlanner.createTripPlan, {
        city: "Lisbon",
        days: 2,
        pace: "easy",
        interests: [],
      });
      const trip = await t.query(api.tripPlannerData.getTripPlan, {
        tripId: result.tripId!,
      });
      const stops = [...(trip?.days.flat() ?? []), ...(trip?.unplanned ?? [])];
      expect(stops.map((stop) => stop.itemId)).toEqual([itemIds[1]]);
    },
  );

  it("keeps a place chosen before planning even after a visit would leave it out", async () => {
    const spot = { lat: 38.72, lng: -9.145 };
    const { t, itemIds } = await setup([
      {
        title: "Red Frog",
        places: ["Red Frog"],
        pins: [{ name: "Red Frog", ...spot }],
      },
      {
        title: "Ramen Shop",
        places: ["Ramen Shop"],
        pins: [{ name: "Ramen Shop", lat: 38.712, lng: -9.14 }],
      },
    ]);
    await t.mutation(api.placeVisits.setVisited, {
      itemId: itemIds[0],
      name: "Red Frog",
      visited: true,
      spot,
    });
    const plan = (include?: { itemId: Id<"items">; name: string }) =>
      t.action(api.tripPlanner.createTripPlan, {
        city: "Lisbon",
        days: 1,
        pace: "easy",
        interests: [],
        ...(include ? { include } : {}),
      });
    const names = async (tripId: Id<"tripPlans"> | null) => {
      const trip = await t.query(api.tripPlannerData.getTripPlan, {
        tripId: tripId!,
      });
      return trip?.days[0].map((stop) => stop.name).sort();
    };
    expect(await names((await plan()).tripId)).toEqual(["Ramen Shop"]);
    const chosen = await plan({ itemId: itemIds[0], name: "Red Frog" });
    expect(await names(chosen.tripId)).toEqual(["Ramen Shop", "Red Frog"]);
  });

  it("makes a trip around a chosen place even when it is the only save and was visited", async () => {
    const spot = { lat: 38.72, lng: -9.145 };
    const { t, itemIds } = await setup([
      {
        title: "Red Frog",
        places: ["Red Frog"],
        pins: [{ name: "Red Frog", ...spot }],
      },
    ]);
    await t.mutation(api.placeVisits.setVisited, {
      itemId: itemIds[0],
      name: "Red Frog",
      visited: true,
      spot,
    });
    const plan = (include?: { itemId: Id<"items">; name: string }) =>
      t.action(api.tripPlanner.createTripPlan, {
        city: "Lisbon",
        days: 1,
        pace: "easy",
        interests: [],
        ...(include ? { include } : {}),
      });
    expect((await plan()).tripId).toBeNull();
    const { tripId } = await plan({ itemId: itemIds[0], name: "Red Frog" });
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: tripId!,
    });
    expect(trip?.days[0].map((stop) => stop.name)).toEqual(["Red Frog"]);
  });

  it.each([
    ["Santa Joana", "Locke de Santa Joana"],
    ["Santa Joana, Lisbon", "Locke de Santa Joana, Lisbon"],
  ])(
    "puts a chosen place on the trip once when the planner kept it at its namesake's pin (%s)",
    async (restaurant, hotel) => {
      const { t, itemIds } = await setup([
        {
          title: "Lisbon stay",
          places: [restaurant, hotel],
          pins: [
            { name: restaurant, lat: 38.72, lng: -9.145 },
            {
              name: hotel,
              lat: 38.721,
              lng: -9.144,
              appleId: "locke",
              category: "Hotel",
            },
          ],
        },
      ]);
      const { tripId } = await t.action(api.tripPlanner.createTripPlan, {
        city: "Lisbon",
        days: 1,
        pace: "easy",
        interests: [],
        include: {
          itemId: itemIds[0],
          name: restaurant,
          lat: 38.72,
          lng: -9.145,
        },
      });
      const trip = await t.query(api.tripPlannerData.getTripPlan, {
        tripId: tripId!,
      });
      expect(
        trip?.days[0].filter((stop) => stop.name.startsWith("Santa Joana")),
      ).toHaveLength(1);
    },
  );

  it("puts the chosen place on day 1, not a longer-named neighbour from the same save", async () => {
    const { t, itemIds } = await setup([
      {
        title: "Lisbon list",
        places: [
          "Ramen Shop",
          "Red Frog",
          "Cafe Lisboa",
          "Tasca Lisboa",
          "Prado Mercearia",
          "Prado",
        ],
        pins: [
          { name: "Ramen Shop", lat: 38.725, lng: -9.149 },
          { name: "Red Frog", lat: 38.726, lng: -9.15 },
          { name: "Cafe Lisboa", lat: 38.727, lng: -9.151 },
          { name: "Tasca Lisboa", lat: 38.726, lng: -9.151 },
          { name: "Prado Mercearia", lat: 38.7106, lng: -9.1343 },
          { name: "Prado", lat: 38.7104, lng: -9.1341 },
        ],
      },
    ]);
    const random = vi.spyOn(Math, "random").mockReturnValue(0.999);
    try {
      const { tripId } = await t.action(api.tripPlanner.createTripPlan, {
        city: "Lisbon",
        days: 1,
        pace: "easy",
        interests: [],
        include: {
          itemId: itemIds[0],
          name: "Prado",
          lat: 38.7104,
          lng: -9.1341,
        },
      });
      const trip = await t.query(api.tripPlannerData.getTripPlan, {
        tripId: tripId!,
      });
      expect(trip?.days[0].map((stop) => `${stop.name}@${stop.lat}`)).toContain(
        "Prado@38.7104",
      );
    } finally {
      random.mockRestore();
    }
  });

  it("keeps a distinct venue when repeated saves would fill the trip limit", async () => {
    const days = 1;
    const repeated = Array.from(
      { length: tripPlaceCap(days) },
      (_, i): Save => ({
        title: "Red Frog",
        places: ["Red Frog"],
        pins: [
          {
            name: "Red Frog",
            lat: 38.72 + i * 0.00001,
            lng: -9.145,
            appleId: "same-venue",
          },
        ],
      }),
    );
    const { t } = await setup([SAVES[0], ...repeated]);
    const random = vi.spyOn(Math, "random").mockReturnValue(0.999999);
    try {
      const { tripId } = await t.action(api.tripPlanner.createTripPlan, {
        city: "Lisbon",
        days,
        pace: "easy",
        interests: [],
      });
      const trip = await t.query(api.tripPlannerData.getTripPlan, {
        tripId: tripId!,
      });
      const names = [...(trip?.days.flat() ?? []), ...(trip?.unplanned ?? [])]
        .map((stop) => stop.name)
        .sort();
      expect(names).toEqual(["Ramen Shop", "Red Frog"]);
    } finally {
      random.mockRestore();
    }
  });

  it("plans the pinned saves only and stores a new trip every time", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { t, itemIds } = await setup();

    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 2,
      pace: "easy",
      interests: ["food"],
      startDate: "2026-11-02",
      stay: "Hotel Avenida",
    });
    expect(result).toMatchObject({ saves: 2, suggested: 0 });
    expect(fetchMock).not.toHaveBeenCalled();

    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    expect(trip).not.toHaveProperty("name");
    expect(trip).toMatchObject({
      city: "Lisbon",
      startDate: "2026-11-02",
      dayCount: 2,
      pace: "easy",
      interests: ["food"],
      stay: { name: "Hotel Avenida" },
      unplanned: [],
    });
    expect(trip!.days).toHaveLength(2);
    const stops = trip!.days.flat();
    expect(stops.map((stop) => stop.name).sort()).toEqual([
      "Ramen Shop",
      "Red Frog",
    ]);
    const ramen = stops.find((stop) => stop.name === "Ramen Shop")!;
    expect(ramen).toMatchObject({
      source: "save",
      itemId: itemIds[0],
      appleId: "A-ramen",
      category: "Restaurant",
      slot: "lunch",
      why: "Best ramen in town",
      lat: 38.712,
    });
    expect(Object.keys(ramen)).not.toContain("userId");
    expect(Object.keys(ramen)).not.toContain("order");

    const again = await t.action(api.tripPlanner.createTripPlan, {
      city: "lisbon",
      days: 1,
      pace: "packed",
      interests: [],
    });
    const list = (await t.query(api.tripPlannerData.listTripPlans, FIRST_PAGE))
      .page;
    expect(list.map((plan) => plan._id)).toEqual([again.tripId, result.tripId]);
    expect(list[1]).toMatchObject({
      dayCount: 2,
      stopCount: 2,
      savedCount: 2,
      startDate: "2026-11-02",
    });
  });

  it("gives a guide's places its title, and a single-place save its description", async () => {
    const description = "A curated list of top-rated Lisbon eateries";
    const { t } = await setup([
      {
        title: "The best restaurants in Lisbon",
        description,
        places: ["Santa Joana", "Prado"],
        pins: [
          { name: "Santa Joana", lat: 38.72, lng: -9.145 },
          { name: "Prado", lat: 38.709, lng: -9.134 },
        ],
      },
      {
        title: "Ramen night",
        description: "Rich tonkotsu and a long queue",
        places: ["Ramen Shop"],
        pins: [{ name: "Ramen Shop", lat: 38.712, lng: -9.14 }],
      },
    ]);
    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 1,
      pace: "easy",
      interests: [],
    });
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    const why = Object.fromEntries(
      trip!.days.flat().map((stop) => [stop.name, stop.why]),
    );
    expect(why).toEqual({
      "Santa Joana": "The best restaurants in Lisbon",
      Prado: "The best restaurants in Lisbon",
      "Ramen Shop": "Rich tonkotsu and a long queue",
    });
  });

  it("returns no trip and stores nothing when there is nothing to plan", async () => {
    const { t, base } = await setup([]);
    expect(
      await t.action(api.tripPlanner.createTripPlan, {
        city: "Lisbon",
        days: 3,
        pace: "balanced",
        interests: ["food"],
      }),
    ).toEqual({ tripId: null, saves: 0, suggested: 0 });
    expect(
      await base.run((ctx) => ctx.db.query("tripPlans").collect()),
    ).toEqual([]);
  });

  it("leaves out places marked visited", async () => {
    const { base, t, userId, itemIds } = await setup();
    await base.run(async (ctx) => {
      await ctx.db.insert("placeVisits", {
        userId,
        key: "redfrog",
        name: "Red Frog",
        itemId: itemIds[1],
        visitedAt: Date.now(),
      });
    });
    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 1,
      pace: "easy",
      interests: [],
    });
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    expect(trip!.days.flat().map((stop) => stop.name)).toEqual(["Ramen Shop"]);
  });
});

describe("createTripPlan with Apple Maps", () => {
  it("keeps a removed place out when Apple finds it again from a surviving label", async () => {
    await stubMaps();
    vi.stubGlobal("fetch", fakeApple());
    const pin = { name: "Tigre", lat: 38.715, lng: -9.13 };
    const { base, t, userId } = await setup([
      { title: "Tigre", places: ["Tigre"], pins: [pin] },
      { title: "Same place, another label", places: ["Tigre, Alfama"] },
      {
        title: "Another place",
        places: ["Sol"],
        pins: [{ ...pin, name: "Sol" }],
      },
    ]);
    await base.run((ctx) =>
      ctx.db.insert("placeRemovals", { userId, city: "lisbon", ...pin }),
    );
    const { tripId } = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 1,
      pace: "balanced",
      interests: [],
      locale: "en-GB",
    });
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: tripId!,
    });
    expect(
      [...trip!.days.flat(), ...trip!.unplanned].map((s) => s.name),
    ).toEqual(["Sol"]);
  });

  it("keeps a place the user saved again after removing it, when only Apple can pin it", async () => {
    await stubMaps();
    vi.stubGlobal("fetch", fakeApple());
    const pin = { name: "Tigre", lat: 38.715, lng: -9.13 };
    const { base, t, userId } = await setup([
      { title: "Tigre", places: ["Tigre"], pins: [pin] },
      {
        title: "Another place",
        places: ["Sol"],
        pins: [{ ...pin, name: "Sol" }],
      },
    ]);
    await base.run((ctx) =>
      ctx.db.insert("placeRemovals", { userId, city: "lisbon", ...pin }),
    );
    await base.run(async (ctx) => {
      await insertSave(ctx, {
        userId,
        type: "link",
        status: "ready",
        title: "Tigre again",
        cities: ["Lisbon"],
        places: ["Tigre"],
        url: "https://www.tiktok.com/@someone/video/2",
        tags: [],
        searchText: "Tigre again",
      });
    });
    const { tripId } = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 1,
      pace: "balanced",
      interests: [],
      locale: "en-GB",
    });
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: tripId!,
    });
    expect(
      [...trip!.days.flat(), ...trip!.unplanned].map((s) => s.name).sort(),
    ).toEqual(["Sol", "Tigre"]);
  });

  it("adds suggestions from the saves' taste, balanced across interests, without chains or far results", async () => {
    await stubMaps();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { t } = await setup();

    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 2,
      pace: "balanced",
      interests: ["food", "drinks", "culture"],
      stay: "Hotel Avenida",
      locale: "en-GB",
    });
    // 2 days × 5 stops: three saves (one looked up), seven suggestions, five spare.
    expect(result).toMatchObject({ saves: 3, suggested: 12 });
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(24);

    const asked = searches(fetchMock);
    expect(asked[0]).toEqual({ q: "ramen", categories: "Restaurant,Bakery" });
    expect(asked[1]).toEqual({
      q: "speakeasy",
      categories: "Nightlife,Brewery,Winery,Distillery",
    });
    expect(asked[2]).toEqual({
      q: "museums",
      categories: "Museum,Theater,MusicVenue,Planetarium",
    });

    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    const stops = [...trip!.days.flat(), ...trip!.unplanned];
    expect(stops).toHaveLength(15);
    expect(trip!.days.flat()).toHaveLength(10);
    expect(trip!.unplanned).toHaveLength(5);
    expect(stops.filter((stop) => stop.source === "save")).toHaveLength(3);
    expect(stops.map((stop) => stop.name)).not.toContain("Starbucks");
    expect(stops.some((stop) => stop.name.includes("Porto"))).toBe(false);
    const suggested = stops.filter((stop) => stop.source === "suggested");
    expect(suggested.every((stop) => stop.itemId === undefined)).toBe(true);
    expect(suggested[0]).toMatchObject({ area: "Baixa" });
    const kinds = suggested.map((stop) => stop.category);
    for (const kind of ["Restaurant", "Nightlife", "Museum"]) {
      expect(kinds.filter((k) => k === kind).length).toBeGreaterThanOrEqual(3);
    }
    expect(trip!.stay).toEqual({
      name: "Hotel Avenida",
      lat: 38.715,
      lng: -9.13,
    });
    const azulejo = stops.find((stop) => stop.name === "Museu do Azulejo");
    expect(azulejo).toMatchObject({ source: "save", lat: 38.715 });

    // My Trips counts what the days hold, not the unplanned extras.
    const [summary] = (
      await t.query(api.tripPlannerData.listTripPlans, FIRST_PAGE)
    ).page;
    expect(summary).toMatchObject({ stopCount: 10, savedCount: 3 });
  });

  it("keeps a stay's own point instead of looking its name up", async () => {
    await stubMaps();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { t } = await setup();

    const { tripId } = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 1,
      pace: "balanced",
      interests: [],
      stay: "Near my saves",
      stayAt: { lat: 38.71, lng: -9.14 },
      locale: "en-GB",
    });
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: tripId!,
    });
    expect(trip!.stay).toEqual({
      name: "Near my saves",
      lat: 38.71,
      lng: -9.14,
    });
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        new URL(input).searchParams.get("q")?.includes("Near my saves"),
      ),
    ).toEqual([]);

    await expect(
      t.action(api.tripPlanner.createTripPlan, {
        city: "Lisbon",
        days: 1,
        pace: "balanced",
        interests: [],
        stay: "Somewhere",
        stayAt: { lat: 120, lng: 0 },
      }),
    ).rejects.toThrow("Invalid stay");
  });

  async function sintraTrip(pace: "easy" | "balanced") {
    await stubMaps();
    const lisbon = fakeApple();
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      const near = url.searchParams.get("searchLocation");
      if (
        url.searchParams.has("includePoiCategories") &&
        near === "38.7876,-9.3906"
      ) {
        return reply(
          url.searchParams.get("q") === "museums"
            ? [
                {
                  name: "Sintra Museum",
                  id: "sintra-museum",
                  poiCategory: "Museum",
                  latitude: 38.7978,
                  longitude: -9.3881,
                },
              ]
            : [
                {
                  name: "Cais do Sodré lunch",
                  id: "lisbon-food",
                  poiCategory: "Restaurant",
                  latitude: 38.706,
                  longitude: -9.144,
                },
                {
                  name: "Tascantiga",
                  id: "sintra-food",
                  poiCategory: "Restaurant",
                  latitude: 38.7975,
                  longitude: -9.3893,
                },
              ],
        );
      }
      if (url.searchParams.get("q") === "museums") {
        return reply([
          {
            name: "Quinta da Regaleira",
            id: "regaleira",
            poiCategory: "Museum",
            latitude: 38.7963,
            longitude: -9.396,
          },
        ]);
      }
      return lisbon(input);
    });
    vi.stubGlobal("fetch", fetchMock);
    const pin = (name: string, lat: number, lng: number, category: string) => ({
      title: name,
      places: [name],
      pins: [{ name, lat, lng, appleId: `A-${name}`, category }],
    });
    const { t } = await setup([
      pin("Ramen Shop", 38.712, -9.14, "Restaurant"),
      pin("Pena Palace", 38.7876, -9.3906, "Castle"),
      pin("Red Frog", 38.72, -9.145, "Nightlife"),
      pin("Miradouro", 38.7155, -9.1305, "Landmark"),
    ]);
    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 2,
      pace,
      interests: ["culture", "food"],
      locale: "en-GB",
    });
    const asked = fetchMock.mock.calls
      .map(([input]) => new URL(input))
      .filter(
        (url) =>
          url.searchParams.has("includePoiCategories") &&
          url.searchParams.get("searchLocation") === "38.7876,-9.3906",
      )
      .map((url) => url.searchParams.get("q"));
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    return {
      asked,
      days: trip!.days.map((day) => day.map((stop) => stop.name).sort()),
    };
  }

  it("gives a far save its own day, filled from searches near it, not a leg of a city day", async () => {
    const { asked, days } = await sintraTrip("balanced");
    expect(asked).toEqual(["restaurants", "museums"]);
    expect(days[1]).toEqual(["Pena Palace", "Sintra Museum", "Tascantiga"]);
    expect(days[0]).toEqual(
      expect.arrayContaining(["Miradouro", "Ramen Shop", "Red Frog"]),
    );
    expect(days[0]).toHaveLength(5);
    expect(days.flat()).not.toContain("Cais do Sodré lunch");
  });

  it("gives a day trip's one free slot to a meal before another interest", async () => {
    const { days } = await sintraTrip("easy");
    expect(days[1]).toEqual(["Pena Palace", "Tascantiga"]);
  });

  it("lets a later day trip have a venue an earlier one's search also found but did not pick", async () => {
    await stubMaps();
    const shared = {
      name: "Shared Tavern",
      id: "shared",
      poiCategory: "Restaurant",
      latitude: 38.9925,
      longitude: -9.1215,
    };
    const away = ["38.978,-9.146", "39.007,-9.097"];
    let first: string | null = null;
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token")
        return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
      const at = url.searchParams.get("searchLocation") ?? "";
      if (!url.searchParams.has("includePoiCategories") || !away.includes(at))
        return Response.json({ results: [] });
      first ??= at;
      if (at !== first) return reply([shared]);
      const [lat, lng] = at.split(",").map(Number);
      return reply([
        {
          name: "First Grill",
          id: "first",
          poiCategory: "Restaurant",
          latitude: lat + 0.001,
          longitude: lng,
        },
        shared,
      ]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const pin = (name: string, lat: number, lng = -9.14) => ({
      title: name,
      places: [name],
      pins: [{ name, lat, lng, appleId: `A-${name}`, category: "Landmark" }],
    });
    const { t } = await setup([
      pin("Baixa", 38.71),
      pin("Chiado", 38.711),
      pin("Alfama", 38.712),
      pin("Graça", 38.713),
      pin("Estrela", 38.714),
      pin("West A", 38.978, -9.193),
      pin("West B", 38.951, -9.146),
      pin("East A", 39.007, -9.1),
      pin("East B", 39.003, -9.097),
    ]);
    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 4,
      pace: "balanced",
      interests: ["food"],
      locale: "en-GB",
    });
    expect(first).not.toBeNull();
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    const days = trip!.days.map((day) => day.map((stop) => stop.name));
    const grill = days.findIndex((day) => day.includes("First Grill"));
    const tavern = days.findIndex((day) => day.includes("Shared Tavern"));
    expect(grill).not.toBe(-1);
    expect(tavern).not.toBe(-1);
    expect(tavern).not.toBe(grill);
  });

  it("never gives two day trips the same venue, and the later one takes its next option", async () => {
    await stubMaps();
    const away = ["38.978,-9.146", "39.007,-9.097"];
    let first: string | null = null;
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token")
        return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
      const at = url.searchParams.get("searchLocation") ?? "";
      if (!url.searchParams.has("includePoiCategories") || !away.includes(at))
        return Response.json({ results: [] });
      first ??= at;
      const [lat, lng] = at.split(",").map(Number);
      return reply([
        {
          name: "Shared Tavern",
          id: "shared",
          poiCategory: "Restaurant",
          latitude: 38.9925,
          longitude: -9.1215,
        },
        {
          name: at === first ? "First Grill" : "Second Grill",
          id: at === first ? "first" : "second",
          poiCategory: "Restaurant",
          latitude: lat + 0.001,
          longitude: lng,
        },
      ]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const pin = (name: string, lat: number, lng = -9.14) => ({
      title: name,
      places: [name],
      pins: [{ name, lat, lng, appleId: `A-${name}`, category: "Landmark" }],
    });
    const { t } = await setup([
      pin("Baixa", 38.71),
      pin("Chiado", 38.711),
      pin("Alfama", 38.712),
      pin("Graça", 38.713),
      pin("Estrela", 38.714),
      pin("West A", 38.978, -9.193),
      pin("West B", 38.951, -9.146),
      pin("East A", 39.007, -9.1),
      pin("East B", 39.003, -9.097),
    ]);
    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 4,
      pace: "balanced",
      interests: ["food"],
      locale: "en-GB",
    });
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    const names = [...trip!.days.flat(), ...trip!.unplanned].map(
      (stop) => stop.name,
    );
    expect(names.filter((name) => name === "Shared Tavern")).toHaveLength(1);
    expect(trip!.days.flat().map((stop) => stop.name)).toContain(
      "Second Grill",
    );
  });

  it("searches the city around its own saves once a day trip is split off", async () => {
    await stubMaps();
    let n = 0;
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token")
        return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
      if (!url.searchParams.has("includePoiCategories"))
        return Response.json({
          results: [{ coordinate: { latitude: 38.715, longitude: -9.13 } }],
        });
      const [lat, lng] = url.searchParams
        .get("searchLocation")!
        .split(",")
        .map(Number);
      const category = url.searchParams
        .get("includePoiCategories")!
        .split(",")[0];
      n++;
      return reply([
        {
          name: `Venue ${n}`,
          id: `venue-${n}`,
          poiCategory: category,
          latitude: lat + 0.002,
          longitude: lng + 0.001,
        },
        {
          name: `Place ${n}`,
          id: `place-${n}`,
          poiCategory: category,
          latitude: lat - 0.002,
          longitude: lng - 0.001,
        },
      ]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const pin = (name: string, lat: number, lng: number, category: string) => ({
      title: name,
      places: [name],
      pins: [{ name, lat, lng, appleId: `A-${name}`, category }],
    });
    const { t } = await setup([
      pin("Ramen Shop", 38.712, -9.14, "Restaurant"),
      pin("Pena Palace", 38.7876, -9.3906, "Castle"),
    ]);
    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 2,
      pace: "balanced",
      interests: ["culture", "food"],
      locale: "en-GB",
      stay: "Hotel Avenida",
    });
    const cityAt = fetchMock.mock.calls
      .map(([input]) => new URL(input))
      .filter((url) => url.searchParams.has("includePoiCategories"))
      .map((url) => url.searchParams.get("searchLocation"))
      .filter((at) => at !== "38.7876,-9.3906");
    expect(cityAt).toContain("38.712,-9.14");
    expect(cityAt).not.toContain("38.7876,-9.14");
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    const [cityDay, dayTrip] = trip!.days.map((day) =>
      day.map((stop) => stop.name),
    );
    expect(dayTrip).toContain("Pena Palace");
    expect(cityDay).toContain("Ramen Shop");
    expect(cityDay.length).toBeGreaterThan(1);
  });

  it("starts a museum-and-food day at a bakery, then a museum, lunch, a museum and dinner", async () => {
    await stubMaps();
    let n = 0;
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token")
        return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
      if (!url.searchParams.has("includePoiCategories"))
        return Response.json({ results: [] });
      const q = url.searchParams.get("q");
      const category =
        q === "bakery"
          ? "Bakery"
          : url.searchParams.get("includePoiCategories")!.split(",")[0];
      n++;
      return reply(
        [0, 1, 2].map((k) => ({
          name: `${category} ${n}-${k}`,
          id: `${category}-${n}-${k}`,
          poiCategory: category,
          latitude: 38.712 + k * 0.002,
          longitude: -9.14 + n * 0.001,
        })),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const { t } = await setup([
      {
        title: "Museu do Oriente",
        places: ["Museu do Oriente"],
        pins: [
          {
            name: "Museu do Oriente",
            lat: 38.713,
            lng: -9.14,
            appleId: "A-oriente",
            category: "Museum",
          },
        ],
      },
    ]);
    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 1,
      pace: "balanced",
      interests: ["culture", "food"],
      locale: "en-GB",
    });
    expect(searches(fetchMock).map((search) => search.q)).toContain("bakery");
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    const [day] = trip!.days;
    const kind = (name: string) =>
      name === "Museu do Oriente" ? "Museum" : name.split(" ")[0];
    expect(day.map((stop) => kind(stop.name))).toEqual([
      "Bakery",
      "Museum",
      "Restaurant",
      "Museum",
      "Restaurant",
    ]);
    expect(day.map((stop) => stop.slot)).toEqual([
      "morning",
      undefined,
      "lunch",
      undefined,
      "dinner",
    ]);
    expect(day.some((stop) => stop.name === "Museu do Oriente")).toBe(true);
  });

  it("still finds breakfast for a day when another day holds both saved bakeries", async () => {
    await stubMaps();
    let n = 0;
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token")
        return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
      if (!url.searchParams.has("includePoiCategories"))
        return Response.json({ results: [] });
      const q = url.searchParams.get("q");
      const category =
        q === "bakery"
          ? "Bakery"
          : url.searchParams.get("includePoiCategories")!.split(",")[0];
      n++;
      return reply(
        [0, 1, 2, 3, 4].map((k) => ({
          name: `${category} ${n}-${k}`,
          id: `${category}-${n}-${k}`,
          poiCategory: category,
          latitude: 38.708 + k * 0.002,
          longitude: -9.15 + n * 0.004,
        })),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const pin = (name: string, lng: number, category: string) => ({
      title: name,
      places: [name],
      pins: [{ name, lat: 38.712, lng, appleId: `A-${name}`, category }],
    });
    const { t } = await setup([
      pin("Manteigaria", -9.152, "Bakery"),
      pin("Pastéis de Belém", -9.1515, "Bakery"),
      pin("Museu do Oriente", -9.128, "Museum"),
    ]);
    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 2,
      pace: "easy",
      interests: ["culture", "food"],
      locale: "en-GB",
    });
    expect(searches(fetchMock).map((search) => search.q)).toContain("bakery");
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    const bakery = (name: string) =>
      name === "Manteigaria" ||
      name === "Pastéis de Belém" ||
      name.startsWith("Bakery");
    expect(trip!.days.map((day) => bakery(day[0].name))).toEqual([true, true]);
  });

  it("keeps looking for breakfast when the only bakery found is a chain", async () => {
    await stubMaps();
    const at = (k: number) => ({
      latitude: 38.712 + k * 0.001,
      longitude: -9.14 + k * 0.001,
    });
    const answers: Record<string, { name: string; category: string }[]> = {
      museums: [0, 1, 2, 3, 4, 5].map((k) => ({
        name: `Museum ${k}`,
        category: "Museum",
      })),
      restaurants: [0, 1, 2, 3, 4, 5].map((k) => ({
        name: `Restaurant ${k}`,
        category: "Restaurant",
      })),
      bakery: [0, 1, 2].map(() => ({
        name: "Morning Oven",
        category: "Bakery",
      })),
      "local food": [{ name: "Pastelaria Real", category: "Bakery" }],
    };
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token")
        return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
      if (!url.searchParams.has("includePoiCategories"))
        return Response.json({ results: [] });
      const q = url.searchParams.get("q") ?? "";
      return reply(
        (answers[q] ?? []).map((answer, k) => ({
          name: answer.name,
          id: `${q}-${k}`,
          poiCategory: answer.category,
          ...at(k + q.length),
        })),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const { t } = await setup([
      {
        title: "Museu do Oriente",
        places: ["Museu do Oriente"],
        pins: [
          {
            name: "Museu do Oriente",
            lat: 38.713,
            lng: -9.14,
            appleId: "A-oriente",
            category: "Museum",
          },
        ],
      },
    ]);
    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 1,
      pace: "balanced",
      interests: ["culture", "food"],
      locale: "en-GB",
    });
    expect(searches(fetchMock).map((search) => search.q)).toContain(
      "local food",
    );
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    expect(trip!.days[0][0].name).toBe("Pastelaria Real");
  });

  it("stores the interests sent and suggests nothing when none are", async () => {
    await stubMaps();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { t } = await setup();

    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 2,
      pace: "balanced",
      interests: [],
      locale: "en-GB",
    });
    expect(result).toMatchObject({ suggested: 0 });
    expect(searches(fetchMock)).toEqual([]);
    const [summary] = (
      await t.query(api.tripPlannerData.listTripPlans, FIRST_PAGE)
    ).page;
    expect(summary.interests).toEqual([]);
  });

  it("suggests no lodging and not a saved place's namesake next door", async () => {
    await stubMaps();
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token") {
        return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
      }
      return reply([
        {
          name: "Locke de Santa Joana",
          id: "locke",
          poiCategory: "Restaurant",
          latitude: 38.7201,
          longitude: -9.1451,
        },
        {
          name: "Pousada de Lisboa",
          id: "pousada",
          poiCategory: "Hotel",
          latitude: 38.71,
          longitude: -9.14,
        },
        {
          name: "Taberna Sal Grosso",
          id: "taberna",
          poiCategory: "Restaurant",
          latitude: 38.712,
          longitude: -9.13,
        },
      ]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { t } = await setup([
      {
        title: "Santa Joana",
        places: ["Santa Joana"],
        pins: [
          {
            name: "Santa Joana",
            lat: 38.72,
            lng: -9.145,
            category: "Restaurant",
          },
        ],
      },
    ]);
    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 1,
      pace: "easy",
      interests: ["food"],
    });
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    const names = [...trip!.days.flat(), ...trip!.unplanned].map(
      (stop) => stop.name,
    );
    expect(names.sort()).toEqual(["Santa Joana", "Taberna Sal Grosso"]);
  });

  it("makes no Apple call for an account that declined AI and plans from stored pins", async () => {
    await stubMaps();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { base, t, userId } = await setup();
    await base.run((ctx) => setTestConsent(ctx, userId, "declined"));

    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 1,
      pace: "easy",
      interests: ["food"],
      stay: "Hotel Avenida",
    });
    expect(result).toMatchObject({ saves: 2, suggested: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    expect(trip?.stay).toEqual({ name: "Hotel Avenida" });
  });

  it("keeps pinned saves within the cap when many saves have no pin and Maps is off", async () => {
    const unpinned: Save[] = Array.from({ length: 40 }, (_, i) => ({
      title: `Guide ${i}`,
      places: [`Unpinned Place ${i}`],
    }));
    const pinned: Save = {
      title: "One pinned",
      places: ["Pinned Place"],
      pins: [{ name: "Pinned Place", lat: 38.71, lng: -9.14 }],
    };
    const { t } = await setup([...unpinned, pinned]);
    for (let run = 0; run < 3; run++) {
      const result = await t.action(api.tripPlanner.createTripPlan, {
        city: "Lisbon",
        days: 1,
        pace: "easy",
        interests: ["food"],
      });
      expect(result.saves).toBe(1);
    }
  });

  it("charges both attempts of a saved-place lookup to the call budget", async () => {
    await stubMaps();
    // Every search finds nothing, so each lookup also makes its second attempt.
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token")
        return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
      if (url.pathname === "/v1/geocode")
        return Response.json({ results: [{ coordinate: LISBON }] });
      return reply([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const unpinned: Save[] = Array.from({ length: 12 }, (_, i) => ({
      title: `Guide ${i}`,
      places: [`Unpinned Place ${i}`],
    }));
    const { t } = await setup(unpinned);
    await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 3,
      pace: "packed",
      interests: ["food", "coffee", "drinks", "culture"],
      stay: "Hotel Avenida",
    });
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(24);
  });

  it("geocodes the city when no save has a pin, and keeps within the call budget", async () => {
    await stubMaps();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { t } = await setup([]);

    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 15,
      pace: "packed",
      interests: [
        "food",
        "coffee",
        "drinks",
        "culture",
        "sights",
        "outdoors",
        "shopping",
      ],
    });
    expect(result.saves).toBe(0);
    expect(result.suggested).toBeGreaterThan(0);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(24);
    const geocodes = fetchMock.mock.calls.filter(
      ([input]) => new URL(input).pathname === "/v1/geocode",
    );
    expect(geocodes).toHaveLength(1);
  });
});

describe("trip ownership", () => {
  it("hides and protects one account's trip from another", async () => {
    const { base, t } = await setup();
    const { tripId } = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 1,
      pace: "easy",
      interests: [],
    });
    const other = await addUser(base, []);
    expect(
      await other.t.query(api.tripPlannerData.getTripPlan, {
        tripId: tripId!,
      }),
    ).toBeNull();
    expect(
      (await other.t.query(api.tripPlannerData.listTripPlans, FIRST_PAGE)).page,
    ).toEqual([]);
    await expect(
      other.t.mutation(api.tripPlannerData.deleteTripPlan, { tripId: tripId! }),
    ).rejects.toThrow("Trip not found");

    await t.mutation(api.tripPlannerData.deleteTripPlan, { tripId: tripId! });
    expect(
      await t.query(api.tripPlannerData.getTripPlan, { tripId: tripId! }),
    ).toBeNull();
    expect(
      await base.run((ctx) => ctx.db.query("tripStops").collect()),
    ).toEqual([]);
    await expect(
      t.mutation(api.tripPlannerData.deleteTripPlan, { tripId: tripId! }),
    ).rejects.toThrow("Trip not found");
  });

  it("pages My trips newest first, so no trip falls off the end", async () => {
    const { t } = await setup();
    const saved: (Id<"tripPlans"> | null)[] = [];
    for (let i = 0; i < 3; i++) {
      saved.push(
        await t.mutation(internal.tripPlannerData.saveTripPlanInternal, {
          city: "Lisbon",
          dayCount: 1,
          pace: "easy",
          interests: [],
          days: [
            [{ source: "suggested", name: `Stop ${i}`, lat: 38.7, lng: -9.1 }],
          ],
          unplanned: [],
        }),
      );
    }
    const first = await t.query(api.tripPlannerData.listTripPlans, {
      paginationOpts: { numItems: 2, cursor: null },
    });
    expect(first.page.map((plan) => plan._id)).toEqual([saved[2], saved[1]]);
    expect(first.isDone).toBe(false);
    const rest = await t.query(api.tripPlannerData.listTripPlans, {
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    });
    expect(rest.page.map((plan) => plan._id)).toEqual([saved[0]]);
    expect(rest.isDone).toBe(true);
  });

  it("keeps a stop when its save is deleted, without pointing at it", async () => {
    const { t, itemIds } = await setup();
    const { tripId } = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 1,
      pace: "easy",
      interests: [],
    });
    await t.mutation(api.items.deleteItem, { id: itemIds[0] });
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: tripId!,
    });
    const ramen = trip!.days[0].find((stop) => stop.name === "Ramen Shop");
    expect(ramen).toMatchObject({ source: "save", lat: 38.712 });
    expect(ramen?.itemId).toBeUndefined();
    const frog = trip!.days[0].find((stop) => stop.name === "Red Frog");
    expect(frog?.itemId).toBe(itemIds[1]);
  });

  it("never opens someone else's save from a trip", async () => {
    const { base, t } = await setup();
    const other = await addUser(base, [SAVES[0]]);
    const tripId = await t.mutation(
      internal.tripPlannerData.saveTripPlanInternal,
      {
        city: "Lisbon",
        dayCount: 1,
        pace: "easy",
        interests: [],
        days: [
          [
            {
              source: "save",
              itemId: other.itemIds[0],
              name: "Ramen Shop",
              lat: 38.712,
              lng: -9.14,
            },
            { source: "suggested", name: "Somewhere", lat: 38.7, lng: -9.1 },
          ],
        ],
        unplanned: [],
      },
    );
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: tripId!,
    });
    expect(trip!.days[0].map((stop) => stop.name)).toEqual([
      "Ramen Shop",
      "Somewhere",
    ]);
    expect(trip!.days[0][0].itemId).toBeUndefined();
  });
});

describe("a personal trip", () => {
  it("ignores the caller's shared lists when no list is named", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const { base, t, userId } = await setup();
    await base.run(async (ctx) => {
      const listId = await ctx.db.insert("sharedLists", {
        ownerId: userId,
        name: "Ours",
        cities: ["Lisbon"],
        inviteToken: "t",
        placeCount: 1,
        createdAt: 1,
      });
      await ctx.db.insert("sharedListMembers", {
        listId,
        userId,
        joinedAt: 1,
        seenAt: 1,
      });
      await ctx.db.insert("sharedListPlaces", {
        listId,
        addedBy: userId,
        name: "List Only Spot",
        lat: 38.715,
        lng: -9.14,
        city: "Lisbon",
        addedAt: 1,
      });
    });
    const result = await t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 1,
      pace: "easy",
      interests: [],
    });
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: result.tripId!,
    });
    const names = [
      ...(trip?.days.flat() ?? []),
      ...(trip?.unplanned ?? []),
    ].map((stop) => stop.name);
    expect(names).not.toContain("List Only Spot");
    expect(trip?.listId).toBeUndefined();
  });
});

describe("createTripPlan with an operation id", () => {
  const plan = (operationId?: string) => ({
    city: "Lisbon",
    days: 2,
    pace: "easy" as const,
    interests: [],
    ...(operationId !== undefined ? { operationId } : {}),
  });
  const trips = async (t: Awaited<ReturnType<typeof setup>>["t"]) =>
    (await t.query(api.tripPlannerData.listTripPlans, FIRST_PAGE)).page.map(
      (trip) => trip._id,
    );
  const holdFirstRun = () => {
    const apple = fakeApple();
    let reached!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => (reached = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    let held = false;
    vi.stubGlobal("fetch", async (input: string) => {
      if (!held) {
        held = true;
        reached();
        await gate;
      }
      return await apple(input);
    });
    return { started, release };
  };
  const answeredOrWaiting = (run: Promise<unknown>) =>
    Promise.race([
      run.catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 100)),
    ]);

  it("makes one trip for a repeated id and a new one for each other call", async () => {
    const { t } = await setup();
    const first = await t.action(
      api.tripPlanner.createTripPlan,
      plan("operation-1"),
    );
    expect(first.tripId).not.toBeNull();
    expect(first.saves).toBeGreaterThan(0);
    expect(
      await t.action(api.tripPlanner.createTripPlan, plan("operation-1")),
    ).toEqual(first);
    expect(await trips(t)).toEqual([first.tripId]);
    const other = await t.action(
      api.tripPlanner.createTripPlan,
      plan("operation-2"),
    );
    const plain = await t.action(api.tripPlanner.createTripPlan, plan());
    const again = await t.action(api.tripPlanner.createTripPlan, plan());
    expect(
      new Set([first, other, plain, again].map((r) => r.tripId)).size,
    ).toBe(4);
    expect(
      await t.query(api.tripPlannerData.getTripPlan, { tripId: first.tripId! }),
    ).toMatchObject({ city: "Lisbon", dayCount: 2 });
  });

  it("never returns another account's trip for the same id", async () => {
    const { base, t } = await setup();
    const mine = await t.action(
      api.tripPlanner.createTripPlan,
      plan("operation-1"),
    );
    const other = await addUser(base, SAVES);
    const theirs = await other.t.action(
      api.tripPlanner.createTripPlan,
      plan("operation-1"),
    );
    expect(theirs.tripId).not.toBe(mine.tripId);
    expect(await trips(other.t)).toEqual([theirs.tripId]);
    expect(await trips(t)).toEqual([mine.tripId]);
  });

  it("returns the trip once the rate limit is spent, and refuses a deleting account", async () => {
    const { base, t, userId } = await setup();
    const made = await t.action(
      api.tripPlanner.createTripPlan,
      plan("operation-1"),
    );
    await expect(async () => {
      for (let i = 0; i < 10; i++)
        await t.mutation(internal.tripPlannerData.claimTripPlanInternal, {
          city: "Lisbon",
          days: 2,
          interests: [],
        });
    }).rejects.toThrow();
    expect(
      await t.action(api.tripPlanner.createTripPlan, plan("operation-1")),
    ).toEqual(made);
    await base.run((ctx) => ctx.db.patch(userId, { deleting: true }));
    await expect(
      t.action(api.tripPlanner.createTripPlan, plan("operation-1")),
    ).rejects.toThrow("Not authenticated");
  });

  it("keeps the first save's trip and counts when a second save brings other stops", async () => {
    const { t } = await setup();
    const save = (name: string, saves: number, suggested: number) =>
      t.mutation(internal.tripPlannerData.saveTripPlanInternal, {
        city: "Lisbon",
        dayCount: 1,
        pace: "easy",
        interests: [],
        days: [[{ source: "suggested", name, lat: 38.7, lng: -9.1 }]],
        unplanned: [],
        operation: { operationId: "operation-1", saves, suggested },
      });
    const tripId = await save("Market", 0, 1);
    expect(await save("Museum", 2, 5)).toBe(tripId);
    expect(await trips(t)).toEqual([tripId]);
    expect(
      (await t.query(api.tripPlannerData.getTripPlan, { tripId: tripId! }))
        ?.days,
    ).toEqual([[expect.objectContaining({ name: "Market" })]]);
    expect(
      await t.action(api.tripPlanner.createTripPlan, plan("operation-1")),
    ).toEqual({ tripId, saves: 0, suggested: 1 });
  });

  it("returns the stored trip's counts to a run that lost the race", async () => {
    await stubMaps();
    const { base, t, userId } = await setup();
    const apple = fakeApple();
    let raced: Id<"tripPlans"> | undefined;
    vi.stubGlobal("fetch", async (input: string) => {
      raced ??= await base.run(async (ctx) => {
        const tripId = await ctx.db.insert("tripPlans", {
          userId,
          city: "Lisbon",
          dayCount: 2,
          pace: "easy",
          interests: [],
          stopCount: 0,
          savedCount: 0,
        });
        await ctx.db.insert("tripOperations", {
          userId,
          operationId: "operation-1",
          tripId,
          saves: 7,
          suggested: 3,
        });
        return tripId;
      });
      return await apple(input);
    });
    expect(
      await t.action(api.tripPlanner.createTripPlan, plan("operation-1")),
    ).toEqual({ tripId: raced, saves: 7, suggested: 3 });
    expect(await trips(t)).toEqual([raced]);
  });

  it("returns the trip another run saved when this run finds nothing to plan", async () => {
    await stubMaps();
    const { base, t, userId } = await setup([]);
    let raced: Id<"tripPlans"> | undefined;
    vi.stubGlobal("fetch", async () => {
      raced ??= await base.run(async (ctx) => {
        const tripId = await ctx.db.insert("tripPlans", {
          userId,
          city: "Lisbon",
          dayCount: 2,
          pace: "easy",
          interests: [],
          stopCount: 0,
          savedCount: 0,
        });
        await ctx.db.insert("tripOperations", {
          userId,
          operationId: "operation-1",
          tripId,
          saves: 2,
          suggested: 4,
        });
        return tripId;
      });
      return new Response(null, { status: 503 });
    });
    expect(
      await t.action(api.tripPlanner.createTripPlan, {
        ...plan("operation-1"),
        interests: ["food"],
      }),
    ).toEqual({ tripId: raced, saves: 2, suggested: 4 });
  });

  it("does not bring back a trip the user deleted", async () => {
    const { t } = await setup();
    const made = await t.action(
      api.tripPlanner.createTripPlan,
      plan("operation-1"),
    );
    await t.mutation(api.tripPlannerData.deleteTripPlan, {
      tripId: made.tripId!,
    });
    expect(
      await t.action(api.tripPlanner.createTripPlan, plan("operation-1")),
    ).toEqual(made);
    expect(
      await t.mutation(internal.tripPlannerData.saveTripPlanInternal, {
        city: "Lisbon",
        dayCount: 1,
        pace: "easy",
        interests: [],
        days: [[{ source: "suggested", name: "Late", lat: 38.7, lng: -9.1 }]],
        unplanned: [],
        operation: { operationId: "operation-1", saves: 0, suggested: 1 },
      }),
    ).toBe(made.tripId);
    expect(await trips(t)).toEqual([]);
  });

  it("answers a resend with the first run's trip when the resend alone would find nothing", async () => {
    await stubMaps();
    const { base, t, itemIds } = await setup();
    const first = holdFirstRun();
    const firstRun = t.action(
      api.tripPlanner.createTripPlan,
      plan("operation-1"),
    );
    await first.started;
    await base.run(async (ctx) => {
      for (const itemId of itemIds) await ctx.db.delete(itemId);
    });
    const resend = t.action(
      api.tripPlanner.createTripPlan,
      plan("operation-1"),
    );
    await answeredOrWaiting(resend);
    first.release();
    const made = await firstRun;
    expect(made.tripId).not.toBeNull();
    expect(await resend).toEqual(made);
    expect(await trips(t)).toEqual([made.tripId]);
  });

  it("does not charge a resend while the first run is still planning", async () => {
    await stubMaps();
    const { t } = await setup();
    const first = holdFirstRun();
    const firstRun = t.action(
      api.tripPlanner.createTripPlan,
      plan("operation-1"),
    );
    await first.started;
    await expect(async () => {
      for (let i = 0; i < 10; i++)
        await t.mutation(internal.tripPlannerData.claimTripPlanInternal, {
          city: "Lisbon",
          days: 2,
          interests: [],
        });
    }).rejects.toThrow();
    const resend = t.action(
      api.tripPlanner.createTripPlan,
      plan("operation-1"),
    );
    await answeredOrWaiting(resend);
    first.release();
    const made = await firstRun;
    expect(await resend).toEqual(made);
  });

  it("lets a request that found nothing be sent again at once", async () => {
    const { t } = await setup([]);
    const empty = { tripId: null, saves: 0, suggested: 0 };
    for (let i = 0; i < 2; i++)
      expect(
        await t.action(api.tripPlanner.createTripPlan, plan("operation-1")),
      ).toEqual(empty);
  });

  it("plans and charges again once a stopped run's hold runs out", async () => {
    const { base, t, userId } = await setup();
    await base.run((ctx) =>
      ctx.db.insert("tripPlanLeases", {
        userId,
        operationId: "operation-1",
        expiresAt: Date.now() - 1,
      }),
    );
    const made = await t.action(
      api.tripPlanner.createTripPlan,
      plan("operation-1"),
    );
    expect(made.tripId).not.toBeNull();
    expect(await trips(t)).toEqual([made.tripId]);
    const spend = () =>
      t.mutation(internal.tripPlannerData.claimTripPlanInternal, {
        city: "Lisbon",
        days: 2,
        interests: [],
      });
    for (let i = 0; i < 4; i++) await spend();
    await expect(spend()).rejects.toThrow("RateLimited");
  });

  it("keeps a run's hold when a stopped run or another account lets go of it", async () => {
    const { base, t, userId } = await setup();
    const stale = await base.run((ctx) =>
      ctx.db.insert("tripPlanLeases", {
        userId,
        operationId: "operation-1",
        expiresAt: Date.now() - 1,
      }),
    );
    const claim = () =>
      t.mutation(internal.tripPlannerData.claimTripPlanInternal, {
        city: "Lisbon",
        days: 2,
        interests: [],
        operationId: "operation-1",
      });
    const taken = await claim();
    if (taken.from !== "saves" || taken.lease === undefined)
      throw new Error("expected a held saves claim");
    const release = (caller: typeof t, lease: Id<"tripPlanLeases">) =>
      caller.mutation(internal.tripPlannerData.releaseTripPlanLeaseInternal, {
        lease,
      });
    await release(t, stale);
    expect(await claim()).toEqual({ from: "running" });
    const other = await addUser(base, []);
    await release(other.t, taken.lease);
    expect(await claim()).toEqual({ from: "running" });
    await release(t, taken.lease);
    expect((await claim()).from).toBe("saves");
  });

  it("lets go of a hold without an error once the account is deleting", async () => {
    const { base, t, userId } = await setup();
    const taken = await t.mutation(
      internal.tripPlannerData.claimTripPlanInternal,
      { city: "Lisbon", days: 2, interests: [], operationId: "operation-1" },
    );
    if (taken.from !== "saves" || taken.lease === undefined)
      throw new Error("expected a held saves claim");
    await base.run((ctx) => ctx.db.patch(userId, { deleting: true }));
    await expect(
      t.mutation(internal.tripPlannerData.releaseTripPlanLeaseInternal, {
        lease: taken.lease,
      }),
    ).resolves.toBeNull();
  });

  it("stops waiting with an error once the operation stays held past its hold", async () => {
    const { base, t, userId } = await setup();
    await base.run((ctx) =>
      ctx.db.insert("tripPlanLeases", {
        userId,
        operationId: "operation-1",
        expiresAt: Date.now() + 60 * TRIP_PLAN_LEASE_MS,
      }),
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const answered = expect(
        t.action(api.tripPlanner.createTripPlan, plan("operation-1")),
      ).rejects.toThrow("Trip still planning");
      await vi.advanceTimersByTimeAsync(TRIP_PLAN_LEASE_MS + 2_000);
      await answered;
    } finally {
      vi.useRealTimers();
    }
    expect(await trips(t)).toEqual([]);
  });

  it("refuses a too short or too long id", async () => {
    const { t } = await setup();
    for (const operationId of ["", "x".repeat(201)])
      await expect(
        t.action(api.tripPlanner.createTripPlan, plan(operationId)),
      ).rejects.toThrow("Invalid operationId");
  });
});
