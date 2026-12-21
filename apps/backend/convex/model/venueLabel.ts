import { savedPlaceKey, withoutCitySuffix } from "./itemFields";
import { type Label, namesPin, parseLabel } from "./placeRemovals";
import { placeKey, splitSavedPlace } from "./plan";

export type Named = Map<string, string>;

export type VenueLabel = { text: string; base: string; named: Named };

type Cut = { at: number; head: string; tail: string };

function commaCuts(text: string): Cut[] {
  const cuts: Cut[] = [];
  for (
    let at = text.lastIndexOf(",");
    at >= 0;
    at = at > 0 ? text.lastIndexOf(",", at - 1) : -1
  )
    cuts.push({ at, head: text.slice(0, at), tail: text.slice(at + 1) });
  return cuts;
}

function baseKey(
  text: string,
  cities: readonly string[],
  cuts: readonly Cut[],
): string {
  const suffix =
    cities.length === 1
      ? cuts.find(
          ({ at, tail }) => at > 0 && placeKey(tail) === placeKey(cities[0]),
        )
      : undefined;
  return suffix ? savedPlaceKey(suffix.head) : savedPlaceKey(text, cities);
}

function labelCities(
  text: string,
  cities: readonly string[],
  cuts: readonly Cut[],
): Named {
  const { area } = splitSavedPlace(text);
  const areaKeys = new Set(area.split(",").map(placeKey).filter(Boolean));
  const suffixKeys = new Set(
    cuts.map(({ tail }) => placeKey(tail)).filter(Boolean),
  );
  return new Map(
    cities
      .filter(
        (city) =>
          withoutCitySuffix(text, city) !== null ||
          areaKeys.has(placeKey(city)) ||
          suffixKeys.has(placeKey(city)),
      )
      .map((city) => [placeKey(city), city]),
  );
}

export function readLabel(text: string, cities: readonly string[]): VenueLabel {
  const cuts = commaCuts(text);
  return {
    text,
    base: baseKey(text, cities, cuts),
    named: labelCities(text, cities, cuts),
  };
}

export function venueName(text: string): string {
  return splitSavedPlace(text).name;
}

export function venueKey(text: string): string {
  return placeKey(venueName(text));
}

function withCitySuffix(text: string, known: readonly string[]): string {
  for (const { at, head, tail } of commaCuts(text)) {
    if (at === 0) break;
    const city = known.find(
      (each) => each && placeKey(each) === placeKey(tail),
    );
    if (city) return `${head}, ${city.replaceAll(",", " ")}`;
  }
  return text;
}

export function looseLabel(text: string, known: readonly string[]): Label {
  return parseLabel(withCitySuffix(text, known), known);
}

export function namesSameVenue(
  label: Label,
  other: { name: string; city?: string },
  known: readonly string[],
): boolean {
  const name = withCitySuffix(other.name, known);
  if (!namesPin(label, { ...other, name }, known)) return false;
  const own = parseLabel(name, [...known, other.city ?? ""]);
  return !(other.city && label.area && !own.area);
}
