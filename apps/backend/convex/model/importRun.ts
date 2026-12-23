import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { type Coverage, covers, type DatasetHeader } from "./openDataset";

type Run = Doc<"placeImportRuns">;

export const OPEN_STATES = [
  "running",
  "paused",
  "failed",
  "finalizing",
] as const;

export const importStateValidator = v.union(
  v.literal("running"),
  v.literal("paused"),
  v.literal("failed"),
  v.literal("finalizing"),
  v.literal("completed"),
  v.literal("cancelled"),
);

type ImportState = Infer<typeof importStateValidator>;

const TRANSITIONS = {
  pause: { from: ["running"], to: "paused" },
  fail: { from: ["running"], to: "failed" },
  resume: { from: ["paused", "failed"], to: "running" },
  cancel: { from: ["running", "paused", "failed"], to: "cancelled" },
} as const satisfies Record<
  string,
  { from: readonly ImportState[]; to: ImportState }
>;

export const progressValidator = v.object({
  runId: v.id("placeImportRuns"),
  provider: v.string(),
  release: v.string(),
  checksum: v.string(),
  state: importStateValidator,
  batches: v.number(),
  records: v.number(),
  unidentified: v.number(),
  nextBatch: v.number(),
  nextRecord: v.number(),
  dismissedReviews: v.number(),
  counts: v.record(v.string(), v.record(v.string(), v.number())),
  failure: v.optional(v.object({ batch: v.number(), at: v.number() })),
  startedAt: v.number(),
  updatedAt: v.number(),
  finishedAt: v.optional(v.number()),
});

export const progressOf = (run: Run): Infer<typeof progressValidator> => ({
  runId: run._id,
  provider: run.provider,
  release: run.release,
  checksum: run.checksum,
  state: run.state,
  batches: run.batches,
  records: run.records,
  unidentified: run.unidentified,
  nextBatch: run.nextBatch,
  nextRecord: run.nextRecord,
  dismissedReviews: run.dismissedReviews,
  counts: run.counts,
  ...(run.failure ? { failure: run.failure } : {}),
  startedAt: run.startedAt,
  updatedAt: run.updatedAt,
  ...(run.finishedAt === undefined ? {} : { finishedAt: run.finishedAt }),
});

export const headerOf = ({
  provider,
  release,
  coverage,
  batches,
  records,
  unidentified,
}: Run): DatasetHeader => ({
  provider,
  release,
  coverage,
  batches,
  records,
  unidentified,
});

export async function getRun(
  ctx: QueryCtx,
  runId: Id<"placeImportRuns">,
): Promise<Run> {
  const run = await ctx.db.get(runId);
  if (run === null) throw new Error("Import run not found");
  return run;
}

export async function openRun(
  ctx: QueryCtx,
  provider: Run["provider"],
): Promise<Run | null> {
  for (const state of OPEN_STATES) {
    const run = await ctx.db
      .query("placeImportRuns")
      .withIndex("by_provider_and_state_and_observed_at", (q) =>
        q.eq("provider", provider).eq("state", state),
      )
      .first();
    if (run) return run;
  }
  return null;
}

export async function patchRun(
  ctx: MutationCtx,
  run: Run,
  fields: Partial<Run>,
): Promise<Run> {
  const patch = { ...fields, updatedAt: Date.now() };
  await ctx.db.patch(run._id, patch);
  return { ...run, ...patch };
}

export async function moveRun(
  ctx: MutationCtx,
  run: Run,
  step: keyof typeof TRANSITIONS,
  fields: Partial<Run> = {},
): Promise<Run> {
  const { from, to } = TRANSITIONS[step];
  if (run.state === to) return run;
  if (!(from as readonly ImportState[]).includes(run.state))
    throw new Error(`Cannot ${step} an import that is ${run.state}`);
  return await patchRun(ctx, run, { ...fields, state: to });
}

export const mayDismissReviews = ({ unidentified, counts }: Run) =>
  unidentified === 0 &&
  counts.records?.invalid === 0 &&
  counts.venues?.outdated === 0;

export function hasLeftSource(
  review: Doc<"placeMatchReviews">,
  run: Run,
  newer: readonly Coverage[],
): boolean {
  const { lat, lng, provider, proposedSource, lastSeenAt } = review;
  const proposedAt = review.proposedObservedAt ?? Infinity;
  if (lat === undefined || lng === undefined) return false;
  const point = { lat, lng };
  return (
    (provider === run.provider || provider === "foursquare") &&
    proposedSource === run.provider &&
    review.ref !== undefined &&
    review.reason !== "value_conflict" &&
    Math.max(proposedAt, lastSeenAt ?? 0) < run.observedAt &&
    covers(run.coverage, point) &&
    !newer.some((area) => covers(area, point))
  );
}
