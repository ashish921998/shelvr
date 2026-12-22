import { describe, expect, it } from "vitest";

import { clusterPlaces, dropStrays, keepNearby, tripPlaceCap } from "./trip";

const ALFAMA = { lat: 38.7118, lng: -9.1303 };
const BELEM = { lat: 38.6976, lng: -9.2063 };

function near(base: { lat: number; lng: number }, step: number) {
  return { lat: base.lat + step * 0.001, lng: base.lng + step * 0.001 };
}

describe("clusterPlaces", () => {
  it("puts each neighbourhood on its own day", () => {
    const points = [
      near(ALFAMA, 0),
      near(BELEM, 0),
      near(ALFAMA, 1),
      near(BELEM, 1),
      near(ALFAMA, 2),
    ];
    const days = clusterPlaces(points, 2, 5);
    expect(new Set([days[0], days[2], days[4]]).size).toBe(1);
    expect(new Set([days[1], days[3]]).size).toBe(1);
    expect(days[0]).not.toBe(days[1]);
  });

  it("never puts more than capacity on a day", () => {
    const points = Array.from({ length: 6 }, (_, i) => near(ALFAMA, i));
    const days = clusterPlaces(points, 2, 3);
    expect(days.filter((d) => d === 0)).toHaveLength(3);
    expect(days.filter((d) => d === 1)).toHaveLength(3);
  });

  it("gives the same days for the same places", () => {
    const points = [near(ALFAMA, 0), near(BELEM, 0), near(ALFAMA, 3)];
    expect(clusterPlaces(points, 2, 5)).toEqual(clusterPlaces(points, 2, 5));
  });
});

describe("tripPlaceCap", () => {
  it("scales with the days, never below a packed 5-day trip", () => {
    expect(tripPlaceCap(1)).toBe(35);
    expect(tripPlaceCap(5)).toBe(35);
    expect(tripPlaceCap(10)).toBe(70);
    expect(tripPlaceCap(15)).toBe(105);
  });
});

describe("keepNearby", () => {
  const PORTO = { lat: 41.1579, lng: -8.6291 };

  it("drops a same-name place in another city", () => {
    expect(keepNearby([ALFAMA, PORTO, null], ALFAMA)).toEqual([
      ALFAMA,
      null,
      null,
    ]);
  });

  it("measures from the median when the city is unknown", () => {
    expect(keepNearby([ALFAMA, BELEM, PORTO], null)).toEqual([
      ALFAMA,
      BELEM,
      null,
    ]);
  });
});

describe("dropStrays", () => {
  const MICHIGAN = { lat: 43.7858, lng: -85.5028 };

  it("drops a pin far from the other three", () => {
    expect(
      dropStrays([near(ALFAMA, 0), near(ALFAMA, 1), BELEM, MICHIGAN, null]),
    ).toEqual([near(ALFAMA, 0), near(ALFAMA, 1), BELEM, null, null]);
  });

  it("keeps two places that are far apart, with nothing to say which is wrong", () => {
    expect(dropStrays([ALFAMA, MICHIGAN])).toEqual([ALFAMA, MICHIGAN]);
  });
});
