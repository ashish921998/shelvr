import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { isElsewhere } from "./matchDistance";
import { hasApplePoint } from "./placeMatcher";
import { canonicalPlace, type Match } from "./providerRefs";
import { MAX_REDIRECTS } from "./venueChecks";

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
  const decisions = ctx.db
    .query("placeReviewDecisions")
    .withIndex("by_provider_and_ref", (q) =>
      q.eq("provider", provider).eq("ref", ref),
    );
  const own: Decision[] = [];
  for await (const decision of decisions) {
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

type Point = { lat: number; lng: number };

async function acceptedNear(
  ctx: QueryCtx,
  match: Match,
  venue: Doc<"places">,
  place: Point,
): Promise<boolean> {
  for (const row of await mergedInto(ctx, venue._id))
    if (!(await hasApplePoint(ctx, row)) && !isElsewhere(row, place))
      return true;
  return (await decisionsFor(ctx, match, venue._id)).some(
    (decision) => !isElsewhere(decision, place),
  );
}

async function anyApplePoint(
  ctx: QueryCtx,
  venue: Doc<"places">,
): Promise<boolean> {
  for (const row of [venue, ...(await mergedInto(ctx, venue._id))])
    if (await hasApplePoint(ctx, row)) return true;
  return false;
}

export async function settledNearby(
  ctx: QueryCtx,
  [own, ...others]: readonly Match[],
  place: Point,
): Promise<Id<"places">[]> {
  const near = new Set<Id<"places">>();
  if (own.kind !== "free") return [];
  for (const match of others.filter(isSettled)) {
    const venue = holder(match)?.place;
    if (
      venue !== undefined &&
      ((await anyApplePoint(ctx, venue)) ||
        !isElsewhere(venue, place) ||
        (await acceptedNear(ctx, match, venue, place)))
    )
      near.add(venue._id);
  }
  return [...near];
}

export async function acceptedPoint(
  ctx: QueryCtx,
  own: Match,
  place: Point,
): Promise<boolean> {
  const venue = holder(own)?.place;
  return venue !== undefined && (await acceptedNear(ctx, own, venue, place));
}
