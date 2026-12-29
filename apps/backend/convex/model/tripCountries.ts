import { placeKey } from "./plan";
import countries from "./tripCountries.json";

const names: Readonly<Record<string, string>> = countries;

export const TRIP_COUNTRY_CODES = Object.keys(names);
export const MAX_TRIP_COUNTRIES = 12;
export const MAX_TRIP_COVER_CHARS = 96_000;

export function countryName(code: string): string | undefined {
  return Object.hasOwn(names, code) ? names[code] : undefined;
}

const OTHER_NAMES: Readonly<Record<string, string>> = {
  USA: "US",
  "United States of America": "US",
  UK: "GB",
  England: "GB",
  Scotland: "GB",
  Wales: "GB",
  "Northern Ireland": "GB",
  "Great Britain": "GB",
  UAE: "AE",
  Turkey: "TR",
  "Czech Republic": "CZ",
  Korea: "KR",
  China: "CN",
  Macau: "MO",
  Holland: "NL",
  "The Netherlands": "NL",
  "The Philippines": "PH",
  "Ivory Coast": "CI",
};

const NAMES_SHARED_WITH_ANOTHER_AREA = ["Georgia", "Vatican City", "Jersey"];

const COUNTRIES = new Map([
  ...TRIP_COUNTRY_CODES.map(
    (code) => [placeKey(countryName(code) ?? code), code] as const,
  ),
  ...Object.entries(OTHER_NAMES).map(
    ([name, code]) => [placeKey(name), code] as const,
  ),
]);
for (const name of NAMES_SHARED_WITH_ANOTHER_AREA)
  COUNTRIES.delete(placeKey(name));

const TOWNS_BY_OTHER_NAME = new Map(
  [
    ["New York City", "New York"],
    ["NYC", "New York"],
    ["Washington DC", "Washington"],
    ["Jersey", "New Jersey"],
  ].map(([name, town]) => [placeKey(name), placeKey(town)]),
);

export function townKey(name: string): string {
  const key = placeKey(name);
  return TOWNS_BY_OTHER_NAME.get(key) ?? key;
}

export type StatedArea = { country?: string; towns: string[] };

export function readStatedArea(area: string, sourceCity?: string): StatedArea {
  const parts = area
    .split(",")
    .map((part) => townKey(part.replace(/\S*\p{N}\S*/gu, "")))
    .filter((part) => part !== "");
  const country = COUNTRIES.get(parts.at(-1) ?? "");
  const local = country === undefined ? parts : parts.slice(0, -1);
  const source = sourceCity === undefined ? undefined : townKey(sourceCity);
  return {
    towns: local.filter((part) => part !== source),
    ...(country === undefined || local.some((part) => part === source)
      ? {}
      : { country }),
  };
}
