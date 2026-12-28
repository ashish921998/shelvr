import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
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
import {
  addTo,
  chosen,
  foldPage,
  isOpen,
  judge,
  recordChecked,
  requireRepeat,
  requireTarget,
  seedDigest,
  stillAsChecked,
  venuesPage,
} from "./model/placeVisibility";
import {
  auditChange,
  auditOperation,
  VISIBILITY_AUDIT_COUNTERS,
} from "./model/placeVisibilityAudit";
import {
  visibilityActionValidator,
  type VisibilityOutcome,
  visibilityOutcomeValidator,
  visibilityStateValidator,
} from "./model/placeVisibilityFields";

const PREVIEW_PAGES = 100;
const DRIVE_PAGES = 50;
const DEFAULT_MAX_PAGES = 20_000;
const MAX_LISTED = 100;
const MAX_REASON = 200;
const RECENT_OPERATIONS = 10;
const RECENT_CHANGES = 20;

type Operation = Doc<"placeVisibilityOperations">;

const countsValidator = v.record(v.string(), v.number());

const previewTarget = {
  action: visibilityActionValidator,
  placeIds: v.optional(v.array(v.string())),
  runId: v.optional(v.id("placeImportRuns")),
  restores: v.optional(v.id("placeVisibilityOperations")),
};

const checkpointValidator = v.object({
  cursor: v.union(v.string(), v.null()),
  digest: v.string(),
  planned: countsValidator,
});

const protectedValidator = v.object({
  placeId: v.string(),
  reason: visibilityOutcomeValidator,
});

const previewPageValidator = v.object({
  checkpoint: checkpointValidator,
  done: v.boolean(),
  protected: v.array(protectedValidator),
});

const progressValidator = v.object({
  operationId: v.id("placeVisibilityOperations"),
  action: visibilityActionValidator,
  state: visibilityStateValidator,
  reason: v.string(),
  chosenVenues: v.optional(v.number()),
  runId: v.optional(v.id("placeImportRuns")),
  restores: v.optional(v.id("placeVisibilityOperations")),
  eligible: v.number(),
  changed: v.number(),
  skipped: v.number(),
  restored: v.number(),
  planned: countsValidator,
  results: countsValidator,
  startedAt: v.number(),
  updatedAt: v.number(),
  finishedAt: v.optional(v.number()),
});

type Progress = typeof progressValidator.type;

const changedBy = { hide: "hidden", restore: "restored" } as const;

const sum = (counts: Record<string, number>) =>
  Object.values(counts).reduce((total, count) => total + count, 0);

function progressOf(operation: Operation): Progress {
  const { action, planned, results, placeIds, runId, restores } = operation;
  const changed = results[changedBy[action]] ?? 0;
  return {
    operationId: operation._id,
    action,
    state: operation.state,
    reason: operation.reason,
    ...(placeIds === undefined ? {} : { chosenVenues: placeIds.length }),
    ...(runId === undefined ? {} : { runId }),
    ...(restores === undefined ? {} : { restores }),
    eligible: planned.eligible ?? 0,
    changed,
    skipped: sum(results) - changed,
    restored: operation.restored,
    planned,
    results,
    startedAt: operation.startedAt,
    updatedAt: operation.updatedAt,
    ...(operation.finishedAt === undefined
      ? {}
      : { finishedAt: operation.finishedAt }),
  };
}

async function getOperation(
  ctx: QueryCtx,
  operationId: Id<"placeVisibilityOperations">,
): Promise<Operation> {
  const operation = await ctx.db.get(operationId);
  if (operation === null) throw new Error("Visibility operation not found");
  return operation;
}

async function patchOperation(
  ctx: MutationCtx,
  operation: Operation,
  fields: Partial<Operation>,
): Promise<Progress> {
  const now = Date.now();
  const closed =
    fields.state !== undefined && !isOpen({ ...operation, ...fields });
  const patch = {
    ...fields,
    updatedAt: now,
    ...(closed ? { finishedAt: now } : {}),
  };
  await ctx.db.patch(operation._id, patch);
  const progress = progressOf({ ...operation, ...patch });
  if (closed)
    logEvent("info", "place_visibility_finished", {
      operationId: operation._id,
      action: progress.action,
      state: progress.state,
      eligible: progress.eligible,
      changed: progress.changed,
      skipped: progress.skipped,
    });
  return progress;
}

