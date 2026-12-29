import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { Placed } from "./placeIdentity";
import { placeKey, splitSavedPlace } from "./plan";
import { distanceKm, otherVenue, SAME_PLACE_KM } from "./trip";

export const MAX_VISIT_SPOTS = 20;
export const MAX_BATCH_PLACES = 60;
const MAX_VISITS = 1000;

export const visitSpotValidator = v.object({
  lat: v.number(),
  lng: v.number(),
  appleId: v.optional(v.string()),
});

export type VisitSpot = Infer<typeof visitSpotValidator>;

export const namedVisitMarkValidator = v.object({
  key: v.string(),
  spots: v.optional(v.array(visitSpotValidator)),
  name: v.optional(v.string()),
});

export type VisitMark = Infer<typeof namedVisitMarkValidator>;

function samePoint(a: VisitSpot, b: VisitSpot): boolean {
  return a.lat === b.lat && a.lng === b.lng;
}

export function matchesVisitSpot(
  a: VisitSpot,
  b: VisitSpot,
  sameName: boolean,
): boolean {
  return a.appleId !== undefined && b.appleId !== undefined
    ? a.appleId === b.appleId
    : sameName && samePoint(a, b);
}

export function closestUnidentifiedSpot(
  kept: readonly VisitSpot[],
  spot: VisitSpot,
): VisitSpot | undefined {
  const nearby = kept
    .filter((other) => other.appleId === undefined)
    .map((other) => ({ other, km: distanceKm(other, spot) }))
    .sort((a, b) => a.km - b.km)[0];
  return nearby && nearby.km <= SAME_PLACE_KM ? nearby.other : undefined;
}

export function knowsSpot(
  kept: readonly VisitSpot[],
  spot: VisitSpot,
): boolean {
  return kept.some((other) => matchesVisitSpot(other, spot, true));
}

function nearestPin<T extends Placed>(
  spot: VisitSpot,
  pins: readonly T[],
): T | undefined {
  let nearest: T | undefined;
  let nearestKm = Infinity;
  for (const pin of pins) {
    if (otherVenue(spot, pin)) continue;
    const km = distanceKm(spot, pin);
    if (km <= SAME_PLACE_KM && km < nearestKm) {
      nearest = pin;
      nearestKm = km;
    }
  }
  return nearest;
}

export function visitMatcher<T extends Placed>(
  visits: readonly VisitMark[],
  pins: readonly T[],
): (pin: T) => boolean {
  const exact = visitAtPin(visits);
  const pinsByName = new Map<string, T[]>();
  for (const pin of pins) {
    const key = placeKey(pin.name);
    const group = pinsByName.get(key);
    if (group) group.push(pin);
    else pinsByName.set(key, [pin]);
  }
  const claimed = new Set<T>();
  for (const visit of visits) {
    const group = pinsByName.get(visit.key) ?? [];
    for (const spot of visit.spots ?? []) {
      if (spot.appleId !== undefined) continue;
      const pin = nearestPin(spot, group);
      if (pin !== undefined) claimed.add(pin);
    }
  }
  return (pin) => exact(pin) || claimed.has(pin);
}

export function visitAtPin(
  visits: readonly VisitMark[],
): (pin: Placed) => boolean {
  const names = new Set<string>();
  const appleIds = new Set<string>();
  const spotsByName = new Map<string, VisitSpot[]>();
  for (const visit of visits) {
    if (visit.spots === undefined) {
      names.add(visit.key);
      continue;
    }
    for (const spot of visit.spots) {
      if (spot.appleId !== undefined) appleIds.add(spot.appleId);
    }
    const bare =
      visit.name === undefined ? visit.key : barePlaceKey(visit.name);
    for (const key of new Set([visit.key, bare])) {
      if (key === "") continue;
      const existing = spotsByName.get(key);
      if (existing) existing.push(...visit.spots);
      else spotsByName.set(key, [...visit.spots]);
    }
  }
  return (pin) => {
    if (pin.appleId !== undefined && appleIds.has(pin.appleId)) return true;
    const key = placeKey(pin.name);
    return (
      names.has(key) ||
      [key, barePlaceKey(pin.name)].some((candidate) =>
        spotsByName
          .get(candidate)
          ?.some((spot) => !otherVenue(spot, pin) && samePoint(spot, pin)),
      )
    );
  };
}

export function unscopedVisitNames(visits: readonly VisitMark[]): string[] {
  return visits.flatMap((visit) =>
    visit.spots === undefined ? [visit.name ?? visit.key] : [],
  );
}

export function visitedKeysByItem(
  visits: readonly VisitMark[],
): (item: Pick<Doc<"items">, "placePins">) => ReadonlySet<string> {
  const unscoped = new Set(unscopedVisitNames(visits).map(placeKey));
  if (visits.length === 0) return () => unscoped;
  const visited = visitAtPin(visits);
  return (item) => {
    let keys: Set<string> | undefined;
    for (const pin of item.placePins ?? []) {
      if (!visited(pin)) continue;
      const key = placeKey(pin.name);
      if (unscoped.has(key)) continue;
      keys ??= new Set(unscoped);
      keys.add(key);
    }
    return keys ?? unscoped;
  };
}

