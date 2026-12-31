// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { stubAppleMapsEnv } from "./appleMaps.test.helpers";
import { appleVenue } from "./savePlaceLinks.test.helpers";
import {
  newConvexTest,
  insertConsentingUser,
  setTestConsent,
  storeCurrentPins,
  signedInUser,
} from "./test.setup";

async function withMaps(ids = false, resultName?: string) {
  await stubAppleMapsEnv();
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname === "/v1/token") {
      return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
    }
    const q = url.searchParams.get("q") ?? "";
    return Response.json({
      results: [
        {
          name: resultName ?? q.split(",")[0],
          ...(ids ? { id: `ID${q.length}`, poiCategory: "Cafe" } : {}),
          coordinate: { latitude: q.length, longitude: -q.length },
        },
      ],
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  const queries = () =>
    fetchMock.mock.calls
      .map(([input]) => new URL(input))
      .filter((url) => url.pathname === "/v1/search")
      .map((url) => url.searchParams.get("q"));
  return { queries };
}

const maps = (value: string) => ({
  kind: "open_maps" as const,
  label: "Map",
  value,
});

async function setup(
  places: string[],
  options: { declined?: boolean; pins?: boolean; read?: string[] } = {},
) {
  const t = newConvexTest();
  const itemId = await t.run(async (ctx) => {
    const userId = await insertConsentingUser(ctx);
    if (options.declined) {
      await setTestConsent(ctx, userId, "declined");
    }
    return await ctx.db.insert("items", {
      userId,
      type: "link",
      status: "ready",
      title: "Lisbon eats",
      tags: [],
      searchText: "Lisbon eats",
      cities: ["Lisbon"],
      intents: places.map(maps),
      places: options.read,
      placePins: options.pins
        ? [{ name: places[0], lat: 1, lng: 2 }]
        : undefined,
    });
  });
  const pins = async () =>
    (await t.run(async (ctx) => ctx.db.get(itemId)))?.placePins;
  return { t, itemId, pins };
}

async function lookupJobs(t: ReturnType<typeof newConvexTest>) {
  const jobs = await t.run((ctx) =>
    ctx.db.system.query("_scheduled_functions").collect(),
  );
  return jobs
    .filter((job) => job.name === "placePins:locateItem")
    .map((job) => job.args[0] as Record<string, unknown>);
}

async function runBackfillAndJobs(t: ReturnType<typeof newConvexTest>) {
  vi.useFakeTimers();
  try {
    await t.mutation(internal.placePins.backfillPage, { cursor: null });
    await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
  } finally {
    vi.useRealTimers();
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("saved venue lookup", () => {
  it("fails the test helper when the lookup is ineligible", async () => {
    const { t, itemId } = await setup(["Cafe"]);
    await t.run((ctx) => ctx.db.patch(itemId, { status: "processing" }));
    await expect(storeCurrentPins(t, { itemId, found: [] })).rejects.toThrow(
      "Expected an eligible pin lookup",
    );
  });
  it("rejects a lookup from before a retry changed the save's city", async () => {
    vi.useFakeTimers();
    const t = newConvexTest();
    const { userId, t: owner } = await signedInUser(t, { pro: true });
    const itemId = await t.run((ctx) =>
      ctx.db.insert("items", {
        userId,
        type: "link",
        url: "https://example.com/cafe",
        status: "ready",
        enrichment: "partial",
        tags: [],
        cities: ["Paris"],
        places: ["Cafe Joe"],
        searchText: "",
        processingRunId: "first",
      }),
    );
    const old = await t.query(internal.placePins.toLocate, { itemId });
    await owner.mutation(api.items.reprocessItem, { id: itemId });
    const runId = await t.run(
      async (ctx) => (await ctx.db.get(itemId))?.processingRunId,
    );
    await t.mutation(internal.items.finalizeItem, {
      itemId,
      runId,
      reading: {},
      classification: {
        description: "",
        tags: [],
        cities: ["London"],
        places: ["Cafe Joe"],
      },
    });
    await t.mutation(internal.placePins.storePins, {
      itemId,
      found: [{ name: "Cafe Joe", city: "Paris", lat: 48.86, lng: 2.36 }],
      cluesSearched: old?.locations,
      version: old!.version,
    });
    expect((await t.run((ctx) => ctx.db.get(itemId)))?.placePins ?? []).toEqual(
      [],
    );
    vi.useRealTimers();
  });
  it.each([
    {
      saved: "5 Napkin Burger",
      label: "5 Napkin Burger Union Square",
      cities: ["New York"],
      query: "5 Napkin Burger, New York",
    },
    {
      saved: "Studio 54, New York",
      label: "Studio 54",
      cities: ["New York", "Los Angeles"],
      query: "Studio 54, New York",
    },
  ])(
    "falls back to the venue for $saved after an address miss",
    async ({ saved, label, cities, query }) => {
      await withMaps();
      const { t, itemId, pins } = await setup([], { read: [saved] });
      await t.run((ctx) => ctx.db.patch(itemId, { cities }));
      const filters: (string | null)[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          const url = new URL(input);
          if (url.pathname === "/v1/token")
            return Response.json({ accessToken: "maps" });
          expect(url.searchParams.get("q")).toBe(query);
          const filter = url.searchParams.get("resultTypeFilter");
          filters.push(filter);
          return Response.json({
            results:
              filter === "Poi"
                ? [
                    {
                      name: label,
                      id: "venue",
                      poiCategory: "Restaurant",
                      coordinate: { latitude: 40.73, longitude: -73.99 },
                    },
                  ]
                : [],
          });
        }),
      );
      await t.action(internal.placePins.locateItem, { itemId });
      expect(await pins()).toMatchObject([{ name: saved, appleId: "venue" }]);
      expect(filters).toEqual(["Address", "Poi,Address", "Poi"]);
    },
  );

  it.each([true, false])(
    "chooses Broadway the venue over the same-named street when the mixed reply contains the venue: %s",
    async (venueInMixed) => {
      await withMaps();
      const { t, itemId, pins } = await setup([], { read: ["Broadway"] });
      await t.run((ctx) => ctx.db.patch(itemId, { cities: ["New York"] }));
      const street = {
        name: "Broadway",
        structuredAddress: { thoroughfare: "Broadway" },
        coordinate: { latitude: 40.75, longitude: -73.99 },
      };
      const venue = {
        name: "Broadway",
        id: "restaurant",
        poiCategory: "Restaurant",
        coordinate: { latitude: 40.76, longitude: -73.98 },
      };
      const filters: (string | null)[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          const url = new URL(input);
          if (url.pathname === "/v1/token")
            return Response.json({ accessToken: "maps" });
          const filter = url.searchParams.get("resultTypeFilter");
          filters.push(filter);
          return Response.json({
            results:
              filter === "Poi"
                ? [venue]
                : venueInMixed
                  ? [street, venue]
                  : [street],
          });
        }),
      );
      await t.action(internal.placePins.locateItem, { itemId });
      expect(await pins()).toMatchObject([
        { name: "Broadway", appleId: "restaurant" },
      ]);
      expect(filters).toEqual(
        venueInMixed ? ["Poi,Address"] : ["Poi,Address", "Poi"],
      );
    },
  );

  it("looks up a numbered address before a store and rejects an unrelated street for a venue", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup([], {
      read: ["123 Broadway, New York, NY", "Eberly"],
    });
    await t.run((ctx) => ctx.db.patch(itemId, { cities: ["New York"] }));
    const filters = new Map<string, (string | null)[]>();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        const query = url.searchParams.get("q") ?? "";
        const filter = url.searchParams.get("resultTypeFilter");
        filters.set(query, [...(filters.get(query) ?? []), filter]);
        if (filter === "Poi")
          return Response.json({
            results: [
              {
                name: "Broadway Store",
                poiCategory: "Store",
                coordinate: { latitude: 40.7628, longitude: -73.9829 },
              },
            ],
          });
        return Response.json({
          results: [
            {
              name: query?.startsWith("123 Broadway")
                ? "123 Broadway"
                : "Eberly Street",
              structuredAddress: {
                locality: "New York",
                thoroughfare: "Broadway",
              },
              coordinate: { latitude: 40.71, longitude: -74.01 },
            },
          ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(filters.get("123 Broadway, New York, NY")).toEqual(["Address"]);
    expect(filters.get("Eberly, New York")).toEqual(["Poi,Address", "Poi"]);
    expect(await pins()).toEqual([
      {
        name: "123 Broadway, New York, NY",
        city: "New York",
        lat: 40.71,
        lng: -74.01,
      },
    ]);
  });
  it("keeps the branch clue on fallback instead of pinning another branch", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup([], { read: ["Carette"] });
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        cities: ["Paris"],
        placeLocations: [{ name: "Carette", location: "Place du Trocadéro" }],
      }),
    );
    const queries: (string | null)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        const query = url.searchParams.get("q");
        queries.push(query);
        return Response.json({
          results:
            query === "Carette, Paris"
              ? [
                  {
                    name: "Carette",
                    id: "vosges",
                    coordinate: { latitude: 48.855, longitude: 2.365 },
                  },
                ]
              : [],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(queries).toEqual(
      Array(2).fill("Carette, Place du Trocadéro, Paris"),
    );
    expect(await pins()).toBeUndefined();
  });

  it("pins the first matching venue for an explicit saved branch clue", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup([], { read: ["Carette"] });
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        cities: ["Paris"],
        placeLocations: [{ name: "Carette", location: "Place du Trocadéro" }],
      }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        expect(url.searchParams.get("q")).toBe(
          "Carette, Place du Trocadéro, Paris",
        );
        return Response.json({
          results: [
            {
              name: "Carette Trocadéro",
              id: "troc",
              poiCategory: "Bakery",
              coordinate: { latitude: 48.863, longitude: 2.287 },
            },
            {
              name: "Carette",
              id: "vosges",
              poiCategory: "Bakery",
              coordinate: { latitude: 48.855, longitude: 2.365 },
            },
          ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toMatchObject([{ name: "Carette", appleId: "troc" }]);
  });

  it("matches a venue as a point of interest instead of a similarly named street address", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup([], { read: ["Eberly"] });
    await t.run((ctx) => ctx.db.patch(itemId, { cities: ["Austin"] }));
    const filters: (string | null)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        const filter = url.searchParams.get("resultTypeFilter");
        filters.push(filter);
        return Response.json({
          results:
            filter === "Poi"
              ? [
                  {
                    name: "Eberly",
                    id: "eberly-south-lamar",
                    poiCategory: "Restaurant",
                    coordinate: {
                      latitude: 30.2585588,
                      longitude: -97.7589059,
                    },
                  },
                ]
              : [
                  {
                    name: "Eberly Street",
                    coordinate: {
                      latitude: 30.298424351230945,
                      longitude: -97.69657681722597,
                    },
                  },
                ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(filters).toEqual(["Poi,Address", "Poi"]);
    expect(await pins()).toEqual([
      {
        name: "Eberly",
        city: "Austin",
        lat: 30.2585588,
        lng: -97.7589059,
        appleId: "eberly-south-lamar",
        category: "Restaurant",
      },
    ]);
  });

  it("prefers an exact venue over a different business ranked by the mixed search", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup([], { read: ["Eberly"] });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        const poi = url.searchParams.get("resultTypeFilter") === "Poi";
        return Response.json({
          results: [
            {
              name: poi ? "Eberly" : "Eberly Bar",
              id: poi ? "restaurant" : "bar",
              poiCategory: poi ? "Restaurant" : "Bar",
              coordinate: { latitude: 30.2586, longitude: -97.7589 },
            },
          ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toMatchObject([
      { name: "Eberly", appleId: "restaurant" },
    ]);
  });

  it("pins a localized landmark name when Apple returns its translated name", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup([], { read: ["Tour Eiffel"] });
    await t.run((ctx) => ctx.db.patch(itemId, { cities: ["Paris"] }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        if (url.searchParams.get("resultTypeFilter") === "Poi")
          return Response.json({ results: [] });
        return Response.json({
          results: [
            {
              name: "Eiffel Tower",
              id: "eiffel-tower",
              poiCategory: "Landmark",
              coordinate: { latitude: 48.8582637, longitude: 2.2942401 },
            },
          ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toMatchObject([
      { name: "Tour Eiffel", appleId: "eiffel-tower" },
    ]);
  });

  it("keeps a saved city on the city result instead of a similarly named hotel", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup([], { read: ["Positano, Italy"] });
    await t.run((ctx) =>
      ctx.db.patch(itemId, { cities: ["Positano", "Amalfi"] }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        return Response.json({
          results:
            url.searchParams.get("resultTypeFilter") === "Poi"
              ? [
                  {
                    name: "Positano Italy",
                    id: "positano-hotel",
                    poiCategory: "Hotel",
                    coordinate: { latitude: 40.6282105, longitude: 14.4899739 },
                  },
                ]
              : [
                  {
                    name: "84017 Positano SA",
                    structuredAddress: { locality: "Positano" },
                    coordinate: { latitude: 40.6293854, longitude: 14.4822879 },
                  },
                ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toEqual([
      {
        name: "Positano, Italy",
        city: "Positano",
        lat: 40.6293854,
        lng: 14.4822879,
      },
    ]);
  });

  it("accepts an exact locality when the saved place is the source city", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup([], { read: ["Paris"] });
    await t.run((ctx) => ctx.db.patch(itemId, { cities: ["Paris"] }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        expect(url.searchParams.get("resultTypeFilter")).toBe("Address");
        return Response.json({
          results: [
            {
              name: "Paris",
              structuredAddress: { locality: "Paris" },
              coordinate: { latitude: 48.8566, longitude: 2.3522 },
            },
          ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toEqual([
      { name: "Paris", city: "Paris", lat: 48.8566, lng: 2.3522 },
    ]);
  });

  it("keeps the city qualifier in the request and matches the neighborhood label", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup([], { read: ["Alfama, Lisbon"] });
    await t.run((ctx) => ctx.db.patch(itemId, { cities: ["Lisbon", "Porto"] }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        expect(url.searchParams.get("q")).toBe("Alfama, Lisbon");
        if (url.searchParams.get("resultTypeFilter") === "Poi")
          return Response.json({ results: [] });
        return Response.json({
          results: [
            {
              name: "Alfama Hotel",
              poiCategory: "Hotel",
              coordinate: { latitude: 38.7102, longitude: -9.1305 },
            },
            {
              name: "Alfama",
              structuredAddress: { locality: "Lisboa" },
              coordinate: { latitude: 38.7108, longitude: -9.1299 },
            },
          ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toEqual([
      { name: "Alfama, Lisbon", city: "Lisbon", lat: 38.7108, lng: -9.1299 },
    ]);
  });

  it("accepts an expanded street abbreviation for the same house number", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup([], { read: ["123 W Broadway"] });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        expect(url.searchParams.get("resultTypeFilter")).toBe("Address");
        return Response.json({
          results: [
            {
              name: "124 West Broadway",
              structuredAddress: { thoroughfare: "West Broadway" },
              coordinate: { latitude: 40.71, longitude: -74.02 },
            },
            {
              name: "123 West Broadway",
              structuredAddress: { thoroughfare: "West Broadway" },
              coordinate: { latitude: 40.71, longitude: -74.01 },
            },
          ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toMatchObject([
      { name: "123 W Broadway", lat: 40.71, lng: -74.01 },
    ]);
  });

  it("ends a saved-place search on HTTP 401 without trying a fallback", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup([], { read: ["Eberly"] });
    const filters: (string | null)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        filters.push(url.searchParams.get("resultTypeFilter"));
        return new Response(null, { status: 401 });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(filters).toEqual(["Poi,Address"]);
    expect(await pins()).toBeUndefined();
  });
});

describe("placePins", () => {
  it("finds a kept place on an edited save by its branch and leaves the owner's pin alone", async () => {
    const { queries } = await withMaps();
    const { t, itemId, pins } = await setup([], { read: ["Chosen", "Bakery"] });
    const chosen = { name: "Chosen", city: "Lisbon", lat: 7, lng: 8 };
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        placesEdited: true,
        placePins: [chosen],
        placeLocations: [{ name: "Bakery", location: "Bairro Alto" }],
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId, refresh: true });
    expect(queries()).toEqual([
      "Bakery, Bairro Alto, Lisbon",
      "Bakery, Bairro Alto, Lisbon",
    ]);
    const q = "Bakery, Bairro Alto, Lisbon".length;
    expect(await pins()).toEqual([
      chosen,
      { name: "Bakery", city: "Lisbon", lat: q, lng: -q },
    ]);
  });
  it("looks up the source's branch while keeping its display name and public contract", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup(["Carette"], { read: ["Carette"] });
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        cities: ["Paris"],
        placeLocations: [{ name: "Carette", location: "Place du Trocadéro" }],
      }),
    );
    const queries: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
        const q = url.searchParams.get("q") ?? "";
        queries.push(q);
        const trocadero = q.includes("Trocadéro");
        return Response.json({
          results: [
            {
              name: "Carette",
              id: trocadero ? "trocadero" : "vosges",
              coordinate: {
                latitude: 48.862,
                longitude: trocadero ? 2.287 : 2.365,
              },
            },
          ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(queries).toEqual(["Carette, Place du Trocadéro, Paris"]);
    expect(await pins()).toEqual([
      {
        name: "Carette",
        city: "Paris",
        lat: 48.862,
        lng: 2.287,
        appleId: "trocadero",
      },
    ]);
    const item = await t.run((ctx) => ctx.db.get(itemId));
    if (!item) throw new Error("Missing test save");
    const client = t.withIdentity({ subject: item.userId });
    expect(
      await client.query(api.items.getItem, { id: itemId }),
    ).not.toHaveProperty("placeLocations");
  });

  it.each([
    ["after", true],
    ["before", false],
  ])(
    "drops a pin an older lookup found once a reread names another branch (new lookup lands %s it)",
    async (_order, newFirst) => {
      await stubAppleMapsEnv();
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          const url = new URL(input);
          if (url.pathname === "/v1/token")
            return Response.json({
              accessToken: "maps",
              expiresInSeconds: 1800,
            });
          const trocadero = (url.searchParams.get("q") ?? "").includes(
            "Trocadéro",
          );
          return Response.json({
            results: [
              {
                name: "Carette",
                id: trocadero ? "trocadero" : "vosges",
                coordinate: {
                  latitude: 48.862,
                  longitude: trocadero ? 2.287 : 2.365,
                },
              },
            ],
          });
        }),
      );
      const { t, itemId, pins } = await setup([], { read: ["Carette"] });
      await t.run((ctx) => ctx.db.patch(itemId, { cities: ["Paris"] }));
      const old = await t.query(internal.placePins.toLocate, { itemId });
      if (old === null) throw new Error("Expected a lookup");
      expect(old.locations).toEqual([]);
      await t.run((ctx) => ctx.db.patch(itemId, { status: "processing" }));
      expect(
        await t.mutation(internal.items.finalizeItem, {
          itemId,
          reading: {},
          classification: {
            title: "Lisbon eats",
            description: "",
            tags: [],
            cities: ["Paris"],
            places: ["Carette"],
            placeLocations: [
              { name: "Carette", location: "Place du Trocadéro" },
            ],
          },
        }),
      ).toBe("applied");
      const oldStores = () =>
        t.mutation(internal.placePins.storePins, {
          version: old.version,
          itemId,
          found: [
            { name: "Carette", lat: 48.862, lng: 2.365, appleId: "vosges" },
          ],
          cluesSearched: old.locations,
        });
      if (!newFirst) await oldStores();
      await t.action(internal.placePins.locateItem, { itemId });
      if (newFirst) await oldStores();
      expect((await pins())?.map((pin) => pin.appleId)).toEqual(["trocadero"]);
    },
  );

  it("pins the new branch when a reread respells the place and changes its branch", async () => {
    await stubAppleMapsEnv();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
        const neuve = (url.searchParams.get("q") ?? "").includes("Rue Neuve");
        return Response.json({
          results: [
            {
              name: "Cafe Joe",
              id: neuve ? "neuve" : "vieille",
              coordinate: { latitude: 48.86, longitude: neuve ? 2.29 : 2.36 },
            },
          ],
        });
      }),
    );
    const { t, itemId, pins } = await setup([], { read: ["Cafe Joe"] });
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        status: "processing",
        cities: ["Paris"],
        placeLocations: [{ name: "Cafe Joe", location: "Rue Vieille" }],
        placePins: [{ name: "Cafe Joe", lat: 48.86, lng: 2.36, city: "Paris" }],
      }),
    );
    await t.mutation(internal.items.finalizeItem, {
      itemId,
      reading: {},
      classification: {
        title: "Lisbon eats",
        description: "",
        tags: [],
        cities: ["Paris"],
        places: ["Café Joe", "Cafe Joe"],
        placeLocations: [
          { name: "Café Joe", location: "Rue Neuve" },
          { name: "Cafe Joe", location: "Rue Vieille" },
        ],
      },
    });
    expect(await pins()).toEqual([]);
    await t.action(internal.placePins.locateItem, { itemId });
    expect((await pins())?.map((pin) => pin.appleId)).toEqual(["neuve"]);
  });

  it("repairs suffixed places and pins without a new lookup, including legacy Maps intents", async () => {
    const { t, itemId, pins } = await setup(["Guest House, Austin"], {
      read: ["Guest House, Austin", "Guest House", "Eberly, Austin"],
    });
    const existing = [
      {
        name: "Guest House, Austin",
        lat: 30.265,
        lng: -97.749,
        city: "Austin",
      },
      { name: "Guest House", lat: 30.265, lng: -97.749, city: "Austin" },
      { name: "Eberly, Austin", lat: 30.258, lng: -97.759, city: "Austin" },
    ];
    await t.run((ctx) =>
      ctx.db.patch(itemId, { cities: ["Austin"], placePins: existing }),
    );
    await storeCurrentPins(t, { itemId, found: [] });
    expect((await t.run((ctx) => ctx.db.get(itemId)))?.places).toEqual([
      "Guest House",
      "Eberly",
    ]);
    expect(await pins()).toEqual([
      { ...existing[0], name: "Guest House" },
      { ...existing[2], name: "Eberly" },
    ]);
    expect(
      await t.query(internal.placePins.toLocate, { itemId }),
    ).toMatchObject({ names: [] });
    await storeCurrentPins(t, { itemId, found: [] });
    expect(await pins()).toHaveLength(2);
  });

  it("does not use distant pins as a synthetic search centre", async () => {
    const { t, itemId } = await setup(["Paris", "Michigan", "Next"]);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        placePins: [
          { name: "Paris", lat: 48.86, lng: 2.36 },
          { name: "Michigan", lat: 43.79, lng: -85.5 },
        ],
      }),
    );
    expect(
      (await t.query(internal.placePins.toLocate, { itemId }))?.centre,
    ).toBeNull();
  });

  it("does not bias multi-city saves toward the first city", async () => {
    const { t, itemId } = await setup(["Lisbon", "Porto", "Faro"]);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, { cities: ["Lisbon", "Porto", "Faro"] }),
    );
    const todo = await t.query(internal.placePins.toLocate, { itemId });
    expect(todo?.city).toBeUndefined();
    expect(todo?.singleCity).toBe(false);
    expect(todo?.centre).toBeNull();
    expect(todo?.names).toHaveLength(3);
  });
  it("resolves places independently into their source-declared cities", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup(["Cafe, Lisbon", "Tower, Porto"]);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, { cities: ["Lisbon", "Porto"] }),
    );
    const queries: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        const q = url.searchParams.get("q") ?? "";
        queries.push(q);
        const porto = q === "Tower, Porto";
        return Response.json({
          results: [
            {
              structuredAddress: { locality: porto ? "Porto" : "Lisbon" },
              name: porto ? "Tower" : "Cafe",
              coordinate: { latitude: porto ? 41.15 : 38.72, longitude: -9.1 },
            },
          ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(queries).toEqual([
      "Cafe, Lisbon",
      "Tower, Porto",
      "Cafe, Lisbon",
      "Tower, Porto",
    ]);
    expect((await pins())?.map((pin) => pin.city)).toEqual(["Lisbon", "Porto"]);
  });

  it("keeps a suburb on its source city's page and rejects a later distant namesake", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup(["Pier"]);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, { cities: ["Los Angeles"] }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        const q = url.searchParams.get("q") ?? "";
        const pier = q.startsWith("Pier");
        const wrong = q.startsWith("Wrong");
        return Response.json({
          results: [
            {
              structuredAddress: {
                locality: wrong
                  ? "Michigan"
                  : pier
                    ? "Santa Monica"
                    : "Los Angeles",
                thoroughfare: "Street",
              },
              name: q.split(",")[0],
              coordinate: {
                latitude: wrong ? 43.7858 : pier ? 34.01 : 34.05,
                longitude: wrong ? -85.5028 : pier ? -118.49 : -118.25,
              },
            },
          ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    const item = await t.run(async (ctx) => ctx.db.get(itemId));
    expect(item?.cities).toEqual(["Los Angeles"]);
    expect((await pins())?.[0].city).toBe("Los Angeles");
    const owner = t.withIdentity({ subject: `${item?.userId}|session-1` });
    expect(
      (await owner.query(api.items.listCities, {})).map((city) => city.city),
    ).toEqual(["Los Angeles"]);
    expect(
      (await owner.query(api.items.listCityItems, { city: "Los Angeles" }))[0]
        .placePins,
    ).toHaveLength(1);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        intents: ["Pier", "Cafe", "Bakery", "Wrong"].map(maps),
      }),
    );
    expect(
      (await t.query(internal.placePins.toLocate, { itemId }))?.singleCity,
    ).toBe(true);
    await t.action(internal.placePins.locateItem, { itemId });
    expect((await pins())?.map((pin) => pin.name)).toEqual([
      "Pier",
      "Cafe",
      "Bakery",
    ]);
    expect((await t.run(async (ctx) => ctx.db.get(itemId)))?.cities).toEqual([
      "Los Angeles",
    ]);
  });

  it("uses only source-declared cities for multi-city pins", async () => {
    const { t, itemId, pins } = await setup(["Cafe", "Tower", "Other"]);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, { cities: ["Lisbon", "Porto"] }),
    );
    await storeCurrentPins(t, {
      itemId,
      found: [
        { name: "Cafe", city: " lisbon ", lat: 38.72, lng: -9.1 },
        { name: "Tower", city: "PORTO", lat: 41.15, lng: -8.6 },
        { name: "Other", city: "Santa Monica", lat: 34.01, lng: -118.49 },
      ],
    });
    expect((await pins())?.map((pin) => pin.city)).toEqual([
      "Lisbon",
      "Porto",
      undefined,
    ]);
    expect((await t.run(async (ctx) => ctx.db.get(itemId)))?.cities).toEqual([
      "Lisbon",
      "Porto",
    ]);
  });

  it("keeps city context when a comma belongs to the venue name", async () => {
    const { queries } = await withMaps(false, "Cafe, Downtown");
    const { t, itemId } = await setup(["Cafe, Downtown"]);
    const todo = await t.query(internal.placePins.toLocate, { itemId });
    expect(todo?.city).toBe("Lisbon");
    expect(todo?.singleCity).toBe(true);
    await t.action(internal.placePins.locateItem, { itemId });
    expect(queries()).toEqual([
      "Cafe, Downtown, Lisbon",
      "Cafe, Downtown, Lisbon",
    ]);
  });

  it("adds a city that contains a comma to the lookup only once", async () => {
    const { queries } = await withMaps();
    const { t, itemId } = await setup(["Founding Farmers, Washington, D.C."]);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, { cities: ["Washington, D.C"] }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(queries()).toEqual([
      "Founding Farmers, Washington, D.C",
      "Founding Farmers, Washington, D.C",
    ]);
  });

  it("keeps retained and new single-city pins assigned to their source city", async () => {
    const { t, itemId, pins } = await setup(["Cafe", "Tower"]);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        placePins: [{ name: "Cafe", lat: 38.72, lng: -9.1 }],
      }),
    );
    await storeCurrentPins(t, {
      itemId,
      found: [{ name: "Tower", city: "Porto", lat: 41.15, lng: -8.6 }],
    });
    expect((await pins())?.map((pin) => [pin.name, pin.city])).toEqual([
      ["Cafe", "Lisbon"],
      ["Tower", "Lisbon"],
    ]);
    expect((await t.run(async (ctx) => ctx.db.get(itemId)))?.cities).toEqual([
      "Lisbon",
    ]);
  });

  it("refreshes an existing pin instead of keeping its old coordinates", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup(["Micho"], { pins: true });
    await t.action(internal.placePins.locateItem, { itemId, refresh: true });
    expect(await pins()).toEqual([
      { name: "Micho", lat: 13, lng: -13, city: "Lisbon" },
    ]);
  });
  it("resolves an unpinned namesake near the save's established city", async () => {
    await withMaps();
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token")
        return Response.json({ accessToken: "maps" });
      expect(url.searchParams.get("searchLocation")).toBe("48.87,2.36");
      return Response.json({
        results: [
          { coordinate: { latitude: 43.7858, longitude: -85.5028 } },
          { coordinate: { latitude: 48.866, longitude: 2.338 } },
        ],
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { t, itemId, pins } = await setup(["PNY", "Blend", "Micho"]);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        cities: ["Paris"],
        placePins: [
          { name: "PNY", lat: 48.86, lng: 2.36 },
          { name: "Blend", lat: 48.87, lng: 2.32 },
        ],
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect((await pins())?.find((pin) => pin.name === "Micho")).toEqual({
      name: "Micho",
      city: "Paris",
      lat: 48.866,
      lng: 2.338,
    });
  });
  it("pins every place a save names, searched near its city", async () => {
    const { queries } = await withMaps();
    const { t, itemId, pins } = await setup(["Time Out Market", "Pink Street"]);
    await t.action(internal.placePins.locateItem, { itemId });
    expect((await pins())?.map((p) => p.name)).toEqual([
      "Time Out Market",
      "Pink Street",
    ]);
    expect(queries()).toContain("Time Out Market, Lisbon");
  });

  it("stores Apple's place id and category on a looked-up pin and adds them to an existing pin on refresh", async () => {
    await withMaps(true);
    const { t, itemId, pins } = await setup(["Micho"]);
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toEqual([
      {
        name: "Micho",
        lat: 13,
        lng: -13,
        city: "Lisbon",
        appleId: "ID13",
        category: "Cafe",
      },
    ]);

    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        placePins: [{ name: "Micho", lat: 5, lng: -5, city: "Lisbon" }],
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId, refresh: true });
    expect((await pins())?.[0]).toMatchObject({
      appleId: "ID13",
      category: "Cafe",
    });
  });

  it("keeps a stored category when a refresh finds the same pin without one", async () => {
    const { t, itemId, pins } = await setup([]);
    const pin = { name: "Cafe", lat: 38.7, lng: -9.1, city: "Lisbon" };
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        places: ["Cafe"],
        placePins: [{ ...pin, category: "Cafe" }],
      }),
    );
    await storeCurrentPins(t, { itemId, found: [pin] });
    expect(await pins()).toEqual([{ ...pin, category: "Cafe" }]);
  });

  it("keeps a stored id when a refresh finds the same pin without one, but not when the pin moves", async () => {
    const { t, itemId, pins } = await setup([]);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        places: ["Cafe", "Bar"],
        placePins: [
          { name: "Cafe", lat: 38.7, lng: -9.1, city: "Lisbon", appleId: "C1" },
          {
            name: "Bar",
            lat: 38.71,
            lng: -9.14,
            city: "Lisbon",
            appleId: "B1",
          },
        ],
      }),
    );
    await storeCurrentPins(t, {
      itemId,
      found: [
        { name: "Cafe", lat: 38.7, lng: -9.1, city: "Lisbon" },
        { name: "Bar", lat: 38.72, lng: -9.13, city: "Lisbon" },
      ],
    });
    expect(await pins()).toEqual([
      { name: "Cafe", lat: 38.7, lng: -9.1, city: "Lisbon", appleId: "C1" },
      { name: "Bar", lat: 38.72, lng: -9.13, city: "Lisbon" },
    ]);
  });

  it("keeps an id through the source-city rewrite of a multi-city pin", async () => {
    const { t, itemId, pins } = await setup([]);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        cities: ["Lisbon", "Porto"],
        places: ["Cafe"],
      }),
    );
    await storeCurrentPins(t, {
      itemId,
      found: [
        { name: "Cafe", city: "Porto", lat: 41.15, lng: -8.6, appleId: "X1" },
      ],
    });
    expect(await pins()).toEqual([
      { name: "Cafe", city: "Porto", lat: 41.15, lng: -8.6, appleId: "X1" },
    ]);
  });

  it("pins the places read off the save, with its Maps links after", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup(["Pink Street"], {
      read: ["Manteigaria", "pink street"],
    });
    await t.action(internal.placePins.locateItem, { itemId });
    expect((await pins())?.map((p) => p.name)).toEqual([
      "Manteigaria",
      "pink street",
    ]);
  });

  it("clears a pin once the save no longer names its place, without a Maps key", async () => {
    const { t, itemId, pins } = await setup(["Time Out Market"], {
      pins: true,
    });
    await t.run(async (ctx) => ctx.db.patch(itemId, { intents: [] }));
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toEqual([]);
  });

  it("drops a removed place's pin even when another place cannot be looked up", async () => {
    const { t, itemId, pins } = await setup(
      ["Time Out Market", "Pink Street"],
      {
        pins: true,
      },
    );
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        intents: [maps("Pink Street")],
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toEqual([]);
  });

  it("does not look up a name that is already pinned", async () => {
    const { queries } = await withMaps();
    const { t, itemId, pins } = await setup(
      ["Time Out Market", "Pink Street"],
      {
        pins: true,
      },
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(queries()).toEqual(["Pink Street, Lisbon", "Pink Street, Lisbon"]);
    expect(await pins()).toHaveLength(2);
  });

  it("pins nothing when the owner declined AI", async () => {
    const { queries } = await withMaps();
    const { t, itemId, pins } = await setup(["Pink Street"], {
      declined: true,
    });
    await t.action(internal.placePins.locateItem, { itemId });
    expect(queries()).toEqual([]);
    expect(await pins()).toBeUndefined();
  });

  it("writes nothing without an Apple Maps key", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { t, itemId, pins } = await setup(["Pink Street"]);
    await t.action(internal.placePins.locateItem, { itemId });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await pins()).toBeUndefined();
  });

  it("drops a pin whose place was removed before the write landed", async () => {
    const { t, itemId, pins } = await setup(["Time Out Market", "Pink Street"]);
    await t.run(async (ctx) => {
      await ctx.db.patch(itemId, { intents: [maps("Pink Street")] });
    });
    await storeCurrentPins(t, {
      itemId,
      found: [
        { name: "Time Out Market", lat: 1, lng: 1 },
        { name: "Pink Street", lat: 2, lng: 2 },
      ],
    });
    expect(await pins()).toEqual([
      { name: "Pink Street", lat: 2, lng: 2, city: "Lisbon" },
    ]);
  });

  it("rejects a distant namesake during incremental lookup before creating another city", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup([
      "PNY",
      "Blend",
      "Bomaye",
      "Micho",
    ]);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        cities: ["Paris"],
        placePins: [{ name: "PNY", lat: 48.8638, lng: 2.3627, city: "Paris" }],
      }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        const wrong = (url.searchParams.get("q") ?? "").startsWith("Micho");
        return Response.json({
          results: [
            {
              structuredAddress: {
                locality: wrong ? "Michigan" : "Paris",
                thoroughfare: "Street",
              },
              name: (url.searchParams.get("q") ?? "").split(",")[0],
              coordinate: {
                latitude: wrong ? 43.7858 : 48.8685,
                longitude: wrong ? -85.5028 : 2.3256,
              },
            },
          ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect((await pins())?.map((pin) => pin.name)).toEqual([
      "PNY",
      "Blend",
      "Bomaye",
    ]);
    expect((await t.run(async (ctx) => ctx.db.get(itemId)))?.cities).toEqual([
      "Paris",
    ]);
  });

  it("drops a pin far from the save's other places, a same-named place elsewhere", async () => {
    const names = ["PNY", "Blend", "Bomaye", "Micho"];
    const { t, itemId, pins } = await setup(names);
    await storeCurrentPins(t, {
      itemId,
      found: [
        { city: "Paris", name: "PNY", lat: 48.8638, lng: 2.3627 },
        { city: "Paris", name: "Blend", lat: 48.8685, lng: 2.3256 },
        { city: "Paris", name: "Bomaye", lat: 48.8748, lng: 2.3539 },
        { city: "Michigan", name: "Micho", lat: 43.7858, lng: -85.5028 },
      ],
    });
    expect((await pins())?.map((p) => p.name)).toEqual([
      "PNY",
      "Blend",
      "Bomaye",
    ]);
  });

  it("keeps far-apart pins on a save that names several cities", async () => {
    const { t, itemId, pins } = await setup([
      "Time Out",
      "Local Cafe",
      "Local Bakery",
      "Majestic",
    ]);
    await t.run(async (ctx) => {
      await ctx.db.patch(itemId, { cities: ["Lisbon", "Porto"] });
    });
    await storeCurrentPins(t, {
      itemId,
      found: [
        { name: "Time Out", lat: 38.707, lng: -9.1457 },
        { name: "Majestic", lat: 41.1468, lng: -8.6066 },
        { name: "Local Cafe", city: "Lisbon", lat: 38.71, lng: -9.14 },
        { name: "Local Bakery", city: "Lisbon", lat: 38.72, lng: -9.14 },
      ],
    });
    expect(await pins()).toHaveLength(4);
  });

  it("keeps every pin when no majority agrees where the save is", async () => {
    const { t, itemId, pins } = await setup(["P1", "P2", "R1", "R2"]);
    await storeCurrentPins(t, {
      itemId,
      found: [
        { name: "P1", lat: 48.86, lng: 2.35 },
        { name: "P2", lat: 48.87, lng: 2.33 },
        { name: "R1", lat: 41.9, lng: 12.5 },
        { name: "R2", lat: 41.89, lng: 12.48 },
      ],
    });
    expect(await pins()).toHaveLength(4);
  });

  it("keeps two far-apart pins, with nothing to say which is wrong", async () => {
    const { t, itemId, pins } = await setup(["Here", "There"]);
    await storeCurrentPins(t, {
      itemId,
      found: [
        { name: "Here", lat: 48.86, lng: 2.36 },
        { name: "There", lat: 43.79, lng: -85.5 },
      ],
    });
    expect(await pins()).toHaveLength(2);
  });

  it("keeps at most thirty pins", async () => {
    const names = Array.from({ length: 32 }, (_, i) => `Place ${i}`);
    const { t, itemId, pins } = await setup(names);
    await storeCurrentPins(t, {
      itemId,
      found: names.map((name) => ({ name, lat: 1, lng: 1 })),
    });
    expect(await pins()).toHaveLength(30);
  });

  it("looks past the last free slot, so a dropped stray does not block the next place", async () => {
    const { queries } = await withMaps();
    const names = ["A1", "B2", "C3", "D4", "E5", "F6", "G7"];
    const { t, itemId } = await setup(names);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        placePins: names.slice(0, 4).map((name) => ({ name, lat: 1, lng: 1 })),
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect([...new Set(queries())]).toEqual([
      "E5, Lisbon",
      "F6, Lisbon",
      "G7, Lisbon",
    ]);
  });

  it("does not look up places once thirty are already pinned", async () => {
    const { queries } = await withMaps();
    const names = Array.from({ length: 32 }, (_, i) => `Place ${i}`);
    const { t, itemId } = await setup(names);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        placePins: names.slice(0, 30).map((name) => ({ name, lat: 1, lng: 1 })),
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(queries()).toEqual([]);
  });

  it("reads places from a space's steered intents too", async () => {
    const { queries } = await withMaps();
    const { t, itemId, pins } = await setup([]);
    await t.run(async (ctx) => {
      const item = (await ctx.db.get(itemId))!;
      const spaceId = await ctx.db.insert("spaces", {
        userId: item.userId,
        name: "Trip",
        dynamic: false,
      });
      await ctx.db.insert("spaceItems", {
        userId: item.userId,
        spaceId,
        itemId,
        status: "saved",
        intents: [maps("Pink Street")],
      });
    });
    await t.action(internal.placePins.locateItem, { itemId });
    expect(queries()).toEqual(["Pink Street, Lisbon", "Pink Street, Lisbon"]);
    expect(await pins()).toHaveLength(1);
  });

  it("adds a restored save's missing pin and keeps a pin it no longer names", async () => {
    const { queries } = await withMaps();
    const { t, itemId, pins } = await setup([], { read: ["Luna Tacos"] });
    const stray = { name: "Time Out Market", lat: 17, lng: -17 };
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        status: "processing",
        enrichment: "partial",
        processingRunId: "run-1",
        placePins: [stray],
      }),
    );
    vi.useFakeTimers();
    try {
      await t.mutation(internal.items.failItem, {
        itemId,
        reason: "error",
        runId: "run-1",
      });
      await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    } finally {
      vi.useRealTimers();
    }
    expect(queries()).toEqual(["Luna Tacos, Lisbon", "Luna Tacos, Lisbon"]);
    expect((await pins())?.map((pin) => pin.name)).toEqual([
      "Time Out Market",
      "Luna Tacos",
    ]);
  });

  it("makes no Apple call for a restored save with nothing to look up", async () => {
    const { queries } = await withMaps();
    const { t, itemId, pins } = await setup([]);
    const stray = { name: "Time Out Market", lat: 17, lng: -17 };
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        status: "processing",
        enrichment: "partial",
        processingRunId: "run-1",
        placePins: [stray],
      }),
    );
    vi.useFakeTimers();
    try {
      await t.mutation(internal.items.failItem, {
        itemId,
        reason: "not_found",
        runId: "run-1",
      });
      await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    } finally {
      vi.useRealTimers();
    }
    expect(queries()).toEqual([]);
    expect(await pins()).toEqual([stray]);
  });

  it("backfill queues only ready saves that name a place and have no pins", async () => {
    await withMaps();
    const { t, itemId } = await setup(["Pink Street"]);
    const other: Id<"items"> = await t.run(async (ctx) => {
      const item = (await ctx.db.get(itemId))!;
      return await ctx.db.insert("items", {
        userId: item.userId,
        type: "note",
        status: "ready",
        tags: [],
        searchText: "",
      });
    });
    await runBackfillAndJobs(t);
    const rows = await t.run(async (ctx) => [
      (await ctx.db.get(itemId))?.placePins ?? null,
      (await ctx.db.get(other))?.placePins ?? null,
    ]);
    expect(rows[0]).toHaveLength(1);
    expect(rows[1]).toBeNull();
  });

  it("backfill refreshes a located pin that has no category yet", async () => {
    await withMaps(true);
    const { t, itemId, pins } = await setup(["Micho"]);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        placePins: [{ name: "Micho", lat: 13.0001, lng: -13, city: "Lisbon" }],
      }),
    );
    await runBackfillAndJobs(t);
    expect(await pins()).toMatchObject([
      { lat: 13.0001, lng: -13, category: "Cafe" },
    ]);
  });

  it("backfill leaves a located pin alone when a new match is elsewhere", async () => {
    await withMaps(true);
    const { t, itemId, pins } = await setup(["Micho"]);
    const stored = { name: "Micho", lat: 12, lng: -12, city: "Lisbon" };
    await t.run((ctx) => ctx.db.patch(itemId, { placePins: [stored] }));
    await runBackfillAndJobs(t);
    expect(await pins()).toEqual([stored]);
  });

  it("keeps the existing pin when new backfill results form a distant cluster", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup(["Existing", "Cafe", "Bakery"]);
    const stored = { name: "Existing", lat: 38.72, lng: -9.14, city: "Lisbon" };
    await t.run((ctx) => ctx.db.patch(itemId, { placePins: [stored] }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        const [name] = (url.searchParams.get("q") ?? "").split(",");
        const results =
          name === "Existing"
            ? []
            : [
                {
                  name,
                  coordinate: { latitude: 44.22, longitude: -71.9 },
                },
              ];
        return Response.json({ results });
      }),
    );
    await runBackfillAndJobs(t);
    expect(await pins()).toEqual([stored]);
  });

  function appleAnswers(status: number) {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) =>
        new URL(input).pathname === "/v1/token"
          ? Response.json({ accessToken: "maps", expiresInSeconds: 1800 })
          : status === 200
            ? Response.json({ results: [] })
            : new Response("", { status }),
      ),
    );
  }

  it("stores the matched street without scheduling a retry when only the POI fallback fails", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup([], { read: ["Pink Street"] });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        if (url.searchParams.get("resultTypeFilter") === "Poi")
          return new Response("", { status: 503 });
        return Response.json({
          results: [
            {
              name: "Pink Street",
              structuredAddress: { thoroughfare: "Pink Street" },
              coordinate: { latitude: 38.7073, longitude: -9.1439 },
            },
          ],
        });
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toEqual([
      { name: "Pink Street", city: "Lisbon", lat: 38.7073, lng: -9.1439 },
    ]);
    expect(await lookupJobs(t)).toEqual([]);
  });

  it("retries a lookup Apple could not answer, keeping the owner's pins", async () => {
    await withMaps();
    const { t, itemId, pins } = await setup(
      ["Pink Street", "Time Out Market"],
      {
        pins: true,
      },
    );
    appleAnswers(429);
    vi.useFakeTimers();
    try {
      await t.action(internal.placePins.locateItem, { itemId, keepPins: true });
      expect(await pins()).toEqual([{ name: "Pink Street", lat: 1, lng: 2 }]);
      expect(await lookupJobs(t)).toEqual([
        { itemId, keepPins: true, attempt: 2 },
      ]);
      await withMaps();
      await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    } finally {
      vi.useRealTimers();
    }
    const q = "Time Out Market, Lisbon".length;
    expect(await pins()).toEqual([
      { name: "Pink Street", lat: 1, lng: 2 },
      { name: "Time Out Market", city: "Lisbon", lat: q, lng: -q },
    ]);
  });

  it("retries a refresh Apple could not answer as a refresh", async () => {
    await withMaps(true);
    const { t, itemId, pins } = await setup(["Micho"]);
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        placePins: [{ name: "Micho", lat: 13, lng: -13, city: "Lisbon" }],
      }),
    );
    appleAnswers(503);
    vi.useFakeTimers();
    try {
      await t.action(internal.placePins.locateItem, { itemId, refresh: true });
      expect(await lookupJobs(t)).toEqual([
        { itemId, refresh: true, attempt: 2 },
      ]);
      await withMaps(true);
      await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    } finally {
      vi.useRealTimers();
    }
    expect((await pins())?.[0].category).toBe("Cafe");
  });

  it("stops retrying after the last attempt and never retries a place Apple does not know", async () => {
    await withMaps();
    const { t, itemId } = await setup(["Pink Street"]);
    appleAnswers(503);
    await t.action(internal.placePins.locateItem, { itemId, attempt: 3 });
    appleAnswers(200);
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await lookupJobs(t)).toEqual([]);
  });

  it("backfill queues a save with a place still unpinned, not one fully pinned", async () => {
    await withMaps(true);
    const { t, itemId } = await setup(["Pink Street", "Time Out Market"]);
    const pinned = (name: string) => ({
      name,
      lat: 1,
      lng: 2,
      city: "Lisbon",
      category: "Cafe",
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(itemId, { placePins: [pinned("Pink Street")] });
      const item = (await ctx.db.get(itemId))!;
      await ctx.db.insert("items", {
        userId: item.userId,
        type: "link",
        status: "ready",
        tags: [],
        searchText: "",
        cities: ["Lisbon"],
        intents: item.intents,
        placePins: [pinned("Pink Street"), pinned("Time Out Market")],
      });
    });
    await t.mutation(internal.placePins.backfillPage, { cursor: null });
    expect(await lookupJobs(t)).toEqual([{ itemId }]);
  });
});

