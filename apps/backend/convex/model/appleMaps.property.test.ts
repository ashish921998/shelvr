import * as fc from "fast-check";
import { expect, it } from "vitest";
import { appleMapsFind } from "./appleMaps";
import { placeKey } from "./plan";
import { readStatedArea } from "./tripCountries";

const TOWNS = [
  ["New York", "New York", "US", 40.76, -73.98],
  ["Brooklyn", "New York", "US", 40.71, -73.96],
  ["Buffalo", "New York", "US", 42.89, -78.88],
  ["Boston", "Massachusetts", "US", 42.36, -71.06],
  ["Cambridge", "Massachusetts", "US", 42.37, -71.11],
  ["Georgetown", "Texas", "US", 30.63, -97.68],
  ["London", "England", "GB", 51.51, -0.12],
  ["Croydon", "England", "GB", 51.37, -0.1],
  ["Paris", "Île-de-France", "FR", 48.86, 2.35],
] as const;

const venue = fc
  .record({
    name: fc.constantFrom("Mak", "Mak Cafe", "The Old Mak"),
    town: fc.constantFrom(...TOWNS),
    hasCountry: fc.boolean(),
  })
  .map(({ name, town, hasCountry }) => {
    const [locality, administrativeArea, countryCode, lat, lng] = town;
    return {
      name,
      id: `${name} ${locality}`,
      poiCategory: "Cafe",
      ...(hasCountry ? { countryCode } : {}),
      structuredAddress: { locality, administrativeArea },
      coordinate: { latitude: lat, longitude: lng },
    };
  });

const save = fc.record({
  venues: fc.uniqueArray(venue, { selector: ({ id }) => id, maxLength: 5 }),
  cities: fc.subarray(["New York", "Brooklyn", "Boston", "London", "Paris"], {
    maxLength: 3,
  }),
  clue: fc.constantFrom(
    "",
    "Soho",
    "Georgetown",
    "Brooklyn",
    "New York",
    "Williamsburg, New York",
    "Croydon, London",
    "Paris, France",
    "France",
    "England",
    "Cotswolds, England",
    "Hill Country, Texas",
    "Boston, Massachusetts",
  ),
});

it("moves the usual pick only for a place that fits the stated area as well", async () => {
  await fc.assert(
    fc.asyncProperty(save, async ({ venues, cities, clue }) => {
      const stated = readStatedArea(
        clue,
        cities.length === 1 ? cities[0] : undefined,
      );
      const find = async (
        context?: typeof stated & { cities: string[] },
        hasBranchClue = clue !== "",
      ) => {
        const found = await appleMapsFind(
          "t",
          {
            target: "place",
            name: "Mak",
            hasBranchClue,
            context,
          },
          "Mak",
          undefined,
          async (input) => {
            const only = new URL(String(input)).searchParams.get(
              "limitToCountries",
            );
            return Response.json({
              results: venues.filter(
                ({ countryCode }) => only === null || countryCode === only,
              ),
            });
          },
        );
        const id =
          found === null || found === "unavailable" ? null : found.appleId;
        return venues.find((place) => place.id === id);
      };
      const plain = await find(undefined, false);
      const branch = await find();
      const picked = await find({ ...stated, cities });
      if (picked?.id === plain?.id) return;
      const areas = (place: typeof plain) => {
        const { locality, administrativeArea } = place!.structuredAddress;
        return [locality, administrativeArea].map(placeKey);
      };
      const isOutside = (place: typeof plain) =>
        (stated.country !== undefined &&
          place?.countryCode !== undefined &&
          place.countryCode !== stated.country) ||
        (stated.towns.some((town) => cities.map(placeKey).includes(town)) &&
          cities.includes(place!.structuredAddress.locality) &&
          !areas(place).some((area) => stated.towns.includes(area)));
      expect(clue).not.toBe("");
      expect(picked).toBeDefined();
      if (!isOutside(plain)) expect(isOutside(picked)).toBe(false);
      const isStated =
        (stated.country === undefined ||
          plain?.countryCode === stated.country) &&
        stated.towns.every((town) => areas(plain)[0] === town);
      if (!isOutside(plain)) expect(isStated).toBe(false);
      if (picked?.id === branch?.id) return;
      expect(isOutside(branch)).toBe(true);
      expect(isOutside(picked)).toBe(false);
      if (cities.length === 0) return;
      expect(picked?.name).toBe("Mak");
      expect(stated.towns).toContain(areas(picked)[0]);
    }),
    { numRuns: 1000 },
  );
});
