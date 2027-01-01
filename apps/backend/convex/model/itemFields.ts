import { type Infer, v } from "convex/values";

import { CURATED_KINDS, CUISINES, PLACE_FEATURES } from "./placeKinds";
import { placeKey, squash } from "./plan";
import { countryName } from "./tripCountries";

export const INTENT_KINDS = [
  "open_url",
  "copy",
  "web_search",
  "open_maps",
  "call",
  "email",
  "message",
  "add_event",
] as const;

export type IntentKind = (typeof INTENT_KINDS)[number];

export const intentKindValidator = v.union(
  ...INTENT_KINDS.map((kind) => v.literal(kind)),
);

export const intentValidator = v.object({
  kind: intentKindValidator,
  label: v.string(),
  value: v.string(),
});

export const cuisineValidator = v.union(
  ...CUISINES.map((cuisine) => v.literal(cuisine)),
);

export const placeKindValidator = v.union(
  ...CURATED_KINDS.map((kind) => v.literal(kind)),
);

export const placeFeatureValidator = v.union(
  ...PLACE_FEATURES.map((feature) => v.literal(feature)),
);

export const placePinsValidator = v.array(
  v.object({
    name: v.string(),
    lat: v.number(),
    lng: v.number(),
    city: v.optional(v.string()),
    appleId: v.optional(v.string()),
    /** Apple Maps' point-of-interest category, e.g. "Bakery"; the Map tab's filters read it. */
    category: v.optional(v.string()),
    cuisine: v.optional(cuisineValidator),
  }),
);

export const appleVenueValidator = v.object({
  appleId: v.string(),
  category: v.string(),
  lat: v.number(),
  lng: v.number(),
  city: v.string(),
  district: v.optional(v.string()),
  regions: v.array(v.string()),
  streets: v.array(v.string()),
});

export type AppleVenue = Infer<typeof appleVenueValidator>;

export const confirmedPlacesValidator = v.array(
  v.object({
    pin: v.object({
      name: v.string(),
      lat: v.number(),
      lng: v.number(),
      city: v.optional(v.string()),
    }),
    venue: appleVenueValidator,
  }),
);

export type ConfirmedPlace = Infer<typeof confirmedPlacesValidator>[number];

export const placeLocationsValidator = v.array(
  v.object({ name: v.string(), location: v.string() }),
);

export const placeCuisinesValidator = v.array(
  v.object({ name: v.string(), cuisine: cuisineValidator }),
);

export function savedPlaceKey(
  name: string,
  cities?: readonly string[],
): string {
  return placeKey(normalizePlaceName(name, cities));
}

export function fullPlaceKey(name: string, cities?: readonly string[]): string {
  return squash(normalizePlaceName(name, cities));
}

function placeNamesByKey(
  places: readonly string[] | undefined,
  cities: readonly string[],
): Map<string, string> {
  const names = new Map<string, string>();
  for (const name of normalizePlaces(places, cities)) {
    const key = placeKey(name);
    if (key !== "" && !names.has(key)) names.set(key, name);
  }
  return names;
}

export function normalizePlaceLocations(
  cluesBestFirst: Infer<typeof placeLocationsValidator> | undefined,
  places: readonly string[] | undefined,
  cities: readonly string[] = [],
): Infer<typeof placeLocationsValidator> {
  const names = placeNamesByKey(places, cities);
  const locations = new Map<string, { name: string; location: string }>();
  for (const entry of cluesBestFirst ?? []) {
    const key = savedPlaceKey(entry.name, cities);
    const name = names.get(key);
    const location = entry.location.replace(/\s+/g, " ").trim();
    if (name && location && location.length <= 120 && !locations.has(key)) {
      locations.set(key, { name, location });
    }
  }
  return [...locations.values()];
}

export function normalizePlaceCuisines(
  entries: Infer<typeof placeCuisinesValidator> | undefined,
  places: readonly string[] | undefined,
  cities: readonly string[] = [],
): Infer<typeof placeCuisinesValidator> {
  const names = placeNamesByKey(places, cities);
  const cuisines = new Map<
    string,
    Infer<typeof placeCuisinesValidator>[number]
  >();
  for (const entry of entries ?? []) {
    const key = savedPlaceKey(entry.name, cities);
    const name = names.get(key);
    if (name && CUISINES.includes(entry.cuisine) && !cuisines.has(key))
      cuisines.set(key, { name, cuisine: entry.cuisine });
  }
  return [...cuisines.values()];
}

