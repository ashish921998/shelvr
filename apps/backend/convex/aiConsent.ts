import { v } from "convex/values";
import { internalQuery, type QueryCtx } from "./_generated/server";
import { liveOwner, authedQuery } from "./model/auth";

async function consentRow(ctx: QueryCtx, userId: string) {
  return await ctx.db
    .query("aiConsents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

/** AI is available by default for live owners; explicit legacy opt-outs remain authoritative. */
export async function aiAllowed(
  ctx: QueryCtx,
  userId: string,
): Promise<boolean> {
  if ((await liveOwner(ctx, userId)) === null) return false;
  return (await consentRow(ctx, userId))?.status !== "declined";
}

export const isAllowed = internalQuery({
  args: { userId: v.string(), itemId: v.id("items") },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (item === null || item.userId !== args.userId) return false;
    return await aiAllowed(ctx, args.userId);
  },
});

export const allowed = authedQuery({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => await aiAllowed(ctx, ctx.userId),
});
