import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import {
  importContext,
  newerCoverages,
  importPlaces,
} from "./model/catalogImport";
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
import {
  getRun,
  hasLeftSource,
  headerOf,
  mayDismissReviews,
  moveRun,
  openRun,
  patchRun,
  progressOf,
  progressValidator,
} from "./model/importRun";
import { logEvent } from "./model/log";
import { requireNoMerge } from "./model/openMerge";
import {
  batchDigest,
  covers,
  coverageValidator,
  datasetChecksum,
  headerDigest,
  linkDigest,
  openProviderValidator,
  validCoverage,
} from "./model/openDataset";
import {
  isSkipped,
  MAX_IMPORT_BATCH,
  sentPlaceValidator,
} from "./model/openPlaces";
import { releaseTime } from "./model/openRelease";
import {
  auditDetails,
  auditFact,
  auditRun,
  auditVenue,
  IMPORT_AUDIT_COUNTERS,
} from "./model/placeImportAudit";
import {
  addDecisions,
  tallyRecord,
  zeroDecisions,
} from "./model/previewCounts";

const REVIEW_PAGE = 100;
const RECENT_RUNS = 10;
const DEFAULT_MAX_PAGES = 20_000;

const runArgs = { runId: v.id("placeImportRuns") };

const isCount = (value: number) => Number.isInteger(value) && value > 0;

export const start = internalMutation({
  args: {
    provider: openProviderValidator,
    release: v.string(),
    coverage: coverageValidator,
    batches: v.number(),
    records: v.number(),
    unidentified: v.number(),
    checksum: v.string(),
    first: v.string(),
  },
  returns: progressValidator,
  handler: async (ctx, { checksum, first, ...header }) => {
    const { provider, release, coverage, batches, records } = header;
    const { unidentified } = header;
    const now = Date.now();
    const observedAt = releaseTime(provider, release, now);
    if (!isCount(batches) || !isCount(records))
      throw new Error("An import needs at least one record");
    if (unidentified !== 0 && !isCount(unidentified))
      throw new Error("Invalid number of unidentified rows");
    if (!validCoverage(coverage)) throw new Error("Invalid coverage");
    if ((await datasetChecksum(header, first)) !== checksum)
      throw new Error("The manifest does not match its checksum");
    await importContext(ctx, { provider, observedAt });
    const open = await openRun(ctx, provider);
    if (open?.checksum === checksum) return progressOf(open);
    if (open)
      throw new Error(
        `Import ${open._id} is still ${open.state}; ${open.state === "finalizing" ? "resume" : "resume or cancel"} it`,
      );
    await requireNoMerge(ctx);
    const runId = await ctx.db.insert("placeImportRuns", {
      ...header,
      observedAt,
      checksum,
      state: "running",
      nextBatch: 0,
      nextRecord: 0,
      nextDigest: first,
      dismissedReviews: 0,
      counts: zeroDecisions(),
      startedAt: now,
      updatedAt: now,
    });
    logEvent("info", "place_import_started", { runId, batches, records });
    return progressOf(await getRun(ctx, runId));
  },
});

export const importBatch = internalMutation({
  args: {
    ...runArgs,
    batch: v.number(),
    places: v.array(sentPlaceValidator),
    rest: v.string(),
  },
  returns: progressValidator,
  handler: async (ctx, { runId, batch, places, rest }) => {
    const run = await getRun(ctx, runId);
    if (run.state !== "running" || batch < run.nextBatch)
      return progressOf(run);
    if (batch !== run.nextBatch) throw new Error("Batch is out of order");
    if (places.length === 0 || places.length > MAX_IMPORT_BATCH)
      throw new Error("Import batch has the wrong size");
    if ((await linkDigest(await batchDigest(places), rest)) !== run.nextDigest)
      throw new Error("Batch does not match the dataset of this import");
    if (
      !places.every((place) => isSkipped(place) || covers(run.coverage, place))
    )
      throw new Error("Batch has a record outside the coverage");
    const counts = zeroDecisions();
    const next = await importPlaces(
      ctx,
      { ...(await importContext(ctx, run)), runId },
      places,
      run.nextRecord,
      (result) => tallyRecord(counts, result),
    );
    const total = zeroDecisions();
    addDecisions(total, run.counts);
    addDecisions(total, counts);
    const done = next === places.length;
    const moved = await patchRun(ctx, run, {
      counts: total,
      nextBatch: done ? batch + 1 : batch,
      nextRecord: done ? 0 : next,
      nextDigest: done ? rest : run.nextDigest,
    });
    return progressOf(moved);
  },
});

