import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import {
  requireConfirmation,
  requireQuietCatalog,
  requireReason,
} from "./model/catalogGuard";
import { cursorArgs, paging } from "./model/countScan";
import { placeKindValidator } from "./model/itemFields";
import { logEvent } from "./model/log";
import { foldTerm, searchTerms } from "./model/placeName";
import {
  idChoiceValidator,
  reviewChoiceValidator,
} from "./model/placeMergeFields";
import {
  matchReviewReasonValidator,
  provenanceSourceValidator,
  providerValidator,
  refStateValidator,
} from "./model/placeRefFields";
import { MAX_REVIEW_PLACES, senderOf } from "./model/providerRefs";
import {
  applySettlement,
  planSettlement,
  recordOf,
  reviewContext,
  SETTLEMENT_ADVICE,
  type SettlementBlock,
} from "./model/reviewSettlement";
import { distanceKm } from "./model/trip";
import { isVenueBlock, VENUE_ADVICE } from "./model/venueChecks";
import {
  candidateValidator,
  candidateView,
  venueView,
  venueViewValidator,
} from "./model/venueView";

const RECENT_DECISIONS = 20;
const MAX_FOUND = 50;
const MAX_TERMS = 16;
const MAX_SEARCH_LENGTH = 160;

const ADVICE: Record<SettlementBlock, string> = {
  ...VENUE_ADVICE,
  ...SETTLEMENT_ADVICE,
};

const reviewValidator = v.object({
  reviewId: v.id("placeMatchReviews"),
  reason: matchReviewReasonValidator,
  status: v.string(),
  provider: v.optional(providerValidator),
  ref: v.optional(v.string()),
  name: v.optional(v.string()),
  city: v.optional(v.string()),
  countryCode: v.optional(v.string()),
  region: v.optional(v.string()),
  kind: v.optional(placeKindValidator),
  lat: v.optional(v.number()),
  lng: v.optional(v.number()),
  source: v.optional(provenanceSourceValidator),
  recordRef: v.optional(v.string()),
  observedAt: v.optional(v.number()),
  lastSeenAt: v.optional(v.number()),
  placeIds: v.array(v.id("places")),
  mayBePartial: v.boolean(),
  hasRecord: v.boolean(),
  createdAt: v.number(),
});

const present = <T extends object>(fields: T): T =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as T;

const reviewView = (
  review: Doc<"placeMatchReviews">,
): typeof reviewValidator.type =>
  present({
    reviewId: review._id,
    reason: review.reason,
    status: review.status,
    provider: review.provider,
    ref: review.ref,
    name: review.name,
    city: review.city,
    countryCode: review.countryCode,
    region: review.region,
    kind: review.kind,
    lat: review.lat,
    lng: review.lng,
    source: review.proposedSource,
    recordRef: senderOf(review),
    observedAt: review.proposedObservedAt,
    lastSeenAt: review.lastSeenAt,
    placeIds: review.placeIds,
    mayBePartial:
      review.reason === "incomplete_candidates" ||
      review.placeIds.length >= MAX_REVIEW_PLACES,
    hasRecord: recordOf(review) !== null,
    createdAt: review.createdAt,
  });

const blockValidator = v.object({ reason: v.string(), advice: v.string() });

const explained = (blocks: readonly SettlementBlock[]) =>
  blocks.map((reason) => ({ reason, advice: ADVICE[reason] }));

const decisionValidator = v.object({
  decisionId: v.id("placeReviewDecisions"),
  reviewId: v.id("placeMatchReviews"),
  closedReviewIds: v.array(v.id("placeMatchReviews")),
  provider: providerValidator,
  ref: v.string(),
  choice: reviewChoiceValidator,
  placeId: v.id("places"),
  refState: refStateValidator,
  replacedRefs: v.array(v.string()),
  reason: v.string(),
  decidedAt: v.number(),
});

