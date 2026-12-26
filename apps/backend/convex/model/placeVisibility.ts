import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { paging } from "./countScan";
import { selectionOf } from "./editorialCandidates";
import { batchDigest, linkDigest } from "./openDataset";
import { requireNoMerge } from "./openMerge";
import type { Protection, Verdict } from "./placeVisibilityFields";
import { stableJson } from "./stableJson";

type Place = Doc<"places">;
type Operation = Doc<"placeVisibilityOperations">;

export const MAX_CHOSEN_VENUES = 100;
const MAX_REFS = 50;
const MAX_FACTS = 50;
const FINAL_IMPORT_STATES = new Set(["completed", "cancelled"]);

export type Target = Pick<Operation, "action" | "runId" | "restores"> & {
  placeIds?: readonly string[];
};

export type Listed = { listedId: string; place: Place | null };
export type Judged = Listed & { verdict: Verdict };

export type Fold = { digest: string; planned: Record<string, number> };

export const isOpen = ({ state }: Pick<Operation, "state">) =>
  state === "checking" || state === "running";

export async function recordChecked(
  ctx: MutationCtx,
  operationId: Id<"placeVisibilityOperations">,
  judged: readonly Judged[],
): Promise<void> {
  for (const { verdict, place } of judged)
    if (verdict === "eligible" && place !== null)
      await ctx.db.insert("placeVisibilityChecks", {
        operationId,
        placeId: place._id,
        updatedAt: place.updatedAt,
      });
}

export async function stillAsChecked(
  ctx: QueryCtx,
  operationId: Id<"placeVisibilityOperations">,
  { verdict, place }: Judged,
): Promise<Verdict> {
  if (verdict !== "eligible" || place === null) return verdict;
  const checked = await ctx.db
    .query("placeVisibilityChecks")
    .withIndex("by_operation_id_and_place_id", (q) =>
      q.eq("operationId", operationId).eq("placeId", place._id),
    )
    .first();
  return checked !== null && checked.updatedAt === place.updatedAt
    ? verdict
    : "changed_since_preview";
}

export const addTo = (counts: Record<string, number>, key: string) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

export const chosen = <Id extends string>(ids: readonly Id[]): Id[] =>
  [...new Set(ids)].sort();

export async function openOperation(ctx: QueryCtx): Promise<Operation | null> {
  for (const state of ["checking", "running"] as const) {
    const found = await ctx.db
      .query("placeVisibilityOperations")
      .withIndex("by_state", (q) => q.eq("state", state))
      .first();
    if (found) return found;
  }
  return null;
}

async function requireRun(ctx: QueryCtx, runId: Id<"placeImportRuns">) {
  const run = await ctx.db.get(runId);
  if (run === null) throw new Error("Import run not found");
  if (FINAL_IMPORT_STATES.has(run.state)) return;
  throw new Error(
    `Import ${runId} is ${run.state}. ${run.state === "finalizing" ? "Finish" : "Finish or cancel"} it first, because an open import can still add venues`,
  );
}

async function requireHideOperation(
  ctx: QueryCtx,
  operationId: Id<"placeVisibilityOperations">,
) {
  const operation = await ctx.db.get(operationId);
  if (operation === null) throw new Error("Visibility operation not found");
  if (operation.action !== "hide")
    throw new Error("Only an operation that hid venues can be restored");
}

export async function requireTarget(
  ctx: QueryCtx,
  { action, placeIds, runId, restores }: Target,
): Promise<void> {
  const open = await openOperation(ctx);
  if (open)
    throw new Error(
      `Visibility operation ${open._id} is still ${open.state}. Resume or cancel it`,
    );
  await requireNoMerge(ctx);
  if (
    placeIds !== undefined &&
    (placeIds.length === 0 || placeIds.length > MAX_CHOSEN_VENUES)
  )
    throw new Error(`Choose from 1 to ${MAX_CHOSEN_VENUES} venues`);
  const wellFormed =
    action === "restore"
      ? restores !== undefined && runId === undefined
      : restores === undefined &&
        (runId === undefined) !== (placeIds === undefined);
  if (!wellFormed)
    throw new Error(
      "Hide either chosen venues or one import run, or restore one operation",
    );
  if (runId !== undefined) await requireRun(ctx, runId);
  if (restores !== undefined) await requireHideOperation(ctx, restores);
}

const targetParts = ({ action, placeIds, runId, restores }: Target) => [
  action,
  placeIds === undefined ? null : chosen(placeIds),
  runId ?? null,
  restores ?? null,
];

const newestOperation = async (ctx: QueryCtx): Promise<Operation | null> =>
  await ctx.db.query("placeVisibilityOperations").order("desc").first();

export async function seedDigest(
  ctx: QueryCtx,
  target: Target,
): Promise<string> {
  const previous = await newestOperation(ctx);
  return await batchDigest([...targetParts(target), previous?._id ?? null]);
}

export async function requireRepeat(
  ctx: QueryCtx,
  known: Operation,
  target: Target,
): Promise<void> {
  if (stableJson(targetParts(known)) !== stableJson(targetParts(target)))
    throw new Error(
      `This confirmation started operation ${known._id}, which has another target. Preview this one`,
    );
  if ((await newestOperation(ctx))?._id !== known._id)
    throw new Error(
      `This confirmation was used by operation ${known._id}, and another operation ran since. Preview again`,
    );
}

