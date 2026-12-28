import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type QueryCtx,
} from "./_generated/server";
import {
  requireConfirmation,
  requireQuietCatalog,
  requireReason,
} from "./model/catalogGuard";
import {
  countPage,
  countsValidatorOf,
  cursorArgs,
  pageResult,
  pageSizeOf,
  readinessOf,
  readinessValidator,
  scanArgs,
  scanCounts,
  startScan,
} from "./model/countScan";
import { logEvent } from "./model/log";
import {
  advanceMerge,
  applyMerge,
  type MergeBlock,
  PAIR_ADVICE,
  planMerge,
  sortedIds,
} from "./model/placeMerge";
import {
  auditDecision,
  auditMergeRecord,
  IDENTITY_AUDIT_COUNTERS,
} from "./model/placeMergeAudit";
import {
  mergeStateValidator,
  movedIdValidator,
  type ProviderId,
  providerIdValidator,
} from "./model/placeMergeFields";
import { providerValidator } from "./model/placeRefFields";
import { stableJson } from "./model/stableJson";
import { distanceKm } from "./model/trip";
import { isVenueBlock, VENUE_ADVICE } from "./model/venueChecks";
import { venueView, venueViewValidator } from "./model/venueView";

const DRIVE_STEPS = 50;
const RECENT_MERGES = 10;
const DEFAULT_MAX_PAGES = 20_000;

const ADVICE: Record<MergeBlock["reason"], string> = {
  ...VENUE_ADVICE,
  ...PAIR_ADVICE,
};

const pairArgs = {
  survivorId: v.id("places"),
  loserId: v.id("places"),
  keep: v.optional(v.array(providerIdValidator)),
};

const progressValidator = v.object({
  mergeId: v.id("placeMerges"),
  survivorId: v.id("places"),
  loserId: v.id("places"),
  state: mergeStateValidator,
  reason: v.string(),
  keep: v.array(providerIdValidator),
  moved: v.array(movedIdValidator),
  replaced: v.array(providerIdValidator),
  redirects: v.array(v.id("places")),
  results: v.record(v.string(), v.number()),
  startedAt: v.number(),
  updatedAt: v.number(),
  finishedAt: v.optional(v.number()),
});

type Progress = typeof progressValidator.type;

const progressOf = (merge: Doc<"placeMerges">): Progress => ({
  mergeId: merge._id,
  survivorId: merge.survivorId,
  loserId: merge.loserId,
  state: merge.state,
  reason: merge.reason,
  keep: merge.keep,
  moved: merge.moved,
  replaced: merge.replaced,
  redirects: merge.redirects,
  results: merge.results,
  startedAt: merge.startedAt,
  updatedAt: merge.updatedAt,
  ...(merge.finishedAt === undefined ? {} : { finishedAt: merge.finishedAt }),
});

async function getMerge(ctx: QueryCtx, mergeId: Id<"placeMerges">) {
  const merge = await ctx.db.get(mergeId);
  if (merge === null) throw new Error("Merge not found");
  return merge;
}

const explain = ({ venue, reason }: MergeBlock) => ({
  venue,
  reason,
  advice: ADVICE[reason],
});

export const preview = internalQuery({
  args: pairArgs,
  returns: v.object({
    survivor: v.optional(venueViewValidator),
    loser: v.optional(venueViewValidator),
    km: v.optional(v.number()),
    warnings: v.array(v.string()),
    collisions: v.array(
      v.object({
        provider: providerValidator,
        survivor: v.string(),
        loser: v.string(),
      }),
    ),
    moved: v.array(movedIdValidator),
    replaced: v.array(providerIdValidator),
    blocks: v.array(
      v.object({ venue: v.string(), reason: v.string(), advice: v.string() }),
    ),
    confirmation: v.optional(v.string()),
  }),
  handler: async (ctx, { keep = [], ...pair }) => {
    await requireQuietCatalog(ctx);
    const plan = await planMerge(ctx, { ...pair, keep });
    const { survivor, loser, blocks, warnings } = plan;
    const comparable =
      survivor !== null &&
      loser !== null &&
      !blocks.some(({ reason }) => isVenueBlock(reason));
    return {
      ...(survivor === null ? {} : { survivor: venueView(survivor) }),
      ...(loser === null ? {} : { loser: venueView(loser) }),
      ...(comparable ? { km: distanceKm(survivor.place, loser.place) } : {}),
      warnings,
      collisions: plan.collisions,
      moved: plan.moved,
      replaced: plan.replaced,
      blocks: blocks.map(explain),
      ...(blocks.length === 0 ? { confirmation: plan.confirmation } : {}),
    };
  },
});

const sameMerge = (
  merge: Doc<"placeMerges">,
  pair: { survivorId: string; loserId: string; keep: ProviderId[] },
) =>
  merge.survivorId === pair.survivorId &&
  merge.loserId === pair.loserId &&
  stableJson(merge.keep) === stableJson(sortedIds(pair.keep));

