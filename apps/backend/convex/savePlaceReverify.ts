import { type Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  type ActionCtx,
  env,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  appleMapsAccessToken,
  appleMapsConfig,
  appleMapsConfirmId,
} from "./model/appleMaps";
import {
  addInto,
  countsValidatorOf,
  cursorArgs,
  OVER_BUDGET,
  overBudget,
  pageResult,
  pageSizeOf,
  paging,
  scan,
  scanArgs,
  scanStopValidator,
  startScan,
  zeroOf,
} from "./model/countScan";
import { appleVenueValidator } from "./model/itemFields";
import { errorName, logEvent } from "./model/log";
import {
  type ReverifyPause,
  reverifyRunFields,
} from "./model/reverifyRunFields";
import { hasRepeatedLocation } from "./model/placeEvidence";
import { openBackfill } from "./model/savePlaceBackfill";
import {
  callsFor,
  checkSave,
  type Claimed,
  claimedArgs,
  claimedTarget,
  countCheckedSave,
  openReverify,
  type Outcome,
  REVERIFY_COUNTERS,
  reverifyEnabled,
  saveVersion,
  storeAnswer,
} from "./model/savePlaceReverify";

type Run = Doc<"savePlaceReverifyRuns">;

const CANARY_PLACES = 5;
const MIN_CALLS = callsFor(1) * CANARY_PLACES;
const MAX_CALLS = 10_000;
const MAX_ATTEMPTS = 3;
const RETRY_MS = 60_000;
const SAVE_GAP_MS = 1000;
const ASKING_MS = 5 * 60_000;
const DEFAULT_MAX_PAGES = 2000;
const TROUBLES = new Set<ReverifyPause>(["unavailable", "refused", "error"]);

const savesCounts = countsValidatorOf(REVERIFY_COUNTERS);

const savesPage = (
  ctx: QueryCtx,
  cursor: string | null,
  pageSize: number,
  until = Number.MAX_VALUE,
  exclusive = false,
) =>
  ctx.db
    .query("items")
    .withIndex("by_creation_time", (q) =>
      exclusive ? q.lt("_creationTime", until) : q.lte("_creationTime", until),
    )
    .paginate(paging(cursor, pageSize));

export const previewPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: savesCounts, appleIds: v.array(v.string()) }),
  handler: async (ctx, { cursor, pageSize }) => {
    const size = pageSizeOf(pageSize);
    const { page, isDone, continueCursor } = await savesPage(ctx, cursor, size);
    const counts = zeroOf(REVERIFY_COUNTERS);
    const appleIds = new Set<string>();
    for (const item of page) {
      const checked = await checkSave(ctx, item);
      countCheckedSave(checked, counts);
      for (const { appleId } of checked.targets) appleIds.add(appleId);
      if (size > 1 && (await overBudget(ctx))) return OVER_BUDGET;
    }
    return {
      kind: "page" as const,
      counts,
      appleIds: [...appleIds],
      isDone,
      continueCursor,
    };
  },
});

const previewValidator = v.object({
  scanComplete: v.boolean(),
  scanStopped: v.optional(scanStopValidator),
  pages: v.number(),
  venues: v.number(),
  saves: savesCounts,
});

export const preview = internalAction({
  args: scanArgs,
  returns: previewValidator,
  handler: async (ctx, args): Promise<Infer<typeof previewValidator>> => {
    const state = startScan(args.maxPages ?? DEFAULT_MAX_PAGES);
    const saves = zeroOf(REVERIFY_COUNTERS);
    const venues = new Set<string>();
    await scan(
      state,
      pageSizeOf(args.pageSize),
      (cursor, pageSize) =>
        ctx.runQuery(internal.savePlaceReverify.previewPage, {
          cursor,
          pageSize,
        }),
      (page) => {
        addInto(saves, page.counts);
        for (const appleId of page.appleIds) venues.add(appleId);
      },
    );
    const report = {
      scanComplete: state.complete,
      ...(state.stopped ? { scanStopped: state.stopped } : {}),
      pages: state.pages,
      venues: venues.size,
    };
    logEvent(state.complete ? "info" : "warn", "save_place_reverify_preview", {
      ...report,
      ...saves,
    });
    return { ...report, saves };
  },
});

async function requireOpenRun(ctx: QueryCtx): Promise<Run> {
  const run = await openReverify(ctx);
  if (run === null) throw new Error("No re-verification is open");
  return run;
}

