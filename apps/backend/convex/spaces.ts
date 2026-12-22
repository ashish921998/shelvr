import { ConvexError, v } from "convex/values";
import { internalQuery, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { authedMutation, authedQuery } from "./model/auth";
import { aiAllowed } from "./aiConsent";
import { RECOMMEND_CANDIDATES } from "./model/recommend";
import { validateSpaceDescription, validateSpaceName } from "./model/spaceName";
import { hasProEntitlement, requireProEntitlement } from "./subscriptions";
import { rateLimiter } from "./model/rateLimiter";
import { cityKey, tidyCity } from "./model/trip";
import { logEvent } from "./model/log";
import { approximateDocBytes } from "./model/readBudget";
import { SPACE_READ_RESERVE } from "./model/spaceOrder";
import {
  effectiveStatus,
  emptySummary,
  getMembership,
  hasSummary,
  insertMembership,
  PREVIEW_LIMIT,
  SUMMARY_SCAN_LIMIT,
  summarizeMemberships,
  toSummaryPatch,
  type MembershipSummary,
} from "./model/memberships";
import {
  intentValidator,
  CITY_SCAN_ROWS,
  citySaves,
  readyPlaceSavesNewestFirst,
} from "./items";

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

async function readSummary(
  ctx: QueryCtx,
  space: Doc<"spaces">,
): Promise<MembershipSummary> {
  if (hasSummary(space)) {
    return toSummaryPatch(space);
  }
  return await summarizeMemberships(ctx, space._id, SUMMARY_SCAN_LIMIT);
}

type Preview = {
  url: string;
  type: Doc<"items">["type"];
  aspectRatio?: number;
  suggested: boolean;
};

async function loadPreviews(
  ctx: QueryCtx,
  summary: MembershipSummary,
): Promise<Preview[]> {
  const candidates = [
    ...summary.previewItemIds.map((id) => ({ id, suggested: false })),
    ...summary.suggestedPreviewItemIds.map((id) => ({ id, suggested: true })),
  ];
  const previews: Preview[] = [];
  for (const { id, suggested } of candidates) {
    if (previews.length >= PREVIEW_LIMIT) {
      break;
    }
    const item = await ctx.db.get(id);
    if (item === null) {
      continue;
    }
    if (item.storageId) {
      const url = await ctx.storage.getUrl(item.storageId);
      if (url !== null) {
        previews.push({
          url,
          type: item.type,
          aspectRatio: item.aspectRatio,
          suggested,
        });
      }
    }
  }
  return previews;
}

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

    // Each space's reads go out together rather than one space after another.
    return await Promise.all(
      spaces.map(async (space) => {
        const summary = await readSummary(ctx, space);
        return {
          ...space,
          itemCount: summary.savedCount,
          suggestionCount: summary.suggestedCount,
          previews: await loadPreviews(ctx, summary),
        };
      }),
    );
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
    const spaceId = await ctx.db.insert("spaces", {
      userId,
      name,
      description,
      dynamic: args.dynamic ?? false,
      ...(args.dynamic === true && args.autoFile === true
        ? { autoFile: true, autoFileSince: Date.now() }
        : { autoFile: false }),
      ...emptySummary(),
    });
    await ctx.scheduler.runAfter(
      0,
      internal.aiRecommendForSpace.recommendForSpace,
      {
        spaceId,
      },
    );
    return spaceId;
  },
});

const CITY_SPACE_JOIN_CAP = 2 * CITY_SCAN_ROWS;
const CITY_SPACE_JOIN_BYTES = 4 * 1024 * 1024;

async function filedItemIds(
  ctx: MutationCtx,
  spaceId: Id<"spaces">,
): Promise<Set<Id<"items">> | null> {
  const filed = new Set<Id<"items">>();
  let rows = 0;
  let bytes = 0;
  for await (const join of ctx.db
    .query("spaceItems")
    .withIndex("by_space", (q) => q.eq("spaceId", spaceId))) {
    rows += 1;
    bytes += approximateDocBytes(join);
    if (rows > CITY_SPACE_JOIN_CAP || bytes > CITY_SPACE_JOIN_BYTES)
      return null;
    filed.add(join.itemId);
  }
  return filed;
}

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
      CITY_SCAN_ROWS,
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
    let existing: Doc<"spaces"> | null = null;
    for await (const space of ctx.db
      .query("spaces")
      .withIndex("by_user", (q) => q.eq("userId", userId))) {
      if (cityKey(space.name) === key) {
        existing = space;
        break;
      }
    }
    const spaceId =
      existing?._id ??
      (await ctx.db.insert("spaces", {
        userId,
        name,
        dynamic: false,
        autoFile: false,
        ...emptySummary(),
      }));
    const filed =
      existing === null
        ? new Set<Id<"items">>()
        : await filedItemIds(ctx, spaceId);
    // Oldest first, so planners that read the newest memberships keep the recent saves.
    for (const item of [...saves].reverse()) {
      const member =
        filed === null
          ? (await getMembership(ctx, item._id, spaceId)) !== null
          : filed.has(item._id);
      if (!member) {
        await insertMembership(ctx, {
          userId,
          spaceId,
          itemId: item._id,
          status: "saved",
          savedAt: item._creationTime,
        });
        filed?.add(item._id);
      }
    }
    return spaceId;
  },
});