const decisionView = (
  row: Doc<"placeReviewDecisions">,
): typeof decisionValidator.type => ({
  decisionId: row._id,
  reviewId: row.reviewId,
  closedReviewIds: row.closedReviewIds,
  provider: row.provider,
  ref: row.ref,
  choice: row.choice,
  placeId: row.placeId,
  refState: row.refState,
  replacedRefs: row.replacedRefs,
  reason: row.reason,
  decidedAt: row.decidedAt,
});

export const list = internalQuery({
  args: { ...cursorArgs, reason: v.optional(matchReviewReasonValidator) },
  returns: v.object({
    reviews: v.array(reviewValidator),
    cursor: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, { reason, cursor, pageSize }) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("placeMatchReviews")
      .withIndex("by_status_and_created_at", (q) => q.eq("status", "open"))
      .paginate(paging(cursor, pageSize));
    return {
      reviews: page
        .filter((review) => reason === undefined || review.reason === reason)
        .map(reviewView),
      cursor: isDone ? null : continueCursor,
    };
  },
});

export const inspect = internalQuery({
  args: { reviewId: v.id("placeMatchReviews") },
  returns: v.object({
    review: reviewValidator,
    closesWith: v.array(v.id("placeMatchReviews")),
    suggested: v.array(candidateValidator),
    sameNameNearby: v.array(candidateValidator),
    blocks: v.array(blockValidator),
    decisions: v.array(decisionValidator),
  }),
  handler: async (ctx, { reviewId }) => {
    const review = await ctx.db.get(reviewId);
    if (review === null) throw new Error("Review not found");
    const { siblings, candidates, near, record, blocks } = await reviewContext(
      ctx,
      review,
    );
    const decisions = await ctx.db
      .query("placeReviewDecisions")
      .withIndex("by_review_id", (q) => q.eq("reviewId", reviewId))
      .take(RECENT_DECISIONS);
    return {
      review: reviewView(review),
      closesWith: siblings
        .map(({ _id }) => _id)
        .filter((id) => id !== reviewId),
      suggested: await Promise.all(
        candidates.map((place) =>
          candidateView(
            ctx,
            place,
            record === null ? undefined : distanceKm(place, record),
          ),
        ),
      ),
      sameNameNearby: await Promise.all(
        near.map(({ place, km }) => candidateView(ctx, place, km)),
      ),
      blocks: explained(blocks),
      decisions: decisions.map(decisionView),
    };
  },
});