function requireReady(): void {
  if (!reverifyEnabled())
    throw new Error("SAVE_PLACE_REVERIFY_ENABLED must be true");
  if (appleMapsConfig(env) === null)
    throw new Error("Apple Maps is not configured");
}

function callLimit(maxCalls: number): number {
  if (
    !Number.isInteger(maxCalls) ||
    maxCalls < MIN_CALLS ||
    maxCalls > MAX_CALLS
  )
    throw new Error(
      `maxCalls must be an integer from ${MIN_CALLS} to ${MAX_CALLS}`,
    );
  return maxCalls;
}

async function moveOn(
  ctx: MutationCtx,
  run: Run,
  delay: number,
  fields: Partial<Run> = {},
): Promise<void> {
  const step = run.step + 1;
  await ctx.db.patch(run._id, {
    ...fields,
    state: "running",
    pause: undefined,
    step,
    updatedAt: Date.now(),
  });
  await ctx.scheduler.runAfter(delay, internal.savePlaceReverify.runStep, {
    runId: run._id,
    step,
  });
}

function report(event: string, run: Run): void {
  const { pause, calls, places, counts } = run;
  logEvent(pause && TROUBLES.has(pause) ? "error" : "info", event, {
    pause,
    calls,
    places,
    ...counts,
  });
}

async function stop(
  ctx: MutationCtx,
  run: Run,
  pause: ReverifyPause,
  fields: Partial<Run> = {},
): Promise<void> {
  const stopped = {
    ...fields,
    state: "paused" as const,
    pause,
    step: run.step + 1,
    updatedAt: Date.now(),
  };
  await ctx.db.patch(run._id, stopped);
  report("save_place_reverify_paused", { ...run, ...stopped });
}

async function end(
  ctx: MutationCtx,
  run: Run,
  state: "finished" | "cancelled",
  fields: Partial<Run> = {},
): Promise<void> {
  const now = Date.now();
  const ended = {
    ...fields,
    state,
    pause: undefined,
    cursor: undefined,
    partial: undefined,
    step: run.step + 1,
    updatedAt: now,
    finishedAt: now,
  };
  await ctx.db.patch(run._id, ended);
  report(`save_place_reverify_${state}`, { ...run, ...ended });
}

const approvedArgs = { approved: v.literal(true) };

async function startBoundary(ctx: MutationCtx, retryFrom?: number) {
  const prior = await openReverify(ctx);
  if (retryFrom === undefined) {
    if (prior !== null)
      throw new Error("A re-verification is already open. Resume or cancel it");
    const newest = await ctx.db.query("items").order("desc").first();
    return { until: newest?._creationTime ?? 0 };
  }
  if (
    !prior ||
    prior.startedAt !== retryFrom ||
    prior.state !== "paused" ||
    prior.pause !== "call_limit" ||
    prior.repeatedOnly ||
    prior.partial ||
    !prior.cursor
  )
    throw new Error(
      "Expected a full run paused between saves at its call limit",
    );
  const { page } = await savesPage(ctx, prior.cursor, 1, prior.until);
  const next = page.at(0);
  if (!next) throw new Error("Cannot establish the retry boundary");
  await end(ctx, prior, "cancelled");
  return { until: next._creationTime, repeatedOnly: true };
}

export const start = internalMutation({
  args: {
    ...approvedArgs,
    maxCalls: v.number(),
    retryRepeatedNamesFrom: v.optional(v.number()),
  },
  returns: v.id("savePlaceReverifyRuns"),
  handler: async (ctx, args) => {
    requireReady();
    const maxCalls = callLimit(args.maxCalls);
    if ((await openBackfill(ctx)) !== null)
      throw new Error("A backfill is open. Finish or cancel it first");
    const boundary = await startBoundary(ctx, args.retryRepeatedNamesFrom);
    const now = Date.now();
    const runId = await ctx.db.insert("savePlaceReverifyRuns", {
      state: "running",
      maxCalls,
      calls: 0,
      canary: true,
      places: 0,
      counts: {},
      attempts: 0,
      startedAt: now,
      updatedAt: now,
      step: 0,
      ...boundary,
    });
    await ctx.scheduler.runAfter(0, internal.savePlaceReverify.runStep, {
      runId,
      step: 0,
    });
    return runId;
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

export const resume = internalMutation({
  args: { ...approvedArgs, maxCalls: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    requireReady();
    const run = await requireOpenRun(ctx);
    if (run.state === "running")
      throw new Error("The re-verification is running. Pause it first");
    const maxCalls = callLimit(args.maxCalls ?? run.maxCalls);
    await moveOn(ctx, run, 0, { maxCalls, attempts: 0 });
    return null;
  },
});

export const cancel = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await end(ctx, await requireOpenRun(ctx), "cancelled");
    return null;
  },
});

