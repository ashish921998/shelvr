import * as fc from "fast-check";
import { expect, it } from "vitest";
import { appleMapsFind } from "./appleMaps";
import { placeKey } from "./plan";
import { keepNearby } from "./trip";
import { readStatedArea } from "./tripCountries";

const TOWNS = [
  ["New York", "New York", "US", 40.76, -73.98],
  ["Brooklyn", "New York", "US", 40.71, -73.96],
  ["Buffalo", "New York", "US", 42.89, -78.88],
  ["Boston", "Massachusetts", "US", 42.36, -71.06],
  ["Georgetown", "Texas", "US", 30.63, -97.68],
  ["London", "England", "GB", 51.51, -0.12],
  ["Croydon", "England", "GB", 51.37, -0.1],
  ["Paris", "Île-de-France", "FR", 48.86, 2.35],
] as const;

const venue = fc
  .record({
    name: fc.constantFrom("Mak", "Mak Cafe"),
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
  cities: fc.subarray(["New York", "Boston", "London", "Paris"], {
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
  ),
});

it("changes Apple's first match only for a distant one, and never to a longer name", async () => {
  await fc.assert(
    fc.asyncProperty(save, async ({ venues, cities, clue }) => {
      const stated = readStatedArea(
        clue,
        cities.length === 1 ? cities[0] : undefined,
      );
      const find = async (context?: typeof stated & { cities: string[] }) => {
        const found = await appleMapsFind(
          "t",
          {
            target: "place",
            name: "Mak",
            hasBranchClue: stated.towns.length > 0,
            context,
          },
          "Mak",
          undefined,
          async () => Response.json({ results: venues }),
        );
        const id =
          found === null || found === "unavailable" ? null : found.appleId;
        return venues.find((place) => place.id === id);
      };
      const first = await find();
      const picked = await find({ ...stated, cities });
      if (picked?.id === first?.id) return;
      expect(first).toBeDefined();
      const point = ({ coordinate }: (typeof venues)[number]) => ({
        lat: coordinate.latitude,
        lng: coordinate.longitude,
      });
      const isDistant = (place: (typeof venues)[number], from = first!) =>
        keepNearby([point(place)], point(from))[0] === null;
      const isElsewhere =
        first!.countryCode !== undefined &&
        stated.country !== undefined &&
        first!.countryCode !== stated.country;
      if (isElsewhere && cities.length === 0) return;
      if (picked === undefined) {
        const isByListedCity = venues.some(
          (place) =>
            !isDistant(place) &&
            cities.some(
              (city) =>
                city === place.structuredAddress.locality ||
                city === place.structuredAddress.administrativeArea,
            ),
        );
        const exact = venues.filter(({ name }) => name === "Mak");
        const hasRival = exact.some((a) => exact.some((b) => isDistant(a, b)));
        expect(isByListedCity || hasRival).toBe(true);
        return;
      }
      expect(isDistant(picked)).toBe(true);
      if (first!.name === "Mak") expect(picked.name).toBe("Mak");
      const { locality, administrativeArea } = picked.structuredAddress;
      const isStated =
        stated.towns.some((town) =>
          [locality, administrativeArea].map(placeKey).includes(town),
        ) ||
        (stated.country !== undefined &&
          [undefined, stated.country].includes(picked.countryCode));
      const areCitiesFound = cities.every((city) =>
        venues.some(
          ({ structuredAddress: address }) =>
            city === address.locality || city === address.administrativeArea,
        ),
      );
      expect(isStated || (stated.towns.length === 0 && areCitiesFound)).toBe(
        true,
      );
    }),
    { numRuns: 1000 },
  );
});