export const previewPage = internalQuery({
  args: {
    ...previewTarget,
    from: v.optional(checkpointValidator),
    pageSize: v.optional(v.number()),
  },
  returns: previewPageValidator,
  handler: async (ctx, { from, pageSize, ...target }) => {
    await requireTarget(ctx, target);
    const start = from ?? {
      cursor: null,
      digest: await seedDigest(ctx, target),
      planned: {},
    };
    const { listed, cursor } = await venuesPage(
      ctx,
      target,
      start.cursor,
      pageSize,
    );
    const judged = await judge(ctx, target, listed);
    return {
      checkpoint: {
        ...(await foldPage(start, judged)),
        cursor: cursor ?? null,
      },
      done: cursor === undefined,
      protected: judged.flatMap(({ listedId, verdict }) =>
        verdict === "eligible" ? [] : [{ placeId: listedId, reason: verdict }],
      ),
    };
  },
});

const previewValidator = v.object({
  action: visibilityActionValidator,
  venues: v.number(),
  eligible: v.number(),
  planned: countsValidator,
  protected: v.array(protectedValidator),
  confirmation: v.optional(v.string()),
  next: v.optional(checkpointValidator),
});

export const preview = internalAction({
  args: {
    ...previewTarget,
    from: v.optional(checkpointValidator),
    pageSize: v.optional(v.number()),
    pages: v.optional(v.number()),
  },
  returns: previewValidator,
  handler: async (
    ctx,
    { from, pageSize, pages = PREVIEW_PAGES, ...target },
  ): Promise<typeof previewValidator.type> => {
    const listed: (typeof protectedValidator.type)[] = [];
    let checkpoint = from;
    let done = false;
    for (let page = 0; page < pages && !done; page++) {
      const read: typeof previewPageValidator.type = await ctx.runQuery(
        internal.placeVisibility.previewPage,
        {
          ...target,
          from: checkpoint,
          pageSize,
        },
      );
      checkpoint = read.checkpoint;
      done = read.done;
      listed.push(...read.protected.slice(0, MAX_LISTED - listed.length));
    }
    if (checkpoint === undefined) throw new Error("pages must be positive");
    const { planned, digest } = checkpoint;
    const eligible = planned.eligible ?? 0;
    return {
      action: target.action,
      venues: sum(planned),
      eligible,
      planned,
      protected: listed,
      ...(done && eligible > 0 && !planned.missing
        ? { confirmation: digest }
        : {}),
      ...(done ? {} : { next: checkpoint }),
    };
  },
});

export const start = internalMutation({
  args: {
    ...previewTarget,
    placeIds: v.optional(v.array(v.id("places"))),
    reason: v.string(),
    confirmation: v.string(),
  },
  returns: progressValidator,
  handler: async (ctx, { reason, confirmation, ...target }) => {
    const known = await ctx.db
      .query("placeVisibilityOperations")
      .withIndex("by_confirmation", (q) => q.eq("confirmation", confirmation))
      .first();
    if (known) {
      await requireRepeat(ctx, known, target);
      return progressOf(known);
    }
    if (!/^[0-9a-f]{64}$/.test(confirmation))
      throw new Error("Pass the confirmation that the preview returned");
    const why = reason.trim();
    if (why === "" || why.length > MAX_REASON)
      throw new Error(`Give a reason of at most ${MAX_REASON} characters`);
    await requireTarget(ctx, target);
    const now = Date.now();
    const operationId = await ctx.db.insert("placeVisibilityOperations", {
      ...target,
      ...(target.placeIds === undefined
        ? {}
        : { placeIds: chosen(target.placeIds) }),
      reason: why,
      confirmation,
      state: "checking",
      digest: await seedDigest(ctx, target),
      planned: {},
      results: {},
      restored: 0,
      startedAt: now,
      updatedAt: now,
    });
    logEvent("info", "place_visibility_started", {
      operationId,
      action: target.action,
    });
    return progressOf(await getOperation(ctx, operationId));
  },
});