export function visitedKeysOnItem(
  visits: readonly VisitMark[],
  item: Pick<Doc<"items">, "placePins">,
): ReadonlySet<string> {
  return visitedKeysByItem(visits)(item);
}

export async function findVisit(
  ctx: QueryCtx,
  userId: Id<"users">,
  name: string,
): Promise<Doc<"placeVisits"> | null> {
  return await ctx.db
    .query("placeVisits")
    .withIndex("by_user_and_key", (q) =>
      q.eq("userId", userId).eq("key", placeKey(name)),
    )
    .unique();
}

export async function visitRows(
  ctx: QueryCtx,
  userId: string,
  limit: number = MAX_VISITS,
): Promise<Doc<"placeVisits">[]> {
  return await ctx.db
    .query("placeVisits")
    .withIndex("by_user_and_visited", (q) => q.eq("userId", userId))
    .order("desc")
    .take(limit);
}

export async function visitRowsWithNamePrefix(
  ctx: QueryCtx,
  userId: string,
  prefix: string,
): Promise<Doc<"placeVisits">[]> {
  if (prefix === "") return [];
  return await ctx.db
    .query("placeVisits")
    .withIndex("by_user_and_key", (q) =>
      q
        .eq("userId", userId)
        .gte("key", prefix)
        .lt("key", `${prefix}\u{10FFFF}`),
    )
    .take(MAX_VISITS);
}

export function barePlaceKey(name: string): string {
  return placeKey(splitSavedPlace(name).name);
}

function pinsForVisit(
  item: Pick<Doc<"items">, "placePins" | "places"> | null,
  name: string,
): NonNullable<Doc<"items">["placePins"]> {
  const pins = item?.placePins ?? [];
  const key = placeKey(name);
  const exact = pins.filter((pin) => placeKey(pin.name) === key);
  if (exact.length > 0) return exact;
  const bare = barePlaceKey(name);
  if (bare === "" || bare === key) return [];
  const qualifiedLabels = new Set(
    (item?.places ?? [])
      .filter((label) => barePlaceKey(label) === bare)
      .map(placeKey)
      .filter((label) => label !== bare),
  );
  if (qualifiedLabels.size !== 1 || !qualifiedLabels.has(key)) return [];
  const matches = pins.filter((pin) => barePlaceKey(pin.name) === bare);
  return matches.length === 1 && placeKey(matches[0].name) === bare
    ? matches
    : [];
}

export function spotsOnItem(
  item: Pick<Doc<"items">, "placePins" | "places"> | null,
  name: string,
): VisitSpot[] | undefined {
  const spots = pinsForVisit(item, name).map(({ lat, lng, appleId }) =>
    appleId === undefined ? { lat, lng } : { lat, lng, appleId },
  );
  return spots.length === 0 ? undefined : spots;
}

export async function rowSpots(
  ctx: QueryCtx,
  row: Doc<"placeVisits">,
): Promise<VisitSpot[] | undefined> {
  return (
    row.spots ??
    spotsOfRow(
      row,
      row.itemId === undefined ? null : await ctx.db.get(row.itemId),
    )
  );
}

function spotsOfRow(
  row: Doc<"placeVisits">,
  item: Pick<Doc<"items">, "placePins" | "places"> | null,
): VisitSpot[] | undefined {
  if (row.spots !== undefined) return row.spots;
  return withStampedSpots(row, spotsOnItem(item, row.name) ?? []);
}

export function withStampedSpots(
  row: Pick<Doc<"placeVisits">, "stampPlaces">,
  pinned: readonly VisitSpot[],
): VisitSpot[] | undefined {
  const stamped = (row.stampPlaces ?? [])
    .filter(
      (place) => !pinned.some((pin) => distanceKm(pin, place) <= SAME_PLACE_KM),
    )
    .map(({ lat, lng }) => ({ lat, lng }));
  const spots = [...pinned, ...stamped];
  return spots.length === 0 ? undefined : spots;
}

export async function userVisits(
  ctx: QueryCtx,
  userId: string,
  saves: readonly Pick<Doc<"items">, "_id" | "placePins" | "places">[] = [],
  readRows?: readonly Doc<"placeVisits">[],
): Promise<VisitMark[]> {
  const rows = readRows ?? (await visitRows(ctx, userId));
  const items = new Map<
    string,
    Pick<Doc<"items">, "placePins" | "places"> | null
  >(saves.map((save) => [save._id, save]));
  const missing = [
    ...new Set(
      rows.flatMap((row) =>
        row.spots === undefined &&
        row.itemId !== undefined &&
        !items.has(row.itemId)
          ? [row.itemId]
          : [],
      ),
    ),
  ];
  for (const [id, item] of await Promise.all(
    missing.map(async (id) => [id, await ctx.db.get(id)] as const),
  )) {
    items.set(id, item);
  }
  return rows.map((row) => {
    const item =
      row.itemId === undefined ? null : (items.get(row.itemId) ?? null);
    const spots = spotsOfRow(row, item);
    return spots === undefined
      ? { key: row.key, name: row.name }
      : { key: row.key, name: row.name, spots };
  });
}
