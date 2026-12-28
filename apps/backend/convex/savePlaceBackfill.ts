import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  addInto,
  countsValidatorOf,
  cursorArgs,
  isLimitError,
  pageResult,
  pageSizeOf,
  readinessOf,
  readinessValidator,
  scan,
  scanArgs,
  scanStopValidator,
  startScan,
} from "./model/countScan";
import {
  latencyStageValidator,
  latencyValidator,
  latencyWatchValidator,
  type LinkRunPass,
  linkRunPassValidator,
  type LinkRunPause,
  linkRunPauseValidator,
  linkRunStateValidator,
} from "./model/linkRunFields";
import { errorName, logEvent } from "./model/log";
import {
  checkLatency,
  LATENCY_RETENTION_MS,
  recentLatency,
  restartWatch,
  startWatch,
} from "./model/saveLatency";
import {
  BACKFILL_COUNTERS,
  backfillEnabled,
  type BackfillCounts,
  type BackfillPage,
  backfillReadiness,
  openBackfill,
  planPage,
  writesOf,
  zeroBackfillCounts,
} from "./model/savePlaceBackfill";
import { LINK_COUNTERS, scanLinks } from "./model/savePlaceLinkAudit";
import { applyLinks } from "./model/savePlaceLinks";
import { openReverify } from "./model/savePlaceReverify";

type Run = Doc<"savePlaceLinkRuns">;

const FIRST_BATCH = 10;
const BATCH_GAP_MS = 1000;
const MAX_PASSES = 10;
const DEFAULT_MAX_PAGES = 2000;
const SWEEP_BATCH = 500;
const ALARMS = new Set<LinkRunPause>(["error", "difference", "latency"]);

const savesCounts = countsValidatorOf(BACKFILL_COUNTERS.saves);

export const previewPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({
    counts: savesCounts,
    newVenues: v.array(v.string()),
  }),
  handler: async (ctx, { cursor, pageSize }) => {
    const planned = await planPage(ctx, {
      cursor,
      pageSize: pageSizeOf(pageSize),
    });
    if (planned.kind !== "page") return planned;
    const { plans: _plans, ...page } = planned;
    return page;
  },
});

const previewValidator = v.object({
  scanComplete: v.boolean(),
  scanStopped: v.optional(scanStopValidator),
  pages: v.number(),
  readiness: readinessValidator,
  saves: savesCounts,
});

export const preview = internalAction({
  args: scanArgs,
  returns: previewValidator,
  handler: async (ctx, args): Promise<typeof previewValidator.type> => {
    const state = startScan(args.maxPages ?? DEFAULT_MAX_PAGES);
    const saves = zeroBackfillCounts();
    const newVenues = new Set<string>();
    await scan(
      state,
      pageSizeOf(args.pageSize),
      (cursor, pageSize) =>
        ctx.runQuery(internal.savePlaceBackfill.previewPage, {
          cursor,
          pageSize,
        }),
      (page) => {
        addInto(saves, page.counts);
        for (const ref of page.newVenues) newVenues.add(ref);
      },
    );
    saves.newVenues = newVenues.size;
    const readiness = backfillReadiness(state.complete, saves);
    logEvent(state.complete ? "info" : "warn", "save_place_backfill_preview", {
      scanComplete: state.complete,
      scanStopped: state.stopped,
      ready: readiness.ready,
      ...saves,
    });
    return {
      scanComplete: state.complete,
      ...(state.stopped ? { scanStopped: state.stopped } : {}),
      pages: state.pages,
      readiness,
      saves,
    };
  },
});

const newestRun = (ctx: QueryCtx) =>
  ctx.db.query("savePlaceLinkRuns").order("desc").first();

async function requireOpenRun(ctx: QueryCtx): Promise<Run> {
  const run = await openBackfill(ctx);
  if (run === null) throw new Error("No backfill is open");
  return run;
}

function requireEnabled(): void {
  if (!backfillEnabled())
    throw new Error(
      "SAVE_PLACE_LINKS_ENABLED, SAVE_PLACE_VENUES_ENABLED and SAVE_PLACE_BACKFILL_ENABLED must all be true",
    );
}