async function advanceOperation(
  ctx: MutationCtx,
  operation: Operation,
  pageSize: number | undefined,
): Promise<Progress> {
  if (!isOpen(operation)) return progressOf(operation);
  const { listed, cursor } = await venuesPage(
    ctx,
    operation,
    operation.cursor ?? null,
    pageSize,
  );
  const judged = await judge(ctx, operation, listed);
  const done = cursor === undefined;
  if (operation.state === "checking") {
    const { digest, planned } = await foldPage(operation, judged);
    const agreed = digest === operation.confirmation;
    await recordChecked(ctx, operation._id, judged);
    return await patchOperation(ctx, operation, {
      digest,
      planned,
      cursor,
      ...(done ? { state: agreed ? "running" : "stale" } : {}),
    });
  }
  const { action, restores } = operation;
  const results = { ...operation.results };
  let restored = 0;
  for (const held of judged) {
    const { place } = held;
    const verdict = await stillAsChecked(ctx, operation._id, held);
    if (place === null) {
      addTo(results, "missing");
      continue;
    }
    let outcome: VisibilityOutcome;
    if (verdict !== "eligible") outcome = verdict;
    else {
      outcome = changedBy[action];
      await ctx.db.patch(
        place._id,
        action === "hide"
          ? { status: "hidden", hiddenBy: operation._id }
          : { status: "catalog", hiddenBy: undefined },
      );
      if (action === "restore") restored++;
    }
    await ctx.db.insert("placeVisibilityChanges", {
      operationId: operation._id,
      placeId: place._id,
      outcome,
    });
    addTo(results, outcome);
  }
  if (restores !== undefined && restored > 0) {
    const hide = await getOperation(ctx, restores);
    await ctx.db.patch(restores, { restored: hide.restored + restored });
  }
  return await patchOperation(ctx, operation, {
    results,
    cursor,
    ...(done ? { state: "completed" } : {}),
  });
}

const operationArgs = {
  operationId: v.id("placeVisibilityOperations"),
};

export const advance = internalMutation({
  args: { ...operationArgs, pageSize: v.optional(v.number()) },
  returns: progressValidator,
  handler: async (ctx, { operationId, pageSize }) =>
    await advanceOperation(ctx, await getOperation(ctx, operationId), pageSize),
});

export const drive = internalAction({
  args: {
    ...operationArgs,
    pageSize: v.optional(v.number()),
    pages: v.optional(v.number()),
  },
  returns: progressValidator,
  handler: async (
    ctx,
    { operationId, pageSize, pages = DRIVE_PAGES },
  ): Promise<Progress> => {
    let progress: Progress;
    let left = pages;
    do {
      progress = await ctx.runMutation(internal.placeVisibility.advance, {
        operationId,
        pageSize,
      });
      left--;
    } while (left > 0 && isOpen(progress));
    return progress;
  },
});

export const cancel = internalMutation({
  args: operationArgs,
  returns: progressValidator,
  handler: async (ctx, { operationId }) => {
    const operation = await getOperation(ctx, operationId);
    if (operation.state === "cancelled") return progressOf(operation);
    if (!isOpen(operation))
      throw new Error(`Cannot cancel an operation that is ${operation.state}`);
    return await patchOperation(ctx, operation, { state: "cancelled" });
  },
});

export const status = internalQuery({
  args: {
    operationId: v.optional(v.id("placeVisibilityOperations")),
    runId: v.optional(v.id("placeImportRuns")),
    restores: v.optional(v.id("placeVisibilityOperations")),
  },
  returns: v.array(progressValidator),
  handler: async (ctx, { operationId, runId, restores }) => {
    if (operationId !== undefined)
      return [progressOf(await getOperation(ctx, operationId))];
    const operations = ctx.db.query("placeVisibilityOperations");
    const read =
      runId !== undefined
        ? operations.withIndex("by_run_id", (q) => q.eq("runId", runId))
        : restores !== undefined
          ? operations.withIndex("by_restores", (q) =>
              q.eq("restores", restores),
            )
          : operations;
    return (await read.order("desc").take(RECENT_OPERATIONS)).map(progressOf);
  },
});

const changeValidator = v.object({
  operationId: v.id("placeVisibilityOperations"),
  placeId: v.id("places"),
  outcome: visibilityOutcomeValidator,
  at: v.number(),
});

const changeOf = (row: Doc<"placeVisibilityChanges">) => ({
  operationId: row.operationId,
  placeId: row.placeId,
  outcome: row.outcome,
  at: row._creationTime,
});

