import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { Id } from "../_generated/dataModel";
import {
  CITY_CONFIRM_KM,
  pickCity,
  type CityCandidate,
  type CityEvidence,
} from "./cityResolution";
import { distanceKm } from "./trip";

const city = (
  id: string,
  lat: number,
  lng: number,
  region?: { region?: string; regionCode?: string },
): CityCandidate => ({ _id: id as Id<"cities">, lat, lng, ...region });

const OREGON = city("pdx", 45.5152, -122.6784, {
  region: "Oregon",
  regionCode: "US-OR",
});
const MAINE = city("pwm", 43.6591, -70.2568, {
  region: "Maine",
  regionCode: "US-ME",
});
const NO_REGION = city("lis", 38.7223, -9.1393);

const portland = (evidence: Partial<CityEvidence> = {}): CityEvidence => ({
  name: "Portland",
  countryCode: "US",
  ...evidence,
});

describe("pickCity", () => {
  it.each([
    ["region name", { region: "Oregon" }, "pdx"],
    ["region code", { region: "US-ME" }, "pwm"],
    ["subdivision code", { region: "or" }, "pdx"],
    ["point", { point: { lat: 45.52, lng: -122.68 } }, "pdx"],
    ["point in Maine", { point: { lat: 43.66, lng: -70.25 } }, "pwm"],
  ])("tells the two Portlands apart by %s", (_, evidence, id) => {
    expect(pickCity([OREGON, MAINE], portland(evidence))).toEqual({
      cityId: id,
    });
  });

  it("leaves two same-named cities with only a name unresolved", () => {
    expect(pickCity([OREGON, MAINE], portland())).toEqual({
      cityId: null,
      reason: "unconfirmed",
    });
  });

  it("never lands a Maine record on the only seeded Portland", () => {
    for (const evidence of [
      { region: "Maine" },
      { point: { lat: 43.66, lng: -70.25 } },
      {},
    ])
      expect(pickCity([OREGON], portland(evidence)).cityId).toBeNull();
  });

  it("refuses a sole candidate whose region or point contradicts", () => {
    expect(
      pickCity(
        [OREGON],
        portland({ region: "Oregon", point: { lat: 43.66, lng: -70.25 } }),
      ).cityId,
    ).toBeNull();
    expect(
      pickCity(
        [OREGON],
        portland({ region: "Maine", point: { lat: 45.52, lng: -122.68 } }),
      ).cityId,
    ).toBeNull();
  });

  it("resolves a city with no region on file by its point only", () => {
    const evidence = { name: "Lisbon", countryCode: "PT" };
    expect(
      pickCity([NO_REGION], { ...evidence, region: "Lisboa" }).cityId,
    ).toBeNull();
    expect(
      pickCity([NO_REGION], {
        ...evidence,
        region: "Lisboa",
        point: { lat: 38.71, lng: -9.14 },
      }),
    ).toEqual({ cityId: "lis" });
  });

  it("needs a country before a region can confirm", () => {
    expect(
      pickCity([OREGON], { name: "Portland", region: "Oregon" }).cityId,
    ).toBeNull();
  });

  it("treats a blank region as no region", () => {
    expect(
      pickCity([OREGON], portland({ region: "  ", point: OREGON })),
    ).toEqual({ cityId: "pdx" });
  });

  it("keeps the nearest of several confirmed cities", () => {
    const near = city("near", 10, 10.1);
    const far = city("far", 10, 10.3);
    expect(
      pickCity([far, near], {
        name: "Twin",
        countryCode: "XX",
        point: { lat: 10, lng: 10 },
      }),
    ).toEqual({ cityId: "near" });
  });

  it("leaves equidistant candidates unresolved", () => {
    const west = city("west", 0, -0.2);
    const east = city("east", 0, 0.2);
    expect(
      pickCity([west, east], {
        name: "Twin",
        countryCode: "XX",
        point: { lat: 0, lng: 0 },
      }),
    ).toEqual({ cityId: null, reason: "ambiguous" });
  });

  it("leaves two cities that share a name and a region unresolved", () => {
    const a = city("a", 1, 1, { regionCode: "XX-AA" });
    const b = city("b", 2, 2, { regionCode: "XX-AA" });
    expect(
      pickCity([a, b], { name: "Same", countryCode: "XX", region: "AA" }),
    ).toEqual({ cityId: null, reason: "ambiguous" });
  });

  it.each([
    { lat: 45.52, lng: 237.33 },
    { lat: 91, lng: -122.68 },
    { lat: -90.5, lng: -122.68 },
    { lat: 45.52, lng: -180.01 },
    { lat: Number.NaN, lng: -122.68 },
    { lat: 45.52, lng: Number.NaN },
    { lat: Number.POSITIVE_INFINITY, lng: -122.68 },
    { lat: 45.52, lng: Number.NEGATIVE_INFINITY },
  ])("refuses the point %o before measuring it", (point) => {
    expect(pickCity([OREGON, MAINE], portland({ point }))).toEqual({
      cityId: null,
      reason: "invalid_point",
    });
  });

  it("returns no_candidates when nothing is named", () => {
    expect(pickCity([], portland({ region: "Oregon" }))).toEqual({
      cityId: null,
      reason: "no_candidates",
    });
  });
});

