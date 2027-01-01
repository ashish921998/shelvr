import { afterEach, describe, expect, it, vi } from "vitest";

import { appleMapsTestKey } from "../appleMaps.test.helpers";
import {
  appleMapsAccessToken,
  appleMapsConfig,
  appleMapsFind,
  appleMapsLookup,
  UNAVAILABLE,
  appleMapsFindPlaces,
  appleMapsSearchPlaces,
  firstPlace,
  placesOf,
} from "./appleMaps";
import { distanceKm } from "./trip";

function decode(part: string): unknown {
  return JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
}

describe("appleMapsConfig", () => {
  it("is null until all three variables are set", () => {
    expect(appleMapsConfig({ APPLE_MAPS_KEY_ID: "K" })).toBeNull();
    expect(
      appleMapsConfig({
        APPLE_MAPS_PRIVATE_KEY: " key ",
        APPLE_MAPS_KEY_ID: "K",
        APPLE_MAPS_TEAM_ID: "T",
      }),
    ).toEqual({ privateKey: "key", keyId: "K", teamId: "T" });
  });
});

describe("appleMapsAccessToken", () => {
  it("signs a server_api token and returns Apple's access token", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ accessToken: "maps-token", expiresInSeconds: 1800 }),
    );
    const token = await appleMapsAccessToken(
      { privateKey: await appleMapsTestKey(), keyId: "KEY1", teamId: "TEAM1" },
      fetchImpl as unknown as typeof fetch,
    );
    expect(token).toBe("maps-token");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];
    expect(url).toBe("https://maps-api.apple.com/v1/token");
    const [header, claims] = init.headers.Authorization.replace(
      "Bearer ",
      "",
    ).split(".");
    expect(decode(header)).toEqual({ alg: "ES256", kid: "KEY1", typ: "JWT" });
    expect(decode(claims)).toMatchObject({
      iss: "TEAM1",
      scope: "server_api",
    });
  });

  it("is null for a malformed key", async () => {
    const fetchImpl = vi.fn();
    expect(
      await appleMapsAccessToken(
        { privateKey: "not-a-key", keyId: "K", teamId: "T" },
        fetchImpl as unknown as typeof fetch,
      ),
    ).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("is null when Apple refuses", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 401 }));
    expect(
      await appleMapsAccessToken(
        { privateKey: await appleMapsTestKey(), keyId: "K", teamId: "T" },
        fetchImpl as unknown as typeof fetch,
      ),
    ).toBeNull();
  });
});

describe("firstPlace", () => {
  it("skips a distant namesake and accepts the nearby result", () => {
    const paris = { lat: 48.86, lng: 2.35 };
    const results = [
      { coordinate: { latitude: 43.7858, longitude: -85.5028 } },
      { coordinate: { latitude: 48.866, longitude: 2.338 } },
    ];
    expect(firstPlace({ results }, paris)).toEqual({ lat: 48.866, lng: 2.338 });
    expect(firstPlace({ results: results.slice(0, 1) }, paris)).toBeNull();
  });
  it("reads the first result with a usable coordinate", () => {
    expect(
      firstPlace({
        results: [
          { name: "No coordinate" },
          { coordinate: { latitude: 38.71, longitude: -9.13 } },
        ],
      }),
    ).toEqual({ lat: 38.71, lng: -9.13 });
  });

  it("returns the result's Apple place id", () => {
    expect(
      firstPlace({
        results: [
          {
            id: "I91A40F8387BB823E",
            coordinate: { latitude: 1, longitude: 2 },
          },
        ],
      }),
    ).toEqual({ lat: 1, lng: 2, appleId: "I91A40F8387BB823E" });
  });

  it("carries Apple's place id and point-of-interest category", () => {
    expect(
      firstPlace({
        results: [
          {
            id: "I1",
            poiCategory: "Bakery",
            coordinate: { latitude: 30.26, longitude: -97.74 },
          },
        ],
      }),
    ).toEqual({ lat: 30.26, lng: -97.74, appleId: "I1", category: "Bakery" });
  });

  it("is null for an empty or malformed reply", () => {
    expect(firstPlace({ results: [] })).toBeNull();
    expect(firstPlace({ results: "x" })).toBeNull();
    expect(
      firstPlace({
        results: [{ coordinate: { latitude: 200, longitude: 0 } }],
      }),
    ).toBeNull();
    expect(firstPlace(null)).toBeNull();
  });
});

