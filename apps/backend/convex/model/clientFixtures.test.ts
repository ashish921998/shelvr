import { expect, it } from "vitest";
import mapParity from "../../../ios/ShelvrKit/Tests/ShelvrKitTests/Fixtures/map-parity.json";
import mapPlaces from "../../../ios/ShelvrKit/Tests/ShelvrKitTests/Fixtures/map-places.json";
import cityPlanRules from "../../../ios/TestData/city-plan-rules.json";
import cityRules from "../../../ios/TestData/city-rules.json";
import libraryRetry from "../../../ios/TestData/library-retry.json";
import passportSections from "../../../ios/TestData/passport-sections.json";
import placeIdentity from "../../../ios/TestData/place-identity.json";
import sharedListPlaces from "../../../ios/TestData/shared-list-place-identity.json";
import { cityStampCounts } from "./cityStamps";
import { pairs, type DateStop } from "./datePlan";
import { isStaleProcessing } from "./itemFields";
import { placeKey } from "./plan";
import { nameWords, samePlace, sameTripPlace } from "./placeIdentity";
import { CUISINES } from "./placeKinds";
import { visitMatcher } from "./placeVisits";

const dateStops = (
  stops: readonly {
    name: string;
    lat: number;
    lng: number;
    slot: string;
    source: string;
  }[],
): DateStop[] =>
  stops.map((stop) => ({
    ...stop,
    slot: stop.slot === "first" ? "first" : "second",
    source: stop.source === "save" ? "save" : "suggested",
  }));

it("matches the shared-list place identity the Swift and Kotlin pickers use", () => {
  for (const { existing, candidate, matches } of sharedListPlaces) {
    expect(sameTripPlace(existing, candidate)).toBe(matches);
  }
});

it("splits and keys place names as the Swift and Kotlin apps do", () => {
  for (const { name, words, key } of placeIdentity.names) {
    expect([nameWords(name), placeKey(name)]).toEqual([words, key]);
  }
  for (const { a, b, same } of placeIdentity.namesakes) {
    expect(samePlace(a, b)).toBe(same);
  }
});

it("marks the map fixture's visited saves as the apps do", () => {
  expect(
    mapPlaces.saved
      .filter(visitMatcher(mapPlaces.visits, mapPlaces.saved))
      .map((place) => place.itemId),
  ).toEqual(mapPlaces.went);
});

it("lists the same cuisines as the apps' glyph table", () => {
  expect(Object.keys(mapParity.cuisines).sort()).toEqual([...CUISINES].sort());
});

it("pairs date stops as the apps' recorded rules do", () => {
  const stops = dateStops(cityPlanRules.date.stops);
  expect(
    cityPlanRules.pairs.map(([a, b]) => pairs(stops[a]!, stops[b]!)),
  ).toEqual(cityPlanRules.expected.pairs);
});

it("stamps the city pins the apps mark as visited", () => {
  const { pins, visits } = cityPlanRules.stamps;
  const visited = visitMatcher(visits, pins);
  expect(pins.flatMap((pin, index) => (visited(pin) ? [index] : []))).toEqual(
    cityPlanRules.expected.stamps,
  );
});

it("keys places as the apps' recorded rules do", () => {
  expect(cityRules.pins.map((pin) => placeKey(pin.name))).toEqual(
    cityRules.expected.keys,
  );
});

it("counts Passport cities and countries as the apps do", () => {
  const counts = cityStampCounts(
    passportSections.stamps,
    passportSections.cities,
  );
  expect({
    cities: counts.cities,
    countries: counts.countries.size,
  }).toEqual(passportSections.expected.counts);
});

it("treats a processing save as stuck when the apps offer a retry", () => {
  libraryRetry.saves.forEach((save, index) => {
    if (save.status !== "processing") return;
    expect(isStaleProcessing(save, libraryRetry.now)).toBe(
      libraryRetry.expected[index],
    );
  });
});
