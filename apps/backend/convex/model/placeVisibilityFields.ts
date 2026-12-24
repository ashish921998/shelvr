import { type Infer, v } from "convex/values";

export const visibilityActionValidator = v.union(
  v.literal("hide"),
  v.literal("restore"),
);

export const visibilityStateValidator = v.union(
  v.literal("checking"),
  v.literal("running"),
  v.literal("completed"),
  v.literal("cancelled"),
  v.literal("stale"),
);

const protectionValidator = v.union(
  v.literal("missing"),
  v.literal("merged"),
  v.literal("live"),
  v.literal("hidden_by_operation"),
  v.literal("hidden_elsewhere"),
  v.literal("unknown_origin"),
  v.literal("redirect_target"),
  v.literal("apple_backed"),
  v.literal("editorial"),
  v.literal("other_source"),
  v.literal("changed_since_import"),
  v.literal("changed_since_preview"),
  v.literal("not_hidden"),
  v.literal("unverifiable"),
);

export const visibilityOutcomeValidator = v.union(
  v.literal("hidden"),
  v.literal("restored"),
  protectionValidator,
);

export type VisibilityAction = Infer<typeof visibilityActionValidator>;
export type VisibilityState = Infer<typeof visibilityStateValidator>;
export type VisibilityOutcome = Infer<typeof visibilityOutcomeValidator>;
export type Protection = Infer<typeof protectionValidator>;
export type Verdict = "eligible" | Protection;