describe("appleMapsLookup", () => {
  it("leaves an address miss unplaced when the mixed result is an unrelated venue", async () => {
    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const filter = new URL(String(input)).searchParams.get(
        "resultTypeFilter",
      );
      return Response.json({
        results:
          filter === "Poi,Address"
            ? [
                {
                  name: "Broadway Cafe",
                  poiCategory: "Cafe",
                  coordinate: { latitude: 40.75, longitude: -73.98 },
                },
              ]
            : [],
      });
    });
    expect(
      await appleMapsLookup(
        "tok",
        { target: "address", name: "123 West Broadway" },
        "123 West Broadway, New York",
        undefined,
        fetchImpl,
      ),
    ).toBeNull();
  });

  it.each(["Poi,Address", "Poi"])(
    "prefers a named match in %s over an anonymous mixed result",
    async (matchingFilter) => {
      const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
        const filter = new URL(String(input)).searchParams.get(
          "resultTypeFilter",
        );
        const anonymous = {
          coordinate: { latitude: 30.29, longitude: -97.69 },
        };
        const named = {
          name: "Eberly",
          id: "restaurant",
          coordinate: { latitude: 30.2586, longitude: -97.7589 },
        };
        return Response.json({
          results: [
            ...(filter === "Poi,Address" ? [anonymous] : []),
            ...(filter === matchingFilter ? [named] : []),
          ],
        });
      });
      expect(
        await appleMapsLookup(
          "tok",
          { target: "place", name: "Eberly" },
          "Eberly, Austin",
          undefined,
          fetchImpl,
        ),
      ).toMatchObject({ appleId: "restaurant" });
    },
  );

  it("leaves an unmatched save unplaced after the mixed search and venue fallback", async () => {
    const fetchImpl = vi.fn(async (_input: Parameters<typeof fetch>[0]) =>
      Response.json({ results: [] }),
    );
    expect(
      await appleMapsLookup(
        "tok",
        { target: "place", name: "Unknown venue" },
        "Unknown venue, Austin",
        undefined,
        fetchImpl,
      ),
    ).toBeNull();
    expect(
      fetchImpl.mock.calls.map(([url]) =>
        new URL(String(url)).searchParams.get("resultTypeFilter"),
      ),
    ).toEqual(["Poi,Address", "Poi"]);
  });

  it("preserves a street address instead of substituting a similarly named business", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        results: [
          {
            name: "205 E Houston St",
            structuredAddress: {
              locality: "New York",
              thoroughfare: "E Houston St",
            },
            coordinate: { latitude: 40.7221936, longitude: -73.9875081 },
          },
        ],
      }),
    );
    expect(
      await appleMapsLookup(
        "tok",
        "search",
        "205 East Houston Street, New York, NY",
        { lat: 40.72, lng: -73.98 },
        fetchImpl as typeof fetch,
      ),
    ).toEqual({ lat: 40.7221936, lng: -73.9875081 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries a city-centre address match as a place-name search", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          results: [
            {
              name: "Paris",
              structuredAddress: { locality: "Paris" },
              coordinate: { latitude: 48.8567879, longitude: 2.3510768 },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          results: [
            {
              name: "Micho",
              structuredAddress: {
                locality: "Paris",
                thoroughfare: "Rue de Richelieu",
              },
              coordinate: { latitude: 48.8660723, longitude: 2.3371738 },
            },
          ],
        }),
      );
    expect(
      await appleMapsLookup(
        "tok",
        "search",
        "Micho, Paris",
        { lat: 48.86, lng: 2.35 },
        fetchImpl,
      ),
    ).toEqual({ lat: 48.8660723, lng: 2.3371738 });
    expect(
      new URL(fetchImpl.mock.calls[1][0]).searchParams.get("resultTypeFilter"),
    ).toBe("Poi");
  });
  it("searches near a point with the access token", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        results: [{ coordinate: { latitude: 38.71, longitude: -9.13 } }],
      }),
    );
    const place = await appleMapsLookup(
      "tok",
      "search",
      "Pastéis de Belém, Lisbon",
      { lat: 38.7, lng: -9.1 },
      fetchImpl as unknown as typeof fetch,
    );
    expect(place).toEqual({ lat: 38.71, lng: -9.13 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe("/v1/search");
    expect(parsed.searchParams.get("resultTypeFilter")).toBe("Poi,Address");
    expect(parsed.searchParams.get("q")).toBe("Pastéis de Belém, Lisbon");
    expect(parsed.searchParams.get("searchLocation")).toBe("38.7,-9.1");
    expect(init.headers.Authorization).toBe("Bearer tok");
  });

  it("is null when the quota is spent or Apple is unreachable", async () => {
    const spent = vi.fn(async () => new Response("", { status: 429 }));
    const down = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(
      await appleMapsLookup(
        "tok",
        "geocode",
        "Lisbon",
        undefined,
        spent as unknown as typeof fetch,
      ),
    ).toBeNull();
    expect(
      await appleMapsLookup(
        "tok",
        "geocode",
        "Lisbon",
        undefined,
        down as unknown as typeof fetch,
      ),
    ).toBeNull();
  });
});

