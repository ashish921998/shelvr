import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { isElsewhere } from "./matchDistance";
import { canonicalPlace, type Match } from "./providerRefs";
import { MAX_REDIRECTS } from "./venueChecks";

const MAX_DECISIONS = 20;

type Decision = Doc<"placeReviewDecisions">;

const holder = (match: Match) =>
  match.kind === "current" || match.kind === "retired" ? match : undefined;

export function editorsVenue(own: Match | undefined): Id<"places"> | undefined {
  const held = own && holder(own);
  return held?.byEditor ? held.place._id : undefined;
}

export async function decisionsFor(
  ctx: QueryCtx,
  { provider, ref }: Match,
  placeId: Id<"places">,
): Promise<Decision[]> {
  const decisions = await ctx.db
    .query("placeReviewDecisions")
    .withIndex("by_provider_and_ref", (q) =>
      q.eq("provider", provider).eq("ref", ref),
    )
    .take(MAX_DECISIONS);
  const own: Decision[] = [];
  for (const decision of decisions) {
    const chosen = await canonicalPlace(ctx, decision.placeId);
    if (chosen.kind === "place" && chosen.place._id === placeId)
      own.push(decision);
  }
  return own;
}

export async function withoutRejectedVenues(
  ctx: QueryCtx,
  matches: readonly Match[],
): Promise<Match[]> {
  const [own, ...others] = matches;
  const chosen = editorsVenue(own);
  const home = own && holder(own)?.place._id;
  const elsewhere = (match: Match) => {
    const held = holder(match);
    return held !== undefined && held.place._id !== home;
  };
  if (!others.some(elsewhere)) return [...matches];
  const rejected = new Set<Id<"places">>();
  const decisions =
    chosen === undefined ? [] : await decisionsFor(ctx, own, chosen);
  for (const { consideredIds } of decisions)
    for (const id of consideredIds) {
      const venue = await canonicalPlace(ctx, id);
      if (venue.kind === "place") rejected.add(venue.place._id);
    }
  return matches.filter((match) => {
    const held = holder(match);
    if (!held || !elsewhere(match)) return true;
    const settled = held.kind === "retired" && held.byEditor;
    return !settled && !rejected.has(held.place._id);
  });
}

export async function acceptedPoint(
  ctx: QueryCtx,
  own: Match,
  place: { lat: number; lng: number },
): Promise<boolean> {
  const chosen = editorsVenue(own);
  if (chosen === undefined) return false;
  const merged = await ctx.db
    .query("places")
    .withIndex("by_merged_into", (q) => q.eq("mergedInto", chosen))
    .take(MAX_REDIRECTS);
  return [...merged, ...(await decisionsFor(ctx, own, chosen))].some(
    (accepted) => !isElsewhere(accepted, place),
  );
}
