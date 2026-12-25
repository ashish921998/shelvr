import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { isElsewhere } from "./matchDistance";
import { hasApplePoint } from "./placeMatcher";
import { canonicalPlace, type Match } from "./providerRefs";
import { MAX_REDIRECTS } from "./venueChecks";

const MAX_DECISIONS = 20;

type Decision = Doc<"placeReviewDecisions">;

const holder = (match: Match) =>
  match.kind === "current" || match.kind === "retired" ? match : undefined;

const isSettled = (match: Match) => match.kind === "retired" && match.byEditor;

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
    .order("desc")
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
    return !isSettled(match) && !rejected.has(held.place._id);
  });
}

const mergedInto = (ctx: QueryCtx, placeId: Id<"places">) =>
  ctx.db
    .query("places")
    .withIndex("by_merged_into", (q) => q.eq("mergedInto", placeId))
    .take(MAX_REDIRECTS);

export async function settledNearby(
  ctx: QueryCtx,
  [own, ...others]: readonly Match[],
  place: { lat: number; lng: number },
): Promise<Id<"places">[]> {
  const near = new Set<Id<"places">>();
  if (own.kind !== "free") return [];
  for (const match of others.filter(isSettled)) {
    const venue = holder(match)?.place;
    if (venue === undefined) continue;
    for (const row of [venue, ...(await mergedInto(ctx, venue._id))])
      if ((await hasApplePoint(ctx, row)) || !isElsewhere(row, place))
        near.add(venue._id);
  }
  return [...near];
}

export async function acceptedPoint(
  ctx: QueryCtx,
  own: Match,
  place: { lat: number; lng: number },
): Promise<boolean> {
  const chosen = editorsVenue(own);
  if (chosen === undefined) return false;
  const merged = await mergedInto(ctx, chosen);
  for (const row of merged)
    if (!(await hasApplePoint(ctx, row)) && !isElsewhere(row, place))
      return true;
  return (await decisionsFor(ctx, own, chosen)).some(
    (decision) => !isElsewhere(decision, place),
  );
}
