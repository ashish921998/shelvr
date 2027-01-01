import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { roadKey } from "./appleMaps";
import {
  type AppleVenue,
  type ConfirmedPlace,
  fullPlaceKey,
  savedPlaceKey,
} from "./itemFields";
import { isAddressPart, placeKey, squash, wordsOf } from "./plan";
import { sameValue } from "./sameValue";
import { type Occurrence, saveOccurrences } from "./saveVenues";
import { SAME_SPOT_KM } from "./placeList";
import { takeWithinBytes } from "./readBudget";
import { distanceKm, SAME_PLACE_KM } from "./trip";
import { readLabel } from "./venueLabel";

type Pin = NonNullable<Doc<"items">["placePins"]>[number];
export type EvidenceSave = Pick<
  Doc<"items">,
  | "cities"
  | "places"
  | "placePins"
  | "intents"
  | "placeLocations"
  | "confirmedPlaces"
> & { spaceLabels?: readonly string[] | null };
type Place = Pick<Occurrence, "city" | "sources">;

export type Membership = Doc<"spaceItems">;

const MAX_MEMBERSHIPS = 100;
const MAX_MEMBERSHIP_BYTES = 1024 * 1024;

const PART = /[,;()|–—\n]|\s-\s/;

const partsOf = (text: string) =>
  text.split(PART).flatMap((part) => part.trim() || []);

export function isStillPinned(
  {
    pin: { name, lat, lng, city },
    venue: { appleId, category },
  }: ConfirmedPlace,
  pins: readonly Pin[],
): boolean {
  const confirmed = { name, lat, lng, city, appleId, category };
  return pins.some(({ cuisine: _cuisine, ...pin }) =>
    sameValue(pin, confirmed),
  );
}

export async function withSpaceLabels<Save extends Doc<"items">>(
  ctx: QueryCtx,
  save: Save,
  alreadyRead?: readonly Membership[],
): Promise<Save & Pick<EvidenceSave, "spaceLabels">> {
  const { rows, isCut } = await takeWithinBytes(
    alreadyRead ??
      ctx.db
        .query("spaceItems")
        .withIndex("by_item", (q) => q.eq("itemId", save._id)),
    { maxRows: MAX_MEMBERSHIPS + 1, maxBytes: MAX_MEMBERSHIP_BYTES },
  );
  return {
    ...save,
    spaceLabels: isCut
      ? null
      : rows.flatMap(({ intents = [] }) => mapLabels(intents)),
  };
}

function mapLabels(intents: NonNullable<EvidenceSave["intents"]>): string[] {
  return intents.flatMap(({ kind, value }) =>
    kind === "open_maps" ? [value] : [],
  );
}

const nameOf = (label: string, cities: readonly string[]) =>
  fullPlaceKey(partsOf(label)[0] ?? "", cities);

const sharesName = (a: string, b: string, cities?: readonly string[]) =>
  [fullPlaceKey, savedPlaceKey].some(
    (key) => key(a, cities) === key(b, cities),
  );

function isAddressLabel(label: string): boolean {
  return /\p{N}/u.test(label) || partsOf(label).some(isAddressPart);
}

function sharesWord(label: string, name: string): boolean {
  const words = new Set(wordsOf(name));
  return wordsOf(label).some((word) => words.has(word));
}

type Reading = {
  labels: {
    label: string;
    key: string;
    matchKey: string;
    text: string;
    cities: ReadonlySet<string>;
    hasDetails: boolean;
    isAddress: boolean;
  }[];
  confirmed: { appleId: string; key: string }[];
  cityKeys: ReadonlySet<string>;
};

const readings = new WeakMap<EvidenceSave, Reading>();