const coordinate = fc.record({
  lat: fc.double({ min: -60, max: 60, noNaN: true }),
  lng: fc.double({ min: -170, max: 170, noNaN: true }),
});

const candidates = fc.uniqueArray(
  fc.record({
    id: fc.string({ minLength: 1, maxLength: 4 }),
    at: coordinate,
    regionCode: fc.option(fc.constantFrom("XX-AA", "XX-BB"), {
      nil: undefined,
    }),
  }),
  { minLength: 1, maxLength: 6, selector: (c) => c.id },
);

const evidence = fc.record({
  region: fc.option(fc.constantFrom("AA", "BB", "XX-AA", "Zed"), {
    nil: undefined,
  }),
  point: fc.option(coordinate, { nil: undefined }),
});

describe("pickCity properties", () => {
  const build = (
    list: {
      id: string;
      at: { lat: number; lng: number };
      regionCode?: string;
    }[],
  ) =>
    list.map(({ id, at, regionCode }) =>
      city(id, at.lat, at.lng, regionCode ? { regionCode } : undefined),
    );

  it("never resolves farther than the confirm radius from a given point", () => {
    fc.assert(
      fc.property(candidates, evidence, (list, found) => {
        const cities = build(list);
        const result = pickCity(cities, {
          name: "X",
          countryCode: "XX",
          ...found,
        });
        if (result.cityId === null || !found.point) return;
        const chosen = cities.find((c) => c._id === result.cityId);
        expect(chosen).toBeDefined();
        expect(distanceKm(found.point, chosen!)).toBeLessThanOrEqual(
          CITY_CONFIRM_KM,
        );
      }),
    );
  });

  it("gives the same answer when a city is listed under several spellings", () => {
    fc.assert(
      fc.property(candidates, evidence, (list, found) => {
        const cities = build(list);
        const ask = { name: "X", countryCode: "XX", ...found };
        expect(pickCity([...cities, ...cities], ask)).toEqual(
          pickCity(cities, ask),
        );
      }),
    );
  });

  it("never resolves from a name alone, or a region without a country", () => {
    fc.assert(
      fc.property(candidates, evidence, (list, found) => {
        const cities = build(list);
        expect(
          pickCity(cities, { name: "X", countryCode: "XX" }).cityId,
        ).toBeNull();
        expect(
          pickCity(cities, { name: "X", region: found.region }).cityId,
        ).toBeNull();
      }),
    );
  });

  it("never picks a city whose region contradicts the record", () => {
    fc.assert(
      fc.property(candidates, evidence, (list, found) => {
        const cities = build(list);
        const result = pickCity(cities, {
          name: "X",
          countryCode: "XX",
          ...found,
        });
        const chosen = cities.find((c) => c._id === result.cityId);
        if (!chosen?.regionCode || !found.region) return;
        expect(["XX-AA", "AA"].includes(found.region)).toBe(
          chosen.regionCode === "XX-AA",
        );
      }),
    );
  });
});
