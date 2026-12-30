import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { isSelected } from "./editorialCandidates";
import { placeRefs } from "./providerRefs";
import { PROVIDERS } from "./placeRefFields";

type Place = Doc<"places">;

const MAX_FACTS = 50;
export const MAX_REDIRECTS = 50;
export const MAX_HISTORY = 200;

export type VenueRole = "target" | "survivor" | "loser";

export type VenueBlock =
  | "missing"
  | "merged"
  | "live"
  | "hidden_elsewhere"
  | "hidden_by_operation"
  | "apple_pending"
  | "editorial"
  | "unverifiable";

export type VenueState = {
  place: Place;
  refs: Doc<"placeProviderRefs">[];
  facts: Doc<"placeFieldSources">[];
  history: Doc<"placeFieldExpirations">[];
  redirects: Place[];
};

const factsOf = (ctx: QueryCtx, placeId: Id<"places">) =>
  ctx.db
    .query("placeFieldSources")
    .withIndex("by_place_and_field", (q) => q.eq("placeId", placeId))
    .take(MAX_FACTS + 1);

export async function isAppleTied(
  ctx: QueryCtx,
  place: Place,
): Promise<boolean> {
  if (place.appleId !== undefined || place.category !== undefined) return true;
  const ref = await ctx.db
    .query("placeProviderRefs")
    .withIndex("by_place_and_provider", (q) =>
      q.eq("placeId", place._id).eq("provider", "apple"),
    )
    .first();
  if (ref !== null) return true;
  return (await factsOf(ctx, place._id)).some(
    ({ source }) => source === "apple",
  );
}

export async function venueState(
  ctx: QueryCtx,
  place: Place,
): Promise<VenueState> {
  const refs = [];
  for (const provider of PROVIDERS)
    refs.push(...(await placeRefs(ctx, place._id, provider)));
  return {
    place,
    refs,
    facts: await factsOf(ctx, place._id),
    history: await ctx.db
      .query("placeFieldExpirations")
      .withIndex("by_place_and_field_and_source", (q) =>
        q.eq("placeId", place._id),
      )
      .take(MAX_HISTORY + 1),
    redirects: await ctx.db
      .query("places")
      .withIndex("by_merged_into", (q) => q.eq("mergedInto", place._id))
      .take(MAX_REDIRECTS + 1),
  };
}

function statusBlock(place: Place): VenueBlock | null {
  if (place.mergedInto !== undefined) return "merged";
  if (place.status === "live") return "live";
  if (place.status === "hidden")
    return place.hiddenBy === undefined
      ? "hidden_elsewhere"
      : "hidden_by_operation";
  return place.hiddenBy === undefined ? null : "unverifiable";
}

const isEditorial = ({ place, facts }: VenueState, role: VenueRole) =>
  role !== "target" &&
  (place.pickedAt !== undefined ||
    place.verification === "editor" ||
    place.sources !== undefined ||
    (role === "loser" &&
      facts.some(({ source, locked }) => source === "editor" || locked)));

export async function venueBlock(
  ctx: QueryCtx,
  state: VenueState,
  role: VenueRole,
): Promise<VenueBlock | null> {
  const { place, facts, history, redirects } = state;
  const blocked = statusBlock(place);
  if (blocked !== null) return blocked;
  for (const row of [place, ...redirects])
    if (await isAppleTied(ctx, row)) return "apple_pending";
  if (
    facts.length > MAX_FACTS ||
    history.length > MAX_HISTORY ||
    redirects.length > MAX_REDIRECTS
  )
    return "unverifiable";
  if (isEditorial(state, role)) return "editorial";
  return role === "loser" && (await isSelected(ctx, place._id))
    ? "editorial"
    : null;
}

export const isVenueBlock = (reason: string): reason is VenueBlock =>
  Object.hasOwn(VENUE_ADVICE, reason);

export const VENUE_ADVICE: Record<VenueBlock, string> = {
  missing: "This venue does not exist. Check the id",
  merged: "This venue was merged into another. Use the venue it points to",
  live: "This venue is on Discover. Only catalog venues can be used here",
  hidden_elsewhere: "This is a curated venue that was taken down. Leave it",
  hidden_by_operation:
    "A visibility operation hides this venue. Restore that operation first",
  apple_pending:
    "This compares Apple data with open data. Leave it until the Apple question is answered",
  editorial:
    "An editor picked, approved, verified, sourced or set a fact on this venue. Merge the other one into it, unless both are editorial",
  unverifiable: "This venue has more rows than one check reads. Leave it",
};
