import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { streetKey } from "./appleMaps";
import {
  type AppleVenue,
  type ConfirmedPlace,
  savedPlaceKey,
} from "./itemFields";
import { isAddressPart, placeKey, squash, wordsOf } from "./plan";
import { sameValue } from "./sameValue";
import { type Occurrence, saveOccurrences } from "./saveVenues";
import { SAME_SPOT_KM } from "./placeList";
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
> & { spaceLabels?: string[] };
type Place = Pick<Occurrence, "city" | "sources">;

const PART = /[,;()|–—\n]|\s-\s/;

const partsOf = (text: string) =>
  text.split(PART).flatMap((part) => part.trim() || []);

const roadKey = (road: string) =>
  [streetKey(road), ...(road.match(/\p{N}+/gu) ?? [])].join(" ");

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
): Promise<Save & Pick<EvidenceSave, "spaceLabels">> {
  const memberships = await ctx.db
    .query("spaceItems")
    .withIndex("by_item", (q) => q.eq("itemId", save._id))
    .collect();
  const spaceLabels = memberships.flatMap(({ intents = [] }) =>
    mapLabels(intents),
  );
  return { ...save, spaceLabels };
}

function mapLabels(intents: NonNullable<EvidenceSave["intents"]>): string[] {
  return intents.flatMap(({ kind, value }) =>
    kind === "open_maps" ? [value] : [],
  );
}

const nameOf = (label: string, cities: readonly string[]) =>
  savedPlaceKey(partsOf(label)[0] ?? "", cities);

function isAddressLabel(label: string): boolean {
  return /\p{N}/u.test(label) || partsOf(label).some(isAddressPart);
}

function sharesWord(label: string, name: string): boolean {
  const words = new Set(wordsOf(name));
  return wordsOf(label).some((word) => words.has(word));
}

function labelsAbout(save: EvidenceSave, { city }: Place, pin: Pin): string[] {
  const cities = save.cities ?? [];
  const pins = save.placePins ?? [];
  const name = nameOf(pin.name, cities);
  const cityKeys = new Set(cities.map(placeKey));
  const otherVenues = new Set(
    (save.confirmedPlaces ?? [])
      .filter(
        (evidence) =>
          evidence.venue.appleId !== pin.appleId &&
          isStillPinned(evidence, pins),
      )
      .map((evidence) => nameOf(evidence.pin.name, cities)),
  );
  const others = [
    ...(save.places ?? []),
    ...pins.map((each) => each.name),
    ...mapLabels(save.intents ?? []),
    ...(save.spaceLabels ?? []),
  ].filter((label) => {
    const key = nameOf(label, cities);
    if (key !== name && otherVenues.has(key)) return false;
    const { named } = readLabel(label, cities);
    if (named.size > 0 && !named.has(placeKey(city ?? ""))) return false;
    const isShorterName =
      partsOf(label).length > 1 && !cityKeys.has(key) && name.includes(key);
    return (
      isShorterName ||
      squash(label).includes(name) ||
      (isAddressLabel(label) && sharesWord(label, pin.name))
    );
  });
  return [pin.name, ...others];
}

function supportsWording(
  save: EvidenceSave,
  pin: Pin,
  labels: readonly string[],
  venue: AppleVenue,
): boolean {
  const keys = new Set(labels.map((name) => savedPlaceKey(name, save.cities)));
  const clues = (save.placeLocations ?? []).flatMap(({ name, location }) =>
    keys.has(savedPlaceKey(name, save.cities)) ? partsOf(location) : [],
  );
  const cities = save.cities ?? [];
  const name = nameOf(pin.name, cities);
  const named = labels.map(partsOf);
  const areas = [venue.city, venue.district ?? "", ...venue.regions];
  const areaKeys = new Set(areas.map(placeKey));
  const roads = new Set(venue.streets.map(roadKey));
  return (
    labels.every((label) => !/\p{N}/u.test(label)) &&
    !isAddressPart(partsOf(pin.name)[0] ?? "") &&
    labels.every((label) => nameOf(label, cities) === name) &&
    [...named.flatMap(([, ...details]) => details), ...clues].every(
      (detail) => areaKeys.has(placeKey(detail)) || roads.has(roadKey(detail)),
    )
  );
}

function isInCity(
  cities: readonly string[],
  city: string,
  venue: AppleVenue,
): boolean {
  const key = placeKey(city);
  const others = new Set(cities.map(placeKey).filter((each) => each !== key));
  return (
    placeKey(venue.city) === key && !others.has(placeKey(venue.district ?? ""))
  );
}

function proofsOf(save: EvidenceSave, place: Place): ConfirmedPlace[] {
  const source = place.sources.find(({ kind }) => kind === "pin");
  const pin = source && save.placePins?.[source.index];
  const { city } = place;
  if (pin === undefined || city === undefined) return [];
  const labels = labelsAbout(save, place, pin);
  return (save.confirmedPlaces ?? []).filter(
    (evidence) =>
      isStillPinned(evidence, [pin]) &&
      distanceKm(pin, evidence.venue) <= SAME_PLACE_KM &&
      isInCity(save.cities ?? [], city, evidence.venue) &&
      supportsWording(save, pin, labels, evidence.venue),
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
  const nameKey = (name: string) => savedPlaceKey(name, item.cities);
  const isAnswered = ({ pin: { name }, venue }: ConfirmedPlace) =>
    found.some(
      (answer) =>
        nameKey(answer.name) === nameKey(name) &&
        (answer.appleId === venue.appleId ||
          distanceKm(answer, venue) <= SAME_SPOT_KM),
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
