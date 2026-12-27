import type { Doc, Id } from "../_generated/dataModel";
import { isApplePlaceId } from "./applePlaceId";
import { normalizeCities } from "./itemFields";
import type { Cuisine } from "./placeKinds";
import { type Removal, visibleItemPlaces } from "./placeRemovals";
import { isGenericPlaceName, isStreetAddress, placeKey } from "./plan";
import { distanceKm, SAME_PLACE_KM, tidyCity } from "./trip";
import {
  looseLabel,
  type Named,
  namesSameVenue,
  readLabel,
  venueKey,
  venueName,
} from "./venueLabel";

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

const KIND_RANK: Record<SourceKind, number> = { name: 0, pin: 1, intent: 2 };

export type Occurrence = {
  key: string;
  order: number;
  name: string;
  aliases?: string[];
  pinName?: string;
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
  "hospital",
  "pharmacy",
  "police",
  "school",
]);

const categoryKey = (category: string) =>
  category
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\P{L}/gu, "")
    .replace(/^mkpoicategory/, "");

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

type Labelled = { name: string; city?: string };

type Draft = {
  base: string;
  name: string;
  pin?: Pin;
  named: Named;
  labels: Labelled[];
  sources: SourceRef[];
};

function fits(a: Named, b: Named): boolean {
  return new Set([...a.keys(), ...b.keys()]).size <= 1;
}

function draftOf(
  text: string,
  source: SourceRef,
  cities: readonly string[],
  pin?: Pin,
): Draft {
  const { base, named } = readLabel(text, cities);
  if (pin?.city) {
    const key = placeKey(pin.city);
    named.set(
      key,
      cities.find((city) => placeKey(city) === key) ?? tidyCity(pin.city),
    );
  }
  return {
    base,
    name: text,
    ...(pin ? { pin } : {}),
    named,
    labels: [pin ?? { name: text }],
    sources: [source],
  };
}

function namesDraft(
  draft: Draft,
  part: Draft,
  cities: readonly string[],
): boolean {
  const known = [...cities, draft.pin?.city ?? ""];
  const label = looseLabel(part.name, known);
  return (
    label.key !== "" &&
    draft.labels.every((other) => namesSameVenue(label, other, known))
  );
}

function exactMatch(part: Draft, drafts: readonly Draft[]): Draft | undefined {
  if (part.base === "") return undefined;
  return drafts.find(
    (draft) => draft.base === part.base && fits(draft.named, part.named),
  );
}

function looseMatch(
  part: Draft,
  drafts: readonly Draft[],
  cities: readonly string[],
): Draft | undefined {
  const named = drafts.filter(
    (draft) => fits(draft.named, part.named) && namesDraft(draft, part, cities),
  );
  return named.length === 1 ? named[0] : undefined;
}

function absorb(into: Draft, part: Draft): Draft {
  into.labels.push(...part.labels);
  into.sources.push(...part.sources);
  into.named = new Map([...into.named, ...part.named]);
  return into;
}

export function unpairedNamesWithPin(
  save: VenueSave,
  occurrences: readonly Occurrence[],
): number {
  const pinKeys = new Set(
    (save.placePins ?? []).map((pin) => venueKey(pin.name)),
  );
  return occurrences
    .filter((occurrence) => !occurrence.point)
    .reduce(
      (count, occurrence) =>
        count +
        occurrence.sources.filter(
          (source) =>
            source.kind === "name" &&
            pinKeys.has(venueKey((save.places ?? [])[source.index])),
        ).length,
      0,
    );
}

function sameName(a: Draft, b: Draft): boolean {
  return a.base !== "" && a.base === b.base && fits(a.named, b.named);
}

type Strategy = {
  joins: (name: Draft, pin: Draft) => boolean;
  choose: (
    open: readonly Draft[],
    fitting: readonly Draft[],
  ) => Draft | undefined;
};

const EXACT: Strategy = { joins: sameName, choose: (open) => open[0] };