export const finish = internalMutation({
  args: runArgs,
  returns: progressValidator,
  handler: async (ctx, { runId }) => {
    const run = await getRun(ctx, runId);
    if (run.state !== "running" && run.state !== "finalizing")
      return progressOf(run);
    if (
      run.nextBatch !== run.batches ||
      run.nextDigest !== (await headerDigest(headerOf(run))) ||
      run.counts.records?.total !== run.records
    )
      throw new Error("The import has not read its whole dataset");
    const { dismissed, cursor } = mayDismissReviews(run)
      ? await dismissReviews(ctx, run)
      : { dismissed: 0, cursor: undefined };
    const done = cursor === undefined;
    const moved = await patchRun(ctx, run, {
      dismissedReviews: run.dismissedReviews + dismissed,
      reviewCursor: cursor,
      failure: undefined,
      ...(done
        ? { state: "completed", finishedAt: Date.now() }
        : { state: "finalizing" }),
    });
    if (done)
      logEvent("info", "place_import_completed", {
        runId,
        records: run.records,
        dismissedReviews: moved.dismissedReviews,
      });
    return progressOf(moved);
  },
});

async function dismissReviews(
  ctx: MutationCtx,
  run: Awaited<ReturnType<typeof getRun>>,
): Promise<{ dismissed: number; cursor: string | undefined }> {
  const { page, isDone, continueCursor } = await ctx.db
    .query("placeMatchReviews")
    .withIndex("by_status_and_created_at", (q) => q.eq("status", "open"))
    .paginate(paging(run.reviewCursor ?? null, REVIEW_PAGE));
  const newer = await newerCoverages(ctx, run);
  const left = page.filter((review) => hasLeftSource(review, run, newer));
  for (const { _id } of left)
    await ctx.db.patch(_id, { status: "dismissed", resolvedAt: Date.now() });
  return {
    dismissed: left.length,
    cursor: isDone ? undefined : continueCursor,
  };
}

export const pause = internalMutation({
  args: runArgs,
  returns: progressValidator,
  handler: async (ctx, { runId }) =>
    progressOf(await moveRun(ctx, await getRun(ctx, runId), "pause")),
});

export const fail = internalMutation({
  args: { ...runArgs, batch: v.number(), record: v.number() },
  returns: progressValidator,
  handler: async (ctx, { runId, batch, record }) => {
    const run = await getRun(ctx, runId);
    const current = batch === run.nextBatch && record === run.nextRecord;
    const finalizing = run.state === "finalizing";
    if ((run.state !== "running" && !finalizing) || !current)
      return progressOf(run);
    logEvent("warn", "place_import_failed", { runId, batch });
    const failure = { batch, at: Date.now() };
    return progressOf(
      finalizing
        ? await patchRun(ctx, run, { failure })
        : await moveRun(ctx, run, "fail", { failure }),
    );
  },
});

export const resume = internalMutation({
  args: { ...runArgs, checksum: v.string() },
  returns: progressValidator,
  handler: async (ctx, { runId, checksum }) => {
    const run = await getRun(ctx, runId);
    if (run.checksum !== checksum)
      throw new Error("This import started from a different dataset");
    const healed = { failure: undefined, reviewCursor: undefined };
    return progressOf(
      run.state === "finalizing"
        ? await patchRun(ctx, run, healed)
        : await moveRun(ctx, run, "resume", healed),
    );
  },
});