function readingOf(save: EvidenceSave): Reading {
  const known = readings.get(save);
  if (known !== undefined) return known;
  const cities = save.cities ?? [];
  const pins = save.placePins ?? [];
  const labels = [
    ...(save.places ?? []),
    ...pins.map((each) => each.name),
    ...mapLabels(save.intents ?? []),
    ...(save.spaceLabels ?? []),
  ].map((label) => ({
    label,
    key: nameOf(label, cities),
    matchKey: savedPlaceKey(partsOf(label)[0] ?? "", cities),
    text: squash(label),
    cities: new Set(readLabel(label, cities).named.keys()),
    hasDetails: partsOf(label).length > 1,
    isAddress: isAddressLabel(label),
  }));
  const reading = {
    labels,
    confirmed: (save.confirmedPlaces ?? [])
      .filter((evidence) => isStillPinned(evidence, pins))
      .map(({ pin, venue }) => ({
        appleId: venue.appleId,
        key: nameOf(pin.name, cities),
      })),
    cityKeys: new Set(cities.map(squash)),
  };
  readings.set(save, reading);
  return reading;
}

function labelsAbout(save: EvidenceSave, { city }: Place, pin: Pin): string[] {
  const { labels, confirmed, cityKeys } = readingOf(save);
  const name = nameOf(pin.name, save.cities ?? []);
  const pinKey = savedPlaceKey(partsOf(pin.name)[0] ?? "", save.cities ?? []);
  const cityKey = placeKey(city ?? "");
  const otherVenues = new Set(
    confirmed
      .filter(({ appleId }) => appleId !== pin.appleId)
      .map(({ key }) => key),
  );
  const others = labels.filter((each) => {
    if (each.key !== name && otherVenues.has(each.key)) return false;
    if (each.cities.size > 0 && !each.cities.has(cityKey)) return false;
    const isShorterName =
      each.hasDetails &&
      !cityKeys.has(each.key) &&
      [each.key, each.matchKey].some((key) => name.includes(key));
    return (
      isShorterName ||
      each.text.includes(pinKey) ||
      (each.isAddress && sharesWord(each.label, pin.name))
    );
  });
  return [pin.name, ...others.map(({ label }) => label)];
}

function agreesOnName(
  { cities = [] }: EvidenceSave,
  pin: Pin,
  labels: readonly string[],
): boolean {
  const name = nameOf(pin.name, cities);
  return (
    labels.every((label) => !/\p{N}/u.test(label)) &&
    !isAddressPart(partsOf(pin.name)[0] ?? "") &&
    labels.every((label) => nameOf(label, cities) === name)
  );
}

const spelling = (text: string) =>
  text.trim().normalize("NFC").replaceAll("’", "'");

function repeatsName(
  pin: Pin,
  { name, location }: NonNullable<EvidenceSave["placeLocations"]>[number],
) {
  const key = spelling(pin.name);
  return (
    !PART.test(key) && spelling(name) === key && spelling(location) === key
  );
}

export function hasRepeatedLocation(save: EvidenceSave, place: Place): boolean {
  const pinned = pinnedPlace(save, place);
  return (
    pinned !== null &&
    !!save.placeLocations?.some((clue) => repeatsName(pinned.pin, clue))
  );
}

function supportsWording(
  save: EvidenceSave,
  pin: Pin,
  labels: readonly string[],
  venue: AppleVenue,
): boolean {
  const clues = (save.placeLocations ?? []).flatMap((clue) =>
    !repeatsName(pin, clue) &&
    labels.some((label) => sharesName(label, clue.name, save.cities))
      ? partsOf(clue.location)
      : [],
  );
  const named = labels.map(partsOf);
  const areas = [venue.city, venue.district ?? "", ...venue.regions];
  const areaKeys = new Set(areas.map(squash));
  const roads = new Set(venue.streets.map(roadKey));
  return (
    agreesOnName(save, pin, labels) &&
    [...named.flatMap(([, ...details]) => details), ...clues].every(
      (detail) => areaKeys.has(squash(detail)) || roads.has(roadKey(detail)),
    )
  );
}

function isInCity(
  cities: readonly string[],
  city: string,
  venue: AppleVenue,
): boolean {
  const key = squash(city);
  const others = new Set(cities.map(squash).filter((each) => each !== key));
  return (
    squash(venue.city) === key && !others.has(squash(venue.district ?? ""))
  );
}

