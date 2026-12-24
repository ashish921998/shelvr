import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SentPlace } from "./model/openPlaces";
import { cafe, seedLisbon } from "./placeImportPreview.test.helpers";
import {
  AREA,
  catalogOf,
  datasetOf,
  importDataset,
  previewDataset,
  RELEASES,
} from "./placeImports.test.helpers";
import { addVenues, CAP } from "./placeMatcher.test.helpers";
import { insertPlace } from "./placeRefs.test.helpers";
import { newConvexTest, type TestBackend } from "./test.setup";

const matcher = vi.hoisted(() => ({ previous: false, calls: 0 }));

vi.mock("./model/placeMatcher", async (original) => {
  const current = await original<typeof import("./model/placeMatcher")>();
  const { matchVenue } = await import("./placeMatcher.previous.test.helpers");
  const either: typeof matchVenue = (...args) => {
    matcher.calls++;
    return (matcher.previous ? matchVenue : current.matchVenue)(...args);
  };
  return { ...current, matchVenue: either };
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  matcher.previous = false;
  vi.useRealTimers();
});

const METRES = 1 / 111_195;
const WEST = { lng: AREA.east - 0.0001 };
const EAST = { lng: AREA.east + 0.0001 };
const COVERAGE = { ...AREA, north: 40 };
const NEXT_DOOR = { ...COVERAGE, west: AREA.east, east: AREA.east + 1 };

const sent = fc.record({
  id: fc.nat(7),
  name: fc.constantFrom("Cafe", "Café", "Cafe Bar", "Bar"),
  metres: fc.constantFrom(0, 30, 200, 2_000, 60_000),
  locality: fc.constantFrom("Lisboa", "Unlisted"),
  foursquareRef: fc.option(fc.constantFrom("a".repeat(24), "b".repeat(24)), {
    nil: undefined,
  }),
});

const delivery = fc.record({
  provider: fc.constantFrom("overture", "foursquare"),
  release: fc.constantFrom(0, 1, 2),
  nextDoor: fc.boolean(),
  size: fc.integer({ min: 1, max: 4 }),
  records: fc.uniqueArray(sent, {
    minLength: 1,
    maxLength: 6,
    selector: ({ id }) => id,
  }),
});
type Delivery = typeof delivery extends fc.Arbitrary<infer T> ? T : never;

const FOURSQUARE_RELEASES = ["2026-10-20", "2026-11-17", "2026-12-17"];

const datasetFor = ({
  provider,
  release,
  nextDoor,
  size,
  records,
}: Delivery) => {
  const overture = provider === "overture";
  const places: SentPlace[] = records.map(
    ({ id, metres, foursquareRef, ...facts }) =>
      cafe(overture ? `o${id}` : String(id).padStart(24, "f"), {
        ...facts,
        lat: 38.72 + metres * METRES,
        ...(nextDoor ? EAST : WEST),
        ...(overture && foursquareRef !== undefined ? { foursquareRef } : {}),
      }),
  );
  return datasetOf(places, {
    provider,
    size,
    release: overture
      ? Object.values(RELEASES)[release]
      : FOURSQUARE_RELEASES[release],
    coverage: nextDoor ? NEXT_DOOR : COVERAGE,
  });
};

async function seedCatalog(t: TestBackend, crowd: number) {
  await seedLisbon(t);
  await insertPlace(t, "Cafe", { ...WEST, appleId: "I1", city: "Porto" });
  const bar = await insertPlace(t, "Bar", { ...WEST, status: "hidden" });
  await insertPlace(t, "Cafe Bar", {
    ...WEST,
    mergedInto: bar,
    status: "hidden",
  });
  await t.run((ctx) =>
    addVenues(ctx, crowd, () => ({ city: "Elsewhere", lng: 100 })),
  );
}

async function imported(
  previous: boolean,
  crowd: number,
  deliveries: Delivery[],
) {
  matcher.previous = previous;
  const t = newConvexTest();
  await seedCatalog(t, crowd);
  const runs = [];
  for (const sending of [...deliveries, deliveries[deliveries.length - 1]]) {
    const dataset = await datasetFor(sending);
    const predicted = await previewDataset(t, dataset);
    const { state, counts, dismissedReviews } = await importDataset(t, dataset);
    expect(counts).toEqual(predicted);
    runs.push({ state, counts, dismissedReviews });
  }
  return { runs, catalog: await catalogOf(t) };
}

describe("imports with and without the text searches", () => {
  it("preview, write, repeat and refuse the same", async () => {
    const seen = new Set<string>();
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(0, 0, 0, CAP - 3, CAP, CAP + 5),
        fc.array(delivery, { minLength: 1, maxLength: 3 }),
        async (crowd, deliveries) => {
          const before = await imported(true, crowd, deliveries);
          const after = await imported(false, crowd, deliveries);
          expect(after.runs).toEqual(before.runs);
          const { placeMatchReviews: old, ...oldCatalog } = before.catalog;
          const { placeMatchReviews: now, ...catalog } = after.catalog;
          expect(catalog).toEqual(oldCatalog);
          const settled = (rows: typeof old) =>
            (rows as { reason: string; placeIds: string[] }[]).map(
              ({ placeIds, ...row }) =>
                row.reason === "incomplete_candidates"
                  ? { ...row, listed: placeIds.length }
                  : { ...row, placeIds },
            );
          expect(settled(now)).toEqual(settled(old));
          for (const { counts } of after.runs)
            for (const [section, tally] of Object.entries(counts))
              for (const [name, value] of Object.entries(tally))
                if (value > 0) seen.add(`${section}.${name}`);
        },
      ),
      { numRuns: Math.min(fc.readConfigureGlobal().numRuns ?? 60, 60) },
    );
    expect(matcher.calls).toBeGreaterThan(0);
    expect([...seen]).toEqual(
      expect.arrayContaining([
        "venues.existing",
        "venues.matched",
        "venues.created",
        "venues.outdated",
        "venues.conflict",
        "matching.ambiguousMatches",
        "matching.incompleteCandidates",
        "matching.unknownCities",
      ]),
    );
  }, 120_000);
});