describe("appleMapsFind", () => {
  it.each([
    ["agree", 38.7, "I1"],
    ["put it at different points", 41.1, undefined],
  ])(
    "confirms a venue that two searches found only when they %s",
    async (_name, latitude, appleId) => {
      const near = { lat: 38.7, lng: -9.1 };
      const venue = {
        id: "I1",
        name: "Ramiro",
        poiCategory: "Restaurant",
        structuredAddress: { locality: "Lisbon" },
        coordinate: { latitude: 38.7, longitude: -9.1 },
      };
      const first = { ...venue, coordinate: { latitude, longitude: -9.1 } };
      const found = await appleMapsFind(
        "token",
        { target: "place", name: "Ramiro" },
        "Ramiro",
        near,
        vi.fn(async (input: string) =>
          Response.json({
            results: input.includes("Address") ? [first] : [venue],
          }),
        ) as unknown as typeof fetch,
      );
      expect(found).toMatchObject({ appleId: "I1", ...near });
      const confirmed = typeof found === "object" ? found?.onlyVenue : null;
      expect(confirmed?.appleId).toBe(appleId);
    },
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps Apple's first matching venue when a saved branch clue is present", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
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
      }),
    );
    const lookup = {
      target: "place" as const,
      name: "Carette",
      hasBranchClue: true,
    };
    expect(
      await appleMapsFind(
        "t",
        lookup,
        "Carette, Place du Trocadéro, Paris",
        undefined,
        fetchImpl,
      ),
    ).toMatchObject({ appleId: "troc" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps only the listed countries or none, then asks within the listed ones", async () => {
    const at = (lat: number, countryCode?: string) => ({
      name: "Cape Point",
      id: `I${lat}`,
      poiCategory: "Landmark",
      countryCode,
      structuredAddress: { locality: "Cape Town" },
      coordinate: { latitude: lat, longitude: 0 },
    });
    type Place = ReturnType<typeof at>;
    const find = async (
      countries: string[],
      anywhere: Place[],
      limited: Place[] = [],
    ) => {
      const limits: (string | null)[] = [];
      const found = await appleMapsFind(
        "t",
        { target: "place", name: "Cape Point" },
        "Cape Point",
        undefined,
        vi.fn(async (input: string) => {
          const limit = new URL(input).searchParams.get("limitToCountries");
          limits.push(limit);
          return Response.json({ results: limit ? limited : anywhere });
        }) as unknown as typeof fetch,
        false,
        countries,
      );
      return { found, limits: new Set(limits) };
    };
    const gambia = at(13, "GM");
    const both = await find(["ZA"], [gambia, at(-34, "ZA")]);
    expect(both.found).toMatchObject({ lat: -34 });
    expect(both.limits).toEqual(new Set([null]));
    expect((await find(["ZA"], [at(5)])).found).toMatchObject({ lat: 5 });
    const second = await find(["ZA", "NA"], [gambia], [at(-34, "ZA")]);
    expect(second.found).toMatchObject({ lat: -34 });
    expect(second.found).not.toHaveProperty("onlyVenue");
    expect(second.limits).toEqual(new Set([null, "ZA,NA"]));
    expect((await find(["ZA"], [gambia])).found).toBeNull();
    expect((await find([], [gambia])).found).toMatchObject({ lat: 13 });
  });

  it.each([
    ["Old San Juan", ["PR", "DO"], "US", "DO"],
    ["Cape Point", ["ZA"], "GM", "ZA"],
  ])(
    "looks for %s in %j before it settles for a venue of another name",
    async (name, countries, filedUnder, other) => {
      const at = (name: string, countryCode: string) => ({
        name,
        id: `${name} ${countryCode}`,
        poiCategory: "Hotel",
        countryCode,
        coordinate: { latitude: 1, longitude: 1 },
      });
      const hotel = at("Hotel Elsewhere", other);
      const limited = at(name, name === "Cape Point" ? "ZA" : "US");
      const found = await appleMapsFind(
        "t",
        { target: "place", name },
        name,
        undefined,
        vi.fn(async (input: string) =>
          Response.json({
            results: input.includes("limitToCountries")
              ? [hotel, limited]
              : [at(name, filedUnder), hotel],
          }),
        ) as unknown as typeof fetch,
        false,
        countries,
      );
      expect(found).toMatchObject({ appleId: limited.id });
    },
  );

  it.each([
    ["only one has the name", ["US"], "US"],
    ["another country has one too", ["US", "GB"], undefined],
  ])(
    "confirms a venue found in the listed countries when everywhere %s",
    async (_name, codes, appleId) => {
      const venue = (code: string) => ({
        id: code,
        name: "The Eagle",
        poiCategory: "Restaurant",
        countryCode: code,
        structuredAddress: { locality: "Cambridge" },
        coordinate: { latitude: 42, longitude: -71 },
      });
      const found = await appleMapsFind(
        "token",
        { target: "place", name: "The Eagle" },
        "The Eagle, Cambridge",
        undefined,
        vi.fn(async (input: string) =>
          Response.json({
            results: (input.includes("limitToCountries") ? ["US"] : codes).map(
              venue,
            ),
          }),
        ) as unknown as typeof fetch,
        false,
        ["US"],
      );
      expect(found).toMatchObject({ appleId: "US" });
      const confirmed = typeof found === "object" ? found?.onlyVenue : null;
      expect(confirmed?.appleId).toBe(appleId);
    },
  );

  it("keeps a territory Apple files under another country's code", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        results: [
          {
            name: "Old San Juan",
            countryCode: "US",
            coordinate: { latitude: 18.46, longitude: -66.11 },
          },
        ],
      }),
    );
    expect(
      await appleMapsFind(
        "t",
        { target: "place", name: "Old San Juan" },
        "Old San Juan",
        undefined,
        fetchImpl,
        false,
        ["PR"],
      ),
    ).toMatchObject({ lat: 18.46 });
  });

  it("is no match for a strict lookup when Apple only offers another venue", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        results: [
          {
            name: "Other Bar",
            id: "other",
            poiCategory: "Bar",
            coordinate: { latitude: 38.71, longitude: -9.13 },
          },
        ],
      }),
    );
    const lookup = { target: "place" as const, name: "Pastl Cafe" };
    expect(
      await appleMapsFind(
        "t",
        lookup,
        "Pastl Cafe, Lisbon",
        undefined,
        fetchImpl,
      ),
    ).toMatchObject({ appleId: "other" });
    expect(
      await appleMapsFind(
        "t",
        { ...lookup, strict: true },
        "Pastl Cafe, Lisbon",
        undefined,
        fetchImpl,
      ),
    ).toBeNull();
  });

  it("takes the exact venue over a longer name in a strict lookup", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        results: [
          {
            name: "Hotel Avenida Restaurant",
            id: "restaurant",
            poiCategory: "Restaurant",
            coordinate: { latitude: 38.7201, longitude: -9.1401 },
          },
          {
            name: "Hotel Avenida",
            id: "hotel",
            poiCategory: "Hotel",
            coordinate: { latitude: 38.72, longitude: -9.14 },
          },
        ],
      }),
    );
    expect(
      await appleMapsFind(
        "t",
        {
          target: "place",
          name: "Hotel Avenida",
          hasBranchClue: true,
          strict: true,
        },
        "Hotel Avenida, Lisbon",
        undefined,
        fetchImpl,
      ),
    ).toMatchObject({ appleId: "hotel" });
  });

  it("takes an exact venue from the venue-only search over a longer name from the first search", async () => {
    const restaurant = {
      name: "Hotel Avenida Restaurant",
      id: "restaurant",
      poiCategory: "Restaurant",
      coordinate: { latitude: 38.7201, longitude: -9.1401 },
    };
    const hotel = {
      name: "Hotel Avenida",
      id: "hotel",
      poiCategory: "Hotel",
      coordinate: { latitude: 38.72, longitude: -9.14 },
    };
    const find = (poiOnly: object[] | number | string) =>
      appleMapsFind(
        "t",
        {
          target: "place",
          name: "Hotel Avenida",
          hasBranchClue: true,
          strict: true,
        },
        "Hotel Avenida, Lisbon",
        undefined,
        vi.fn(async (input: Parameters<typeof fetch>[0]) => {
          const filter = new URL(String(input)).searchParams.get(
            "resultTypeFilter",
          );
          if (filter === "Poi" && typeof poiOnly === "number")
            return new Response(null, { status: poiOnly });
          if (filter === "Poi" && typeof poiOnly === "string")
            return new Response(poiOnly);
          return Response.json({
            results: filter === "Poi" ? poiOnly : [restaurant],
          });
        }),
      );
    expect(await find([restaurant, hotel])).toMatchObject({ appleId: "hotel" });
    expect(await find([])).toMatchObject({ appleId: "restaurant" });
    expect(await find(503)).toBe(UNAVAILABLE);
    expect(await find(401)).toBeNull();
    expect(await find("{")).toBe(UNAVAILABLE);
  });

  it("does not accept a physical feature as an extended branch venue", async () => {
    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const filter = new URL(String(input)).searchParams.get(
        "resultTypeFilter",
      );
      return Response.json({
        results:
          filter === "Poi"
            ? [
                {
                  name: "Cedar Creek",
                  coordinate: { latitude: 30.25, longitude: -97.72 },
                },
              ]
            : [],
      });
    });
    const lookup = {
      target: "place" as const,
      name: "Cedar",
      hasBranchClue: true,
    };
    expect(
      await appleMapsFind(
        "t",
        lookup,
        "Cedar, Main Street, Austin",
        undefined,
        fetchImpl,
      ),
    ).toBeNull();
  });

  it("matches an extended venue name across apostrophe variants and only at a word boundary", async () => {
    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const filter = new URL(String(input)).searchParams.get(
        "resultTypeFilter",
      );
      return Response.json({
        results:
          filter === "Poi"
            ? [
                {
                  name: "Joe’s 240 Diner",
                  id: "different-number",
                  poiCategory: "Restaurant",
                  coordinate: { latitude: 40.74, longitude: -73.99 },
                },
                {
                  name: "Joe’s 24 Diner",
                  id: "diner",
                  poiCategory: "Restaurant",
                  coordinate: { latitude: 40.73, longitude: -73.99 },
                },
              ]
            : [],
      });
    });
    expect(
      await appleMapsFind(
        "t",
        { target: "address", name: "Joe's 24" },
        "Joe's 24, New York",
        undefined,
        fetchImpl,
      ),
    ).toMatchObject({ appleId: "diner" });
  });

  it.each([
    ["503", async () => new Response("", { status: 503 })],
    ["429", async () => new Response("", { status: 429 })],
    [
      "timeout",
      async () => {
        throw new DOMException("slow", "TimeoutError");
      },
    ],
    [
      "thrown fetch",
      async () => {
        throw new TypeError("fetch failed");
      },
    ],
  ])(
    "keeps an exact geographic match when the later POI request fails with %s",
    async (_label, fail) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0]) =>
        new URL(String(input)).searchParams.get("resultTypeFilter") === "Poi"
          ? fail()
          : Response.json({
              results: [
                {
                  name: "Pink Street",
                  structuredAddress: { thoroughfare: "Pink Street" },
                  coordinate: { latitude: 38.7073, longitude: -9.1439 },
                },
              ],
            }),
      );
      expect(
        await appleMapsFind(
          "t",
          { target: "place", name: "Pink Street" },
          "Pink Street, Lisbon",
          undefined,
          fetchImpl,
        ),
      ).toEqual({ lat: 38.7073, lng: -9.1439 });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    },
  );

  it("still reports unavailable when the failed fallback only has an unchecked venue", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0]) =>
      new URL(String(input)).searchParams.get("resultTypeFilter") === "Poi"
        ? new Response("", { status: 503 })
        : Response.json({
            results: [
              {
                name: "Different Bar",
                id: "unchecked",
                poiCategory: "Bar",
                coordinate: { latitude: 38.7073, longitude: -9.1439 },
              },
            ],
          }),
    );
    expect(
      await appleMapsFind(
        "t",
        { target: "place", name: "Pink Street" },
        "Pink Street, Lisbon",
        undefined,
        fetchImpl,
      ),
    ).toBe(UNAVAILABLE);
  });

  const find = (fetchImpl: () => Promise<Response>) =>
    appleMapsFind(
      "tok",
      "search",
      "Secret Bar, Lisbon",
      undefined,
      fetchImpl as unknown as typeof fetch,
    );

  it.each([
    ["rate_limited", 429, async () => new Response("", { status: 429 })],
    ["server_error", 503, async () => new Response("", { status: 503 })],
    [
      "network",
      null,
      async () => {
        throw new TypeError("fetch failed");
      },
    ],
    [
      "timeout",
      null,
      async () => {
        throw new DOMException("slow", "TimeoutError");
      },
    ],
  ])(
    "tells a %s failure apart from no match and logs it without the query",
    async (category, status, answer) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const fetchImpl = vi.fn(answer);
      expect(await find(fetchImpl)).toBe(UNAVAILABLE);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0][0]);
      expect(JSON.parse(line)).toMatchObject({
        event: "apple_maps_unavailable",
        path: "search",
        category,
        status,
      });
      expect(line).not.toContain("Secret");
    },
  );

  it("is no match, without a log line, when Apple refuses the request or finds nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await find(async () => new Response("", { status: 404 }))).toBe(
      null,
    );
    expect(await find(async () => Response.json({ results: [] }))).toBe(null);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("distanceKm", () => {
  it("measures Lisbon to Porto at about 274 km", () => {
    const km = distanceKm(
      { lat: 38.7223, lng: -9.1393 },
      { lat: 41.1579, lng: -8.6291 },
    );
    expect(km).toBeGreaterThan(270);
    expect(km).toBeLessThan(280);
  });
});