export const cancel = internalMutation({
  args: runArgs,
  returns: progressValidator,
  handler: async (ctx, { runId }) =>
    progressOf(
      await moveRun(ctx, await getRun(ctx, runId), "cancel", {
        finishedAt: Date.now(),
      }),
    ),
});

export const status = internalQuery({
  args: { runId: v.optional(v.id("placeImportRuns")) },
  returns: v.array(progressValidator),
  handler: async (ctx, { runId }) => {
    const runs =
      runId === undefined
        ? await ctx.db.query("placeImportRuns").order("desc").take(RECENT_RUNS)
        : [await getRun(ctx, runId)];
    return runs.map(progressOf);
  },
});

const venueCounts = countsValidatorOf(IMPORT_AUDIT_COUNTERS.venues);
const factCounts = countsValidatorOf(IMPORT_AUDIT_COUNTERS.facts);
const detailCounts = countsValidatorOf(IMPORT_AUDIT_COUNTERS.details);
const runCounts = countsValidatorOf(IMPORT_AUDIT_COUNTERS.runs);

export const auditVenuesPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: venueCounts }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) => ctx.db.query("places").paginate(options),
      args,
      IMPORT_AUDIT_COUNTERS.venues,
      (row, counts) => auditVenue(ctx, row, counts),
    ),
});

export const auditFactsPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: factCounts }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) => ctx.db.query("placeFieldSources").paginate(options),
      args,
      IMPORT_AUDIT_COUNTERS.facts,
      (row, counts) => auditFact(ctx, row, counts),
    ),
});

export const auditDetailsPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: detailCounts }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) => ctx.db.query("placeDetails").paginate(options),
      args,
      IMPORT_AUDIT_COUNTERS.details,
      (row, counts) => auditDetails(ctx, row, counts),
    ),
});

export const auditRunsPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: runCounts }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) => ctx.db.query("placeImportRuns").paginate(options),
      args,
      IMPORT_AUDIT_COUNTERS.runs,
      (row, counts) => auditRun(ctx, row, counts),
    ),
});

const auditReportValidator = v.object({
  scanComplete: v.boolean(),
  pages: v.number(),
  readiness: readinessValidator,
  venues: venueCounts,
  facts: factCounts,
  details: detailCounts,
  runs: runCounts,
});

export const audit = internalAction({
  args: scanArgs,
  returns: auditReportValidator,
  handler: async (ctx, args): Promise<typeof auditReportValidator.type> => {
    const state = startScan(args.maxPages ?? DEFAULT_MAX_PAGES);
    const size = pageSizeOf(args.pageSize);
    const { placeImports } = internal;
    const venues = await scanCounts(
      state,
      size,
      IMPORT_AUDIT_COUNTERS.venues,
      (cursor, pageSize) =>
        ctx.runQuery(placeImports.auditVenuesPage, { cursor, pageSize }),
    );
    const facts = await scanCounts(
      state,
      size,
      IMPORT_AUDIT_COUNTERS.facts,
      (cursor, pageSize) =>
        ctx.runQuery(placeImports.auditFactsPage, { cursor, pageSize }),
    );
    const details = await scanCounts(
      state,
      size,
      IMPORT_AUDIT_COUNTERS.details,
      (cursor, pageSize) =>
        ctx.runQuery(placeImports.auditDetailsPage, { cursor, pageSize }),
    );
    const runs = await scanCounts(
      state,
      size,
      IMPORT_AUDIT_COUNTERS.runs,
      (cursor, pageSize) =>
        ctx.runQuery(placeImports.auditRunsPage, { cursor, pageSize }),
    );
    const counts = { venues, facts, details, runs };
    const scanComplete = state.complete;
    const readiness = readinessOf(IMPORT_AUDIT_COUNTERS, {
      scanComplete,
      ...counts,
    });
    logEvent("info", "place_import_audit", {
      scanComplete,
      scanStopped: state.stopped,
      ready: readiness.ready,
      pages: state.pages,
      blocking: readiness.blocking.length,
    });
    return { scanComplete, pages: state.pages, readiness, ...counts };
  },
});