const stepArgs = { runId: v.id("savePlaceReverifyRuns"), step: v.number() };

async function runAt(
  ctx: QueryCtx,
  { runId, step }: { runId: Run["_id"]; step: number },
): Promise<Run | null> {
  const run = await ctx.db.get(runId);
  return run?.state === "running" && run.step === step ? run : null;
}

const claimValidator = v.object({
  step: v.number(),
  reserved: v.number(),
  claims: v.array(v.object(claimedArgs)),
  partial: v.optional(v.object({ created: v.number(), position: v.number() })),
  next: v.union(
    v.object({ cursor: v.string(), isDone: v.boolean() }),
    v.null(),
  ),
});

export const claim = internalMutation({
  args: stepArgs,
  returns: v.union(claimValidator, v.null()),
  handler: async (ctx, args) => {
    const run = await runAt(ctx, args);
    if (run === null) return null;
    if (!reverifyEnabled()) {
      await stop(ctx, run, "switched_off");
      return null;
    }
    const { page, isDone, continueCursor } = await savesPage(
      ctx,
      run.cursor ?? null,
      1,
      run.until,
      run.repeatedOnly,
    );
    const item = page.at(0);
    const position =
      run.partial && run.partial.created === item?._creationTime
        ? run.partial.position
        : 0;
    const checked = item && (await checkSave(ctx, item));
    const targets = checked
      ? checked.targets.filter(
          (target) =>
            target.position >= position &&
            (!run.repeatedOnly ||
              hasRepeatedLocation(checked.save, target.link)),
        )
      : [];
    if (item === undefined || targets.length === 0) {
      if (isDone) await end(ctx, run, "finished");
      else
        await moveOn(ctx, run, 0, {
          cursor: continueCursor,
          partial: undefined,
        });
      return null;
    }
    const asked = run.canary
      ? targets.slice(0, Math.max(1, CANARY_PLACES - run.places))
      : targets;
    const reserved = callsFor(asked.length);
    if (run.calls + reserved > run.maxCalls) {
      await stop(ctx, run, "call_limit");
      return null;
    }
    const step = run.step + 1;
    await ctx.db.patch(run._id, {
      step,
      calls: run.calls + reserved,
      updatedAt: Date.now(),
    });
    const version = saveVersion(item);
    return {
      step,
      reserved,
      claims: asked.map(({ appleId }) => ({
        itemId: item._id,
        version,
        appleId,
      })),
      partial: targets[asked.length]
        ? {
            created: item._creationTime,
            position: targets[asked.length].position,
          }
        : undefined,
      next:
        asked.length === targets.length
          ? { cursor: continueCursor, isDone }
          : null,
    };
  },
});

const claimedStepArgs = { ...stepArgs, ...claimedArgs };

export const nameKeyOf = internalQuery({
  args: claimedStepArgs,
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { runId, step, ...claimed }) => {
    if (!reverifyEnabled() || (await runAt(ctx, { runId, step })) === null)
      return null;
    return (await claimedTarget(ctx, claimed))?.target.nameKey ?? null;
  },
});

export const store = internalMutation({
  args: { ...claimedStepArgs, name: v.string(), venue: appleVenueValidator },
  returns: v.string(),
  handler: async (
    ctx,
    { runId, step, name, venue, ...claimed },
  ): Promise<Outcome> =>
    reverifyEnabled() && (await runAt(ctx, { runId, step })) !== null
      ? await storeAnswer(ctx, claimed, { name, venue })
      : "changed",
});

const troubleValidator = v.union(
  v.literal("unavailable"),
  v.literal("refused"),
);