export async function venuesPage(
  ctx: QueryCtx,
  { placeIds, runId, restores }: Target,
  cursor: string | null,
  pageSize: number | undefined,
): Promise<{ listed: Listed[]; cursor: string | undefined }> {
  const load = async (ids: readonly string[]) => {
    const listed: Listed[] = [];
    for (const listedId of ids) {
      const id = ctx.db.normalizeId("places", listedId);
      listed.push({ listedId, place: id ? await ctx.db.get(id) : null });
    }
    return listed;
  };
  if (placeIds !== undefined)
    return { listed: await load(chosen(placeIds)), cursor: undefined };
  const options = paging(cursor, pageSize);
  if (runId !== undefined) {
    const { page, isDone, continueCursor } = await ctx.db
      .query("places")
      .withIndex("by_import_run_id", (q) => q.eq("importRunId", runId))
      .paginate(options);
    return {
      listed: page.map((place) => ({ listedId: place._id, place })),
      cursor: isDone ? undefined : continueCursor,
    };
  }
  if (restores === undefined) throw new Error("No venues to read");
  const { page, isDone, continueCursor } = await ctx.db
    .query("placeVisibilityChanges")
    .withIndex("by_operation_id_and_outcome", (q) =>
      q.eq("operationId", restores).eq("outcome", "hidden"),
    )
    .paginate(options);
  return {
    listed: await load(page.map(({ placeId }) => placeId)),
    cursor: isDone ? undefined : continueCursor,
  };
}

async function sourceProtection(
  ctx: QueryCtx,
  { _id: placeId }: Place,
  provider: Doc<"placeImportRuns">["provider"],
): Promise<Protection | null> {
  const refs = await ctx.db
    .query("placeProviderRefs")
    .withIndex("by_place_and_provider", (q) => q.eq("placeId", placeId))
    .take(MAX_REFS + 1);
  const facts = await ctx.db
    .query("placeFieldSources")
    .withIndex("by_place_and_field", (q) => q.eq("placeId", placeId))
    .take(MAX_FACTS + 1);
  if (refs.length > MAX_REFS || facts.length > MAX_FACTS) return "unverifiable";
  if (refs.some((ref) => ref.provider === "apple")) return "apple_backed";
  if (
    refs.some(({ matchedBy }) => matchedBy === "editor") ||
    facts.some(({ source, locked }) => source === "editor" || locked === true)
  )
    return "editorial";
  const elsewhere = refs.some(
    (ref) =>
      ref.provider === "google" ||
      (ref.provider !== provider && ref.newestRelease !== undefined),
  );
  return elsewhere || facts.some(({ source }) => source !== provider)
    ? "other_source"
    : null;
}

async function hideVerdict(
  ctx: QueryCtx,
  place: Place,
  { runId }: Target,
): Promise<Verdict> {
  if (place.mergedInto !== undefined) return "merged";
  if (place.status === "live") return "live";
  if (place.status === "hidden")
    return place.hiddenBy === undefined
      ? "hidden_elsewhere"
      : "hidden_by_operation";
  if (place.hiddenBy !== undefined) return "unverifiable";
  const run =
    place.importRunId === undefined
      ? null
      : await ctx.db.get(place.importRunId);
  if (run === null || (runId !== undefined && run._id !== runId))
    return "unknown_origin";
  if (place.appleId !== undefined) return "apple_backed";
  if (
    place.pickedAt !== undefined ||
    place.verification === "editor" ||
    place.sources !== undefined
  )
    return "editorial";
  const selection = await selectionOf(ctx, place._id);
  if (selection?.approved || selection?.pickedAt !== undefined)
    return "editorial";
  const redirect = await ctx.db
    .query("places")
    .withIndex("by_merged_into", (q) => q.eq("mergedInto", place._id))
    .first();
  if (redirect !== null) return "redirect_target";
  const held = await sourceProtection(ctx, place, run.provider);
  if (held !== null) return held;
  return runId !== undefined && place.updatedAt !== undefined
    ? "changed_since_import"
    : "eligible";
}

function restoreVerdict(place: Place, { restores }: Target): Verdict {
  if (place.mergedInto !== undefined) return "merged";
  if (place.status !== "hidden") return "not_hidden";
  if (place.hiddenBy === undefined) return "hidden_elsewhere";
  return place.hiddenBy === restores ? "eligible" : "hidden_by_operation";
}

export async function judge(
  ctx: QueryCtx,
  target: Target,
  listed: readonly Listed[],
): Promise<Judged[]> {
  const judged: Judged[] = [];
  for (const { listedId, place } of listed) {
    let verdict: Verdict = "missing";
    if (place !== null)
      verdict =
        target.action === "restore"
          ? restoreVerdict(place, target)
          : await hideVerdict(ctx, place, target);
    judged.push({ listedId, place, verdict });
  }
  return judged;
}

export async function foldPage(
  { digest, planned }: Fold,
  judged: readonly Judged[],
): Promise<Fold> {
  const next = { digest, planned: { ...planned } };
  for (const { listedId, place, verdict } of judged) {
    addTo(next.planned, verdict);
    next.digest = await linkDigest(
      next.digest,
      stableJson([listedId, verdict, place?.updatedAt ?? null]),
    );
  }
  return next;
}
