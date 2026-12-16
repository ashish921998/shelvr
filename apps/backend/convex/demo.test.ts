// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import {
  insertSave,
  newConvexTest,
  signedInUser,
  type TestBackend,
} from "./test.setup";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { ConvexError, type Value } from "convex/values";
import {
  DEMO_ERROR_MESSAGES,
  MAX_DEMO_RETRIES,
  demoErrorCode,
} from "./model/demoErrors";

const URL = "https://www.bbcgoodfood.com/recipes/classic-lasagne";

async function seedDemo(
  backend: TestBackend,
  userId: Id<"users">,
): Promise<Id<"items">> {
  return await backend.run(async (ctx) => {
    const itemId = await insertSave(ctx, {
      userId,
      type: "link",
      status: "processing",
      processingRunId: "seed-run",
      processingStartedAt: Date.now(),
      url: URL,
      tags: [],
      searchText: "",
    });
    await ctx.db.insert("onboardingDemos", {
      userId,
      itemId,
      createdAt: Date.now(),
    });
    return itemId;
  });
}

describe("onboarding demo allowance", () => {
  it("rejects an unauthenticated caller — no allowance without an identity", async () => {
    const backend = newConvexTest();
    await expect(
      backend.mutation(api.demo.retryDemoItem, {}),
    ).rejects.toThrow();
    await backend.run(async (ctx) => {
      const demos = await ctx.db.query("onboardingDemos").collect();
      expect(demos).toHaveLength(0);
    });
  });

  it("refuses a retry for an owner whose deletion has begun, and once the owner is gone", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend);
    await backend.run((ctx) => ctx.db.patch(userId, { deleting: true }));
    await expect(t.mutation(api.demo.retryDemoItem, {})).rejects.toThrow(
      /Not authenticated/,
    );

    await backend.run((ctx) => ctx.db.delete(userId));
    await expect(t.mutation(api.demo.retryDemoItem, {})).rejects.toThrow(
      /Not authenticated/,
    );
    await backend.run(async (ctx) => {
      expect(await ctx.db.query("onboardingDemos").collect()).toHaveLength(0);
      expect(await ctx.db.query("items").collect()).toHaveLength(0);
    });
  });

  it("keeps normal Pro gating intact: createLinkItem still throws for the same free user", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend);
    await seedDemo(backend, userId);
    await expect(
      t.mutation(api.items.createLinkItem, { url: "https://example.com" }),
    ).rejects.toThrow("Pro required");
  });
});

