import type { Doc, Id } from "../_generated/dataModel";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { CountsOf, Severity } from "./countScan";
import { type EvidenceSave, provenVenue } from "./placeEvidence";
import { ownership } from "./providerRefs";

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
  "Hotel",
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
  "Store",
  "Theater",
  "Winery",
  "Zoo",
]);

export const isPublicCategory = (category: string) =>
  PUBLIC_CATEGORIES.has(category);

export const EVIDENCE = {
  confirmed: "info",
  category_missing: "info",
  category_untrusted: "info",
  category_conflict: "info",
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
  save: EvidenceSave,
  link: Pick<
    Doc<"savePlaceLinks">,
    "appleId" | "category" | "city" | "sources"
  >,
): keyof typeof EVIDENCE {
  if (!link.category?.trim()) return "category_missing";
  const venue = provenVenue(save, link);
  if (venue === undefined) return "category_untrusted";
  const sharesId = (save.placePins ?? []).filter(
    ({ appleId }) => appleId === venue.appleId,
  );
  if (sharesId.some(({ category }) => category !== venue.category))
    return "category_conflict";
  return isPublicCategory(venue.category)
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
