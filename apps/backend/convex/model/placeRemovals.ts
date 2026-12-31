import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { Placed } from "./placeIdentity";
import { placeKey, splitSavedPlace } from "./plan";
import { distanceKm, otherVenue, pinsForCity, SAME_PLACE_KM } from "./trip";

export type Removal = Omit<Doc<"placeRemovals">, "_id" | "userId">;
export const removalValidator = v.object({
  name: v.string(),
  city: v.string(),
  lat: v.number(),
  lng: v.number(),
  appleId: v.optional(v.string()),
  _creationTime: v.number(),
});
function venueKey(label: string): string {
  const { name } = splitSavedPlace(label);
  return placeKey(name) || name;
}

function removedPin(removal: Removal, pin: Placed): boolean {
  if (pin.appleId && pin.appleId === removal.appleId) return true;
  if (otherVenue(pin, removal)) return false;
  return (
    distanceKm(pin, removal) <= SAME_PLACE_KM &&
    placeKey(pin.name) === placeKey(removal.name)
  );
}

export type Label = { key: string; cities: string[]; area: string };

export type PlaceFields = Pick<
  Doc<"items">,
  "_creationTime" | "cities" | "places" | "intents" | "placePins"
>;

export function parseLabel(value: string, cities: readonly string[]): Label {
  const known = new Set(cities.map(placeKey));
  const parts = splitSavedPlace(value)
    .area.split(",")
    .map(placeKey)
    .filter(Boolean);
  return {
    key: venueKey(value),
    cities: parts.filter((part) => known.has(part)),
    area: parts.filter((part) => !known.has(part)).join(","),
  };
}

function namesCity(label: Label, city: string | undefined): boolean {
  return (
    !city || label.cities.length === 0 || label.cities.includes(placeKey(city))
  );
}

export function namesPin(
  label: Label,
  pin: { name: string; city?: string },
  cities: readonly string[],
): boolean {
  const own = parseLabel(pin.name, [...cities, pin.city ?? ""]);
  return (
    own.key === label.key &&
    namesCity(label, pin.city) &&
    (!label.area || !own.area || label.area === own.area)
  );
}

export function isRemovedSuggestion(
  removals: readonly Removal[],
  pin: Placed,
): boolean {
  return removals.some((row) => removedPin(row, pin));
}

export function removalsSince<Row extends Removal>(
  removals: readonly Row[],
  savedAt: number,
): Row[] {
  return removals.filter((row) => savedAt <= row._creationTime);
}

function placeLabels(item: PlaceFields): Label[] {
  return [
    ...(item.places ?? []),
    ...(item.intents ?? [])
      .filter((intent) => intent.kind === "open_maps")
      .map((intent) => intent.value),
  ].map((value) => parseLabel(value, item.cities ?? []));
}

function namesPlaceIn(item: PlaceFields, city: string): boolean {
  return (
    pinsForCity(item, city).length > 0 ||
    item.placePins?.some((pin) => !pin.city) ||
    placeLabels(item).some(
      (label) =>
        namesCity(label, city) &&
        (label.cities.length > 0 ||
          !item.placePins?.some((pin) =>
            namesPin(label, pin, item.cities ?? []),
          )),
    )
  );
}

export function visibleItemPlaces<T extends PlaceFields>(
  item: T,
  removals: readonly Removal[],
): T {
  const applicable = removalsSince(removals, item._creationTime);
  if (!applicable.length) return item;
  const cities = item.cities ?? [];
  const hidden = (item.placePins ?? []).filter((pin) =>
    applicable.some((row) => removedPin(row, pin)),
  );
  const placePins = item.placePins?.filter((pin) => !hidden.includes(pin));
  const labels = placeLabels(item);
  const hidesLabel = (
    label: Label,
    pin: Placed & { city?: string },
  ): boolean => {
    if (!namesPin(label, pin, cities)) return false;
    if (!label.area || parseLabel(pin.name, [...cities, pin.city ?? ""]).area)
      return true;
    const branches = labels.filter(
      (other) =>
        other.key === label.key && other.area && namesCity(other, pin.city),
    );
    return new Set(branches.map((other) => other.area)).size === 1;
  };
  const namesRemoval = (label: Label, row: Removal): boolean =>
    venueKey(row.name) === label.key &&
    cities.some((city) => placeKey(city) === placeKey(row.city)) &&
    namesCity(label, row.city) &&
    (!label.area || label.area === parseLabel(row.name, [row.city]).area);
  const keep = (value: string): boolean => {
    const label = parseLabel(value, cities);
    if (placePins?.some((pin) => namesPin(label, pin, cities))) return true;
    if (hidden.some((pin) => hidesLabel(label, pin))) return false;
    return !applicable.some((row) => namesRemoval(label, row));
  };
  return {
    ...item,
    placePins,
    places: item.places?.filter(keep),
    intents: item.intents?.filter(
      (intent) => intent.kind !== "open_maps" || keep(intent.value),
    ),
  };
}

export function visibleCitySave<T extends PlaceFields>(
  item: T,
  removals: readonly Removal[],
): T {
  const visible = visibleItemPlaces(item, removals);
  return visible === item
    ? item
    : {
        ...visible,
        cities: item.cities?.filter(
          (city) => !namesPlaceIn(item, city) || namesPlaceIn(visible, city),
        ),
      };
}

export async function userRemovals(
  ctx: QueryCtx,
  userId: string,
): Promise<Removal[]> {
  return (
    await ctx.db
      .query("placeRemovals")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
  ).map(({ _id: _id, userId: _userId, ...row }) => row);
}

export async function removalsForSave(
  ctx: QueryCtx,
  item: Doc<"items">,
): Promise<Doc<"placeRemovals">[]> {
  return await ctx.db
    .query("placeRemovals")
    .withIndex("by_user", (q) =>
      q.eq("userId", item.userId).gte("_creationTime", item._creationTime),
    )
    .collect();
}

function mayHidePlace(item: PlaceFields): boolean {
  return Boolean(
    item.placePins?.length || (item.cities?.length && placeLabels(item).length),
  );
}

export async function visibleSaves(
  ctx: QueryCtx,
  items: Doc<"items">[],
): Promise<Doc<"items">[]> {
  const affected = items.filter(mayHidePlace);
  if (!affected.length) return items;
  const oldest = affected.reduce((a, b) =>
    b._creationTime < a._creationTime ? b : a,
  );
  const removals = await removalsForSave(ctx, oldest);
  return items.map((item) => visibleItemPlaces(item, removals));
}

export async function visibleSave(
  ctx: QueryCtx,
  item: Doc<"items">,
  removals?: readonly Removal[],
): Promise<Doc<"items">> {
  if (removals) return visibleItemPlaces(item, removals);
  return (await visibleSaves(ctx, [item]))[0];
}