describe("pin cuisines", () => {
  it("copies the save's cuisine onto each pin it names, the first entry winning", async () => {
    const { t, itemId, pins } = await setup([]);
    const lucys = { name: "Lucy's", lat: 38.7, lng: -9.1, city: "Lisbon" };
    const bar = { name: "Bar", lat: 38.71, lng: -9.14, city: "Lisbon" };
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        places: ["Lucy's", "Bar"],
        placeCuisines: [
          { name: "lucy's", cuisine: "burger" },
          { name: "Lucy's", cuisine: "pizza" },
        ],
        placePins: [{ ...bar, cuisine: "wine" }],
      }),
    );
    await storeCurrentPins(t, {
      itemId,
      found: [lucys, bar],
    });
    expect(await pins()).toEqual([bar, { ...lucys, cuisine: "burger" }]);
  });

  it("sets the save's cuisines on kept pins too, with nothing new to add", async () => {
    const { t, itemId, pins } = await setup([]);
    const lucys = { name: "Lucy's", lat: 38.7, lng: -9.1, city: "Lisbon" };
    const bar = { name: "Bar", lat: 38.71, lng: -9.14, city: "Lisbon" };
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        places: ["Lucy's", "Bar"],
        placeCuisines: [{ name: "Lucy's", cuisine: "burger" }],
        placePins: [lucys, { ...bar, cuisine: "wine" }],
      }),
    );
    await storeCurrentPins(t, {
      itemId,
      found: [],
      keepPins: true,
    });
    expect(await pins()).toEqual([{ ...lucys, cuisine: "burger" }, bar]);
  });

  it("sets the save's cuisines on kept and added pins alike", async () => {
    const { t, itemId, pins } = await setup([]);
    const lucys = { name: "Lucy's", lat: 38.7, lng: -9.1, city: "Lisbon" };
    const bar = { name: "Bar", lat: 38.71, lng: -9.14, city: "Lisbon" };
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        places: ["Lucy's", "Bar"],
        placeCuisines: [
          { name: "Lucy's", cuisine: "burger" },
          { name: "Bar", cuisine: "wine" },
        ],
        placePins: [lucys],
      }),
    );
    await storeCurrentPins(t, {
      itemId,
      found: [{ ...bar, lat: 38.72 }],
      keepPins: true,
    });
    expect(await pins()).toEqual([
      { ...lucys, cuisine: "burger" },
      { ...bar, lat: 38.72, cuisine: "wine" },
    ]);
  });

  it("backfill sets the save's cuisines on located pins without an Apple call", async () => {
    const { queries } = await withMaps(true);
    const { t, itemId, pins } = await setup([]);
    const micho = {
      name: "Micho",
      lat: 13,
      lng: -13,
      city: "Lisbon",
      appleId: "I1",
      category: "Restaurant",
    };
    const bar = { ...micho, name: "Bar", appleId: "I2" };
    await t.run(async (ctx) =>
      ctx.db.patch(itemId, {
        places: ["Micho", "Bar"],
        placeCuisines: [{ name: "Micho", cuisine: "tacos" }],
        placePins: [micho, { ...bar, cuisine: "wine" }],
      }),
    );
    await runBackfillAndJobs(t);
    expect(queries()).toEqual([]);
    expect(await pins()).toEqual([{ ...micho, cuisine: "tacos" }, bar]);
  });
});