function loose(cities: readonly string[]): Strategy {
  return {
    joins: (name, pin) =>
      fits(pin.named, name.named) && namesDraft(pin, name, cities),
    choose: (open, fitting) => (fitting.length === 1 ? open[0] : undefined),
  };
}

type Candidate = { name: Draft; pins: Draft[] };

function candidates(
  names: readonly Draft[],
  pins: readonly Draft[],
  unavailable: ReadonlySet<Draft>,
  joins: Strategy["joins"],
): Candidate[] {
  return names.map((name) => ({
    name,
    pins: pins.filter((pin) => !unavailable.has(pin) && joins(name, pin)),
  }));
}

function contestedPins(options: readonly Candidate[]): Set<Draft> {
  const named = new Map<Draft, Set<string>>();
  for (const option of options)
    for (const pin of option.pins)
      named.set(
        pin,
        new Set([...(named.get(pin) ?? []), ...option.name.named.keys()]),
      );
  return new Set(
    [...named].flatMap(([pin, cities]) => (cities.size > 1 ? [pin] : [])),
  );
}

function rivalled(
  option: Candidate,
  pin: Draft,
  options: readonly Candidate[],
): boolean {
  return options.some(
    (other) =>
      other.name !== option.name &&
      other.pins.includes(pin) &&
      !sameName(other.name, option.name),
  );
}

function pairRound(
  options: readonly Candidate[],
  blocked: ReadonlySet<Draft>,
  choose: Strategy["choose"],
): Map<Draft, Draft> {
  const taken = new Set(blocked);
  const paired = new Map<Draft, Draft>();
  for (const option of options) {
    const pin = choose(
      option.pins.filter((each) => !taken.has(each)),
      option.pins,
    );
    if (!pin || rivalled(option, pin, options)) continue;
    paired.set(option.name, pin);
    taken.add(pin);
  }
  return paired;
}

type Pairing = { paired: Map<Draft, Draft>; refused: Set<Draft> };

function pairPass(
  { paired, refused }: Pairing,
  names: readonly Draft[],
  pins: readonly Draft[],
  strategy: Strategy,
): Pairing {
  const unavailable = new Set([...paired.values(), ...refused]);
  const options = candidates(
    names.filter((name) => !paired.has(name)),
    pins,
    unavailable,
    strategy.joins,
  );
  const contested = contestedPins(options);
  const round = pairRound(
    options,
    new Set([...unavailable, ...contested]),
    strategy.choose,
  );
  return {
    paired: new Map([...paired, ...round]),
    refused: new Set([...refused, ...contested]),
  };
}

function pairNames(
  names: readonly Draft[],
  pins: readonly Draft[],
  cities: readonly string[],
): Map<Draft, Draft> {
  return [EXACT, loose(cities)].reduce<Pairing>(
    (state, strategy) => pairPass(state, names, pins, strategy),
    { paired: new Map(), refused: new Set() },
  ).paired;
}

