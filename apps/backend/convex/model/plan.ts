import { type Infer, v } from "convex/values";
import { clipText } from "./clipText";

export const MAX_PLAN_ITEMS = 60;
export const MAX_PLAN_PLACES = 5;
export const PLAN_SHARE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_NAME_CHARS = 80;
export const MAX_AREA_CHARS = 60;
export const MAX_WHY_CHARS = 140;
export const MAX_PLACE_NAME_CHARS = MAX_NAME_CHARS;

export const planSourceValidator = v.object({
  itemId: v.id("items"),
  savedAt: v.number(),
  title: v.optional(v.string()),
  description: v.optional(v.string()),
  siteName: v.optional(v.string()),
  pins: v.optional(
    v.array(v.object({ name: v.string(), lat: v.number(), lng: v.number() })),
  ),
  places: v.array(v.string()),
});

export type PlanSource = Infer<typeof planSourceValidator>;

export const planPlaceValidator = v.object({
  name: v.string(),
  area: v.optional(v.string()),
  why: v.string(),
  itemId: v.id("items"),
});

export type PlanPlace = Infer<typeof planPlaceValidator>;

export function shuffled<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function clip(text: string, max: number): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  return trimmed.length <= max ? trimmed : `${clipText(trimmed, max - 1)}…`;
}

