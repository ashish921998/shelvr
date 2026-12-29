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

it("replaces the usual pick only when it contradicts the stated area", async () => {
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
      const first = await find();
      const picked = await find({ ...stated, cities });
      if (picked?.id === first?.id) return;
      const plain = await find(undefined, false);
      const isStated = (place: typeof first) =>
        place !== undefined &&
        (stated.country === undefined ||
          place.countryCode === stated.country ||
          (place.countryCode === undefined && stated.towns.length > 0)) &&
        stated.towns.every((town) =>
          [
            place.structuredAddress.locality,
            place.structuredAddress.administrativeArea,
          ]
            .map(placeKey)
            .includes(town),
        );
      const areListed =
        stated.towns.length > 0 &&
        stated.towns.every((town) => cities.map(placeKey).includes(town));
      if (
        picked?.id === plain?.id &&
        (isStated(plain) || (areListed && !isStated(first)))
      )
        return;
      const { locality, administrativeArea } = first!.structuredAddress;
      const isAbroad = (place: typeof first) =>
        stated.country !== undefined &&
        place?.countryCode !== undefined &&
        place.countryCode !== stated.country;
      const isInOtherCity =
        cities.includes(locality) &&
        ![locality, administrativeArea].some((area) =>
          stated.towns.includes(placeKey(area)),
        );
      expect(isAbroad(first) || isInOtherCity).toBe(true);
      expect(isAbroad(picked)).toBe(false);
      if (cities.length === 0) return;
      const [from, to] = [first!, picked!].map(({ coordinate }) => ({
        lat: coordinate.latitude,
        lng: coordinate.longitude,
      }));
      expect(picked?.name).toBe("Mak");
      expect(keepNearby([to], from)).toEqual([null]);
      expect(stated.towns).toContain(
        placeKey(picked?.structuredAddress.locality ?? ""),
      );
    }),
    { numRuns: 1000 },
  );
});