describe("confirmed places", () => {
  const confirmedOf = async (
    t: ReturnType<typeof newConvexTest>,
    itemId: Id<"items">,
  ) => (await t.run((ctx) => ctx.db.get(itemId)))?.confirmedPlaces;

  it("keeps the id and category that one Apple reply gave for the name", async () => {
    await answering([answer("Ramiro", "I1", "Lisbon")]);
    const { t, itemId, pins } = await setup(["Ramiro"]);
    await t.action(internal.placePins.locateItem, { itemId });
    const [{ appleId, category, ...pin }] = (await pins())!;
    expect(pin).toEqual({
      name: "Ramiro",
      city: "Lisbon",
      lat: 38.7,
      lng: -9.1,
    });
    expect(await confirmedOf(t, itemId)).toEqual([
      {
        pin,
        venue: {
          appleId,
          category,
          lat: 38.7,
          lng: -9.1,
          city: "Lisbon",
          regions: ["Portugal"],
          streets: ["Mill Lane"],
        },
      },
    ]);
    expect([appleId, category]).toEqual(["I1", "Cafe"]);
  });

  const answer = (
    name: string,
    id: string | undefined,
    locality?: string,
    fields = {},
    address = {},
  ) => ({
    name,
    country: "Portugal",
    ...(id === undefined ? {} : { id, poiCategory: "Cafe" }),
    structuredAddress: {
      ...(locality === undefined ? {} : { locality }),
      thoroughfare: "Mill Lane",
      ...address,
    },
    coordinate: { latitude: 38.7, longitude: -9.1 },
    ...fields,
  });
  const cottage = answer("Rose Cottage", "I1", "Lisbon");
  type Answers = object[];

  async function answering(mixed: Answers, poi: Answers = mixed) {
    await withMaps();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        const isPoi = url.searchParams.get("resultTypeFilter") === "Poi";
        return Response.json({ results: isPoi ? poi : mixed });
      }),
    );
  }

  it.each<[string, Answers, Answers?]>([
    [
      "a ranked venue with another name",
      [answer("The Bakery Next Door", "I1", "Lisbon")],
    ],
    [
      "a venue when a street address has the name too",
      [answer("Rose Cottage", undefined, "Lisbon"), cottage],
    ],
    [
      "a venue that only a second search finds, after such an address",
      [answer("Rose Cottage", undefined, "Lisbon")],
      [cottage],
    ],
    [
      "one of two venues with the name",
      [cottage, answer("Rose Cottage", "I2", "Lisbon")],
    ],
    ["a venue in another city", [answer("Rose Cottage", "I1", "Porto")]],
    ["a venue with no city", [answer("Rose Cottage", "I1")]],
    [
      "a venue in another city whose district has the city's name",
      [answer("Rose Cottage", "I1", "Porto", {}, { subLocality: "Lisbon" })],
    ],
    [
      "one id with two categories",
      [cottage, { ...cottage, poiCategory: "School" }],
    ],
    ["one id twice", [cottage, cottage]],
    ["one id under two names", [cottage, answer("Rose House", "I1", "Lisbon")]],
    [
      "a venue whose twin has an invalid point",
      [cottage, { ...cottage, coordinate: { latitude: 95, longitude: -9.1 } }],
    ],
    [
      "a venue whose twin has no category",
      [cottage, { ...cottage, poiCategory: undefined }],
    ],
    [
      "a venue whose twin has another id and an invalid point",
      [cottage, { ...cottage, id: "I2", coordinate: null }],
    ],
    ["a venue beside a result that has no name", [cottage, { id: "I2" }]],
    ["a venue beside a result that cannot be read", [cottage, null as never]],
    ["a venue with a blank city", [answer("Rose Cottage", "I1", " ")]],
    [
      "a venue that an earlier search gave another category",
      [
        answer("Rose House", "I1", "Lisbon", {
          poiCategory: "School",
        }),
      ],
      [cottage],
    ],
  ])("pins %s, but does not confirm it", async (_name, mixed, poi) => {
    await answering(mixed, poi);
    const { t, itemId, pins } = await setup(["Rose Cottage"]);
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toMatchObject([
      { name: "Rose Cottage", appleId: "I1", category: "Cafe" },
    ]);
    expect(await confirmedOf(t, itemId)).toBeUndefined();
  });

  it.each([
    ["Mill Lane, Porto", undefined],
    ["Mill Lane Porto", undefined],
    ["Elm Street, Lisbon", undefined],
    ["12 Mill Lane, Lisbon", undefined],
    ["Near the station", undefined],
    ["Mill Ln, Lisbon", "I1"],
    ["7 Mill Lane, Lisbon, Portugal", "I1"],
    ["Alfama", "I1"],
  ])("with the clue %j, confirms %s", async (location, appleId) => {
    await answering([
      answer(
        "Rose Cottage",
        "I1",
        "Lisbon",
        {},
        { subLocality: "Alfama", fullThoroughfare: "7 Mill Lane" },
      ),
    ]);
    const { t, itemId, pins } = await setup([], { read: ["Rose Cottage"] });
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        cities: ["Lisbon", "Porto"],
        placeLocations: [{ name: "Rose Cottage", location }],
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toMatchObject([{ appleId: "I1" }]);
    expect((await confirmedOf(t, itemId))?.[0]?.venue.appleId).toBe(appleId);
  });

  it.each([
    ["Hotel", 1],
    ["Store", 1],
    ["School", 0],
  ])("a live save of a %s ends with %i shared records", async (type, count) => {
    for (const control of [
      "SAVE_PLACE_LINKS_ENABLED",
      "SAVE_PLACE_VENUES_ENABLED",
    ])
      vi.stubEnv(control, "true");
    await answering([
      answer("Rose Cottage", "I1", "Lisbon", { poiCategory: type }),
    ]);
    const { t, itemId } = await setup([], { read: ["Rose Cottage"] });
    await t.action(internal.placePins.locateItem, { itemId });
    await t.mutation(internal.savePlaceLinks.reconcile, { itemId });
    expect(
      await t.run((ctx) => ctx.db.query("restrictedVenues").collect()),
    ).toHaveLength(count);
  });

  it("does not confirm a venue whose district is another city of the save", async () => {
    await answering([
      answer("Rose Cottage", "I1", "Lisbon", {}, { subLocality: "Porto" }),
    ]);
    const { t, itemId } = await setup([], { read: ["Rose Cottage"] });
    await t.run((ctx) => ctx.db.patch(itemId, { cities: ["Lisbon", "Porto"] }));
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await confirmedOf(t, itemId)).toBeUndefined();
  });

  it.each([
    "Rose Cottage, 12 Elm Street",
    "Rose Cottage, Elm Street",
    "Elm Street - Rose Cottage",
    "Rose Cottage (Rua das Flores)",
    "14-B Rose Lodge",
    "Rose Lodge 14-B",
    "Elm Street",
    "Rose Lodge",
  ])("reads the whole label %j before it confirms", async (label) => {
    const name = label.split(",")[0];
    await answering([answer(label, "I1", "Lisbon")]);
    const { t, itemId } = await setup([label], { read: [label] });
    await t.action(internal.placePins.locateItem, { itemId });
    const evidence = await confirmedOf(t, itemId);
    expect((evidence ?? []).map(({ pin }) => pin.name)).toEqual(
      label === "Rose Lodge" ? [name] : [],
    );
  });

  it.each([
    ["the search is refused", () => new Response(null, { status: 404 })],
    ["the reply is not readable", () => new Response("<html>")],
    ["the reply has another shape", () => Response.json({ places: [] })],
  ])("confirms nothing when %s once", async (_name, broken) => {
    await withMaps();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        return url.searchParams.get("resultTypeFilter") === "Poi"
          ? Response.json({ results: [cottage] })
          : broken();
      }),
    );
    const { t, itemId } = await setup(["Rose Cottage"]);
    await t.action(internal.placePins.locateItem, { itemId });
    expect((await confirmedOf(t, itemId)) ?? []).toEqual([]);
  });

  it("does not confirm a name that a second search near the others settled", async () => {
    const others = ["Belcanto", "Ramiro", "Manteigaria"];
    await withMaps();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token")
          return Response.json({ accessToken: "maps" });
        const name = url.searchParams.get("q")!.split(",")[0];
        const found = answer(name, `I-${name}`, "Lisbon");
        const isFar =
          name === "Rose Cottage" && !url.searchParams.has("searchLocation");
        const coordinate = { latitude: 41.1, longitude: -8.6 };
        return Response.json({
          results: [isFar ? { ...found, coordinate } : found],
        });
      }),
    );
    const { t, itemId, pins } = await setup([], {
      read: [...others, "Rose Cottage"],
    });
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toHaveLength(4);
    const confirmed = await confirmedOf(t, itemId);
    expect(confirmed?.map(({ pin }) => pin.name)).toEqual(others);
  });

  const proof = (
    pin: Parameters<typeof appleVenue>[0] & {
      name: string;
      appleId: string;
    },
  ) => ({
    pin: { name: pin.name, lat: pin.lat, lng: pin.lng, city: "Lisbon" },
    venue: appleVenue(pin, pin.appleId),
  });
  const naming = ({ pin: { name }, venue }: ReturnType<typeof proof>) => ({
    name,
    venue,
  });

  const found = { name: "Ramiro", lat: 38.7, lng: -9.1, appleId: "I1" };
  const cafe = { ...found, category: "Cafe" };

  it("drops the evidence of a branch that another branch replaced", async () => {
    const { t, itemId, pins } = await setup(["Ramiro"]);
    const old = { ...cafe };
    const next = { ...old, lat: 38.74, appleId: "I2" };
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        placePins: [old],
        confirmedPlaces: [proof(old)],
      }),
    );
    await storeCurrentPins(t, {
      itemId,
      found: [next],
      confirmed: [naming(proof(next))],
    });
    expect((await pins())?.map(({ appleId }) => appleId)).toEqual(["I2"]);
    expect(await confirmedOf(t, itemId)).toEqual([proof(next)]);
  });

  it("keeps only the owner's branch and its evidence when Apple names another", async () => {
    const { t, itemId, pins } = await setup(["Ramiro"]);
    const own = { ...cafe, city: "Lisbon" };
    const other = { ...own, lat: 38.74, appleId: "I2" };
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        placesEdited: true,
        placePins: [own],
        confirmedPlaces: [proof(own)],
      }),
    );
    await storeCurrentPins(t, {
      itemId,
      found: [other],
      confirmed: [naming(proof(other))],
    });
    expect((await pins())?.map(({ appleId }) => appleId)).toEqual(["I1"]);
    expect(await confirmedOf(t, itemId)).toEqual([proof(own)]);
  });

  it("drops the evidence of only the branch that Apple answered for", async () => {
    const { t, itemId } = await setup(["Ramiro"]);
    const here = { ...found, city: "Lisbon" };
    const there = { ...here, lat: 38.74, appleId: "I2", category: "Cafe" };
    const both = [{ ...here, category: "Cafe" }, there];
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        placePins: both,
        confirmedPlaces: both.map(proof),
      }),
    );
    await storeCurrentPins(t, {
      itemId,
      found: [here],
      preserveCoordinates: true,
    });
    expect(await confirmedOf(t, itemId)).toEqual([proof(there)]);
  });

  it("forgets a category that a later reply no longer gives", async () => {
    const { t, itemId, pins } = await setup(["Ramiro"]);
    await storeCurrentPins(t, {
      itemId,
      found: [cafe],
      confirmed: [naming(proof(cafe))],
    });
    expect(await confirmedOf(t, itemId)).toEqual([proof(cafe)]);
    await storeCurrentPins(t, { itemId, found: [found] });
    expect(await pins()).toMatchObject([{ appleId: "I1", category: "Cafe" }]);
    expect(await confirmedOf(t, itemId)).toEqual([]);
  });

  it.each([
    ["of a save", {}],
    ["that the person edited", { placesEdited: true }],
  ])(
    "confirms an unchanged pin %s and queues its links once",
    async (_name, fields) => {
      vi.stubEnv("SAVE_PLACE_LINKS_ENABLED", "true");
      const { t, itemId, pins } = await setup([], { read: ["Ramiro"] });
      await storeCurrentPins(t, { itemId, found: [cafe] });
      await t.run((ctx) => ctx.db.patch(itemId, fields));
      const before = await pins();
      const jobs = () =>
        t.run(async (ctx) =>
          (await ctx.db.system.query("_scheduled_functions").collect()).filter(
            ({ name }) => name === "savePlaceLinks:reconcile",
          ),
        );
      expect(await jobs()).toHaveLength(1);
      for (let i = 0; i < 2; i++)
        await storeCurrentPins(t, {
          itemId,
          found: [cafe],
          confirmed: [naming(proof(cafe))],
        });
      expect(await pins()).toEqual(before);
      expect(await confirmedOf(t, itemId)).toEqual([proof(cafe)]);
      expect(await jobs()).toHaveLength(2);
    },
  );

  it.each<[string, Partial<typeof cafe>, number]>([
    ["accepts an answer for the corrected pin", {}, 1],
    ["ignores an answer from before the pin moved", { lat: 38.701 }, 0],
    ["ignores one from before the ID was removed", { appleId: undefined }, 0],
    [
      "ignores one from before the category was removed",
      { category: undefined },
      0,
    ],
  ])("%s", async (_name, change, count) => {
    const { t, itemId } = await setup(["Ramiro"]);
    await storeCurrentPins(t, { itemId, found: [cafe] });
    const lookup = (await t.query(internal.placePins.toLocate, { itemId }))!;
    const { city } = (await t.run((ctx) => ctx.db.get(itemId)))!.placePins![0];
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        placesEdited: true,
        placePins: [{ ...cafe, city, ...change }],
      }),
    );
    await t.mutation(internal.placePins.storePins, {
      itemId,
      version: lookup.version,
      pinsVersion: lookup.pinsVersion,
      found: [cafe],
      confirmed: [naming(proof(cafe))],
      preserveCoordinates: true,
    });
    expect((await confirmedOf(t, itemId)) ?? []).toHaveLength(count);
  });

  it("keeps the evidence of a place when an answer from before a correction is ignored", async () => {
    const { t, itemId } = await setup(["Ramiro", "Belcanto"]);
    const other = { ...cafe, name: "Belcanto", appleId: "I2" };
    await storeCurrentPins(t, {
      itemId,
      found: [cafe, other],
      confirmed: [naming(proof(cafe))],
    });
    const lookup = (await t.query(internal.placePins.toLocate, { itemId }))!;
    await t.run(async (ctx) => {
      const { placePins = [] } = (await ctx.db.get(itemId))!;
      await ctx.db.patch(itemId, {
        placesEdited: true,
        places: ["Ramiro"],
        placePins: placePins.slice(0, 1),
      });
    });
    await t.mutation(internal.placePins.storePins, {
      itemId,
      version: lookup.version,
      pinsVersion: lookup.pinsVersion,
      found: [cafe, other],
      confirmed: [],
      preserveCoordinates: true,
    });
    expect(await confirmedOf(t, itemId)).toEqual([proof(cafe)]);
  });

  it("confirms two venues when one name starts with the other", async () => {
    const { t, itemId } = await setup(["Ramiro", "Ramiro Garden"]);
    const garden = { ...cafe, name: "Ramiro Garden", appleId: "I2" };
    await storeCurrentPins(t, {
      itemId,
      found: [cafe, garden],
      confirmed: [naming(proof(cafe)), naming(proof(garden))],
    });
    expect(await confirmedOf(t, itemId)).toEqual([proof(cafe), proof(garden)]);
    await storeCurrentPins(t, { itemId, found: [garden] });
    expect(await confirmedOf(t, itemId)).toEqual([]);
  });

  it("forgets the evidence once a space's label for the place has an address", async () => {
    const { t, itemId } = await setup(["Ramiro"]);
    const answer = {
      itemId,
      found: [cafe],
      confirmed: [naming(proof(cafe))],
    };
    await storeCurrentPins(t, answer);
    expect(await confirmedOf(t, itemId)).toEqual([proof(cafe)]);
    await t.run(async (ctx) => {
      const { userId } = (await ctx.db.get(itemId))!;
      const spaceId = await ctx.db.insert("spaces", {
        userId,
        name: "Trip",
        dynamic: false,
      });
      await ctx.db.insert("spaceItems", {
        userId,
        spaceId,
        itemId,
        status: "saved",
        intents: [maps("Ramiro, 12 Elm Street, Lisbon")],
      });
    });
    await storeCurrentPins(t, { itemId, found: [] });
    expect(await confirmedOf(t, itemId)).toEqual([]);
    await storeCurrentPins(t, answer);
    expect(await confirmedOf(t, itemId)).toEqual([]);
  });

  it("keeps the evidence of the places it did not look up again", async () => {
    const { t, itemId } = await setup(["Ramiro", "Belcanto"]);
    const other = { ...cafe, name: "Belcanto", appleId: "I2" };
    await storeCurrentPins(t, {
      itemId,
      found: [cafe],
      confirmed: [naming(proof(cafe))],
    });
    await storeCurrentPins(t, {
      itemId,
      found: [other],
      confirmed: [naming(proof(other))],
    });
    expect(await confirmedOf(t, itemId)).toEqual([proof(cafe), proof(other)]);
  });
});

