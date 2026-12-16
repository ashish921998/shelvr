import { v } from "convex/values";
import { internal } from "./_generated/api";
import { beginProcessingRun } from "./items";
import { authedMutation } from "./model/auth";
import { demoError, MAX_DEMO_RETRIES } from "./model/demoErrors";
import { isTerminalFailure } from "./model/itemFields";
import { syncSavePlace } from "./model/savePlaces";
import { rateLimiter } from "./model/rateLimiter";

const demoStatusValidator = v.union(
  v.literal("processing"),
  v.literal("ready"),
  v.literal("failed"),
);

export const retryDemoItem = authedMutation({
  args: {},
  returns: v.object({
    scheduled: v.boolean(),
    status: demoStatusValidator,
  }),
  handler: async (ctx) => {
    const { userId } = ctx;
    const demo = await ctx.db
      .query("onboardingDemos")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (demo === null) {
      throw demoError("no_demo");
    }
    const item = await ctx.db.get(demo.itemId);
    if (item === null || item.userId !== userId) {
      throw demoError("demo_used");
    }
    if (item.status !== "failed") {
      return { scheduled: false, status: item.status };
    }
    if (isTerminalFailure(item.failureReason)) {
      throw demoError("terminal_failure");
    }
    if ((demo.retryCount ?? 0) >= MAX_DEMO_RETRIES) {
      throw demoError("too_many_retries");
    }
    await rateLimiter.limit(ctx, "demoRetry", { key: userId, throws: true });
    await ctx.db.patch(demo._id, {
      retryCount: (demo.retryCount ?? 0) + 1,
    });
    const run = beginProcessingRun();
    await ctx.db.patch(item._id, {
      ...run,
      failureReason: undefined,
    });
    await syncSavePlace(ctx, item._id);
    await ctx.scheduler.runAfter(0, internal.ai.processItem, {
      itemId: item._id,
      runId: run.processingRunId,
    });
    return { scheduled: true, status: "processing" as const };
  },
});
