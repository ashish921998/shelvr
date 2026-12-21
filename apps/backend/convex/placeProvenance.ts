import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import {
  expireDueFields,
  leaseDueRefreshes,
  proposeGroups,
  type GroupInput,
} from "./model/fieldProvenanceWrite";
import { cuisineValidator, placeKindValidator } from "./model/itemFields";
import { provenanceSourceValidator } from "./model/placeRefFields";

const VALUE_KEYS = [
  "name",
  "aliases",
  "brandKey",
  "lat",
  "lng",
  "city",
  "cityId",
  "address",
  "neighborhood",
  "region",
  "countryCode",
  "postalCode",
  "timezone",
  "type",
  "sourceType",
  "kind",
  "cuisine",
  "cuisines",
  "category",
  "emoji",
  "operatingStatus",
  "priceLevel",
  "features",
] as const;

const groupValidator = v.object({
  field: v.string(),
  summary: v.optional(v.string()),
  draft: v.optional(v.array(v.string())),
  name: v.optional(v.union(v.string(), v.null())),
  aliases: v.optional(v.union(v.array(v.string()), v.null())),
  brandKey: v.optional(v.union(v.string(), v.null())),
  lat: v.optional(v.union(v.number(), v.null())),
  lng: v.optional(v.union(v.number(), v.null())),
  city: v.optional(v.union(v.string(), v.null())),
  cityId: v.optional(v.union(v.id("cities"), v.null())),
  address: v.optional(v.union(v.string(), v.null())),
  neighborhood: v.optional(v.union(v.string(), v.null())),
  region: v.optional(v.union(v.string(), v.null())),
  countryCode: v.optional(v.union(v.string(), v.null())),
  postalCode: v.optional(v.union(v.string(), v.null())),
  timezone: v.optional(v.union(v.string(), v.null())),
  type: v.optional(v.union(v.string(), v.null())),
  sourceType: v.optional(v.union(v.string(), v.null())),
  kind: v.optional(v.union(placeKindValidator, v.null())),
  cuisine: v.optional(v.union(cuisineValidator, v.null())),
  cuisines: v.optional(v.union(v.array(v.string()), v.null())),
  category: v.optional(v.union(v.string(), v.null())),
  emoji: v.optional(v.union(v.string(), v.null())),
  operatingStatus: v.optional(
    v.union(
      v.literal("open"),
      v.literal("temporarily_closed"),
      v.literal("closed"),
      v.null(),
    ),
  ),
  priceLevel: v.optional(v.union(v.number(), v.null())),
  features: v.optional(v.union(v.array(v.string()), v.null())),
});

const proposeArgs = {
  placeId: v.id("places"),
  source: provenanceSourceValidator,
  observedAt: v.number(),
  refreshAt: v.optional(v.number()),
  expiresAt: v.optional(v.number()),
  sourceUrl: v.optional(v.string()),
  confidence: v.optional(v.number()),
  authority: v.optional(
    v.object({ state: v.union(v.literal("active"), v.literal("retired")) }),
  ),
  groups: v.array(groupValidator),
};

export const propose = internalMutation({
  args: proposeArgs,
  returns: v.array(v.string()),
  handler: async (ctx, args) => {
    const place = await ctx.db.get(args.placeId);
    if (!place) throw new Error("Place not found");
    return await proposeGroups(ctx, place, {
      source: args.source,
      observedAt: args.observedAt,
      ...(args.refreshAt !== undefined ? { refreshAt: args.refreshAt } : {}),
      ...(args.expiresAt !== undefined ? { expiresAt: args.expiresAt } : {}),
      ...(args.sourceUrl !== undefined ? { sourceUrl: args.sourceUrl } : {}),
      ...(args.confidence !== undefined ? { confidence: args.confidence } : {}),
      ...(args.authority ? { authority: args.authority } : {}),
      groups: args.groups.map(groupInput),
    });
  },
});

export const leaseDue = internalMutation({
  args: { now: v.number(), limit: v.optional(v.number()) },
  returns: v.array(
    v.object({ placeId: v.id("places"), fields: v.array(v.string()) }),
  ),
  handler: async (ctx, args) =>
    await leaseDueRefreshes(ctx, args.now, args.limit ?? 50),
});

export const expireDue = internalMutation({
  args: {
    now: v.number(),
    cursor: v.union(v.string(), v.null()),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    examined: v.number(),
    cleared: v.number(),
    skippedDisabled: v.number(),
    done: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) =>
    await expireDueFields(ctx, args.now, args.cursor, args.limit ?? 50),
});

function groupInput(
  group: {
    field: string;
    summary?: string;
    draft?: string[];
  } & Record<string, unknown>,
): GroupInput {
  const values: GroupInput["values"] = {};
  for (const key of VALUE_KEYS) {
    const value = group[key];
    if (value !== undefined) values[key] = value as never;
  }
  return {
    field: group.field,
    values,
    ...(group.summary !== undefined ? { summary: group.summary } : {}),
    ...(group.draft !== undefined ? { draft: group.draft } : {}),
  };
}