describe("identifyPins", () => {
  async function appleAnswers(at: Record<string, [number, number]>) {
    await stubAppleMapsEnv();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token") {
          return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
        }
        const q = url.searchParams.get("q") ?? "";
        const point = at[q];
        return Response.json({
          results: point
            ? [
                {
                  id: `ID-${q}`,
                  name: q,
                  poiCategory: "Restaurant",
                  structuredAddress: { locality: "Minato" },
                  coordinate: { latitude: point[0], longitude: point[1] },
                },
              ]
            : [],
        });
      }),
    );
  }

  it("names a list pin from a match at its spot without moving it, and ignores a namesake elsewhere", async () => {
    await appleAnswers({
      Savoy: [35.65492, 139.73661],
      "Marcy Land": [35.6745, 139.7307],
    });
    const { t, itemId, pins } = await setup([], {
      read: ["Savoy", "Marcy Land"],
    });
    const listed = [
      { name: "Savoy", lat: 35.6548, lng: 139.7364, city: "Minato" },
      { name: "Marcy Land", lat: 35.6655, lng: 139.7088, city: "Minato" },
    ];
    await t.run((ctx) =>
      ctx.db.patch(itemId, { cities: ["Minato"], placePins: listed }),
    );
    await t.action(internal.placePins.identifyPins, { itemId });
    expect(await pins()).toEqual([
      {
        ...listed[0],
        appleId: "ID-Savoy",
        category: "Restaurant",
      },
      listed[1],
    ]);
    expect((await t.run((ctx) => ctx.db.get(itemId)))?.confirmedPlaces).toEqual(
      [
        {
          pin: listed[0],
          venue: {
            appleId: "ID-Savoy",
            category: "Restaurant",
            lat: 35.65492,
            lng: 139.73661,
            city: "Minato",
            regions: [],
            streets: [],
          },
        },
      ],
    );
  });
});