function draftOccurrences(save: VenueSave, cities: readonly string[]): Draft[] {
  const pins = (save.placePins ?? []).map((pin, index) =>
    draftOf(pin.name, { kind: "pin", index }, cities, pin),
  );
  const names = (save.places ?? [])
    .map((text, index) => draftOf(text, { kind: "name", index }, cities))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const paired = pairNames(names, pins, cities);
  const drafts: Draft[] = [];
  for (const name of names) {
    const pin = paired.get(name);
    if (pin) {
      drafts.push(absorb({ ...name, pin: pin.pin }, pin));
      continue;
    }
    const earlier = exactMatch(name, drafts);
    if (earlier) absorb(earlier, name);
    else drafts.push(name);
  }
  const claimed = new Set(paired.values());
  drafts.push(...pins.filter((pin) => !claimed.has(pin)));
  for (const { value, index } of openMapsIntents(save)) {
    const part = draftOf(value, { kind: "intent", index }, cities);
    const earlier =
      exactMatch(part, drafts) ?? looseMatch(part, drafts, cities);
    if (earlier) absorb(earlier, part);
    else drafts.push(part);
  }
  const first = (draft: Draft) =>
    Math.min(
      ...draft.sources.flatMap((source) =>
        source.kind === "name" ? [source.index] : [],
      ),
    );
  drafts.sort((a, b) => first(a) - first(b));
  for (const draft of drafts)
    draft.sources.sort(
      (a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.index - b.index,
    );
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
  const cities = saveCities(save);
  const drafts = draftOccurrences(save, cities);
  const keys = occurrenceKeys(drafts);
  const isHidden = hiddenSources(save, removals);
  const cuisines = new Map(
    (save.placeCuisines ?? []).map((row) => [
      readLabel(row.name, cities).base,
      row.cuisine,
    ]),
  );
  return drafts.map((draft, order) => {
    const { pin } = draft;
    const pinRef = draft.sources.find((source) => source.kind === "pin");
    const city = resolvedCity(draft.named, cities);
    const cuisine = pin?.cuisine ?? cuisines.get(draft.base);
    const aliases = [
      ...new Set(
        draft.sources.flatMap(({ kind, index }) =>
          kind === "name" ? [(save.places ?? [])[index]] : [],
        ),
      ),
    ].filter((text) => text !== draft.name);
    return {
      key: keys[order],
      order,
      name: draft.name,
      ...(aliases.length > 0 ? { aliases } : {}),
      ...(pin ? { pinName: pin.name } : {}),
      ...(city ? { city } : {}),
      ...(pin ? { point: { lat: pin.lat, lng: pin.lng } } : {}),
      ...(isApplePlaceId(pin?.appleId) ? { appleId: pin.appleId } : {}),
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
  occurrences: readonly Pick<Occurrence, "sources">[],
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
  const labels = [
    occurrence.name,
    ...(occurrence.aliases ?? []),
    ...(occurrence.pinName ? [occurrence.pinName] : []),
  ];
  const names = labels.map(venueName);
  if (names.some((name) => isStreetAddress(name) || HOUSE_NUMBER.test(name)))
    return "address";
  if (names.some(isGenericPlaceName)) return "generic";
  if (
    [...labels, ...names].some((name) =>
      cities.some((city) => placeKey(city) === placeKey(name)),
    )
  )
    return "locality";
  if (isSensitive(occurrence)) return "sensitive";
  return undefined;
}

export const baseKey = (key: string) => key.replace(/#\d+$/, "");

const isSensitive = ({ category }: Occurrence) =>
  category !== undefined && SENSITIVE_CATEGORIES.has(categoryKey(category));

function sameVenueReference(a: Occurrence, b: Occurrence): boolean {
  if (isSensitive(a) !== isSensitive(b)) return false;
  if (baseKey(a.key) !== baseKey(b.key)) return false;
  if (a.city && b.city && placeKey(a.city) !== placeKey(b.city)) return false;
  return !(a.point && b.point && distanceKm(a.point, b.point) > SAME_PLACE_KM);
}

export function conflictingAppleIds(
  occurrences: readonly Occurrence[],
): Set<string> {
  const byId = new Map<string, Occurrence[]>();
  for (const occurrence of occurrences)
    if (occurrence.appleId !== undefined)
      byId.set(occurrence.appleId, [
        ...(byId.get(occurrence.appleId) ?? []),
        occurrence,
      ]);
  return new Set(
    [...byId].flatMap(([appleId, group]) =>
      group.some((a, at) =>
        group.slice(at + 1).some((b) => !sameVenueReference(a, b)),
      )
        ? [appleId]
        : [],
    ),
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
  if (city && placeKey(row.city) !== placeKey(city))
    return { status: "ambiguous", reason: "city_conflict" };
  if (point && distanceKm(point, row) > SAME_PLACE_KM)
    return { status: "ambiguous", reason: "point_conflict" };
  return { status: "matched", placeId: row._id, placeStatus: row.status };
}

export function saveCities(save: VenueSave): string[] {
  const seen = new Set<string>();
  return normalizeCities(save.cities).filter(
    (city) => !seen.has(placeKey(city)) && seen.add(placeKey(city)),
  );
}