export const start = internalMutation({
  args: { ...pairArgs, reason: v.string(), confirmation: v.string() },
  returns: progressValidator,
  handler: async (ctx, { reason, confirmation, keep = [], ...ids }) => {
    const pair = { ...ids, keep };
    const known = await ctx.db
      .query("placeMerges")
      .withIndex("by_confirmation", (q) => q.eq("confirmation", confirmation))
      .first();
    if (known) {
      if (sameMerge(known, pair)) return progressOf(known);
      throw new Error("This confirmation belongs to another merge");
    }
    const why = requireReason(reason);
    await requireQuietCatalog(ctx);
    const plan = await planMerge(ctx, pair);
    if (plan.blocks.length > 0)
      throw new Error(
        plan.blocks
          .map(
            (block) =>
              `${block.venue} ${block.reason}: ${ADVICE[block.reason]}`,
          )
          .join(". "),
      );
    requireConfirmation(confirmation, plan.confirmation);
    const mergeId = await applyMerge(ctx, pair, plan, why);
    logEvent("info", "place_merge_started", {
      mergeId,
      ids: plan.moved.length,
    });
    return progressOf(await getMerge(ctx, mergeId));
  },
});

const mergeArgs = { mergeId: v.id("placeMerges") };

export const advance = internalMutation({
  args: mergeArgs,
  returns: progressValidator,
  handler: async (ctx, { mergeId }) => {
    const before = await getMerge(ctx, mergeId);
    const after = await advanceMerge(ctx, before);
    if (before.state !== "completed" && after.state === "completed")
      logEvent("info", "place_merge_finished", { mergeId, ...after.results });
    return progressOf(after);
  },
});

export const drive = internalAction({
  args: { ...mergeArgs, steps: v.optional(v.number()) },
  returns: progressValidator,
  handler: async (ctx, { mergeId, steps = DRIVE_STEPS }): Promise<Progress> => {
    let progress: Progress;
    let left = steps;
    do {
      progress = await ctx.runMutation(internal.placeMerges.advance, {
        mergeId,
      });
      left--;
    } while (left > 0 && progress.state !== "completed");
    return progress;
  },
});

export const status = internalQuery({
  args: {
    mergeId: v.optional(v.id("placeMerges")),
    placeId: v.optional(v.id("places")),
  },
  returns: v.array(progressValidator),
  handler: async (ctx, { mergeId, placeId }) => {
    if (mergeId !== undefined)
      return [progressOf(await getMerge(ctx, mergeId))];
    if (placeId === undefined)
      return (
        await ctx.db.query("placeMerges").order("desc").take(RECENT_MERGES)
      ).map(progressOf);
    const lost = await ctx.db
      .query("placeMerges")
      .withIndex("by_loser_id", (q) => q.eq("loserId", placeId))
      .order("desc")
      .take(RECENT_MERGES);
    const won = await ctx.db
      .query("placeMerges")
      .withIndex("by_survivor_id", (q) => q.eq("survivorId", placeId))
      .order("desc")
      .take(RECENT_MERGES);
    return [...lost, ...won].map(progressOf);
  },
});

const mergeCounts = countsValidatorOf(IDENTITY_AUDIT_COUNTERS.merges);
const decisionCounts = countsValidatorOf(IDENTITY_AUDIT_COUNTERS.decisions);

export const auditMergesPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: mergeCounts }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) => ctx.db.query("placeMerges").paginate(options),
      args,
      IDENTITY_AUDIT_COUNTERS.merges,
      (row, counts) => auditMergeRecord(ctx, row, counts),
    ),
});

export const auditDecisionsPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: decisionCounts }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) => ctx.db.query("placeReviewDecisions").paginate(options),
      args,
      IDENTITY_AUDIT_COUNTERS.decisions,
      (row, counts) => auditDecision(ctx, row, counts),
    ),
});

const auditReportValidator = v.object({
  scanComplete: v.boolean(),
  pages: v.number(),
  readiness: readinessValidator,
  merges: mergeCounts,
  decisions: decisionCounts,
});

export const audit = internalAction({
  args: scanArgs,
  returns: auditReportValidator,
  handler: async (ctx, args): Promise<typeof auditReportValidator.type> => {
    const state = startScan(args.maxPages ?? DEFAULT_MAX_PAGES);
    const size = pageSizeOf(args.pageSize);
    const { placeMerges } = internal;
    const merges = await scanCounts(
      state,
      size,
      IDENTITY_AUDIT_COUNTERS.merges,
      (cursor, pageSize) =>
        ctx.runQuery(placeMerges.auditMergesPage, { cursor, pageSize }),
    );
    const decisions = await scanCounts(
      state,
      size,
      IDENTITY_AUDIT_COUNTERS.decisions,
      (cursor, pageSize) =>
        ctx.runQuery(placeMerges.auditDecisionsPage, { cursor, pageSize }),
    );
    const counts = { merges, decisions };
    const scanComplete = state.complete;
    const readiness = readinessOf(IDENTITY_AUDIT_COUNTERS, {
      scanComplete,
      ...counts,
    });
    logEvent("info", "place_identity_audit", {
      scanComplete,
      scanStopped: state.stopped,
      ready: readiness.ready,
      pages: state.pages,
      blocking: readiness.blocking.length,
    });
    return { scanComplete, pages: state.pages, readiness, ...counts };
  },
});
