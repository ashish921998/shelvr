import type { Doc, Id } from "../_generated/dataModel";
import {
  normalizeCities,
  savedPlaceKey,
  withoutCitySuffix,
} from "./itemFields";
import type { Cuisine } from "./placeKinds";
import {
  type Label,
  namesPin,
  parseLabel,
  type Removal,
  visibleItemPlaces,
} from "./placeRemovals";
import {
  isGenericPlaceName,
  isStreetAddress,
  placeKey,
  splitSavedPlace,
} from "./plan";
import { cityKey, distanceKm, SAME_PLACE_KM, tidyCity } from "./trip";

export type VenueSave = Pick<
  Doc<"items">,
  | "_creationTime"
  | "cities"
  | "places"
  | "placePins"
  | "intents"
  | "placesEdited"
  | "placeCuisines"
>;

type Pin = NonNullable<Doc<"items">["placePins"]>[number];

export type SourceKind = "name" | "pin" | "intent";

export type SourceRef = { kind: SourceKind; index: number };

export type Occurrence = {
  key: string;
  order: number;
  name: string;
  city?: string;
  point?: { lat: number; lng: number };
  appleId?: string;
  category?: string;
  cuisine?: Cuisine;
  corrected: boolean;
  hidden: boolean;
  cityConflict?: true;
  sources: SourceRef[];
};

export type ExclusionReason =
  | "removed"
  | "address"
  | "generic"
  | "locality"
  | "sensitive";

export type AmbiguityReason =
  | "catalog_duplicate"
  | "city_conflict"
  | "point_conflict"
  | "save_conflict";

export type CatalogRow = Pick<
  Doc<"places">,
  "_id" | "status" | "city" | "lat" | "lng"
>;

export type Resolution =
  | {
      status: "matched";
      placeId: Id<"places">;
      placeStatus: Doc<"places">["status"];
    }
  | { status: "candidate"; appleId: string }
  | { status: "ambiguous"; reason: AmbiguityReason }
  | { status: "missing_id" }
  | { status: "name_only" }
  | { status: "excluded"; reason: ExclusionReason };