export const results = internalQuery({
  args: {
    ...operationArgs,
    ...cursorArgs,
    outcome: v.optional(visibilityOutcomeValidator),
  },
  returns: v.object({
    changes: v.array(changeValidator),
    cursor: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, { operationId, outcome, cursor, pageSize }) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("placeVisibilityChanges")
      .withIndex("by_operation_id_and_outcome", (q) => {
        const own = q.eq("operationId", operationId);
        return outcome === undefined ? own : own.eq("outcome", outcome);
      })
      .paginate(paging(cursor, pageSize));
    return {
      changes: page.map(changeOf),
      cursor: isDone ? null : continueCursor,
    };
  },
});

export const venue = internalQuery({
  args: { placeId: v.id("places") },
  returns: v.object({
    status: v.string(),
    merged: v.boolean(),
    importRunId: v.optional(v.id("placeImportRuns")),
    hiddenBy: v.optional(v.id("placeVisibilityOperations")),
    changes: v.array(
      changeValidator.extend({
        action: v.optional(visibilityActionValidator),
        reason: v.optional(v.string()),
      }),
    ),
  }),
  handler: async (ctx, { placeId }) => {
    const place = await ctx.db.get(placeId);
    if (place === null) throw new Error("Place not found");
    const rows = await ctx.db
      .query("placeVisibilityChanges")
      .withIndex("by_place_id", (q) => q.eq("placeId", placeId))
      .order("desc")
      .take(RECENT_CHANGES);
    const changes = [];
    for (const row of rows) {
      const operation = await ctx.db.get(row.operationId);
      changes.push({
        ...changeOf(row),
        ...(operation
          ? { action: operation.action, reason: operation.reason }
          : {}),
      });
    }
    const { importRunId, hiddenBy } = place;
    return {
      status: place.status,
      merged: place.mergedInto !== undefined,
      ...(importRunId === undefined ? {} : { importRunId }),
      ...(hiddenBy === undefined ? {} : { hiddenBy }),
      changes,
    };
  },
});

const operationCounts = countsValidatorOf(VISIBILITY_AUDIT_COUNTERS.operations);
const changeCounts = countsValidatorOf(VISIBILITY_AUDIT_COUNTERS.changes);

export const auditOperationsPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: operationCounts }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) => ctx.db.query("placeVisibilityOperations").paginate(options),
      args,
      VISIBILITY_AUDIT_COUNTERS.operations,
      (row, counts) => auditOperation(ctx, row, counts),
    ),
});

export const auditChangesPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: changeCounts }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) => ctx.db.query("placeVisibilityChanges").paginate(options),
      args,
      VISIBILITY_AUDIT_COUNTERS.changes,
      (row, counts) => auditChange(ctx, row, counts),
    ),
});

const auditReportValidator = v.object({
  scanComplete: v.boolean(),
  pages: v.number(),
  readiness: readinessValidator,
  operations: operationCounts,
  changes: changeCounts,
});

export const audit = internalAction({
  args: scanArgs,
  returns: auditReportValidator,
  handler: async (ctx, args): Promise<typeof auditReportValidator.type> => {
    const state = startScan(args.maxPages ?? DEFAULT_MAX_PAGES);
    const size = pageSizeOf(args.pageSize);
    const { placeVisibility } = internal;
    const operations = await scanCounts(
      state,
      size,
      VISIBILITY_AUDIT_COUNTERS.operations,
      (cursor, pageSize) =>
        ctx.runQuery(placeVisibility.auditOperationsPage, { cursor, pageSize }),
    );
    const changes = await scanCounts(
      state,
      size,
      VISIBILITY_AUDIT_COUNTERS.changes,
      (cursor, pageSize) =>
        ctx.runQuery(placeVisibility.auditChangesPage, { cursor, pageSize }),
    );
    const counts = { operations, changes };
    const scanComplete = state.complete;
    const readiness = readinessOf(VISIBILITY_AUDIT_COUNTERS, {
      scanComplete,
      ...counts,
    });
    logEvent("info", "place_visibility_audit", {
      scanComplete,
      scanStopped: state.stopped,
      ready: readiness.ready,
      pages: state.pages,
      blocking: readiness.blocking.length,
    });
    return { scanComplete, pages: state.pages, readiness, ...counts };
  },
});
