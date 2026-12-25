// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./_generated/api";
import { insertSave, newConvexTest, signedInUser } from "./test.setup";

const LISBON = { lat: 38.7223, lng: -9.1393 };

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

type Reply = () => Response;

const tooMany: Reply = () => new Response("slow down", { status: 429 });
const forbidden: Reply = () => new Response("no", { status: 403 });
const broken: Reply = () => new Response("{");
const noResults: Reply = () => Response.json({ results: [] });
const lisbon: Reply = () =>
  Response.json({
    results: [{ coordinate: { latitude: LISBON.lat, longitude: LISBON.lng } }],
  });

function stubApple({ search = noResults, geocode = lisbon }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const { pathname } = new URL(input);
      if (pathname === "/v1/token")
        return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
      return pathname === "/v1/geocode" ? geocode() : search();
    }),
  );
}

async function setup() {
  const base = newConvexTest();
  const { t, userId } = await signedInUser(base, { pro: true });
  const itemId = await base.run((ctx) =>
    insertSave(ctx, {
      userId,
      type: "link",
      status: "ready",
      title: "Lisbon food crawl",
      cities: ["Lisbon"],
      tags: [],
      searchText: "",
    }),
  );
  const tripId = await base.run((ctx) =>
    ctx.db.insert("tripPlans", {
      userId,
      city: "Lisbon",
      dayCount: 2,
      pace: "balanced",
      interests: [],
      stopCount: 0,
      savedCount: 0,
    }),
  );
  const countryTripId = await t.mutation(api.tripPlannerData.createBlankTrip, {
    name: "Portugal",
    countries: ["PT"],
    city: "Lisbon",
    dayCount: 2,
  });
  const { listId } = await t.mutation(api.sharedLists.createSharedList, {
    name: "Ours",
    cities: ["Lisbon"],
  });
  const query = "ramen";
  return {
    trip: () => t.action(api.tripPlanner.searchTripPlaces, { tripId, query }),
    countryTrip: () =>
      t.action(api.tripPlanner.searchTripPlaces, {
        tripId: countryTripId,
        query,
      }),
    stay: () =>
      t.action(api.tripPlanner.searchTripStays, { query, countries: ["PT"] }),
    list: () =>
      t.action(api.tripPlanner.searchListPlaces, {
        listId,
        city: "Lisbon",
        query,
      }),
    placeEditor: () =>
      t.action(api.placeCorrectionSearch.search, {
        itemId,
        city: "Lisbon",
        query,
      }),
  };
}

beforeEach(async () => {
  vi.stubEnv("APPLE_MAPS_PRIVATE_KEY", await testKey());
  vi.stubEnv("APPLE_MAPS_KEY_ID", "KEY1");
  vi.stubEnv("APPLE_MAPS_TEAM_ID", "TEAM1");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const SEARCHES = [
  "trip",
  "countryTrip",
  "stay",
  "list",
  "placeEditor",
] as const;

describe.each(SEARCHES)("the %s place search", (name) => {
  it("says search is unavailable when Apple refuses the search", async () => {
    stubApple({ search: tooMany });
    expect(await (await setup())[name]()).toEqual({
      available: false,
      places: [],
    });
  });

  it("says nothing was found when Apple answers with no results", async () => {
    stubApple({});
    expect(await (await setup())[name]()).toEqual({
      available: true,
      places: [],
    });
  });
});

describe.each(["trip", "list"] as const)(
  "the %s place search's city lookup",
  (name) => {
    it.each([
      ["is too busy", tooMany],
      ["refuses it", forbidden],
      ["sends a broken reply", broken],
    ])("says search is unavailable when Apple %s", async (_label, geocode) => {
      stubApple({ geocode });
      expect(await (await setup())[name]()).toEqual({
        available: false,
        places: [],
      });
    });

    it("finds nothing when Apple does not know the city", async () => {
      stubApple({ geocode: noResults });
      expect(await (await setup())[name]()).toEqual({
        available: true,
        places: [],
      });
    });
  },
);
