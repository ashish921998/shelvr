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
  v.literal("operator"),
);

export const linkRunPassValidator = v.object({
  batches: v.number(),
  counts: v.record(v.string(), v.number()),
  startedAt: v.number(),
  finishedAt: v.optional(v.number()),
});

export type LinkRunPause = typeof linkRunPauseValidator.type;
export type LinkRunPass = typeof linkRunPassValidator.type;
