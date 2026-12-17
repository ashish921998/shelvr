// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import {
  insertConsentingUser,
  newConvexTest,
  storeCurrentPins,
} from "./test.setup";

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

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const openMaps = (value: string) => ({
  kind: "open_maps" as const,
  label: "Map",
  value,
});

const CITIES = ["Lisbon", "Washington, D.C", "St. Louis, MO"];
const VENUES = ["Cafe Alba", "Founding Farmers", "Bar Beta"];
const SPELLINGS = [
  (venue: string, city: string) => venue,
  (venue: string, city: string) => `${venue}, ${city}`,
  (venue: string, city: string) => `${venue}, ${city.toUpperCase()}`,
  (venue: string, city: string) => `${venue}, ${city}.`,
];

describe("saved venue lookup", () => {
  it("names the source city once per Apple query, strips it from the pin name, and keeps every pin in a source city", async () => {
    vi.stubEnv("APPLE_MAPS_PRIVATE_KEY", await testKey());
    vi.stubEnv("APPLE_MAPS_KEY_ID", "KEY1");
    vi.stubEnv("APPLE_MAPS_TEAM_ID", "TEAM1");
    let withCityInName = 0;
    let cluedQuery = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...CITIES),
        fc.uniqueArray(fc.constantFrom(...VENUES), {
          minLength: 1,
          maxLength: 3,
        }),
        fc.array(fc.constantFrom(0, 1, 2, 3), { minLength: 3, maxLength: 3 }),
        fc.boolean(),
        async (city, venues, spellings, clued) => {
          const queries: string[] = [];
          vi.stubGlobal(
            "fetch",
            vi.fn(async (input: string) => {
              const url = new URL(input);
              if (url.pathname === "/v1/token") {
                return Response.json({
                  accessToken: "maps",
                  expiresInSeconds: 1800,
                });
              }
              const q = url.searchParams.get("q") ?? "";
              queries.push(q);
              return Response.json({
                results: [
                  {
                    name: q.split(",")[0],
                    structuredAddress: { locality: "Elsewhere" },
                    coordinate: { latitude: 40, longitude: -9 },
                  },
                ],
              });
            }),
          );
          const places = venues.map((venue, i) =>
            SPELLINGS[spellings[i]](venue, city),
          );
          if (spellings.slice(0, venues.length).some((s) => s > 0))
            withCityInName++;
          const clues = clued
            ? {
                placeLocations: venues.map((name) => ({
                  name,
                  location: `Old Town, ${city}`,
                })),
              }
            : {};
          const t = newConvexTest();
          const itemId = await t.run(async (ctx) => {
            const userId = await insertConsentingUser(ctx);
            return ctx.db.insert("items", {
              userId,
              type: "link",
              status: "ready",
              title: "Trip",
              tags: [],
              searchText: "Trip",
              cities: [city],
              intents: places.map(openMaps),
              ...clues,
            });
          });
          await t.action(internal.placePins.locateItem, { itemId });
          if (queries.some((query) => query.includes("Old Town"))) cluedQuery++;
          const item = await t.run((ctx) => ctx.db.get(itemId));
          const seen = (text: string, needle: string) =>
            text.toLowerCase().split(needle.toLowerCase()).length - 1;
          expect(queries.length).toBeGreaterThan(0);
          for (const query of queries) expect(seen(query, city)).toBe(1);
          expect(item?.placePins?.length).toBe(venues.length);
          for (const pin of item?.placePins ?? []) {
            expect(pin.city).toBe(city);
            expect(VENUES).toContain(pin.name);
          }
          expect(item?.cities).toEqual([city]);
        },
      ),
      { numRuns: 25 },
    );
    expect(withCityInName).toBeGreaterThan(0);
    expect(cluedQuery).toBeGreaterThan(0);
  });

  it("never lets a looked-up pin add or switch to a city the save does not name", async () => {
    let foreign = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.constantFrom("Lisbon", "Porto", "Faro"), {
          minLength: 1,
          maxLength: 2,
        }),
        fc.array(
          fc.record(
            {
              name: fc.constantFrom("Cafe", "Tower", "Bar"),
              city: fc.constantFrom("Lisbon", "porto", "Sintra", "Madrid"),
            },
            { requiredKeys: ["name"] },
          ),
          { minLength: 1, maxLength: 3 },
        ),
        async (cities, found) => {
          const t = newConvexTest();
          const itemId = await t.run(async (ctx) => {
            const userId = await insertConsentingUser(ctx);
            return ctx.db.insert("items", {
              userId,
              type: "link",
              status: "ready",
              title: "Trip",
              tags: [],
              searchText: "Trip",
              cities,
              places: ["Cafe", "Tower", "Bar"],
            });
          });
          await storeCurrentPins(t, {
            itemId,
            found: found.map((pin, i) => ({
              ...pin,
              lat: 38 + i,
              lng: -9,
            })),
          });
          const item = await t.run((ctx) => ctx.db.get(itemId));
          const sources = new Set(cities.map((city) => city.toLowerCase()));
          expect(item?.cities).toEqual(cities);
          for (const pin of item?.placePins ?? []) {
            if (pin.city !== undefined)
              expect(sources.has(pin.city.toLowerCase())).toBe(true);
          }
          if (found.some((pin) => !sources.has(pin.city?.toLowerCase() ?? "")))
            foreign++;
          if (cities.length === 1) {
            for (const pin of item?.placePins ?? [])
              expect(pin.city).toBe(cities[0]);
          }
        },
      ),
      { numRuns: 40 },
    );
    expect(foreign).toBeGreaterThan(0);
  });
});
