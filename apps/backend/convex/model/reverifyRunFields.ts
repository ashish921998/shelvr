import { v } from "convex/values";

export const reverifyStateValidator = v.union(
  v.literal("running"),
  v.literal("paused"),
  v.literal("finished"),
  v.literal("cancelled"),
);

export const reverifyPauseValidator = v.union(
  v.literal("canary"),
  v.literal("call_limit"),
  v.literal("unavailable"),
  v.literal("refused"),
  v.literal("switched_off"),
  v.literal("error"),
  v.literal("operator"),
);

export type ReverifyPause = typeof reverifyPauseValidator.type;

export const reverifyRunFields = {
  state: reverifyStateValidator,
  pause: v.optional(reverifyPauseValidator),
  maxCalls: v.number(),
  calls: v.number(),
  canary: v.boolean(),
  repeatedOnly: v.optional(v.boolean()),
  places: v.number(),
  counts: v.record(v.string(), v.number()),
  attempts: v.number(),
  startedAt: v.number(),
  updatedAt: v.number(),
  finishedAt: v.optional(v.number()),
};