function pinnedPlace(save: EvidenceSave, { sources, city }: Place) {
  const source = sources.find(({ kind }) => kind === "pin");
  const pin = source && save.placePins?.[source.index];
  return pin === undefined || city === undefined || save.spaceLabels === null
    ? null
    : { pin, city };
}

export function failedProof(
  save: EvidenceSave,
  place: Place,
  venue: AppleVenue,
) {
  const pinned = pinnedPlace(save, place);
  if (!pinned) return "not_proven";
  const { pin, city } = pinned;
  if (pin.category !== venue.category) return "category_differs";
  if (distanceKm(pin, venue) > SAME_PLACE_KM) return "point_differs";
  if (!isInCity(save.cities ?? [], city, venue)) return "city_differs";
  const labels = labelsAbout(save, place, pin);
  if (!supportsWording(save, pin, labels, venue)) return "location_differs";
  return "not_proven";
}

function proofsOf(save: EvidenceSave, place: Place): ConfirmedPlace[] {
  const pinned = pinnedPlace(save, place);
  if (pinned === null) return [];
  const { pin, city } = pinned;
  const nearby = (save.confirmedPlaces ?? []).filter(
    (evidence) =>
      isStillPinned(evidence, [pin]) &&
      distanceKm(pin, evidence.venue) <= SAME_PLACE_KM &&
      isInCity(save.cities ?? [], city, evidence.venue),
  );
  if (nearby.length === 0) return [];
  const labels = labelsAbout(save, place, pin);
  return nearby.filter(({ venue }) =>
    supportsWording(save, pin, labels, venue),
  );
}

export function couldBeProven(save: EvidenceSave, place: Place): boolean {
  const pinned = pinnedPlace(save, place);
  return (
    pinned !== null &&
    agreesOnName(save, pinned.pin, labelsAbout(save, place, pinned.pin))
  );
}

export const provenVenue = (
  save: EvidenceSave,
  place: Place,
): AppleVenue | undefined => proofsOf(save, place)[0]?.venue;

export type Confirmation = { name: string; venue: AppleVenue };

export function provenPlaces(
  item: Doc<"items"> & EvidenceSave,
  found: readonly Pin[],
  confirmed: readonly Confirmation[],
): ConfirmedPlace[] {
  const pins = item.placePins ?? [];
  const nameKey = (name: string) => fullPlaceKey(name, item.cities);
  const answeredAnotherBranch = (answer: Pin, pin: ConfirmedPlace["pin"]) =>
    answer.appleId !== undefined &&
    pins.some(
      (other) =>
        other.appleId === answer.appleId &&
        sharesName(other.name, answer.name, item.cities) &&
        (other.lat !== pin.lat || other.lng !== pin.lng) &&
        distanceKm(other, answer) <= SAME_SPOT_KM,
    );
  const isAnswered = ({ pin, venue }: ConfirmedPlace) =>
    found.some(
      (answer) =>
        sharesName(answer.name, pin.name, item.cities) &&
        (answer.appleId === venue.appleId ||
          (distanceKm(answer, venue) <= SAME_SPOT_KM &&
            !answeredAnotherBranch(answer, pin))),
    );
  const fresh = pins.flatMap(({ name, lat, lng, city, appleId }) =>
    confirmed
      .filter(
        (each) =>
          each.venue.appleId === appleId &&
          nameKey(each.name) === nameKey(name) &&
          found.some((pin) => pin.name === each.name),
      )
      .map(({ venue }) => ({
        pin: { name, lat, lng, ...(city ? { city } : {}) },
        venue,
      })),
  );
  const known = (item.confirmedPlaces ?? []).filter(
    (evidence) => !isAnswered(evidence),
  );
  const confirmedPlaces = [...known, ...fresh];
  const save = { ...item, confirmedPlaces };
  const proofs = new Set(
    saveOccurrences(item).flatMap((place) => proofsOf(save, place)),
  );
  return confirmedPlaces.filter((evidence) => proofs.has(evidence));
}
