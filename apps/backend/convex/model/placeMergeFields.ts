import { type Infer, v } from "convex/values";
import {
  matchedByValidator,
  providerValidator,
  refStateValidator,
} from "./placeRefFields";

export const reviewChoiceValidator = v.union(
  v.literal("existing"),
  v.literal("new"),
);

export const idChoiceValidator = v.union(
  v.literal("keep"),
  v.literal("replace"),
);

export const mergeStateValidator = v.union(
  v.literal("reviews"),
  v.literal("links"),
  v.literal("completed"),
);

export const providerIdValidator = v.object({
  provider: providerValidator,
  ref: v.string(),
});

export const movedIdValidator = providerIdValidator.extend({
  from: v.id("places"),
  was: v.union(refStateValidator, v.literal("mirror")),
  now: v.union(refStateValidator, v.literal("shared")),
  matchedBy: v.optional(matchedByValidator),
  matchedAt: v.optional(v.number()),
});

export type ProviderId = Infer<typeof providerIdValidator>;
export type MovedId = Infer<typeof movedIdValidator>;
