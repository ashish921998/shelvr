import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { syncEmailKeyOf } from "./model/emailKey";
import { logEvent } from "./model/log";

const BACKFILL_PAGE = 200;

export const backfillPage = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("users")
      .paginate({ numItems: BACKFILL_PAGE, cursor: args.cursor });
    for (const user of page) await syncEmailKeyOf(ctx, user);
    logEvent("info", "email_keys_backfilled", {
      count: page.length,
      done: isDone,
    });
    if (!isDone) {
      await ctx.scheduler.runAfter(0, internal.emailKeys.backfillPage, {
        cursor: continueCursor,
      });
    }
    return null;
  },
});
