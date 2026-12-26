import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { liveOwner } from "./auth";
import type { CountsOf, Severity } from "./countScan";
import { OPEN_MERGE_STATES } from "./openMerge";
import {
  canonicalPlace,
  openReviews,
  ownership,
  type Ownership,
} from "./providerRefs";

const LINKS_READ = 50;

const MERGE_COUNTERS = {
  merges: "info",
  openMerges: "info",
  secondOpenMerges: "blocks",
  brokenMergeRecords: "blocks",
  strandedLinks: "blocks",
  unverifiedLinks: "investigate",
  movedIdsElsewhere: "investigate",
} as const satisfies Record<string, Severity>;

const DECISION_COUNTERS = {
  decisions: "info",
  orphanDecisions: "blocks",
  decidedIdsElsewhere: "investigate",
  reopenedDecisions: "investigate",
} as const satisfies Record<string, Severity>;

export const IDENTITY_AUDIT_COUNTERS = {
  merges: MERGE_COUNTERS,
  decisions: DECISION_COUNTERS,
} as const;

const ownedBy = (own: Ownership, placeId: string) =>
  own.kind === "owned" && own.place._id === placeId;

async function auditLinks(
  ctx: QueryCtx,
  { loserId, redirects }: Doc<"placeMerges">,
  counts: CountsOf<typeof MERGE_COUNTERS>,
): Promise<void> {
  for (const placeId of [loserId, ...redirects]) {
    const links = await ctx.db
      .query("savePlaceLinks")
      .withIndex("by_place_and_user", (q) => q.eq("placeId", placeId))
      .take(LINKS_READ);
    for (const { userId } of links)
      if ((await liveOwner(ctx, userId)) !== null) counts.strandedLinks++;
    if (links.length === LINKS_READ) counts.unverifiedLinks++;
  }
}

export async function auditMergeRecord(
  ctx: QueryCtx,
  merge: Doc<"placeMerges">,
  counts: CountsOf<typeof MERGE_COUNTERS>,
): Promise<void> {
  counts.merges++;
  const { state, loserId, survivorId, moved, finishedAt } = merge;
  const loser = await ctx.db.get(loserId);
  const survivor = await canonicalPlace(ctx, survivorId);
  if (
    loser?.mergedInto === undefined ||
    loser.status !== "hidden" ||
    survivor.kind !== "place" ||
    loser.mergedInto !== survivor.place._id ||
    (state === "completed") !== (finishedAt !== undefined)
  )
    return void counts.brokenMergeRecords++;
  for (const { provider, ref, now } of moved)
    if (
      now !== "shared" &&
      !ownedBy(await ownership(ctx, provider, ref), survivor.place._id)
    )
      counts.movedIdsElsewhere++;
  if (state === "completed") return await auditLinks(ctx, merge, counts);
  counts.openMerges++;
  const open = [];
  for (const held of OPEN_MERGE_STATES)
    open.push(
      ...(await ctx.db
        .query("placeMerges")
        .withIndex("by_state", (q) => q.eq("state", held))
        .take(2)),
    );
  if (open.length > 1) counts.secondOpenMerges++;
}

export async function auditDecision(
  ctx: QueryCtx,
  decision: Doc<"placeReviewDecisions">,
  counts: CountsOf<typeof DECISION_COUNTERS>,
): Promise<void> {
  counts.decisions++;
  const { provider, ref, placeId, reviewId } = decision;
  const venue = await canonicalPlace(ctx, placeId);
  const review = await ctx.db.get(reviewId);
  if (venue.kind !== "place" || review === null)
    return void counts.orphanDecisions++;
  if (!ownedBy(await ownership(ctx, provider, ref), venue.place._id))
    counts.decidedIdsElsewhere++;
  const open = await openReviews(ctx, provider, ref);
  if (
    open.some(
      ({ reason, proposedSource }) =>
        reason === review.reason && proposedSource === review.proposedSource,
    )
  )
    counts.reopenedDecisions++;
}
