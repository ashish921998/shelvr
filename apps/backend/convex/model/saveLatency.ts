import { internal } from "../_generated/api";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type {
  latencyStageValidator,
  latencyValidator,
  LatencyWatch,
} from "./linkRunFields";
import { errorName, logEvent } from "./log";
import { backfillEnabled } from "./savePlaceBackfill";

const DAY_MS = 24 * 60 * 60 * 1000;
const BASELINE_MS = 7 * DAY_MS;
const SETTLE_MS = 2000;
const MAX_READ = 200;
const MIN_SAMPLES = 20;
const MAX_UNWATCHED_BATCHES = 10;
const SLOWER = 1.5;
const MARGIN_MS = 500;

export const LATENCY_RETENTION_MS = 2 * BASELINE_MS;

const STAGES = ["ready", "linked"] as const;
type Stage = typeof latencyStageValidator.type;

type Latency = typeof latencyValidator.type;

export async function recordLatency(
  ctx: MutationCtx,
  stage: Stage,
  startedAt: number,
): Promise<void> {
  if (!backfillEnabled()) return;
  const measuredAt = Date.now();
  const ms = Math.max(0, Math.round(measuredAt - startedAt));
  try {
    await ctx.scheduler.runAfter(0, internal.savePlaceBackfill.storeLatency, {
      stage,
      ms,
      measuredAt,
    });
  } catch (error) {
    logEvent("warn", "save_latency_not_queued", {
      stage,
      error: errorName(error),
    });
  }
}

async function readStage(
  ctx: QueryCtx,
  stage: Stage,
  after: number,
  before: number,
): Promise<Latency[Stage]> {
  const rows = await ctx.db
    .query("saveLatencies")
    .withIndex("by_stage_and_measured_at", (q) =>
      q.eq("stage", stage).gt("measuredAt", after).lte("measuredAt", before),
    )
    .order("desc")
    .take(MAX_READ);
  const sorted = rows.map(({ ms }) => ms).sort((a, b) => a - b);
  return {
    samples: sorted.length,
    p75Ms: sorted[Math.ceil(sorted.length * 0.75) - 1] ?? 0,
  };
}

const readLatency = async (
  ctx: QueryCtx,
  after: number,
  before: number,
): Promise<Latency> => ({
  ready: await readStage(ctx, "ready", after, before),
  linked: await readStage(ctx, "linked", after, before),
});

export const recentLatency = (ctx: QueryCtx, { since }: LatencyWatch) =>
  readLatency(ctx, since, Date.now() - SETTLE_MS);

const isMeasured = (latency: Latency) =>
  STAGES.every((stage) => latency[stage].samples >= MIN_SAMPLES);

const isSlower = (latency: Latency, baseline: Latency) =>
  STAGES.some(
    (stage) =>
      latency[stage].samples >= MIN_SAMPLES &&
      latency[stage].p75Ms > baseline[stage].p75Ms * SLOWER + MARGIN_MS,
  );

export async function startWatch(
  ctx: QueryCtx,
  previousRunEnd: number,
): Promise<LatencyWatch> {
  const now = Date.now();
  const baseline = await readLatency(
    ctx,
    Math.max(previousRunEnd, now - BASELINE_MS),
    Number.MAX_VALUE,
  );
  if (!isMeasured(baseline))
    throw new Error(
      `A baseline needs ${MIN_SAMPLES} recent saves. It has ${baseline.ready.samples} processed and ${baseline.linked.samples} linked`,
    );
  return { baseline, since: now, batches: 0 };
}

export const restartWatch = (watch: LatencyWatch): LatencyWatch => ({
  ...watch,
  since: Date.now(),
  batches: 0,
});

export async function checkLatency(
  ctx: QueryCtx,
  watch: LatencyWatch,
): Promise<LatencyWatch | "latency" | "latency_unknown"> {
  const recent = await recentLatency(ctx, watch);
  if (isSlower(recent, watch.baseline)) return "latency";
  if (isMeasured(recent))
    return { ...watch, since: Date.now() - SETTLE_MS, batches: 1 };
  return watch.batches < MAX_UNWATCHED_BATCHES
    ? { ...watch, batches: watch.batches + 1 }
    : "latency_unknown";
}
