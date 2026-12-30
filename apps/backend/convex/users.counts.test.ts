// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import { newConvexTest } from "./test.setup";

describe("user row counts", () => {
  it("returns only zero totals on an empty deployment", async () => {
    const t = newConvexTest();
    expect(await t.action(internal.users.countByAnonymity, {})).toEqual({
      total: 0,
      anonymous: 0,
    });
  });

  it("counts every flag value across pages, including old and deleting rows", async () => {
    const t = newConvexTest({ transactionLimits: true });
    await t.run(async (ctx) => {
      for (let i = 0; i < 102; i++) {
        await ctx.db.insert("users", { isAnonymous: true });
        await ctx.db.insert("users", { isAnonymous: false });
        await ctx.db.insert("users", {});
      }
      await ctx.db.insert("users", { isAnonymous: true, deleting: true });
      await ctx.db.insert("users", { deleting: true });
    });
    expect(await t.action(internal.users.countByAnonymity, {})).toEqual({
      total: 308,
      anonymous: 103,
    });
  });

  it("keeps rows private and resumes only within the selected group", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      await ctx.db.insert("users", { isAnonymous: true });
      await ctx.db.insert("users", { isAnonymous: false });
      await ctx.db.insert("users", { isAnonymous: true });
    });
    const read = (cursor: string | null) =>
      t.query(internal.users.countAnonymityPage, {
        cursor,
        pageSize: 1,
        isAnonymous: true,
      });
    const page = await read(null);
    expect(page).toEqual({
      kind: "page",
      count: 1,
      isDone: false,
      continueCursor: expect.any(String),
    });
    if (page.kind !== "page") throw new Error("No page returned");
    expect(await read(page.continueCursor)).toMatchObject({ count: 1 });
    await expect(
      t.query(internal.users.countAnonymityPage, {
        cursor: null,
        pageSize: 101,
      }),
    ).rejects.toThrow();
  });

  it("retries an incomplete page at a smaller size without double counting", async () => {
    const t = newConvexTest({ transactionLimits: true });
    await t.run(async (ctx) => {
      const name = "x".repeat(800_000);
      for (let i = 0; i < 6; i++) {
        await ctx.db.insert("users", { isAnonymous: true, name });
      }
    });
    expect(
      await t.query(internal.users.countAnonymityPage, {
        cursor: null,
        pageSize: 100,
        isAnonymous: true,
      }),
    ).toEqual({ kind: "overBudget" });
    expect(await t.action(internal.users.countByAnonymity, {})).toEqual({
      total: 6,
      anonymous: 6,
    });
  });

  it("does not return a partial total when a read exceeds its budget", async () => {
    const t = newConvexTest({ transactionLimits: { bytesRead: 1024 } });
    await t.run(async (ctx) => {
      await ctx.db.insert("users", { isAnonymous: true });
      await ctx.db.insert("users", { name: "x".repeat(2048) });
    });
    await expect(t.action(internal.users.countByAnonymity, {})).rejects.toThrow(
      /incomplete/i,
    );
  });
});