const HOUSE_NUMBER = /^(?:#?\d+[a-z]?\s)|(?:\s\d+[a-z]?$)/i;

const SENSITIVE_CATEGORIES = new Set([
  "Hospital",
  "Pharmacy",
  "Police",
  "School",
]);

function openMapsIntents(save: VenueSave): { value: string; index: number }[] {
  return (save.intents ?? []).flatMap((intent, index) =>
    intent.kind === "open_maps" ? [{ value: intent.value, index }] : [],
  );
}

function resolvedCity(
  named: Named,
  cities: readonly string[],
): string | undefined {
  if (named.size === 1) return [...named.values()][0];
  if (named.size === 0 && cities.length === 1) return cities[0];
  return undefined;
}

type Named = Map<string, string>;

type Draft = {
  base: string;
  name: string;
  pin?: Pin;
  named: Named;
  sources: SourceRef[];
};

function labelCities(label: string, cities: readonly string[]): Named {
  const { area } = splitSavedPlace(label);
  const areaKeys = new Set(area.split(",").map(cityKey).filter(Boolean));
  return new Map(
    cities
      .filter(
        (city) =>
          withoutCitySuffix(label, city) !== null ||
          areaKeys.has(cityKey(city)),
      )
      .map((city) => [cityKey(city), city]),
  );
}

function pinCities(pin: Pin, cities: readonly string[]): Named {
  const named = labelCities(pin.name, cities);
  if (pin.city) named.set(cityKey(pin.city), tidyCity(pin.city));
  return named;
}

function fits(a: Named, b: Named): boolean {
  return new Set([...a.keys(), ...b.keys()]).size <= 1;
}

function joined(a: Named, b: Named): Named {
  return new Map([...a, ...b]);
}

function baseKey(name: string, cities: readonly string[]): string {
  return savedPlaceKey(name, cities);
}

function venueKey(label: string): string {
  return placeKey(splitSavedPlace(label).name);
}

function sameVenue(
  label: Label,
  other: { name: string; city?: string },
  cities: readonly string[],
): boolean {
  if (!namesPin(label, other, cities)) return false;
  const own = parseLabel(other.name, [...cities, other.city ?? ""]);
  if (other.city && label.area && !own.area) return false;
  return (
    label.cities.length === 0 ||
    own.cities.length === 0 ||
    own.cities.some((city) => label.cities.includes(city))
  );
}

function loosePin(
  name: string,
  pins: readonly Pin[],
  taken: readonly boolean[],
  cities: readonly string[],
): number {
  const named = labelCities(name, cities);
  const matches = pins.flatMap((pin, at) => {
    if (taken[at]) return [];
    const label = parseLabel(name, [...cities, pin.city ?? ""]);
    return label.key !== "" &&
      sameVenue(label, pin, cities) &&
      fits(named, pinCities(pin, cities))
      ? [at]
      : [];
  });
  return matches.length === 1 ? matches[0] : -1;
}

function looseDraft(
  value: string,
  drafts: readonly Draft[],
  cities: readonly string[],
  labelsOf: (draft: Draft) => { name: string; city?: string }[],
): Draft | undefined {
  const named = labelCities(value, cities);
  const matches = drafts.filter((draft) => {
    const label = parseLabel(value, [...cities, draft.pin?.city ?? ""]);
    return (
      label.key !== "" &&
      fits(draft.named, named) &&
      labelsOf(draft).every((other) =>
        sameVenue(label, other, [...cities, draft.pin?.city ?? ""]),
      )
    );
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export function unpairedNamesWithPin(
  save: VenueSave,
  occurrences: readonly Occurrence[],
): number {
  const pinKeys = new Set(
    (save.placePins ?? []).map((pin) => venueKey(pin.name)),
  );
  return occurrences.filter(
    (occurrence) =>
      !occurrence.point &&
      occurrence.sources.some((source) => source.kind === "name") &&
      pinKeys.has(venueKey(occurrence.name)),
  ).length;
}

function draftOccurrences(save: VenueSave, cities: readonly string[]): Draft[] {
  const pins = save.placePins ?? [];
  const pinKeys = pins.map((pin) => baseKey(pin.name, cities));
  const pinNamed = pins.map((pin) => pinCities(pin, cities));
  const pinTaken = pins.map(() => false);
  const drafts: Draft[] = [];
  const firstWithKey = (key: string, named: Named) =>
    key === ""
      ? undefined
      : drafts.find((draft) => draft.base === key && fits(draft.named, named));
  const labelsOf = (draft: Draft) =>
    draft.sources.map((source) => {
      if (source.kind === "pin") return pins[source.index];
      if (source.kind === "name")
        return { name: (save.places ?? [])[source.index] };
      return { name: (save.intents ?? [])[source.index].value };
    });
  const attach = (draft: Draft, source: SourceRef, named: Named) => {
    draft.sources.push(source);
    draft.named = joined(draft.named, named);
  };

  (save.places ?? []).forEach((name, index) => {
    const key = baseKey(name, cities);
    const named = labelCities(name, cities);
    const source: SourceRef = { kind: "name", index };
    const exact =
      key === ""
        ? -1
        : pinKeys.findIndex(
            (pinKey, at) =>
              !pinTaken[at] && pinKey === key && fits(named, pinNamed[at]),
          );
    const pinIndex =
      exact >= 0 ? exact : loosePin(name, pins, pinTaken, cities);
    if (pinIndex >= 0) {
      pinTaken[pinIndex] = true;
      drafts.push({
        base: key,
        name,
        pin: pins[pinIndex],
        named: joined(named, pinNamed[pinIndex]),
        sources: [source, { kind: "pin", index: pinIndex }],
      });
      return;
    }
    const earlier = firstWithKey(key, named);
    if (earlier) attach(earlier, source, named);
    else drafts.push({ base: key, name, named, sources: [source] });
  });

  pins.forEach((pin, index) => {
    if (pinTaken[index]) return;
    drafts.push({
      base: pinKeys[index],
      name: pin.name,
      pin,
      named: pinNamed[index],
      sources: [{ kind: "pin", index }],
    });
  });

  for (const { value, index } of openMapsIntents(save)) {
    const key = baseKey(value, cities);
    const named = labelCities(value, cities);
    const source: SourceRef = { kind: "intent", index };
    const earlier =
      firstWithKey(key, named) ?? looseDraft(value, drafts, cities, labelsOf);
    if (earlier) attach(earlier, source, named);
    else drafts.push({ base: key, name: value, named, sources: [source] });
  }
  return drafts;
}

function occurrenceKeys(drafts: readonly Draft[]): string[] {
  const seen = new Map<string, number>();
  return drafts.map((draft) => {
    const base = draft.base === "" ? "~" : draft.base;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}#${count}`;
  });
}

function hiddenSources(save: VenueSave, removals: readonly Removal[]) {
  const visible = visibleItemPlaces(save, removals);
  const shownPins = new Set(visible.placePins ?? []);
  const shownNames = new Set(visible.places ?? []);
  const shownIntents = new Set(visible.intents ?? []);
  return (source: SourceRef): boolean => {
    if (source.kind === "pin")
      return !shownPins.has((save.placePins ?? [])[source.index]);
    if (source.kind === "name")
      return !shownNames.has((save.places ?? [])[source.index]);
    return !shownIntents.has((save.intents ?? [])[source.index]);
  };
}

export function saveOccurrences(
  save: VenueSave,
  removals: readonly Removal[] = [],
): Occurrence[] {
  const cities = normalizeCities(save.cities);
  const drafts = draftOccurrences(save, cities);
  const keys = occurrenceKeys(drafts);
  const isHidden = hiddenSources(save, removals);
  const cuisines = new Map(
    (save.placeCuisines ?? []).map((row) => [
      baseKey(row.name, cities),
      row.cuisine,
    ]),
  );
  return drafts.map((draft, order) => {
    const { pin } = draft;
    const pinRef = draft.sources.find((source) => source.kind === "pin");
    const city = resolvedCity(draft.named, cities);
    const cuisine = pin?.cuisine ?? cuisines.get(draft.base);
    return {
      key: keys[order],
      order,
      name: draft.name,
      ...(city ? { city } : {}),
      ...(pin ? { point: { lat: pin.lat, lng: pin.lng } } : {}),
      ...(pin?.appleId ? { appleId: pin.appleId } : {}),
      ...(pin?.category ? { category: pin.category } : {}),
      ...(cuisine ? { cuisine } : {}),
      corrected: save.placesEdited === true,
      hidden: pinRef ? isHidden(pinRef) : draft.sources.every(isHidden),
      ...(draft.named.size > 1 ? { cityConflict: true as const } : {}),
      sources: draft.sources,
    };
  });
}

export type SourceAudit = { unclaimed: number; claimedTwice: number };

export function auditSources(
  save: VenueSave,
  occurrences: readonly Occurrence[],
): SourceAudit {
  const counts = new Map<string, number>();
  for (const occurrence of occurrences)
    for (const { kind, index } of occurrence.sources)
      counts.set(`${kind}:${index}`, (counts.get(`${kind}:${index}`) ?? 0) + 1);
  const expected = [
    ...(save.places ?? []).map((_, index) => `name:${index}`),
    ...(save.placePins ?? []).map((_, index) => `pin:${index}`),
    ...openMapsIntents(save).map(({ index }) => `intent:${index}`),
  ];
  const known = new Set(expected);
  return {
    unclaimed: expected.filter((key) => !counts.has(key)).length,
    claimedTwice:
      [...counts.values()].filter((count) => count > 1).length +
      [...counts.keys()].filter((key) => !known.has(key)).length,
  };
}

function exclusion(
  occurrence: Occurrence,
  cities: readonly string[],
): ExclusionReason | undefined {
  if (occurrence.hidden) return "removed";
  const { name } = splitSavedPlace(occurrence.name);
  if (isStreetAddress(name) || HOUSE_NUMBER.test(name)) return "address";
  if (isGenericPlaceName(name)) return "generic";
  if (cities.some((city) => placeKey(city) === placeKey(name)))
    return "locality";
  if (occurrence.category && SENSITIVE_CATEGORIES.has(occurrence.category))
    return "sensitive";
  return undefined;
}

export function conflictingAppleIds(
  occurrences: readonly Occurrence[],
): Set<string> {
  const names = new Map<string, Set<string>>();
  for (const { appleId, key } of occurrences) {
    if (appleId === undefined) continue;
    const base = key.replace(/#\d+$/, "");
    names.set(appleId, (names.get(appleId) ?? new Set()).add(base));
  }
  return new Set(
    [...names].flatMap(([appleId, keys]) => (keys.size > 1 ? [appleId] : [])),
  );
}

export function resolveOccurrence(
  occurrence: Occurrence,
  context: {
    cities: readonly string[];
    conflicts: ReadonlySet<string>;
    catalog: readonly CatalogRow[];
  },
): Resolution {
  const excluded = exclusion(occurrence, context.cities);
  if (excluded) return { status: "excluded", reason: excluded };
  const { appleId, point, city } = occurrence;
  if (appleId === undefined)
    return point ? { status: "missing_id" } : { status: "name_only" };
  if (context.conflicts.has(appleId))
    return { status: "ambiguous", reason: "save_conflict" };
  if (occurrence.cityConflict)
    return { status: "ambiguous", reason: "city_conflict" };
  if (context.catalog.length > 1)
    return { status: "ambiguous", reason: "catalog_duplicate" };
  const [row] = context.catalog;
  if (row === undefined) return { status: "candidate", appleId };
  if (city && cityKey(row.city) !== cityKey(city))
    return { status: "ambiguous", reason: "city_conflict" };
  if (point && distanceKm(point, row) > SAME_PLACE_KM)
    return { status: "ambiguous", reason: "point_conflict" };
  return { status: "matched", placeId: row._id, placeStatus: row.status };
}

export function saveCities(save: VenueSave): string[] {
  return normalizeCities(save.cities);
}
