// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import { keepEmailKey } from "./model/emailKey";
import { newConvexTest } from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("email keys", () => {
  it("backfills a lowercase key for every account with an email", async () => {
    const t = newConvexTest();
    const ids = await t.run(async (ctx) => [
      await ctx.db.insert("users", { email: " Creator@Example.com " }),
      await ctx.db.insert("users", { name: "No email" }),
    ]);

    await t.mutation(internal.emailKeys.backfillPage, { cursor: null });
    await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

    const rows = await t.run(
      async (ctx) => await Promise.all(ids.map((id) => ctx.db.get(id))),
    );
    expect(rows[0]?.emailKey).toBe("creator@example.com");
    expect(rows[1]?.emailKey).toBeUndefined();
  });

  it("keeps the key in step when sign-in saves the user", async () => {
    const t = newConvexTest();
    const userId = await t.run(
      async (ctx) =>
        await ctx.db.insert("users", {
          email: "New@Example.com",
          emailKey: "old@example.com",
        }),
    );

    await t.run(async (ctx) => {
      await keepEmailKey(ctx as never, { userId });
    });

    const row = await t.run(async (ctx) => await ctx.db.get(userId));
    expect(row?.emailKey).toBe("new@example.com");
  });
});
