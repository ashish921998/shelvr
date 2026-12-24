import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation } from "./_generated/server";
import { liveOwner } from "./model/auth";

const PAGE = 25;
const PAGE_BYTES = 2 * 1024 * 1024;

export const page = internalMutation({
  args: { cursor: v.union(v.string(), v.null()), erase: v.boolean() },
  returns: v.object({
    scanned: v.number(),
    recipes: v.number(),
    withoutOtherText: v.number(),
    ownerGone: v.number(),
    next: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) => {
    const items = await ctx.db.query("items").paginate({
      numItems: PAGE,
      maximumBytesRead: PAGE_BYTES,
      cursor: args.cursor,
    });
    const found = { recipes: 0, withoutOtherText: 0, ownerGone: 0 };
    for (const item of items.page) {
      if (item.recipe === undefined) continue;
      if (!(await liveOwner(ctx, item.userId))) {
        found.ownerGone += 1;
        continue;
      }
      found.recipes += 1;
      if (!item.content) found.withoutOtherText += 1;
      if (args.erase) await ctx.db.patch(item._id, { recipe: undefined });
    }
    return {
      scanned: items.page.length,
      ...found,
      next: items.isDone ? null : items.continueCursor,
    };
  },
});

export const run = internalAction({
  args: { erase: v.boolean() },
  returns: v.object({
    scanned: v.number(),
    recipes: v.number(),
    withoutOtherText: v.number(),
    ownerGone: v.number(),
  }),
  handler: async (ctx, args) => {
    const total = { scanned: 0, recipes: 0, withoutOtherText: 0, ownerGone: 0 };
    let cursor: string | null = null;
    do {
      const result: {
        scanned: number;
        recipes: number;
        withoutOtherText: number;
        ownerGone: number;
        next: string | null;
      } = await ctx.runMutation(internal.recipeErasure.page, {
        cursor,
        erase: args.erase,
      });
      total.scanned += result.scanned;
      total.recipes += result.recipes;
      total.withoutOtherText += result.withoutOtherText;
      total.ownerGone += result.ownerGone;
      cursor = result.next;
    } while (cursor !== null);
    return total;
  },
});
