import type { Doc, Id } from "../_generated/dataModel";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { CountsOf, Severity } from "./countScan";
import { savedPlaceKey } from "./itemFields";
import { ownership } from "./providerRefs";
import { distanceKm, SAME_PLACE_KM } from "./trip";

const PROVIDER = "apple";

const PUBLIC_CATEGORIES = new Set([
  "AmusementPark",
  "Aquarium",
  "Bakery",
  "Beach",
  "Brewery",
  "Cafe",
  "Castle",
  "Distillery",
  "FoodMarket",
  "Fortress",
  "Landmark",
  "MovieTheater",
  "Museum",
  "MusicVenue",
  "NationalMonument",
  "NationalPark",
  "Nightlife",
  "Park",
  "Planetarium",
  "Restaurant",
  "Stadium",
  "Theater",
  "Winery",
  "Zoo",
]);

export const EVIDENCE = {
  confirmed: "info",
  category_missing: "info",
  category_untrusted: "info",
  category_not_eligible: "info",
} as const satisfies Record<string, Severity>;

export const VENUE_COUNTERS = {
  restrictedVenues: "info",
  duplicateRestrictedVenues: "blocks",
  unlinkedRestrictedVenues: "info",
  verifiedRestrictedVenues: "info",
} as const satisfies Record<string, Severity>;

export const venuesEnabled = () => env.SAVE_PLACE_VENUES_ENABLED === "true";

export function venueEvidence(
  save: Pick<Doc<"items">, "confirmedPlaces" | "cities">,
  link: Pick<
    Doc<"savePlaceLinks">,
    "appleId" | "category" | "pinName" | "point"
  >,
): keyof typeof EVIDENCE {
  const { appleId, category, pinName, point } = link;
  if (!category?.trim()) return "category_missing";
  const nameKey = savedPlaceKey(pinName ?? "", save.cities);
  const isConfirmed = (save.confirmedPlaces ?? []).some(
    (place) =>
      place.appleId === appleId &&
      place.category === category &&
      savedPlaceKey(place.name, save.cities) === nameKey &&
      point !== undefined &&
      distanceKm(place, point) <= SAME_PLACE_KM,
  );
  if (!isConfirmed) return "category_untrusted";
  return PUBLIC_CATEGORIES.has(category)
    ? "confirmed"
    : "category_not_eligible";
}

export const restrictedVenueOf = (ctx: QueryCtx, ref: string) =>
  ctx.db
    .query("restrictedVenues")
    .withIndex("by_provider_and_ref", (q) =>
      q.eq("provider", PROVIDER).eq("ref", ref),
    )
    .first();

export async function ensureRestrictedVenue(
  ctx: MutationCtx,
  ref: string,
): Promise<Id<"restrictedVenues">> {
  const known = await restrictedVenueOf(ctx, ref);
  return (
    known?._id ??
    (await ctx.db.insert("restrictedVenues", { provider: PROVIDER, ref }))
  );
}

async function isLinked(
  ctx: QueryCtx,
  venueId: Id<"restrictedVenues">,
): Promise<boolean> {
  const link = await ctx.db
    .query("savePlaceLinks")
    .withIndex("by_restricted_venue", (q) => q.eq("restrictedVenueId", venueId))
    .first();
  return link !== null;
}

export async function deleteUnlinked(
  ctx: MutationCtx,
  venues: readonly Doc<"restrictedVenues">[],
): Promise<number> {
  let deleted = 0;
  for (const { _id } of venues) {
    if (await isLinked(ctx, _id)) continue;
    await ctx.db.delete(_id);
    deleted++;
  }
  return deleted;
}

export async function auditVenue(
  ctx: QueryCtx,
  { _id, provider, ref }: Doc<"restrictedVenues">,
  counts: CountsOf<typeof VENUE_COUNTERS>,
): Promise<void> {
  counts.restrictedVenues++;
  if ((await restrictedVenueOf(ctx, ref))?._id !== _id)
    counts.duplicateRestrictedVenues++;
  if (!(await isLinked(ctx, _id))) counts.unlinkedRestrictedVenues++;
  if ((await ownership(ctx, provider, ref)).kind === "owned")
    counts.verifiedRestrictedVenues++;
}