export function squash(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function distinctive(word: string): boolean {
  return word.length >= (/^[a-z0-9]+$/.test(word) ? 3 : 2);
}

const GENERIC_WORDS = new Set([
  "the",
  "and",
  "bar",
  "cafe",
  "coffee",
  "restaurant",
  "kitchen",
  "bistro",
  "grill",
  "bakery",
  "pizza",
  "pizzeria",
  "club",
  "house",
  "room",
  "lounge",
  "cocktail",
  "cocktails",
  "wine",
  "brunch",
  "diner",
  "tavern",
  "pub",
  "trattoria",
  "osteria",
  "taqueria",
  "eatery",
  "shop",
  "spot",
]);

function splitWords(text: string): string[] {
  return text
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .map(squash)
    .filter(Boolean);
}

const APOSTROPHES = /['\u2019\u02bc]/g;

export function wordsOf(text: string): string[] {
  return splitWords(text.replace(APOSTROPHES, ""));
}

function hasDistinctiveWords(name: string): boolean {
  return distinctive(
    wordsOf(name)
      .filter((word) => !GENERIC_WORDS.has(word))
      .join(""),
  );
}

export function placeKey(name: string): string {
  return squash(clip(name, MAX_NAME_CHARS));
}

function tidyArea(area: string): string {
  return clip(area, MAX_AREA_CHARS)
    .split(",")
    .map((part) => part.trim())
    .filter((part) => wordsOf(part).length > 0)
    .join(", ");
}

const STREET_SUFFIXES = new Set([
  "street",
  "st",
  "road",
  "rd",
  "avenue",
  "ave",
  "lane",
  "ln",
  "boulevard",
  "blvd",
  "drive",
  "dr",
]);
const STREET_PREFIXES = new Set(["calle", "rue", "via", "strasse"]);

export function isAddressPart(part: string): boolean {
  if (/^\s*\p{N}/u.test(part)) return true;
  const words = wordsOf(part);
  if (words.length < 2) return false;
  return (
    STREET_SUFFIXES.has(words[words.length - 1]) ||
    STREET_PREFIXES.has(words[0])
  );
}

/** Stored map labels may include an area after the name. */
export function splitSavedPlace(value: string): { name: string; area: string } {
  const [name, ...area] = value.split(",");
  return { name: name.trim(), area: area.join(",").trim() };
}

export function isGenericPlaceName(name: string): boolean {
  const words = wordsOf(name);
  return (
    words.every((word) => /^\d+$/.test(word)) ||
    words.every((word) => GENERIC_WORDS.has(word))
  );
}

export function isStreetAddress(name: string): boolean {
  const words = wordsOf(name);
  if (
    ["burger", "burgers", "cafe", "bar", "restaurant", "bakery"].includes(
      words.at(-1) ?? "",
    )
  )
    return false;
  const startsWithNumber = /^#?\d/.test(name);
  const hasStreetWord = words.some(
    (word) => STREET_SUFFIXES.has(word) || STREET_PREFIXES.has(word),
  );
  return (
    (startsWithNumber && hasStreetWord) ||
    (words.length > 2 && STREET_PREFIXES.has(words[0]))
  );
}

const LANDMARK_WORDS = new Set([
  "tower",
  "torre",
  "museum",
  "museu",
  "museo",
  "de",
  "da",
  "do",
  "of",
  "la",
  "el",
]);
const PLACE_KINDS: Record<string, string> = {
  tower: "tower",
  torre: "tower",
  museum: "museum",
  museu: "museum",
  museo: "museum",
  cafe: "cafe",
  coffee: "cafe",
  bar: "bar",
  restaurant: "restaurant",
  bakery: "bakery",
  burger: "burger",
  burgers: "burger",
};

function aliasKind(name: string): string {
  return [
    ...new Set(
      wordsOf(name)
        .map((word) => PLACE_KINDS[word])
        .filter(Boolean),
    ),
  ]
    .sort()
    .join(":");
}

function aliasWords(name: string): string[] {
  return [
    ...new Set(
      wordsOf(name).filter(
        (word) =>
          word.length >= 3 &&
          !GENERIC_WORDS.has(word) &&
          !LANDMARK_WORDS.has(word),
      ),
    ),
  ].sort();
}

function oneEditApart(a: string, b: string): boolean {
  if (a.length < 4 || b.length < 4) return a === b;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function pinKey(place: PlanPlace, sources: PlanSource[]): string | undefined {
  const key = placeKey(place.name);
  const pins = sources
    .flatMap((source) => source.pins ?? [])
    .filter((pin) => placeKey(splitSavedPlace(pin.name).name) === key);
  const positions = new Set(
    pins.map((pin) => `${pin.lat.toFixed(6)}:${pin.lng.toFixed(6)}`),
  );
  // Conflicting pins cannot establish identity.
  return positions.size === 1 ? [...positions][0] : undefined;
}

/** Merge only matching saved map positions with supporting name similarity; never nearby businesses or name-only guesses. */
export function uniqueUnvisitedPlaces<T extends PlanPlace>(
  places: T[],
  sources: PlanSource[],
  been: ReadonlySet<string>,
): T[] {
  const groups: {
    place: T;
    position?: string;
    words: string[];
    kind: string;
    visited: boolean;
  }[] = [];
  for (const place of places) {
    const position = pinKey(place, sources);
    const words = aliasWords(place.name);
    const kind = aliasKind(place.name);
    const visited = been.has(placeKey(place.name));
    const existing =
      position === undefined
        ? undefined
        : groups.find(
            (group) =>
              group.position === position &&
              (kind === "" || group.kind === "" || kind === group.kind) &&
              words.length > 0 &&
              words.length === group.words.length &&
              words.every((word, index) =>
                oneEditApart(word, group.words[index]),
              ),
          );
    if (existing) existing.visited ||= visited;
    else groups.push({ place, position, words, kind, visited });
  }
  return groups.filter((group) => !group.visited).map((group) => group.place);
}

/** Shuffle stored candidates, never infer a new place from the save's text. */
export function suggestSavedPlaces(
  sources: PlanSource[],
  been: ReadonlySet<string>,
): PlanPlace[] {
  const candidates = sources.flatMap((source) => {
    const seen = new Set<string>();
    return source.places.flatMap<PlanPlace>((value) => {
      const saved = splitSavedPlace(value);
      const name = clip(saved.name, MAX_NAME_CHARS);
      const key = placeKey(name);
      if (
        isStreetAddress(saved.name) ||
        !hasDistinctiveWords(name) ||
        seen.has(key)
      )
        return [];
      seen.add(key);
      const area = tidyArea(saved.area);
      return [
        {
          name,
          ...(area !== "" ? { area } : {}),
          why: clip(
            source.description?.trim() || source.title?.trim() || saved.name,
            MAX_WHY_CHARS,
          ),
          itemId: source.itemId,
        },
      ];
    });
  });
  return shuffled(uniqueUnvisitedPlaces(candidates, sources, been));
}