const newPass = (): LinkRunPass => ({
  batches: 0,
  counts: zeroBackfillCounts(),
  startedAt: Date.now(),
});

async function newestSave(ctx: QueryCtx): Promise<number> {
  const newest = await ctx.db.query("items").order("desc").first();
  return newest?._creationTime ?? 0;
}

const schedule = (ctx: MutationCtx, run: Pick<Run, "_id" | "step">) =>
  ctx.scheduler.runAfter(BATCH_GAP_MS, internal.savePlaceBackfill.runStep, {
    runId: run._id,
    step: run.step,
  });

async function moveOn(
  ctx: MutationCtx,
  run: Run,
  fields: Partial<
    Pick<Run, "batchSize" | "cursor" | "until" | "passes" | "watch">
  >,
): Promise<void> {
  const step = run.step + 1;
  await ctx.db.patch(run._id, {
    ...fields,
    state: "running",
    pause: undefined,
    error: undefined,
    step,
    updatedAt: Date.now(),
  });
  await schedule(ctx, { _id: run._id, step });
}

async function stop(
  ctx: MutationCtx,
  run: Run,
  pause: LinkRunPause,
  fields: Partial<Pick<Run, "cursor" | "error" | "passes" | "watch">> = {},
): Promise<void> {
  await ctx.db.patch(run._id, {
    error: undefined,
    ...fields,
    state: "paused",
    pause,
    step: run.step + 1,
    updatedAt: Date.now(),
  });
  logEvent(ALARMS.has(pause) ? "error" : "info", "save_place_backfill_paused", {
    pause,
    pass: run.passes.length,
    error: fields.error,
  });
}

async function requireNoFailedJob(ctx: QueryCtx): Promise<void> {
  const failed = await ctx.db
    .query("savePlaceLinkJobs")
    .withIndex("by_next_attempt_at", (q) => q.eq("nextAttemptAt", undefined))
    .first();
  if (failed !== null)
    throw new Error("A link job failed. Run savePlaceLinks:audit first");
}

export const start = internalMutation({
  args: {},
  returns: v.id("savePlaceLinkRuns"),
  handler: async (ctx) => {
    requireEnabled();
    if ((await openBackfill(ctx)) !== null)
      throw new Error("A backfill is already open. Resume or cancel it first");
    if ((await openReverify(ctx)) !== null)
      throw new Error("A re-verification is open. Finish or cancel it first");
    await requireNoFailedJob(ctx);
    const last = await newestRun(ctx);
    const watch = await startWatch(ctx, last?.finishedAt ?? 0);
    const now = Date.now();
    const _id = await ctx.db.insert("savePlaceLinkRuns", {
      state: "running",
      batchSize: FIRST_BATCH,
      step: 0,
      until: await newestSave(ctx),
      passes: [newPass()],
      watch,
      startedAt: now,
      updatedAt: now,
    });
    await schedule(ctx, { _id, step: 0 });
    return _id;
  },
});

export const pause = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const run = await requireOpenRun(ctx);
    if (run.state === "running") await stop(ctx, run, "operator");
    return null;
  },
});

export const cancel = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const run = await requireOpenRun(ctx);
    const now = Date.now();
    await ctx.db.patch(run._id, {
      state: "cancelled",
      step: run.step + 1,
      updatedAt: now,
      finishedAt: now,
    });
    return null;
  },
});

async function nextPass(ctx: QueryCtx, run: Run) {
  await requireNoFailedJob(ctx);
  if ((await ctx.db.query("savePlaceLinkJobs").first()) !== null)
    throw new Error("Link jobs are still queued. Resume once they are done");
  if (run.passes.length >= MAX_PASSES)
    throw new Error(
      `${MAX_PASSES} passes did not settle. Find the cause, then cancel and start again`,
    );
  return {
    cursor: undefined,
    until: await newestSave(ctx),
    passes: [...run.passes, newPass()],
  };
}

