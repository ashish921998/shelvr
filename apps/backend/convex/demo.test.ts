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
import { MAX_DEMO_RETRIES } from "./model/demoErrors";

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
  it("keeps normal Pro gating intact: createLinkItem still throws for the same free user", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend);
    await seedDemo(backend, userId);
    await expect(
      t.mutation(api.items.createLinkItem, { url: "https://example.com" }),
    ).rejects.toThrow("Pro required");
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

  it("refuses a terminal failure without spending the retry cap", async () => {
    const { backend, t, itemId, demoRow } = await failedDemo();
    await backend.run(async (ctx) => {
      await ctx.db.patch(itemId, { failureReason: "not_found" });
    });
    expect(await t.mutation(api.items.reprocessItem, { id: itemId })).toBe(
      false,
    );
    expect((await demoRow())?.retryCount ?? 0).toBe(0);
    const item = await backend.run(async (ctx) => await ctx.db.get(itemId));
    expect(item?.status).toBe("failed");
  });

  it("is rate limited so a broken page cannot loop classifications", async () => {
    const { backend, t, itemId } = await failedDemo();
    for (let i = 0; i < 3; i++) {
      await backend.run(async (ctx) => {
        await ctx.db.patch(itemId, { status: "failed" });
      });
      expect(await t.mutation(api.items.reprocessItem, { id: itemId })).toBe(
        true,
      );
    }
    await backend.run(async (ctx) => {
      await ctx.db.patch(itemId, { status: "failed" });
    });
    await expect(
      t.mutation(api.items.reprocessItem, { id: itemId }),
    ).rejects.toThrow(/demoRetry|RateLimited/i);
  });
});