export const settle = internalMutation({
  args: {
    ...claimValidator.omit("claims").fields,
    runId: stepArgs.runId,
    used: v.number(),
    counts: v.record(v.string(), v.number()),
    trouble: v.optional(troubleValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (run === null) return null;
    const counts = { ...run.counts };
    let places = run.places;
    for (const [outcome, count] of Object.entries(args.counts)) {
      counts[outcome] = (counts[outcome] ?? 0) + count;
      if (outcome !== "changed") places += count;
    }
    const fields = {
      calls: run.calls - args.reserved + args.used,
      counts,
      places,
    };
    if (run.state !== "running" || run.step !== args.step) {
      await ctx.db.patch(run._id, fields);
      return null;
    }
    if (args.trouble === "refused") {
      await stop(ctx, run, "refused", fields);
      return null;
    }
    if (args.trouble === "unavailable") {
      const attempts = run.attempts + 1;
      if (attempts < MAX_ATTEMPTS)
        await moveOn(ctx, run, RETRY_MS * attempts, { ...fields, attempts });
      else await stop(ctx, run, "unavailable", { ...fields, attempts });
      return null;
    }
    const moved = {
      ...fields,
      attempts: 0,
      partial: args.partial,
      ...(args.next ? { cursor: args.next.cursor } : {}),
    };
    if (args.next?.isDone) await end(ctx, run, "finished", moved);
    else if (run.canary && places >= CANARY_PLACES)
      await stop(ctx, run, "canary", { ...moved, canary: false });
    else await moveOn(ctx, run, SAVE_GAP_MS, moved);
    return null;
  },
});

export const stepFailed = internalMutation({
  args: { ...stepArgs, error: v.string() },
  returns: v.null(),
  handler: async (ctx, { error, ...args }) => {
    const run =
      (await runAt(ctx, args)) ??
      (await runAt(ctx, { ...args, step: args.step + 1 }));
    if (run === null) return null;
    await stop(ctx, run, "error");
    logEvent("error", "save_place_reverify_failed", { error });
    return null;
  },
});

type Asked = {
  used: number;
  counts: Record<string, number>;
  trouble?: Infer<typeof troubleValidator>;
};

async function askApple(
  ctx: ActionCtx,
  at: { runId: Run["_id"]; step: number },
  claims: readonly Claimed[],
  reserved: number,
): Promise<Asked> {
  const deadline = Date.now() + ASKING_MS;
  const counts: Asked["counts"] = {};
  let used = 0;
  let isRefused = false;
  const counted: typeof fetch = async (...args) => {
    if (used >= reserved || Date.now() >= deadline)
      throw new Error("No calls are left");
    used++;
    const response = await fetch(...args);
    isRefused ||= response.status === 401 || response.status === 403;
    return response;
  };
  const config = appleMapsConfig(env);
  const nameKeyNow = (claimed: Claimed): Promise<string | null> =>
    ctx.runQuery(internal.savePlaceReverify.nameKeyOf, { ...at, ...claimed });
  let token: string | null = null;
  for (const claimed of claims) {
    const nameKey = await nameKeyNow(claimed);
    let outcome: Outcome = "changed";
    if (nameKey !== null) {
      token ??= config && (await appleMapsAccessToken(config, counted));
      if (token === null)
        return {
          used,
          counts,
          trouble: isRefused ? "refused" : "unavailable",
        };
      const answer = await appleMapsConfirmId(
        token,
        { appleId: claimed.appleId, nameKey },
        async () => (await nameKeyNow(claimed)) === nameKey,
        counted,
      );
      outcome =
        typeof answer === "string"
          ? answer
          : ((await ctx.runMutation(internal.savePlaceReverify.store, {
              ...at,
              ...claimed,
              ...answer,
            })) as Outcome);
    }
    if (outcome === "unavailable" || outcome === "refused")
      return { used, counts, trouble: outcome };
    counts[outcome] = (counts[outcome] ?? 0) + 1;
  }
  return { used, counts };
}

export const runStep = internalAction({
  args: stepArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    try {
      const claimed: Infer<typeof claimValidator> | null =
        await ctx.runMutation(internal.savePlaceReverify.claim, args);
      if (claimed === null) return null;
      const { claims, ...rest } = claimed;
      const at = { runId: args.runId, step: claimed.step };
      const asked = await askApple(ctx, at, claims, claimed.reserved);
      await ctx.runMutation(internal.savePlaceReverify.settle, {
        ...rest,
        runId: args.runId,
        ...asked,
      });
    } catch (error) {
      await ctx.runMutation(internal.savePlaceReverify.stepFailed, {
        ...args,
        error: errorName(error),
      });
    }
    return null;
  },
});

export const status = internalQuery({
  args: {},
  returns: v.union(v.object(reverifyRunFields), v.null()),
  handler: async (ctx) => {
    const run = await ctx.db
      .query("savePlaceReverifyRuns")
      .order("desc")
      .first();
    if (run === null) return null;
    const {
      _id: _id,
      _creationTime: _creationTime,
      step: _step,
      cursor: _cursor,
      until: _until,
      partial: _partial,
      ...shown
    } = run;
    return shown;
  },
});
