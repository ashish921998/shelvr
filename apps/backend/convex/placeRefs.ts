import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import {
  countPage,
  countsValidatorOf,
  cursorArgs,
  pageResult,
  pageSizeOf,
  paging,
  readinessOf,
  readinessValidator,
  scanArgs,
  scanCounts,
  startScan,
} from "./model/countScan";
import { logEvent } from "./model/log";
import { applyRefPlan } from "./model/providerRefs";
import {
  AUDIT_COUNTERS,
  auditPlace,
  auditRef,
  auditReview,
} from "./model/placeRefAudit";
import {
  BACKFILL_COUNTERS,
  backfillRow,
  zeroBackfill,
} from "./model/placeRefBackfill";

const DEFAULT_MAX_PAGES = 2000;
const backfillCounts = countsValidatorOf(BACKFILL_COUNTERS);

export const backfillPage = internalMutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    pageSize: v.optional(v.number()),
    pages: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const pageSize = pageSizeOf(args.pageSize);
    if (
      args.pages !== undefined &&
      (!Number.isInteger(args.pages) || args.pages < 1)
    )
      throw new Error("pages must be a positive integer");
    const { page, isDone, continueCursor } = await ctx.db
      .query("places")
      .paginate(paging(args.cursor, pageSize));
    const counts = zeroBackfill();
    for (const row of page)
      for (const plan of await backfillRow(ctx, row, counts))
        await applyRefPlan(ctx, plan);
    const pages = args.pages === undefined ? undefined : args.pages - 1;
    const paused = !isDone && pages === 0;
    logEvent("info", "place_refs_backfilled", {
      ...counts,
      done: isDone,
      paused,
      ...(isDone ? {} : { cursor: continueCursor }),
    });
    if (!isDone && !paused)
      await ctx.scheduler.runAfter(0, internal.placeRefs.backfillPage, {
        cursor: continueCursor,
        pageSize,
        ...(pages === undefined ? {} : { pages }),
      });
    return null;
  },
});

export const dryRunPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: backfillCounts }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) => ctx.db.query("places").paginate(options),
      args,
      BACKFILL_COUNTERS,
      async (row, counts) => {
        await backfillRow(ctx, row, counts);
      },
    ),
});

const dryRunReportValidator = v.object({
  scanComplete: v.boolean(),
  pages: v.number(),
  counts: backfillCounts,
});

export const dryRun = internalAction({
  args: scanArgs,
  returns: dryRunReportValidator,
  handler: async (ctx, args): Promise<typeof dryRunReportValidator.type> => {
    const state = startScan(args.maxPages ?? DEFAULT_MAX_PAGES);
    const counts = await scanCounts(
      state,
      pageSizeOf(args.pageSize),
      BACKFILL_COUNTERS,
      (cursor, pageSize) =>
        ctx.runQuery(internal.placeRefs.dryRunPage, { cursor, pageSize }),
    );
    logEvent("info", "place_refs_dry_run", {
      ...counts,
      scanComplete: state.complete,
      scanStopped: state.stopped,
      pages: state.pages,
    });
    return { scanComplete: state.complete, pages: state.pages, counts };
  },
});

const placeCounts = countsValidatorOf(AUDIT_COUNTERS.places);
const refCounts = countsValidatorOf(AUDIT_COUNTERS.refs);
const reviewCounts = countsValidatorOf(AUDIT_COUNTERS.reviews);

export const auditPlacesPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: placeCounts }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) => ctx.db.query("places").paginate(options),
      args,
      AUDIT_COUNTERS.places,
      (row, counts) => auditPlace(ctx, row, counts),
    ),
});

export const auditRefsPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: refCounts }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) => ctx.db.query("placeProviderRefs").paginate(options),
      args,
      AUDIT_COUNTERS.refs,
      (row, counts) => auditRef(ctx, row, counts),
    ),
});

export const auditReviewsPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: reviewCounts }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) =>
        ctx.db
          .query("placeMatchReviews")
          .withIndex("by_status_and_created_at", (q) => q.eq("status", "open"))
          .paginate(options),
      args,
      AUDIT_COUNTERS.reviews,
      (row, counts) => auditReview(ctx, row, counts),
    ),
});

const auditReportValidator = v.object({
  scanComplete: v.boolean(),
  pages: v.number(),
  readiness: readinessValidator,
  places: placeCounts,
  refs: refCounts,
  reviews: reviewCounts,
});

export const audit = internalAction({
  args: scanArgs,
  returns: auditReportValidator,
  handler: async (ctx, args): Promise<typeof auditReportValidator.type> => {
    const state = startScan(args.maxPages ?? DEFAULT_MAX_PAGES);
    const pageSize = pageSizeOf(args.pageSize);
    const { placeRefs } = internal;
    const places = await scanCounts(
      state,
      pageSize,
      AUDIT_COUNTERS.places,
      (cursor, size) =>
        ctx.runQuery(placeRefs.auditPlacesPage, { cursor, pageSize: size }),
    );
    const refs = await scanCounts(
      state,
      pageSize,
      AUDIT_COUNTERS.refs,
      (cursor, size) =>
        ctx.runQuery(placeRefs.auditRefsPage, { cursor, pageSize: size }),
    );
    const reviews = await scanCounts(
      state,
      pageSize,
      AUDIT_COUNTERS.reviews,
      (cursor, size) =>
        ctx.runQuery(placeRefs.auditReviewsPage, { cursor, pageSize: size }),
    );
    const readiness = readinessOf(AUDIT_COUNTERS, {
      scanComplete: state.complete,
      places,
      refs,
      reviews,
    });
    logEvent("info", "place_refs_audit", {
      scanComplete: state.complete,
      scanStopped: state.stopped,
      ready: readiness.ready,
      pages: state.pages,
      blocking: readiness.blocking.length,
      investigate: readiness.investigate.length,
      places: places.places,
      refs: refs.refs,
      openReviews: reviews.openReviews,
    });
    return {
      scanComplete: state.complete,
      pages: state.pages,
      readiness,
      places,
      refs,
      reviews,
    };
  },
});