describe("appleMapsSearchPlaces", () => {
  const near = { lat: 38.7223, lng: -9.1393 };

  it("asks for points of interest of the given categories near a point", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        results: [
          {
            name: "Manteigaria",
            id: "I1",
            poiCategory: "Bakery",
            structuredAddress: { locality: "Lisbon", subLocality: "Chiado" },
            coordinate: { latitude: 38.71, longitude: -9.14 },
          },
          {
            name: "Time Out Market",
            structuredAddress: {
              locality: "Lisbon",
              dependentLocalities: ["Cais do Sodré"],
            },
            coordinate: { latitude: 38.707, longitude: -9.146 },
          },
          { name: "No coordinate" },
          { coordinate: { latitude: 1, longitude: 1 } },
        ],
      }),
    );
    const found = await appleMapsSearchPlaces(
      "maps",
      "pastel de nata",
      { near, categories: ["Restaurant", "Bakery"], lang: "pt-PT" },
      fetchImpl as unknown as typeof fetch,
    );
    expect(found).toEqual([
      {
        name: "Manteigaria",
        lat: 38.71,
        lng: -9.14,
        appleId: "I1",
        category: "Bakery",
        area: "Chiado",
      },
      {
        name: "Time Out Market",
        lat: 38.707,
        lng: -9.146,
        area: "Cais do Sodré",
      },
    ]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe("/v1/search");
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      q: "pastel de nata",
      searchLocation: "38.7223,-9.1393",
      resultTypeFilter: "Poi",
      includePoiCategories: "Restaurant,Bakery",
      lang: "pt-PT",
    });
    expect(init.headers.Authorization).toBe("Bearer maps");
  });

  it("answers an empty list when Apple fails or replies with nonsense", async () => {
    const failing = vi.fn(async () => new Response("no", { status: 429 }));
    expect(
      await appleMapsSearchPlaces(
        "maps",
        "bars",
        { near },
        failing as unknown as typeof fetch,
      ),
    ).toEqual([]);
    const throwing = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(
      await appleMapsSearchPlaces(
        "maps",
        "bars",
        { near },
        throwing as unknown as typeof fetch,
      ),
    ).toEqual([]);
    const garbled = vi.fn(async () => new Response("{"));
    for (const broken of [failing, throwing, garbled]) {
      expect(
        await appleMapsFindPlaces(
          "maps",
          "bars",
          { near },
          broken as unknown as typeof fetch,
        ),
      ).toBe(UNAVAILABLE);
    }
    expect(placesOf({ nope: true })).toEqual([]);
    expect(placesOf(null)).toEqual([]);
  });

  it("keeps at most fifteen results and clips long names", () => {
    const results = Array.from({ length: 20 }, (_, i) => ({
      name: `${"x".repeat(100)}${i}`,
      coordinate: { latitude: 1, longitude: 1 },
    }));
    const places = placesOf({ results });
    expect(places).toHaveLength(15);
    expect(places[0].name).toHaveLength(80);
  });
});
