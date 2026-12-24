import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { CountsOf, Severity } from "./countScan";
import { isOpen } from "./placeVisibility";

const MAX_CHANGES = 200;

const OPERATION_COUNTERS = {
  operations: "info",
  openOperations: "info",
  staleOperations: "info",
  secondOpenOperations: "blocks",
  brokenTargets: "blocks",
  incompleteOperations: "blocks",
  miscountedOperations: "blocks",
} as const satisfies Record<string, Severity>;

const CHANGE_COUNTERS = {
  changes: "info",
  hides: "info",
  restores: "info",
  orphanChanges: "blocks",
  duplicateChanges: "blocks",
  lostHides: "investigate",
} as const satisfies Record<string, Severity>;

export const VISIBILITY_AUDIT_COUNTERS = {
  operations: OPERATION_COUNTERS,
  changes: CHANGE_COUNTERS,
} as const;

type Operation = Doc<"placeVisibilityOperations">;

const sum = (counts: Record<string, number>) =>
  Object.values(counts).reduce((total, count) => total + count, 0);

async function hasTarget(ctx: QueryCtx, operation: Operation) {
  const { action, placeIds, runId, restores } = operation;
  if (action === "hide")
    return runId === undefined
      ? placeIds !== undefined && restores === undefined
      : restores === undefined && (await ctx.db.get(runId)) !== null;
  return (
    restores !== undefined && (await ctx.db.get(restores))?.action === "hide"
  );
}

export async function auditOperation(
  ctx: QueryCtx,
  operation: Operation,
  counts: CountsOf<typeof OPERATION_COUNTERS>,
): Promise<void> {
  const { state, planned, results, finishedAt, restored } = operation;
  counts.operations++;
  if (state === "stale") counts.staleOperations++;
  if (!(await hasTarget(ctx, operation))) counts.brokenTargets++;
  if (
    isOpen(operation) !== (finishedAt === undefined) ||
    (state === "completed" && sum(results) !== sum(planned))
  )
    counts.incompleteOperations++;
  const changed = results[operation.action === "hide" ? "hidden" : "restored"];
  if (
    sum(results) > sum(planned) ||
    restored > (operation.action === "hide" ? (changed ?? 0) : 0) ||
    ((state === "checking" || state === "stale") && sum(results) > 0)
  )
    counts.miscountedOperations++;
  if (!isOpen(operation)) return;
  counts.openOperations++;
  const open: Operation[] = [];
  for (const held of ["checking", "running"] as const)
    open.push(
      ...(await ctx.db
        .query("placeVisibilityOperations")
        .withIndex("by_state", (q) => q.eq("state", held))
        .take(2)),
    );
  if (open.length > 1) counts.secondOpenOperations++;
}

export async function auditChange(
  ctx: QueryCtx,
  { _id, placeId, operationId, outcome }: Doc<"placeVisibilityChanges">,
  counts: CountsOf<typeof CHANGE_COUNTERS>,
): Promise<void> {
  counts.changes++;
  if (outcome === "hidden") counts.hides++;
  if (outcome === "restored") counts.restores++;
  const place = await ctx.db.get(placeId);
  if (place === null || (await ctx.db.get(operationId)) === null)
    return void counts.orphanChanges++;
  const history = await ctx.db
    .query("placeVisibilityChanges")
    .withIndex("by_place_id", (q) => q.eq("placeId", placeId))
    .order("desc")
    .take(MAX_CHANGES);
  const own = history.filter((row) => row.operationId === operationId);
  if (own.length > 1 && own[0]._id === _id) counts.duplicateChanges++;
  const last = history.find(
    (row) => row.outcome === "hidden" || row.outcome === "restored",
  );
  if (
    last?._id === _id &&
    outcome === "hidden" &&
    place.hiddenBy !== operationId
  )
    counts.lostHides++;
}
