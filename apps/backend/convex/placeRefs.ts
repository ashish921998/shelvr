import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import {
  addInto,
  countsValidatorOf,
  readinessOf,
  readinessValidator,
  zeroOf,
} from "./model/counterReadiness";
import { logEvent } from "./model/log";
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
import {
  cursorArgs,
  OVER_BUDGET,
  overBudget,
  pageResult,
  pageSizeOf,
  paging,
  type Scan,
  scan,
} from "./model/venuePreviewReads";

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
    for (const row of page) await backfillRow(ctx, row, counts, ctx);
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
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("places")
      .paginate(paging(args.cursor, args.pageSize));
    const counts = zeroBackfill();
    for (const row of page) {
      await backfillRow(ctx, row, counts);
      if (await overBudget(ctx)) return OVER_BUDGET;
    }
    return { kind: "page" as const, counts, isDone, continueCursor };
  },
});

const scanArgs = {
  pageSize: v.optional(v.number()),
  maxPages: v.optional(v.number()),
};

const startScan = (maxPages: number | undefined): Scan => ({
  pages: 0,
  maxPages: maxPages ?? DEFAULT_MAX_PAGES,
  complete: true,
});

export const dryRun = internalAction({
  args: scanArgs,
  returns: v.object({
    scanComplete: v.boolean(),
    pages: v.number(),
    counts: backfillCounts,
  }),
  handler: async (ctx, args) => {
    const state = startScan(args.maxPages);
    const counts = zeroBackfill();
    await scan(
      state,
      pageSizeOf(args.pageSize),
      (cursor, pageSize) =>
        ctx.runQuery(internal.placeRefs.dryRunPage, { cursor, pageSize }),
      (page) => addInto(counts, page.counts),
    );
    logEvent("info", "place_refs_dry_run", {
      ...counts,
      scanComplete: state.complete,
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
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("places")
      .paginate(paging(args.cursor, args.pageSize));
    const counts = zeroOf(AUDIT_COUNTERS.places);
    for (const row of page) {
      await auditPlace(ctx, row, counts);
      if (await overBudget(ctx)) return OVER_BUDGET;
    }
    return { kind: "page" as const, counts, isDone, continueCursor };
  },
});

export const auditRefsPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: refCounts }),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("placeProviderRefs")
      .paginate(paging(args.cursor, args.pageSize));
    const counts = zeroOf(AUDIT_COUNTERS.refs);
    for (const row of page) {
      await auditRef(ctx, row, counts);
      if (await overBudget(ctx)) return OVER_BUDGET;
    }
    return { kind: "page" as const, counts, isDone, continueCursor };
  },
});

export const auditReviewsPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: reviewCounts }),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("placeMatchReviews")
      .withIndex("by_status_and_created_at", (q) => q.eq("status", "open"))
      .paginate(paging(args.cursor, args.pageSize));
    const counts = zeroOf(AUDIT_COUNTERS.reviews);
    for (const row of page) {
      await auditReview(ctx, row, counts);
      if (await overBudget(ctx)) return OVER_BUDGET;
    }
    return { kind: "page" as const, counts, isDone, continueCursor };
  },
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
  handler: async (ctx, args) => {
    const state = startScan(args.maxPages);
    const pageSize = pageSizeOf(args.pageSize);
    const places = zeroOf(AUDIT_COUNTERS.places);
    const refs = zeroOf(AUDIT_COUNTERS.refs);
    const reviews = zeroOf(AUDIT_COUNTERS.reviews);
    const { placeRefs } = internal;
    await scan(
      state,
      pageSize,
      (cursor, size) =>
        ctx.runQuery(placeRefs.auditPlacesPage, { cursor, pageSize: size }),
      (page) => addInto(places, page.counts),
    );
    await scan(
      state,
      pageSize,
      (cursor, size) =>
        ctx.runQuery(placeRefs.auditRefsPage, { cursor, pageSize: size }),
      (page) => addInto(refs, page.counts),
    );
    await scan(
      state,
      pageSize,
      (cursor, size) =>
        ctx.runQuery(placeRefs.auditReviewsPage, { cursor, pageSize: size }),
      (page) => addInto(reviews, page.counts),
    );
    const readiness = readinessOf(AUDIT_COUNTERS, {
      scanComplete: state.complete,
      places,
      refs,
      reviews,
    });
    logEvent("info", "place_refs_audit", {
      scanComplete: state.complete,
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
