import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { logEvent } from "./model/log";
import { writeSavePlace } from "./model/savePlaces";

const BACKFILL_PAGE = 100;
const BACKFILL_PAGE_BYTES = 4 * 1024 * 1024;

export const backfillPage = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("items")
      .paginate({
        numItems: BACKFILL_PAGE,
        cursor: args.cursor,
        maximumBytesRead: BACKFILL_PAGE_BYTES,
      });
    for (const item of page) await writeSavePlace(ctx, item._id, item);
    logEvent("info", "save_places_backfilled", {
      count: page.length,
      done: isDone,
    });
    if (!isDone) {
      await ctx.scheduler.runAfter(0, internal.savePlaces.backfillPage, {
        cursor: continueCursor,
      });
    }
    return null;
  },
});
