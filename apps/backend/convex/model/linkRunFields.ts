import { v } from "convex/values";

export const linkRunStateValidator = v.union(
  v.literal("running"),
  v.literal("paused"),
  v.literal("finished"),
  v.literal("cancelled"),
);

export const linkRunPauseValidator = v.union(
  v.literal("first_batch"),
  v.literal("pass_done"),
  v.literal("difference"),
  v.literal("error"),
  v.literal("switched_off"),
  v.literal("latency"),
  v.literal("latency_unknown"),
  v.literal("operator"),
);

export const linkRunPassValidator = v.object({
  batches: v.number(),
  counts: v.record(v.string(), v.number()),
  startedAt: v.number(),
  finishedAt: v.optional(v.number()),
});

export const latencyStageValidator = v.union(
  v.literal("ready"),
  v.literal("linked"),
);

const summaryValidator = v.object({ samples: v.number(), p75Ms: v.number() });

export const latencyValidator = v.object({
  ready: summaryValidator,
  linked: summaryValidator,
});

export const latencyWatchValidator = v.object({
  baseline: latencyValidator,
  since: v.number(),
  batches: v.number(),
});

export type LatencyWatch = typeof latencyWatchValidator.type;
export type LinkRunPause = typeof linkRunPauseValidator.type;
export type LinkRunPass = typeof linkRunPassValidator.type;
