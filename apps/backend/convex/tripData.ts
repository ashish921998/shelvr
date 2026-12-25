import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { PLAN_CONTENT_CHARS, placeKey, type PlanSource } from "./model/plan";
import { pinsForCity } from "./model/trip";
import { effectiveStatus, getMembership } from "./model/memberships";
import { clipText } from "./model/clipText";

export function toPlanSource(item: Doc<"items">, city?: string): PlanSource {
  return {
    itemId: item._id,
    savedAt: item._creationTime,
    title: item.title,
    description: item.description,
    content:
      clipText(
        [item.note, item.content].filter(Boolean).join("\n"),
        PLAN_CONTENT_CHARS,
      ) || undefined,
    url: item.url,
    siteName: item.siteName,
    author: item.author,
    pins: (city ? pinsForCity(item, city) : item.placePins)?.map(
      ({ name, lat, lng }) => ({ name, lat, lng }),
    ),
    places: [
      ...(item.intents ?? [])
        .filter((intent) => intent.kind === "open_maps")
        .map((intent) => intent.value),
      ...(item.places ?? []),
      ...(city ? pinsForCity(item, city) : (item.placePins ?? [])).map(
        (pin) => pin.name,
      ),
    ].filter((name) => {
      const cities = item.cities ?? [];
      if (!city || cities.length <= 1) return true;
      if (pinsForCity(item, city).some((pin) => pin.name === name)) return true;
      // A multi-city save must explicitly identify this place's city; do not guess.
      return name
        .split(",")
        .slice(1)
        .some((part) => placeKey(part) === placeKey(city));
    }),
  };
}

export async function deleteTripsForSpace(
  ctx: MutationCtx,
  spaceId: Id<"spaces">,
): Promise<void> {
  const trips = await ctx.db
    .query("trips")
    .withIndex("by_space", (q) => q.eq("spaceId", spaceId))
    .take(10);
  for (const trip of trips) {
    await ctx.db.delete(trip._id);
  }
}

// ponytail: the newest 10 trips, up to 105 day stops and one membership read each; older trips' stops stay on the shelf.
const TRIP_STOP_SCAN = 10;
const PLANNED_STOP_SCAN = 300;

/** Saves the trip page shows on a day of one of the user's trips. A place that didn't fit (`wishlist`) is not planned. */
export async function tripStopItemIds(
  ctx: QueryCtx,
  userId: string,
): Promise<Set<string>> {
  const trips = await ctx.db
    .query("trips")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .order("desc")
    .take(TRIP_STOP_SCAN);
  const stops = trips.flatMap((trip) =>
    trip.days.flatMap((day) =>
      day.stops.map((stop) => ({ itemId: stop.itemId, spaceId: trip.spaceId })),
    ),
  );
  const plannedStops = await ctx.db
    .query("tripStops")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .order("desc")
    .take(PLANNED_STOP_SCAN);
  const planned = new Set<string>(
    plannedStops.flatMap((stop) =>
      stop.day > 0 && stop.itemId !== undefined ? [stop.itemId] : [],
    ),
  );
  for (const { itemId, spaceId } of stops) {
    if (planned.has(itemId)) continue;
    const membership = await getMembership(ctx, itemId, spaceId);
    if (membership !== null && effectiveStatus(membership) === "saved")
      planned.add(itemId);
  }
  return planned;
}
