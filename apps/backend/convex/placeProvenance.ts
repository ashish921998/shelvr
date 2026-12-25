import { type Validator, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { cursorArgs, paging } from "./model/countScan";
import {
  expireDueFields,
  leaseDueRefreshes,
  proposeGroups,
  type GroupInput,
} from "./model/fieldProvenanceWrite";
import { DETAIL_FIELD_KEYS, PLACE_FIELD_KEYS } from "./model/fieldProvenance";
import { cuisineValidator, placeKindValidator } from "./model/itemFields";
import { logEvent } from "./model/log";
import { placeDetailValidators } from "./model/placeDetailsFields";
import { provenanceSourceValidator } from "./model/placeRefFields";
import { backfillReleaseTimes } from "./model/placeReleaseBackfill";

const detail = <V extends Validator<unknown, "required", string>>(value: V) =>
  v.optional(v.union(value, v.null()));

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
  website: detail(placeDetailValidators.website),
  phone: detail(placeDetailValidators.phone),
  instagram: detail(placeDetailValidators.instagram),
  tiktok: detail(placeDetailValidators.tiktok),
  menuUrl: detail(placeDetailValidators.menuUrl),
  booking: detail(placeDetailValidators.booking),
  reservations: detail(placeDetailValidators.reservations),
  walkIns: detail(placeDetailValidators.walkIns),
  hours: detail(placeDetailValidators.hours),
  accessibility: detail(placeDetailValidators.accessibility),
  seating: detail(placeDetailValidators.seating),
  dietary: detail(placeDetailValidators.dietary),
  visitMinutes: detail(placeDetailValidators.visitMinutes),
  costPerPerson: detail(placeDetailValidators.costPerPerson),
});

const proposeArgs = {
  placeId: v.id("places"),
  source: provenanceSourceValidator,
  observedAt: v.number(),
  refreshAt: v.optional(v.number()),
  expiresAt: v.optional(v.number()),
  sourceUrl: v.optional(v.string()),
  confidence: v.optional(v.number()),
  ref: v.optional(v.string()),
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
      ...(args.ref !== undefined ? { ref: args.ref } : {}),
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

export const backfillReleases = internalMutation({
  args: cursorArgs,
  returns: v.null(),
  handler: async (ctx, { cursor, pageSize }) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("places")
      .paginate(paging(cursor, pageSize));
    const counts = { references: 0, facts: 0, proposals: 0 };
    for (const place of page)
      if (place.mergedInto === undefined)
        await backfillReleaseTimes(ctx, place._id, counts);
    logEvent("info", "place_releases_backfilled", {
      ...counts,
      done: isDone,
      ...(isDone ? {} : { cursor: continueCursor }),
    });
    if (!isDone)
      await ctx.scheduler.runAfter(
        0,
        internal.placeProvenance.backfillReleases,
        { cursor: continueCursor, pageSize },
      );
    return null;
  },
});

function groupInput(
  group: {
    field: string;
    summary?: string;
    draft?: string[];
  } & Record<string, unknown>,
): GroupInput {
  const values: GroupInput["values"] = {};
  for (const key of [...PLACE_FIELD_KEYS, ...DETAIL_FIELD_KEYS]) {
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
