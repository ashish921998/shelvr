import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { anchoredDateStops, type DateCandidate } from "./dateRank";
import { SAME_PLACE_KM } from "./trip";

const KM_PER_DEGREE = 111.19;
const BASE = { lat: 38.7, lng: -9.14 };
const NOW = 1_000_000;

const NAMES = ["Cafe Alba", "Cafe Alba Hotel", "Hotel Beta"];
const OFFSETS_KM = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.5, 1];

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
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

describe("anchoredDateStops", () => {
  it("anchors on the start's own Apple id, else the same venue by exact name first and then nearest", () => {
    let byId = 0;
    let nameBeatsNearer = 0;
    let nearest = 0;
    fc.assert(
      fc.property(
        fc.uniqueArray(
          fc.record({
            offset: fc.constantFrom(...OFFSETS_KM),
            name: fc.constantFrom(...NAMES),
            id: fc.constantFrom(undefined, "A", "B", "C"),
          }),
          { selector: (c) => c.offset, maxLength: 6 },
        ),
        fc.constantFrom(undefined, "A", "Z"),
        (rows, startId) => {
          const candidates: DateCandidate[] = rows.map((row, i) => ({
            name: row.name,
            lat: BASE.lat + row.offset / KM_PER_DEGREE,
            lng: BASE.lng,
            ...(row.id !== undefined &&
            rows.findIndex((r) => r.id === row.id) === i
              ? { appleId: row.id }
              : {}),
            tags: [],
            ownTags: false,
            savedAt: 0,
          }));
          const start = {
            name: "Cafe Alba",
            ...BASE,
            ...(startId ? { appleId: startId } : {}),
          };
          const sameVenue = (c: DateCandidate) =>
            c.appleId !== undefined && start.appleId !== undefined
              ? c.appleId === start.appleId
              : haversine(c, start) <= SAME_PLACE_KM &&
                (c.name === "Cafe Alba" || c.name === "Cafe Alba Hotel");
          const byAppleId = candidates.find(
            (c) => start.appleId !== undefined && c.appleId === start.appleId,
          );
          const eligible = candidates
            .filter(sameVenue)
            .sort(
              (a, b) =>
                Number(b.name === start.name) - Number(a.name === start.name) ||
                haversine(a, start) - haversine(b, start),
            );
          const expected = byAppleId ?? eligible[0];
          const { scored } = anchoredDateStops(start, candidates, NOW);
          if (expected === undefined) {
            expect(scored).toEqual([]);
            return;
          }
          expect(scored[0].stop).toMatchObject({
            name: expected.name,
            lat: expected.lat,
            lng: expected.lng,
          });
          if (byAppleId) byId++;
          else {
            const nearestEligible = [...eligible].sort(
              (a, b) => haversine(a, start) - haversine(b, start),
            )[0];
            if (expected !== nearestEligible) nameBeatsNearer++;
            if (eligible.length > 1) nearest++;
          }
        },
      ),
      { numRuns: 500 },
    );
    expect(byId).toBeGreaterThan(0);
    expect(nameBeatsNearer).toBeGreaterThan(0);
    expect(nearest).toBeGreaterThan(0);
  });
});
