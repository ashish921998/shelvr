import { type Infer, v } from "convex/values";

export const providerValidator = v.union(
  v.literal("apple"),
  v.literal("overture"),
  v.literal("google"),
  v.literal("foursquare"),
);

export type Provider = Infer<typeof providerValidator>;

export const PROVIDERS = [
  "apple",
  "overture",
  "google",
  "foursquare",
] as const satisfies readonly Provider[];

export const matchReviewReasonValidator = v.union(
  v.literal("ambiguous_match"),
  v.literal("provider_conflict"),
  v.literal("possible_duplicate"),
  v.literal("value_conflict"),
  v.literal("incomplete_candidates"),
  v.literal("unknown_city"),
);

export type MatchReviewReason = Infer<typeof matchReviewReasonValidator>;