export const resume = internalMutation({
  args: { batchSize: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    requireEnabled();
    const run = await requireOpenRun(ctx);
    const asked = pageSizeOf(args.batchSize ?? run.batchSize);
    const isFirstBatch = run.passes.length === 1 && run.passes[0].batches === 0;
    const batchSize = isFirstBatch ? Math.min(asked, FIRST_BATCH) : asked;
    const passDone = run.passes.at(-1)?.finishedAt !== undefined;
    await moveOn(ctx, run, {
      batchSize,
      watch: restartWatch(run.watch),
      ...(passDone ? await nextPass(ctx, run) : {}),
    });
    return null;
  },
});

function pauseAfter(
  pass: LinkRunPass,
  found: BackfillCounts,
  isFirstPass: boolean,
): LinkRunPause | null {
  const unexplained =
    !backfillReadiness(true, found).ready ||
    (!isFirstPass && found.unlinkedSaves > 0);
  if (unexplained) return "difference";
  if (pass.finishedAt !== undefined) return "pass_done";
  return isFirstPass && pass.batches === 1 ? "first_batch" : null;
}

async function writeBatch(
  ctx: MutationCtx,
  run: Run,
  { plans, counts: batch, isDone, continueCursor }: BackfillPage,
): Promise<void> {
  for (const plan of plans) await applyLinks(ctx, plan);
  const now = Date.now();
  const done = run.passes.slice(0, -1);
  const current = run.passes[done.length];
  const counts = { ...zeroBackfillCounts(), ...current.counts };
  addInto(counts, batch);
  const pass: LinkRunPass = {
    ...current,
    counts,
    batches: current.batches + 1,
    ...(isDone ? { finishedAt: now } : {}),
  };
  const { bytesRead, databaseQueries } = await ctx.meta.getTransactionMetrics();
  logEvent("info", "save_place_backfill_batch", {
    pass: run.passes.length,
    batch: pass.batches,
    done: isDone,
    bytesRead: bytesRead.used,
    databaseQueries: databaseQueries.used,
    ...batch,
  });
  const fields = {
    cursor: continueCursor,
    passes: [...done, pass],
    watch: run.watch,
  };
  const isFirstPass = done.length === 0;
  const reason = pauseAfter(pass, isDone ? counts : batch, isFirstPass);
  if (reason === null) return await moveOn(ctx, run, fields);
  if (reason !== "pass_done" || isFirstPass || writesOf(counts) > 0)
    return await stop(ctx, run, reason, fields);
  await ctx.db.patch(run._id, {
    ...fields,
    state: "finished",
    step: run.step + 1,
    updatedAt: now,
    finishedAt: now,
  });
}

const stepArgs = { runId: v.id("savePlaceLinkRuns"), step: v.number() };

export const step = internalMutation({
  args: stepArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (run?.state !== "running" || run.step !== args.step) return null;
    if (!backfillEnabled()) {
      await stop(ctx, run, "switched_off");
      return null;
    }
    const watch = await checkLatency(ctx, run.watch);
    if (typeof watch === "string") {
      await stop(ctx, run, watch);
      return null;
    }
    let planned: Awaited<ReturnType<typeof planPage>>;
    try {
      planned = await planPage(ctx, {
        cursor: run.cursor ?? null,
        pageSize: run.batchSize,
        until: run.until,
      });
    } catch (error) {
      if (isLimitError(error)) throw error;
      await stop(ctx, run, "error", { error: errorName(error) });
      return null;
    }
    if (planned.kind === "page")
      await writeBatch(ctx, { ...run, watch }, planned);
    else await moveOn(ctx, run, { batchSize: Math.floor(run.batchSize / 2) });
    return null;
  },
});

export const stepFailed = internalMutation({
  args: { ...stepArgs, error: v.string(), isLimit: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { runId, step, error, isLimit }) => {
    const run = await ctx.db.get(runId);
    if (run?.state !== "running" || run.step !== step) return null;
    if (isLimit && run.batchSize > 1)
      await moveOn(ctx, run, { batchSize: Math.floor(run.batchSize / 2) });
    else await stop(ctx, run, "error", { error });
    return null;
  },
});