describe("retryDemoItem", () => {
  it("re-runs the pipeline on the SAME failed demo item — no second item, no second allowance", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const itemId = await seedDemo(backend, userId);
    await t.run(async (ctx) => {
      await ctx.db.patch(itemId, { status: "failed", failureReason: "error" });
    });

    const before = await t.run(async (ctx) => await ctx.db.get(itemId));
    const retry = await t.mutation(api.demo.retryDemoItem, {});
    expect(retry.scheduled).toBe(true);

    const item = await t.run(async (ctx) => await ctx.db.get(itemId));
    expect(item?.status).toBe("processing");
    expect(item?.processingRunId).toBeDefined();
    expect(item?.processingRunId).not.toBe(before?.processingRunId);
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    const latest = jobs.filter((job) => job.name === "ai:processItem").at(-1);
    expect(latest?.args[0]).toMatchObject({
      itemId,
      runId: item?.processingRunId,
    });

    await t.run(async (ctx) => {
      const items = await ctx.db
        .query("items")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect();
      expect(items).toHaveLength(1);
    });
  });

  it("does not double-schedule while processing, and does nothing for a ready item", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const itemId = await seedDemo(backend, userId);

    await backend.run(async (ctx) => {
      await ctx.db.patch(itemId, { status: "processing" });
    });
    const whileProcessing = await t.mutation(api.demo.retryDemoItem, {});
    expect(whileProcessing.scheduled).toBe(false);

    await backend.run(async (ctx) => {
      await ctx.db.patch(itemId, { status: "ready", title: "Filed" });
    });
    const whenReady = await t.mutation(api.demo.retryDemoItem, {});
    expect(whenReady.scheduled).toBe(false);
  });

  it("requires the caller to own a demo and is unavailable without one", async () => {
    const { t } = await signedInUser(newConvexTest(), { pro: true });
    const error = await t.mutation(api.demo.retryDemoItem, {}).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConvexError);
    expect(demoErrorCode(error)).toBe("no_demo");
  });

  it("refuses a terminal failure without spending the retry cap or the rate-limit bucket", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const itemId = await seedDemo(backend, userId);
    await backend.run(async (ctx) => {
      await ctx.db.patch(itemId, {
        status: "failed",
        failureReason: "not_found",
      });
    });

    const error = await t.mutation(api.demo.retryDemoItem, {}).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConvexError);
    expect((error as ConvexError<Value>).data).toEqual({
      code: "terminal_failure",
      message: DEMO_ERROR_MESSAGES.terminal_failure,
    });

    await backend.run(async (ctx) => {
      const item = await ctx.db.get(itemId);
      expect(item).toMatchObject({
        status: "failed",
        failureReason: "not_found",
      });
      const demo = await ctx.db
        .query("onboardingDemos")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      expect(demo?.retryCount ?? 0).toBe(0);
      const jobs = await ctx.db.system.query("_scheduled_functions").collect();
      expect(jobs.filter((job) => job.name === "ai:processItem")).toHaveLength(
        0,
      );
    });

    for (let i = 0; i < 3; i++) {
      await backend.run(async (ctx) => {
        await ctx.db.patch(itemId, {
          status: "failed",
          failureReason: "error",
        });
      });
      const retry = await t.mutation(api.demo.retryDemoItem, {});
      expect(retry.scheduled).toBe(true);
    }
  });

  it("is rate limited so a broken page cannot loop classifications", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const itemId = await seedDemo(backend, userId);

    for (let i = 0; i < 3; i++) {
      await backend.run(async (ctx) => {
        await ctx.db.patch(itemId, { status: "failed" });
      });
      const retry = await t.mutation(api.demo.retryDemoItem, {});
      expect(retry.scheduled).toBe(true);
    }
    await backend.run(async (ctx) => {
      await ctx.db.patch(itemId, { status: "failed" });
    });
    await expect(t.mutation(api.demo.retryDemoItem, {})).rejects.toThrow(
      /demoRetry|RateLimited/i,
    );
  });

  it("enforces the persistent retry cap even across rate-limit windows", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const itemId = await seedDemo(backend, userId);
    await backend.run(async (ctx) => {
      await ctx.db.patch(itemId, { status: "failed" });
      const demo = await ctx.db
        .query("onboardingDemos")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      await ctx.db.patch(demo!._id, { retryCount: MAX_DEMO_RETRIES });
    });
    const error = await t.mutation(api.demo.retryDemoItem, {}).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConvexError);
    expect(demoErrorCode(error)).toBe("too_many_retries");
    await backend.run(async (ctx) => {
      const jobs = await ctx.db.system.query("_scheduled_functions").collect();
      expect(jobs.filter((job) => job.name === "ai:processItem")).toHaveLength(
        0,
      );
    });
  });
});

describe("free retry of the demo save from the item page", () => {
  async function failedDemo() {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend);
    const itemId = await seedDemo(backend, userId);
    await backend.run(async (ctx) => {
      await ctx.db.patch(itemId, { status: "failed", failureReason: "error" });
    });
    const demoRow = () =>
      backend.run(
        async (ctx) =>
          await ctx.db
            .query("onboardingDemos")
            .withIndex("by_user", (q) => q.eq("userId", userId))
            .unique(),
      );
    return { backend, t, itemId, demoRow };
  }

  it("retries a failed demo save without Pro, counting against the demo's cap", async () => {
    const { backend, t, itemId, demoRow } = await failedDemo();
    expect(await t.mutation(api.items.reprocessItem, { id: itemId })).toBe(
      true,
    );
    const item = await backend.run(async (ctx) => await ctx.db.get(itemId));
    expect(item?.status).toBe("processing");
    expect((await demoRow())?.retryCount).toBe(1);
  });

  it("asks for Pro once the demo's retries are spent", async () => {
    const { backend, t, itemId, demoRow } = await failedDemo();
    const demo = await demoRow();
    await backend.run(async (ctx) => {
      await ctx.db.patch(demo!._id, { retryCount: MAX_DEMO_RETRIES });
    });
    await expect(
      t.mutation(api.items.reprocessItem, { id: itemId }),
    ).rejects.toThrow(/pro_required|Pro/i);
  });

  it("asks for Pro for a save that is not the demo", async () => {
    const { backend, t, itemId, demoRow } = await failedDemo();
    const demo = await demoRow();
    await backend.run(async (ctx) => {
      await ctx.db.delete(demo!._id);
    });
    await expect(
      t.mutation(api.items.reprocessItem, { id: itemId }),
    ).rejects.toThrow(/pro_required|Pro/i);
  });
});
