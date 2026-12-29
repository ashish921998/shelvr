import { ConvexError, v } from "convex/values";
import { internalQuery, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { authedMutation, authedQuery } from "./model/auth";
import { validateSpaceDescription, validateSpaceName } from "./model/spaceName";
import { requireProEntitlement } from "./subscriptions";
import { rateLimiter } from "./model/rateLimiter";
import { cityKey, tidyCity } from "./model/trip";
import { logEvent } from "./model/log";
import { SPACE_READ_RESERVE } from "./model/spaceOrder";
import { citySaves, readyPlaceSavesNewestFirst } from "./items";

const spaceFields = {
  _id: v.id("spaces"),
  _creationTime: v.number(),
  userId: v.string(),
  fixtureKey: v.optional(v.string()),
  name: v.string(),
  description: v.optional(v.string()),
  dynamic: v.optional(v.boolean()),
  autoFile: v.optional(v.boolean()),
  autoFileSince: v.optional(v.number()),
  savedCount: v.optional(v.number()),
  suggestedCount: v.optional(v.number()),
  previewItemIds: v.optional(v.array(v.id("items"))),
  suggestedPreviewItemIds: v.optional(v.array(v.id("items"))),
};

export const listSpaces = authedQuery({
  args: {},
  returns: v.array(
    v.object({
      ...spaceFields,
      itemCount: v.number(),
      suggestionCount: v.number(),
      previews: v.array(
        v.object({
          url: v.string(),
          type: v.union(
            v.literal("image"),
            v.literal("link"),
            v.literal("note"),
          ),
          aspectRatio: v.optional(v.number()),
          suggested: v.boolean(),
        }),
      ),
    }),
  ),
  handler: async (ctx) => {
    const { userId } = ctx;
    const spaces = await ctx.db
      .query("spaces")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .collect();
    return spaces.map((space) => ({
      ...space,
      itemCount: 0,
      suggestionCount: 0,
      previews: [],
    }));
  },
});

export const createSpace = authedMutation({
  args: {
    name: v.string(),
    description: v.optional(v.string()),
    dynamic: v.optional(v.boolean()),
    autoFile: v.optional(v.boolean()),
  },
  returns: v.id("spaces"),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const name = args.name.trim();

    const existing = await ctx.db
      .query("spaces")
      .withIndex("by_user_and_name", (q) =>
        q.eq("userId", userId).eq("name", name),
      )
      .take(1);
    if (existing.length > 0) {
      return existing[0]._id;
    }
    validateSpaceName(name);
    const description = validateSpaceDescription(args.description);

    await requireProEntitlement(ctx, userId);
    await rateLimiter.limit(ctx, "recommendSpace", {
      key: userId,
      throws: true,
    });
    return await ctx.db.insert("spaces", {
      userId,
      name,
      description,
      dynamic: args.dynamic ?? false,
      ...(args.dynamic === true && args.autoFile === true
        ? { autoFile: true, autoFileSince: Date.now() }
        : { autoFile: false }),
    });
  },
});

export const ensureCitySpace = authedMutation({
  args: { city: v.string() },
  returns: v.id("spaces"),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const name = validateSpaceName(tidyCity(args.city));
    await requireProEntitlement(ctx, userId);
    const saves = citySaves(
      await readyPlaceSavesNewestFirst(ctx, userId),
      args.city,
      1,
    );
    if (saves.length === 0) {
      throw new ConvexError({
        code: "city_empty",
        message: "No ready saves in this city",
      });
    }

    // listCities groups case-insensitively and its display spelling can flip,
    // so match the space by the same key, not the exact name.
    const key = cityKey(name);
    for await (const space of ctx.db
      .query("spaces")
      .withIndex("by_user", (q) => q.eq("userId", userId))) {
      if (cityKey(space.name) === key) return space._id;
    }
    return await ctx.db.insert("spaces", {
      userId,
      name,
      dynamic: false,
      autoFile: false,
    });
  },
});

export const listSpacesInternal = internalQuery({
  args: { userId: v.string() },
  returns: v.array(v.object(spaceFields)),
  handler: async () => [],
});

export const listSavedSpaceIdsForItemInternal = internalQuery({
  args: { itemId: v.id("items") },
  returns: v.array(v.id("spaces")),
  handler: async () => [],
});

const SAVED_AT_PAGE = 100;

async function membershipSavedAt(
  ctx: MutationCtx,
  itemId: Id<"items">,
): Promise<number | null> {
  const row = await ctx.db
    .query("savePlaces")
    .withIndex("by_item", (q) => q.eq("itemId", itemId))
    .first();
  if (row !== null) return row.savedAt;
  return (await ctx.db.get(itemId))?._creationTime ?? null;
}

export const backfillMembershipSavedAt = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("spaceItems")
      .paginate({ numItems: SAVED_AT_PAGE, cursor: args.cursor });
    let count = 0;
    for (const join of page) {
      if (join.savedAt !== undefined) continue;
      const { bytesRead } = await ctx.meta.getTransactionMetrics();
      if (bytesRead.remaining < 2 * SPACE_READ_RESERVE) {
        logEvent("info", "space_items_backfilled", { count, done: false });
        await ctx.scheduler.runAfter(
          0,
          internal.spaces.backfillMembershipSavedAt,
          { cursor: args.cursor },
        );
        return null;
      }
      const savedAt = await membershipSavedAt(ctx, join.itemId);
      if (savedAt !== null) {
        await ctx.db.patch(join._id, { savedAt });
        count += 1;
      }
    }
    logEvent("info", "space_items_backfilled", { count, done: isDone });
    if (!isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.spaces.backfillMembershipSavedAt,
        { cursor: continueCursor },
      );
    }
    return null;
  },
});