export const namesakes = internalQuery({
  args: { ...cursorArgs, reviewId: v.id("placeMatchReviews") },
  returns: v.object({
    venues: v.array(candidateValidator),
    cursor: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, { reviewId, cursor, pageSize }) => {
    const review = await ctx.db.get(reviewId);
    const record = review && recordOf(review);
    if (!record) throw new Error("This review has no complete record");
    const { page, isDone, continueCursor } = await ctx.db
      .query("places")
      .withIndex("by_search_name_and_lat", (q) =>
        q.eq("searchName", record.searchName),
      )
      .paginate(paging(cursor, pageSize));
    return {
      venues: await Promise.all(
        page.map((place) =>
          candidateView(ctx, place, distanceKm(place, record)),
        ),
      ),
      cursor: isDone ? null : continueCursor,
    };
  },
});

export const findVenues = internalQuery({
  args: { text: v.string() },
  returns: v.object({
    venues: v.array(candidateValidator),
    complete: v.boolean(),
  }),
  handler: async (ctx, { text }) => {
    const terms = searchTerms(text).map(foldTerm).slice(0, MAX_TERMS);
    if (terms.length === 0 || text.length > MAX_SEARCH_LENGTH)
      throw new Error("Give a name of at most 160 characters");
    const found = await ctx.db
      .query("places")
      .withSearchIndex("search_folded_name", (q) =>
        q.search("searchName", terms.join(" ")),
      )
      .take(MAX_FOUND + 1);
    return {
      venues: await Promise.all(
        found.slice(0, MAX_FOUND).map((place) => candidateView(ctx, place)),
      ),
      complete: found.length <= MAX_FOUND,
    };
  },
});

const settlementArgs = {
  reviewId: v.id("placeMatchReviews"),
  choice: reviewChoiceValidator,
  placeId: v.optional(v.id("places")),
  id: v.optional(idChoiceValidator),
};

export const preview = internalQuery({
  args: settlementArgs,
  returns: v.object({
    review: reviewValidator,
    choice: reviewChoiceValidator,
    venue: v.optional(venueViewValidator),
    km: v.optional(v.number()),
    closes: v.array(v.id("placeMatchReviews")),
    sameNameNearby: v.array(candidateValidator),
    idBecomes: refStateValidator,
    retires: v.array(v.string()),
    warnings: v.array(v.string()),
    blocks: v.array(blockValidator),
    confirmation: v.optional(v.string()),
  }),
  handler: async (ctx, settlement) => {
    await requireQuietCatalog(ctx);
    const plan = await planSettlement(ctx, settlement);
    const { context, target, mode, replaced, blocks } = plan;
    const { review, record, siblings, near } = context;
    const comparable =
      target !== null && record !== null && !blocks.some(isVenueBlock);
    return {
      review: reviewView(review),
      choice: settlement.choice,
      ...(target === null ? {} : { venue: venueView(target) }),
      ...(comparable ? { km: distanceKm(target.place, record) } : {}),
      closes: siblings.map(({ _id }) => _id),
      sameNameNearby: await Promise.all(
        near.map(({ place, km }) => candidateView(ctx, place, km)),
      ),
      idBecomes: mode === "retire" ? ("retired" as const) : ("active" as const),
      retires: replaced,
      warnings: plan.warnings,
      blocks: explained(blocks),
      ...(blocks.length === 0 ? { confirmation: plan.confirmation } : {}),
    };
  },
});

function sameSettlement(
  decision: Doc<"placeReviewDecisions">,
  {
    reviewId,
    choice,
    placeId,
    id,
  }: {
    reviewId: Id<"placeMatchReviews">;
    choice: Doc<"placeReviewDecisions">["choice"];
    placeId?: Id<"places">;
    id?: Doc<"placeReviewDecisions">["id"];
  },
): boolean {
  return (
    decision.reviewId === reviewId &&
    decision.choice === choice &&
    decision.id === id &&
    (choice === "new" ? placeId === undefined : decision.placeId === placeId)
  );
}

export const settle = internalMutation({
  args: { ...settlementArgs, reason: v.string(), confirmation: v.string() },
  returns: decisionValidator,
  handler: async (ctx, { reason, confirmation, ...settlement }) => {
    const known = await ctx.db
      .query("placeReviewDecisions")
      .withIndex("by_confirmation", (q) => q.eq("confirmation", confirmation))
      .first();
    if (known) {
      if (sameSettlement(known, settlement)) return decisionView(known);
      throw new Error("This confirmation belongs to another decision");
    }
    const why = requireReason(reason);
    await requireQuietCatalog(ctx);
    const plan = await planSettlement(ctx, settlement);
    if (plan.blocks.length > 0)
      throw new Error(
        plan.blocks.map((block) => `${block}: ${ADVICE[block]}`).join(". "),
      );
    requireConfirmation(confirmation, plan.confirmation);
    const decision = await applySettlement(ctx, settlement, plan, why);
    logEvent("info", "place_review_settled", {
      decisionId: decision._id,
      choice: decision.choice,
      refState: decision.refState,
      reviews: decision.closedReviewIds.length,
    });
    return decisionView(decision);
  },
});

export const decisions = internalQuery({
  args: { placeId: v.id("places") },
  returns: v.array(decisionValidator),
  handler: async (ctx, { placeId }) => {
    const rows = await ctx.db
      .query("placeReviewDecisions")
      .withIndex("by_place_id", (q) => q.eq("placeId", placeId))
      .order("desc")
      .take(RECENT_DECISIONS);
    return rows.map(decisionView);
  },
});