export const listSpacesInternal = internalQuery({
  args: { userId: v.string() },
  returns: v.array(v.object(spaceFields)),
  handler: async (ctx, args) => {
    return await ctx.db
      .query("spaces")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
  },
});

export const getSpaceInternal = internalQuery({
  args: { spaceId: v.id("spaces") },
  returns: v.union(v.object(spaceFields), v.null()),
  handler: async (ctx, args) => {
    return await ctx.db.get(args.spaceId);
  },
});

export const recommendationContext = internalQuery({
  args: { spaceId: v.id("spaces") },
  returns: v.union(
    v.null(),
    v.object({
      space: v.object(spaceFields),
      memberIds: v.array(v.id("items")),
    }),
  ),
  handler: async (ctx, { spaceId }) => {
    const space = await ctx.db.get(spaceId);
    if (space === null || !(await aiAllowed(ctx, space.userId))) return null;
    const joins = await ctx.db
      .query("spaceItems")
      .withIndex("by_space", (q) => q.eq("spaceId", spaceId))
      .collect();
    return { space, memberIds: joins.map((join) => join.itemId) };
  },
});

export const survivingCandidates = internalQuery({
  args: {
    userId: v.string(),
    spaceId: v.id("spaces"),
    itemIds: v.array(v.id("items")),
  },
  returns: v.union(v.null(), v.array(v.id("items"))),
  handler: async (ctx, args) => {
    if (args.itemIds.length === 0) throw new Error("No candidates");
    if (args.itemIds.length > RECOMMEND_CANDIDATES)
      throw new Error("Too many candidates");
    const space = await ctx.db.get(args.spaceId);
    if (
      space === null ||
      space.userId !== args.userId ||
      !(await aiAllowed(ctx, args.userId))
    )
      return null;
    const surviving = [];
    for (const itemId of args.itemIds) {
      const item = await ctx.db.get(itemId);
      if (
        item !== null &&
        item.userId === args.userId &&
        item.status === "ready"
      )
        surviving.push(itemId);
    }
    return surviving;
  },
});

export const listSavedSpaceIdsForItemInternal = internalQuery({
  args: { itemId: v.id("items") },
  returns: v.array(v.id("spaces")),
  handler: async (ctx, args) => {
    const joins = await ctx.db
      .query("spaceItems")
      .withIndex("by_item", (q) => q.eq("itemId", args.itemId))
      .collect();
    return joins
      .filter((join) => effectiveStatus(join) === "saved")
      .map((join) => join.spaceId);
  },
});

export const claimSteeringInternal = internalMutation({
  args: {
    itemId: v.id("items"),
    spaceId: v.id("spaces"),
    budgetCharged: v.optional(v.boolean()),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    const space = await ctx.db.get(args.spaceId);
    const row = await getMembership(ctx, args.itemId, args.spaceId);
    if (
      !item ||
      !space ||
      item.status !== "ready" ||
      item.userId !== space.userId ||
      !row ||
      effectiveStatus(row) !== "saved"
    )
      return false;
    const userId = ctx.db.normalizeId("users", item.userId);
    if (!userId || !(await hasProEntitlement(ctx, userId))) return false;
    if (args.budgetCharged) return true;
    return (await rateLimiter.limit(ctx, "steerItem", { key: userId })).ok;
  },
});

export const setMembershipIntentsInternal = internalMutation({
  args: {
    itemId: v.id("items"),
    spaceId: v.id("spaces"),
    intents: v.array(intentValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await getMembership(ctx, args.itemId, args.spaceId);
    if (row === null || effectiveStatus(row) !== "saved") {
      return null;
    }
    if (!(await aiAllowed(ctx, row.userId))) {
      return null;
    }
    const hadPlace = (row.intents ?? []).some((i) => i.kind === "open_maps");
    await ctx.db.patch(row._id, { intents: args.intents });
    if (hadPlace || args.intents.some((i) => i.kind === "open_maps")) {
      await ctx.scheduler.runAfter(0, internal.placePins.locateItem, {
        itemId: args.itemId,
      });
    }
    return null;
  },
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