describe("branches that share a name", () => {
  const branches = [
    { name: "Cafe Uno", lat: 38.7, lng: -9.1, city: "Lisbon" },
    { name: "Cafe Uno", lat: 38.74, lng: -9.15, city: "Lisbon" },
  ];

  it("keeps two stored branches of one name when nothing is left to look up", async () => {
    const { t, itemId, pins } = await setup([], { read: ["Cafe Uno"] });
    await t.run((ctx) => ctx.db.patch(itemId, { placePins: branches }));
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toEqual(branches);
  });

  it("updates only the stored branch an answer sits at", async () => {
    const { t, itemId, pins } = await setup([], { read: ["Cafe Uno"] });
    await t.run((ctx) => ctx.db.patch(itemId, { placePins: branches }));
    await storeCurrentPins(t, {
      itemId,
      found: [{ name: "Cafe Uno", lat: 38.7, lng: -9.1, appleId: "FIRST" }],
    });
    expect(await pins()).toEqual([
      { ...branches[0], appleId: "FIRST" },
      branches[1],
    ]);
    await storeCurrentPins(t, {
      itemId,
      found: [{ name: "Cafe Uno", lat: 38.8, lng: -9.3, appleId: "THIRD" }],
    });
    expect(await pins()).toEqual([
      { ...branches[0], appleId: "FIRST" },
      branches[1],
    ]);
  });

  it("stores one pin for a name repeated at one spot", async () => {
    const { t, itemId, pins } = await setup([], { read: ["Cafe Uno"] });
    const pin = { name: "Cafe Uno", lat: 38.7, lng: -9.1, city: "Lisbon" };
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        placePins: [{ ...pin, appleId: "FIRST" }, pin],
      }),
    );
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toEqual([{ ...pin, appleId: "FIRST" }]);
  });

  async function relocated(
    stored: { name: string; lat: number; lng: number }[],
  ) {
    const { t, itemId, pins } = await setup([], {
      read: [...new Set(stored.map((pin) => pin.name))],
    });
    await t.run((ctx) => ctx.db.patch(itemId, { placePins: stored }));
    await t.action(internal.placePins.locateItem, { itemId });
    const once = await pins();
    await t.action(internal.placePins.locateItem, { itemId });
    expect(await pins()).toEqual(once);
    return once?.map((pin) => pin.lat);
  }

  it("keeps only the last pin of a place stored under two spellings", async () => {
    expect(
      await relocated([
        { name: "Cafe Uno", lat: 40.4, lng: -3.7 },
        { name: "Cafe Uno, Lisbon", lat: 38.7, lng: -9.1 },
      ]),
    ).toEqual([38.7]);
  });

  it("does not let one name's branches outvote the save's other places", async () => {
    expect(
      await relocated([
        { name: "Time Out", lat: 38.71, lng: -9.14 },
        { name: "Local Cafe", lat: 38.72, lng: -9.14 },
        { name: "Cafe Uno", lat: 41.15, lng: -8.61 },
        { name: "Cafe Uno", lat: 41.17, lng: -8.61 },
        { name: "Cafe Uno", lat: 41.18, lng: -8.61 },
      ]),
    ).toEqual([38.71, 38.72, 41.15, 41.17, 41.18]);
  });

  it("keeps a far place when two of three pins share a name", async () => {
    expect(
      await relocated([
        { name: "Cafe Uno", lat: 38.7, lng: -9.1 },
        { name: "Cafe Uno", lat: 38.74, lng: -9.15 },
        { name: "Obidos Castle", lat: 39.6, lng: -9.15 },
      ]),
    ).toEqual([38.7, 38.74, 39.6]);
  });

  it("keeps every branch the list placed, in any order", async () => {
    const at = (name: string, lat: number) => ({ name, lat, lng: -9.14 });
    const lists = [
      [at("Uno", 41.15), at("Uno", 38.7), at("Time Out", 38.71)],
      [at("Time Out", 38.71), at("Uno", 38.7), at("Uno", 41.15)],
      [
        at("Uno", 38),
        at("Uno", 39.6),
        at("Uno", 38.5),
        at("Duo", 39.4),
        at("Tres", 38.8),
      ],
      [
        at("Duo", 38),
        at("Uno", 38.72),
        at("Tres", 38.71),
        at("Uno", 38.7),
        at("Cuatro", 38.73),
        at("Uno", 38.69),
      ],
    ];
    for (const list of lists)
      expect(await relocated(list)).toEqual(list.map((pin) => pin.lat));
  });

  it("still drops a single wrong match beside branches", async () => {
    expect(
      await relocated([
        { name: "Cafe Uno", lat: 38.7, lng: -9.1 },
        { name: "Cafe Uno", lat: 38.74, lng: -9.15 },
        { name: "Time Out", lat: 38.71, lng: -9.14 },
        { name: "Local Cafe", lat: 38.72, lng: -9.14 },
        { name: "Micho", lat: 43.7858, lng: -85.5028 },
      ]),
    ).toEqual([38.7, 38.74, 38.71, 38.72]);
  });

  it("keeps a repeated place where it was first listed", async () => {
    expect(
      await relocated([
        { name: "Cafe Uno", lat: 38.7, lng: -9.1 },
        { name: "Time Out", lat: 38.71, lng: -9.14 },
        { name: "Cafe Uno", lat: 38.7, lng: -9.1 },
      ]),
    ).toEqual([38.7, 38.71]);
  });

  it("keeps branches a few doors apart", async () => {
    expect(
      await relocated([
        { name: "Cafe Uno", lat: 38.7, lng: -9.1 },
        { name: "Cafe Uno", lat: 38.704, lng: -9.1 },
        { name: "Cafe Uno", lat: 38.7025, lng: -9.1 },
      ]),
    ).toEqual([38.7, 38.704, 38.7025]);
  });

  it("keeps a place beside a branch when two others are far away", async () => {
    expect(
      await relocated([
        { name: "Cafe Uno", lat: 38.7, lng: -9.14 },
        { name: "Cafe Uno", lat: 38.72, lng: -9.14 },
        { name: "Time Out", lat: 38.71, lng: -9.14 },
        { name: "Obidos Castle", lat: 39.6, lng: -9.14 },
        { name: "Obidos Inn", lat: 39.61, lng: -9.14 },
      ]),
    ).toEqual([38.7, 38.72, 38.71, 39.6, 39.61]);
  });

  it("drops a wrong match when a branch and one place agree", async () => {
    expect(
      await relocated([
        { name: "Micho", lat: 43.7858, lng: -85.5028 },
        { name: "Cafe Uno", lat: 38.7, lng: -9.1 },
        { name: "Cafe Uno", lat: 38.74, lng: -9.15 },
        { name: "Time Out", lat: 38.71, lng: -9.14 },
      ]),
    ).toEqual([38.7, 38.74, 38.71]);
  });

  it("gives an answer to the nearest branch only", async () => {
    const { t, itemId, pins } = await setup([], { read: ["Cafe Uno"] });
    const near = branches[0];
    const next = { ...near, lat: 38.702 };
    await t.run((ctx) => ctx.db.patch(itemId, { placePins: [near, next] }));
    await storeCurrentPins(t, {
      itemId,
      found: [{ ...near, appleId: "FIRST" }],
      preserveCoordinates: true,
    });
    expect(await pins()).toEqual([{ ...near, appleId: "FIRST" }, next]);
  });

  it("names each of two branches with one name from the match at its own spot", async () => {
    await stubAppleMapsEnv();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === "/v1/token") {
          return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
        }
        const [latitude, longitude] = (
          url.searchParams.get("searchLocation") ?? ""
        )
          .split(",")
          .map(Number);
        return Response.json({
          results: [
            {
              id: `ID-${latitude}`,
              name: "Cafe Uno",
              poiCategory: "Cafe",
              structuredAddress: { locality: "Lisbon" },
              coordinate: { latitude, longitude },
            },
          ],
        });
      }),
    );
    const { t, itemId, pins } = await setup([], { read: ["Cafe Uno"] });
    await t.run((ctx) => ctx.db.patch(itemId, { placePins: branches }));
    await t.action(internal.placePins.identifyPins, { itemId });
    expect(await pins()).toEqual([
      { ...branches[0], appleId: "ID-38.7", category: "Cafe" },
      { ...branches[1], appleId: "ID-38.74", category: "Cafe" },
    ]);
  });
});

it("uses a precise address when POI search has no match", async () => {
  await withMaps();
  const { t, itemId, pins } = await setup([], {
    read: ["123 Broadway", "Eberly"],
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token")
        return Response.json({ accessToken: "maps" });
      if (url.searchParams.get("resultTypeFilter") === "Poi")
        return Response.json({ results: [] });
      const query = url.searchParams.get("q");
      return Response.json({
        results: [
          {
            name: query?.startsWith("123 Broadway")
              ? "123 Broadway"
              : "Eberly Street",
            coordinate: { latitude: 38.72, longitude: -9.1 },
          },
        ],
      });
    }),
  );
  await t.action(internal.placePins.locateItem, { itemId });
  expect(await pins()).toEqual([
    { name: "123 Broadway", city: "Lisbon", lat: 38.72, lng: -9.1 },
  ]);
});
