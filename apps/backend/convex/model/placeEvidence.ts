import type { Doc } from "../_generated/dataModel";
import { streetKey } from "./appleMaps";
import {
  type AppleVenue,
  type ConfirmedPlace,
  savedPlaceKey,
} from "./itemFields";
import { isAddressPart, placeKey } from "./plan";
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
>;
type Place = Pick<Occurrence, "city" | "sources">;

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

function labelsOf(
  save: EvidenceSave,
  { city, sources }: Place,
  pin: Pin,
): string[] {
  const cities = save.cities ?? [];
  const texts = {
    name: save.places ?? [],
    pin: (save.placePins ?? []).map(({ name }) => name),
    intent: (save.intents ?? []).map(({ kind, value }) =>
      kind === "open_maps" ? value : "",
    ),
  };
  const nameKey = savedPlaceKey(partsOf(pin.name)[0] ?? "", cities);
  const isAboutPin = (text: string) => {
    const { named } = readLabel(text, cities);
    return (
      placeKey(text).includes(nameKey) &&
      (named.size === 0 || named.has(placeKey(city ?? "")))
    );
  };
  return [
    ...sources.map(({ kind, index }) => texts[kind][index]),
    ...Object.values(texts).flat().filter(isAboutPin),
  ];
}

function supportsWording(
  save: EvidenceSave,
  labels: readonly string[],
  venue: AppleVenue,
): boolean {
  const keys = new Set(labels.map((name) => savedPlaceKey(name, save.cities)));
  const clues = (save.placeLocations ?? []).flatMap(({ name, location }) =>
    keys.has(savedPlaceKey(name, save.cities)) ? partsOf(location) : [],
  );
  const named = labels.map(partsOf);
  const areas = [venue.city, venue.district ?? "", ...venue.regions];
  const areaKeys = new Set(areas.map(placeKey));
  const streetKeys = new Set(venue.streets.map(streetKey));
  return (
    labels.every((label) => !/\p{N}/u.test(label)) &&
    named.every(([name]) => name !== undefined && !isAddressPart(name)) &&
    [...named.flatMap(([, ...details]) => details), ...clues].every(
      (detail) =>
        areaKeys.has(placeKey(detail)) || streetKeys.has(streetKey(detail)),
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

export function provenVenue(
  save: EvidenceSave,
  place: Place,
): AppleVenue | undefined {
  const source = place.sources.find(({ kind }) => kind === "pin");
  const pin = source && save.placePins?.[source.index];
  const { city } = place;
  if (pin === undefined || city === undefined) return undefined;
  const labels = labelsOf(save, place, pin);
  return save.confirmedPlaces?.find(
    (evidence) =>
      isStillPinned(evidence, [pin]) &&
      distanceKm(pin, evidence.venue) <= SAME_PLACE_KM &&
      isInCity(save.cities ?? [], city, evidence.venue) &&
      supportsWording(save, labels, evidence.venue),
  )?.venue;
}

export type Confirmation = { name: string; venue: AppleVenue };

export function provenPlaces(
  item: Doc<"items">,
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
  const places = saveOccurrences(item);
  return [...known, ...fresh].filter((evidence) =>
    places.some((place) =>
      provenVenue({ ...item, confirmedPlaces: [evidence] }, place),
    ),
  );
}