export const runStep = internalAction({
  args: stepArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    try {
      await ctx.runMutation(internal.savePlaceBackfill.step, args);
    } catch (error) {
      const isLimit = isLimitError(error);
      await ctx.runMutation(internal.savePlaceBackfill.stepFailed, {
        ...args,
        error: isLimit ? "limit" : errorName(error),
        isLimit,
      });
    }
    return null;
  },
});

const runValidator = v.object({
  state: linkRunStateValidator,
  pause: v.optional(linkRunPauseValidator),
  error: v.optional(v.string()),
  batchSize: v.number(),
  passes: v.array(linkRunPassValidator),
  watch: latencyWatchValidator,
  recentLatency: latencyValidator,
  startedAt: v.number(),
  updatedAt: v.number(),
  finishedAt: v.optional(v.number()),
});

export const status = internalQuery({
  args: {},
  returns: v.union(runValidator, v.null()),
  handler: async (ctx) => {
    const run = await newestRun(ctx);
    if (run === null) return null;
    const {
      _id: _id,
      _creationTime: _creationTime,
      step: _step,
      cursor: _cursor,
      until: _until,
      ...shown
    } = run;
    return { ...shown, recentLatency: await recentLatency(ctx, run.watch) };
  },
});

export const storeLatency = internalMutation({
  args: {
    stage: latencyStageValidator,
    ms: v.number(),
    measuredAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, sample) => {
    await ctx.db.insert("saveLatencies", sample);
    return null;
  },
});

export const sweepLatencies = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const old = await ctx.db
      .query("saveLatencies")
      .withIndex("by_creation_time", (q) =>
        q.lt("_creationTime", Date.now() - LATENCY_RETENTION_MS),
      )
      .take(SWEEP_BATCH);
    for (const { _id } of old) await ctx.db.delete(_id);
    if (old.length === SWEEP_BATCH)
      await ctx.scheduler.runAfter(
        0,
        internal.savePlaceBackfill.sweepLatencies,
        {},
      );
    return null;
  },
});

const VERIFIED = {
  saves: {
    ...LINK_COUNTERS.saves,
    unlinkedSaves: "blocks",
    pendingSaves: "blocks",
    catalogChangedSaves: "blocks",
    olderMappingSaves: "blocks",
  },
  links: LINK_COUNTERS.links,
  venues: LINK_COUNTERS.venues,
  jobs: { ...LINK_COUNTERS.jobs, waitingJobs: "blocks" },
} as const;

const verificationValidator = v.object({
  complete: v.boolean(),
  scanComplete: v.boolean(),
  pages: v.number(),
  run: v.union(runValidator, v.null()),
  readiness: readinessValidator,
  saves: countsValidatorOf(VERIFIED.saves),
  links: countsValidatorOf(VERIFIED.links),
  venues: countsValidatorOf(VERIFIED.venues),
  jobs: countsValidatorOf(VERIFIED.jobs),
});

export const verify = internalAction({
  args: scanArgs,
  returns: verificationValidator,
  handler: async (ctx, args): Promise<typeof verificationValidator.type> => {
    const state = startScan(args.maxPages ?? DEFAULT_MAX_PAGES);
    const { saves, links, venues, jobs } = await scanLinks(
      ctx,
      state,
      pageSizeOf(args.pageSize),
      true,
    );
    const run: typeof runValidator.type | null = await ctx.runQuery(
      internal.savePlaceBackfill.status,
      {},
    );
    const readiness = readinessOf(VERIFIED, {
      scanComplete: state.complete,
      saves,
      links,
      venues,
      jobs,
    });
    const complete = run?.state === "finished" && readiness.ready;
    logEvent(complete ? "info" : "warn", "save_place_backfill_verified", {
      complete,
      scanComplete: state.complete,
      scanStopped: state.stopped,
      runState: run?.state,
      ...saves,
      ...links,
      ...venues,
      ...jobs,
    });
    return {
      complete,
      scanComplete: state.complete,
      pages: state.pages,
      run,
      readiness,
      saves,
      links,
      venues,
      jobs,
    };
  },
});
