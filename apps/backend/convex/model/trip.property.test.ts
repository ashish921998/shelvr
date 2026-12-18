import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { firstPlace } from "./appleMaps";
import { pinsForCity, SAME_PLACE_KM, uniquePlacePins } from "./trip";

const EARTH_KM = 6371;
const CITY_RADIUS_KM = 80;
const KM_PER_DEGREE = 111.19;

function haversine(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
) {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) *
      Math.cos(rad(b.lat)) *
      Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(h));
}

const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

type Pin = { name: string; lat: number; lng: number; appleId?: string };

const pin: fc.Arbitrary<Pin> = fc.record(
  {
    name: fc.constantFrom("Cafe Alba", "cafe alba!", "Bar Beta", "Gamma Hotel"),
    lat: fc
      .constantFrom(0, 0.1, 0.2, 0.25, 0.45, 5)
      .map((km) => 38.7 + km / KM_PER_DEGREE),
    lng: fc.constant(-9.14),
    appleId: fc.constantFrom("1", "2", "3"),
  },
  { requiredKeys: ["name", "lat", "lng"] },
);

describe("uniquePlacePins", () => {
  it("keeps one pin per venue, represents every input, and is idempotent", () => {
    let merged = 0;
    let branchesKept = 0;
    fc.assert(
      fc.property(fc.array(pin, { maxLength: 9 }), (pins) => {
        const kept = uniquePlacePins(pins);
        if (kept.length < pins.length) merged++;
        const ids = kept.flatMap((p) => (p.appleId ? [p.appleId] : []));
        expect(new Set(ids).size).toBe(ids.length);
        for (const [i, a] of kept.entries()) {
          for (const b of kept.slice(i + 1)) {
            const branches =
              a.appleId !== undefined &&
              b.appleId !== undefined &&
              a.appleId !== b.appleId;
            if (branches && nameKey(a.name) === nameKey(b.name)) {
              branchesKept++;
            }
            const duplicate =
              nameKey(a.name) === nameKey(b.name) &&
              haversine(a, b) <= SAME_PLACE_KM &&
              !branches;
            expect(duplicate).toBe(false);
          }
        }
        const namesOf = (k: Pin) =>
          new Set([
            nameKey(k.name),
            ...pins
              .filter((p) => k.appleId !== undefined && p.appleId === k.appleId)
              .map((p) => nameKey(p.name)),
          ]);
        for (const input of pins) {
          const represented = kept.some(
            (k) =>
              (input.appleId !== undefined && k.appleId === input.appleId) ||
              (haversine(k, input) <= SAME_PLACE_KM &&
                namesOf(k).has(nameKey(input.name)) &&
                (input.appleId === undefined ||
                  k.appleId === undefined ||
                  k.appleId === input.appleId)),
          );
          expect(represented).toBe(true);
        }
        expect(uniquePlacePins(kept)).toEqual(kept);
      }),
      { numRuns: 400 },
    );
    expect(merged).toBeGreaterThan(0);
    expect(branchesKept).toBeGreaterThan(0);
  });
});

const CITY_SPELLINGS = ["Lisbon", " lisbon ", "LISBON", "Porto", "porto"];

describe("pinsForCity", () => {
  it("returns exactly the pins resolved to the city, trusting unlabelled pins only in a single-city save", () => {
    let unlabelledKept = 0;
    let otherCityDropped = 0;
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...CITY_SPELLINGS), { maxLength: 3 }),
        fc.array(
          fc.record(
            {
              name: fc.constantFrom("A", "B", "C"),
              lat: fc.constant(1),
              lng: fc.constant(2),
              city: fc.constantFrom(...CITY_SPELLINGS),
            },
            { requiredKeys: ["name", "lat", "lng"] },
          ),
          { maxLength: 6 },
        ),
        fc.constantFrom("Lisbon", "porto ", " LISBON"),
        (cities, placePins, city) => {
          const norm = (value: string) =>
            value.trim().replace(/\s+/g, " ").toLowerCase();
          const sourceKeys = new Set(cities.map(norm));
          const expected = placePins.filter((p) =>
            p.city !== undefined
              ? norm(p.city) === norm(city)
              : sourceKeys.size === 1 && sourceKeys.has(norm(city)),
          );
          const result = pinsForCity({ cities, placePins }, city);
          expect(result).toEqual(expected);
          if (result.some((p) => p.city === undefined)) unlabelledKept++;
          if (placePins.some((p) => p.city && !result.includes(p)))
            otherCityDropped++;
        },
      ),
      { numRuns: 400 },
    );
    expect(unlabelledKept).toBeGreaterThan(0);
    expect(otherCityDropped).toBeGreaterThan(0);
  });
});

const result = fc.record(
  {
    name: fc.constantFrom("Lisbon", "Cafe", "Praca"),
    structuredAddress: fc.record(
      {
        locality: fc.constantFrom("Lisbon", " lisbon ", "Porto"),
        thoroughfare: fc.constantFrom("Rua A"),
      },
      { requiredKeys: [] },
    ),
    coordinate: fc.record({
      latitude: fc.constantFrom(0, 0.2, 3).map((deg) => 38.7 + deg),
      longitude: fc.constant(-9.14),
    }),
  },
  { requiredKeys: ["coordinate", "name"] },
);

describe("firstPlace", () => {
  it("returns the first result that is not city-only (when asked) and within reach of the anchor", () => {
    let skipped = 0;
    fc.assert(
      fc.property(
        fc.array(result, { maxLength: 5 }),
        fc.boolean(),
        fc.boolean(),
        (results, skipCityOnly, anchored) => {
          const near = anchored ? { lat: 38.7, lng: -9.14 } : undefined;
          const cityOnly = (r: (typeof results)[number]) => {
            const locality = r.structuredAddress?.locality;
            return (
              !!locality &&
              !r.structuredAddress?.thoroughfare &&
              r.name.trim().toLowerCase() === locality.trim().toLowerCase()
            );
          };
          const expected = results.find(
            (r) =>
              !(skipCityOnly && cityOnly(r)) &&
              (!near ||
                haversine(
                  { lat: r.coordinate.latitude, lng: r.coordinate.longitude },
                  near,
                ) <= CITY_RADIUS_KM),
          );
          if (expected !== results[0]) skipped++;
          const found = firstPlace({ results }, near, skipCityOnly);
          expect(
            found === null ? null : { lat: found.lat, lng: found.lng },
          ).toEqual(
            expected
              ? {
                  lat: expected.coordinate.latitude,
                  lng: expected.coordinate.longitude,
                }
              : null,
          );
        },
      ),
      { numRuns: 400 },
    );
    expect(skipped).toBeGreaterThan(0);
  });
});