export const postMediaValidator = v.object({
  kind: v.union(v.literal("photo"), v.literal("video"), v.literal("gif")),
  imageUrl: v.string(),
  aspectRatio: v.number(),
});

export type PostMedia = Infer<typeof postMediaValidator>;

export const articleMediaValidator = v.object({
  ...postMediaValidator.fields,
  paragraph: v.number(),
});

export type ArticleMedia = Infer<typeof articleMediaValidator>;

export const failureReasonValidator = v.union(
  v.literal("not_found"),
  v.literal("error"),
  v.literal("image_too_large"),
);

export const enrichmentValidator = v.union(
  v.literal("partial"),
  v.literal("no_article"),
);

export function isTerminalFailure(
  reason: Infer<typeof failureReasonValidator> | undefined,
): boolean {
  return reason === "not_found" || reason === "image_too_large";
}

/** Convex actions are killed at 10 minutes; 15 leaves margin. */
export const PROCESSING_STALE_MS = 15 * 60 * 1000;

export function isStaleProcessing(
  item: { status: string; processingStartedAt?: number; _creationTime: number },
  now: number,
): boolean {
  if (item.status !== "processing") {
    return false;
  }
  const startedAt = item.processingStartedAt ?? item._creationTime;
  return startedAt < now - PROCESSING_STALE_MS;
}

export const MAX_ITEM_TITLE_CHARS = 200;

export const MAX_NOTE_TEXT_CHARS = 100_000;

export const MAX_ITEM_CITIES = 30;

const MAX_CITY_CHARS = 60;
const NOT_A_CITY = new Set(["unknown", "n/a", "none", "various", "online"]);

export function normalizeCities(raw: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const cities: string[] = [];
  for (const entry of raw ?? []) {
    const city = entry
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[.,;:!?]+$/, "")
      .trim();
    const key = city.toLowerCase();
    if (
      city === "" ||
      city.length > MAX_CITY_CHARS ||
      NOT_A_CITY.has(key) ||
      seen.has(key)
    ) {
      continue;
    }
    seen.add(key);
    cities.push(city);
    if (cities.length === MAX_ITEM_CITIES) break;
  }
  return cities;
}

const MAX_PLACE_COUNTRIES = 20;

export function normalizeCountries(
  raw: readonly string[] | undefined,
): string[] {
  const codes = new Set((raw ?? []).map((code) => code.trim().toUpperCase()));
  return codes.size <= MAX_PLACE_COUNTRIES &&
    [...codes].every((code) => countryName(code) !== undefined)
    ? [...codes]
    : [];
}

type PlacesIn = { places?: readonly string[]; placeCountries?: string[] };

export function countriesOfAll(sources: readonly PlacesIn[]): string[] {
  const countries = sources
    .filter(({ places }) => places?.length)
    .map(({ placeCountries }) => normalizeCountries(placeCountries));
  return countries.some((codes) => codes.length === 0)
    ? []
    : normalizeCountries(countries.flat());
}

export const MAX_ITEM_PLACES = 30;

const MAX_PLACE_CHARS = 80;

/** The place without a trailing ", <city>" qualifier, or null when it has none. Compares the whole city, so "Washington, D.C" works. */
export function withoutCitySuffix(place: string, city: string): string | null {
  const suffix = city.trim().toLowerCase();
  if (suffix === "" || !place.toLowerCase().endsWith(suffix)) return null;
  const head = place.slice(0, place.length - suffix.length).trimEnd();
  if (!head.endsWith(",")) return null;
  const name = head.slice(0, -1).trim();
  return name === "" ? null : name;
}

/** A sole source city is lookup context, not part of the venue's name. */
export function normalizePlaceName(
  raw: string,
  cities: readonly string[] = [],
): string {
  const place = raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.,;:!?]+$/, "")
    .trim();
  const sourceCities = normalizeCities(cities);
  if (sourceCities.length !== 1) return place;
  return withoutCitySuffix(place, sourceCities[0]) ?? place;
}

export function normalizePlaces(
  raw: readonly string[] | undefined,
  cities: readonly string[] = [],
): string[] {
  const seen = new Set<string>();
  const places: string[] = [];
  for (const entry of raw ?? []) {
    const place = normalizePlaceName(entry, cities);
    const key = place.toLowerCase();
    if (place === "" || place.length > MAX_PLACE_CHARS || seen.has(key)) {
      continue;
    }
    seen.add(key);
    places.push(place);
    if (places.length === MAX_ITEM_PLACES) break;
  }
  return places;
}
