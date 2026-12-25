// @vitest-environment edge-runtime
import { afterEach, expect, it, vi } from "vitest";
import { newConvexTest } from "./test.setup";
import { internal } from "./_generated/api";
import { sha256Hex } from "./model/captureTokens";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("an unconfirmed mailbox is excluded from provider sync and confirmation is single use", async () => {
  vi.stubEnv("RESEND_API_KEY", "");
  const t = newConvexTest();
  const token = "a".repeat(64);
  await t.mutation(internal.waitlist.upsertSignup, {
    email: "pending@example.com",
    product: "shelvr-android",
    source: "hero",
    confirmationHash: await sha256Hex(token),
  });
  expect(
    await t.query(internal.waitlist.listSignupsNeedingResendSync, {}),
  ).toEqual([]);
  expect(
    await t.mutation(internal.waitlist.confirmSignup, { tokenHash: "invalid" }),
  ).toBeNull();
  const hash = await sha256Hex(token);
  expect(
    await t.mutation(internal.waitlist.confirmSignup, { tokenHash: hash }),
  ).not.toBeNull();
  expect(
    await t.mutation(internal.waitlist.confirmSignup, { tokenHash: hash }),
  ).toBeNull();
  expect(
    await t.query(internal.waitlist.listSignupsNeedingResendSync, {}),
  ).toHaveLength(1);
});

it("server expiry fences stale timers", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(100000);
  const t = newConvexTest();
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("users", {});
    await ctx.db.insert("subscriptions", {
      userId: id,
      status: "pro",
      expiresAt: 90000,
      updatedAt: 50000,
    });
    return id;
  });
  const status = () =>
    t.run(
      async (ctx) =>
        (
          await ctx.db
            .query("subscriptions")
            .withIndex("by_user", (q) => q.eq("userId", userId))
            .unique()
        )?.status,
    );
  await t.mutation(internal.subscriptions.expireSubscription, {
    userId,
    expiresAt: 80000,
  });
  expect(await status()).toBe("pro");
  await t.mutation(internal.subscriptions.expireSubscription, {
    userId,
    expiresAt: 90000,
  });
  expect(await status()).toBe("lapsed");
});

it("unconfirmed rows cannot fill the confirmed provider retry window", async () => {
  const t = newConvexTest();
  await t.run(async (ctx) => {
    const base = {
      product: "shelvr" as const,
      source: "hero" as const,
      consentVersion: "test",
      consentText: "test",
      consentedAt: 0,
      firstSubmittedAt: 1,
      lastSubmittedAt: 1,
      resendStatus: "pending" as const,
      resendAttempts: 0,
    };
    for (let index = 0; index < 101; index++)
      await ctx.db.insert("waitlistSignups", {
        ...base,
        email: `pending-${index}@example.com`,
        confirmed: false,
      });
    await ctx.db.insert("waitlistSignups", {
      ...base,
      email: "confirmed@example.com",
      confirmed: true,
      confirmedAt: 1,
    });
  });
  expect(
    await t.query(internal.waitlist.listSignupsNeedingResendSync, {}),
  ).toEqual([expect.objectContaining({ email: "confirmed@example.com" })]);
});
