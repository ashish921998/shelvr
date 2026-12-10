// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import {
  newConvexTest,
  revenuecatSnapshot,
  stubRevenueCatFetch,
} from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("REVENUECAT_WEBHOOK_SECRET", "test-secret");
  vi.stubEnv("REVENUECAT_API_KEY", "appl_test");
  vi.stubEnv("REVENUECAT_ENTITLEMENT_ID", "Shelvr Pro");
  vi.stubEnv("AUTH_ENABLE_ANONYMOUS", "false");
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const lifetimeGrant = {
  request_date_ms: Date.now(),
  subscriber: {
    entitlements: {
      "Shelvr Pro": {
        product_identifier: "rc_promo_Shelvr_Pro_lifetime",
        expires_date: null,
      },
    },
    subscriptions: {},
  },
};

async function fixture(previous?: { expiresAt: number }) {
  const t = newConvexTest();
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("users", {});
    if (previous !== undefined) {
      await ctx.db.insert("subscriptions", {
        userId: id,
        status: "lapsed",
        productId: "monthly_499",
        expiresAt: previous.expiresAt,
        updatedAt: 1,
        eventTimestampMs: 1,
      });
    }
    return id;
  });
  const grant = (fields: Record<string, unknown> = {}) =>
    t.fetch("/webhooks/revenuecat", {
      method: "POST",
      headers: { Authorization: "Bearer test-secret" },
      body: JSON.stringify({
        event: {
          id: "promo-grant",
          type: "NON_RENEWING_PURCHASE",
          period_type: "PROMOTIONAL",
          product_id: "rc_promo_Shelvr_Pro_lifetime",
          app_user_id: userId,
          event_timestamp_ms: 2,
          ...fields,
        },
      }),
    });
  const save = () =>
    t
      .withIdentity({ subject: `${userId}|session-1` })
      .mutation(api.items.createNoteItem, { text: "Synthetic grant test" });
  const subscribe = (row: { status: "pro"; productId: string }) =>
    t.mutation(internal.subscriptions.upsertSubscription, {
      userId,
      ...row,
      expiresAt: Date.now() + 60_000,
      eventTimestampMs: 2,
      authoritative: true,
    });
  const row = () =>
    t.run(async (ctx) => await ctx.db.query("subscriptions").unique());
  const expiryJobs = () =>
    t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect()).filter(
        (job) => job.name.includes("expireSubscription"),
      ),
    );
  return { grant, save, subscribe, row, expiryJobs };
}

describe("promotional grant webhook", () => {
  it("unlocks a new customer granted Pro with no end date", async () => {
    const f = await fixture();
    const fetchMock = stubRevenueCatFetch(lifetimeGrant);
    expect((await f.grant()).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(f.save()).resolves.toBeDefined();
  });

  it("unlocks a lapsed customer granted Pro with no end date", async () => {
    const f = await fixture({ expiresAt: Date.now() - 1 });
    stubRevenueCatFetch(lifetimeGrant);
    expect((await f.grant()).status).toBe(200);
    await expect(f.save()).resolves.toBeDefined();
  });

  it("unlocks a dashboard lifetime grant that RevenueCat dates 200 years out", async () => {
    const f = await fixture();
    const farEnd = Date.now() + 200 * 365 * 86_400_000;
    stubRevenueCatFetch(
      revenuecatSnapshot({
        productId: "rc_promo_Shelvr Pro_lifetime",
        expiresAt: farEnd,
      }),
    );
    expect((await f.grant({ expiration_at_ms: farEnd })).status).toBe(200);
    await expect(f.save()).resolves.toBeDefined();
    expect(await f.row()).toMatchObject({ status: "pro", expiresAt: farEnd });
    expect(await f.expiryJobs()).toEqual([]);
  });

  it("takes a dated grant's end from RevenueCat, not the event body", async () => {
    const f = await fixture({ expiresAt: Date.now() - 1 });
    stubRevenueCatFetch(
      revenuecatSnapshot({
        productId: "rc_promo_Shelvr_Pro_monthly",
        expiresAt: Date.now() + 60_000,
      }),
    );
    expect(
      (await f.grant({ expiration_at_ms: Date.now() + 60_000 })).status,
    ).toBe(200);
    await expect(f.save()).resolves.toBeDefined();
  });

  it("takes Pro back when a lifetime grant is revoked", async () => {
    const f = await fixture();
    stubRevenueCatFetch(lifetimeGrant);
    expect((await f.grant()).status).toBe(200);
    await expect(f.save()).resolves.toBeDefined();

    stubRevenueCatFetch(revenuecatSnapshot());
    expect(
      (
        await f.grant({
          id: "promo-revoke",
          type: "EXPIRATION",
          expiration_reason: "UNKNOWN",
          expiration_at_ms: Date.now() - 1,
          event_timestamp_ms: 3,
        })
      ).status,
    ).toBe(200);
    await expect(f.save()).rejects.toThrow(/Pro required/);
  });

  it("takes Pro back when a lifetime grant is cancelled", async () => {
    const f = await fixture();
    stubRevenueCatFetch(lifetimeGrant);
    expect((await f.grant()).status).toBe(200);
    await expect(f.save()).resolves.toBeDefined();

    stubRevenueCatFetch(revenuecatSnapshot());
    expect(
      (
        await f.grant({
          id: "promo-cancel",
          type: "CANCELLATION",
          cancel_reason: "UNSUBSCRIBE",
          event_timestamp_ms: 3,
        })
      ).status,
    ).toBe(200);
    await expect(f.save()).rejects.toThrow(/Pro required/);
  });

  it("keeps Pro from a dated grant when a store subscription expires", async () => {
    const f = await fixture();
    const grantEnds = Date.now() + 30 * 86_400_000;
    stubRevenueCatFetch(
      revenuecatSnapshot({
        productId: "rc_promo_Shelvr_Pro_monthly",
        expiresAt: grantEnds,
      }),
    );
    expect((await f.grant({ expiration_at_ms: grantEnds })).status).toBe(200);

    expect(
      (
        await f.grant({
          id: "store-expiry",
          type: "EXPIRATION",
          period_type: "NORMAL",
          product_id: "monthly_499",
          expiration_reason: "UNSUBSCRIBE",
          expiration_at_ms: Date.now() - 1,
          event_timestamp_ms: 3,
        })
      ).status,
    ).toBe(200);
    await expect(f.save()).resolves.toBeDefined();
    expect(await f.row()).toMatchObject({
      status: "pro",
      productId: "rc_promo_Shelvr_Pro_monthly",
      expiresAt: grantEnds,
    });
  });

  it("takes Pro back when a store subscription expires with nothing else active", async () => {
    const f = await fixture();
    await f.subscribe({ status: "pro", productId: "monthly_499" });
    stubRevenueCatFetch(revenuecatSnapshot());
    expect(
      (
        await f.grant({
          id: "store-expiry",
          type: "EXPIRATION",
          period_type: "NORMAL",
          product_id: "monthly_499",
          expiration_reason: "UNSUBSCRIBE",
          expiration_at_ms: Date.now() - 1,
          event_timestamp_ms: 3,
        })
      ).status,
    ).toBe(200);
    await expect(f.save()).rejects.toThrow(/Pro required/);
    expect(await f.row()).toMatchObject({ status: "lapsed" });
  });

  it("takes Pro back when a dated grant expires with nothing else active", async () => {
    const f = await fixture();
    await f.subscribe({
      status: "pro",
      productId: "rc_promo_Shelvr_Pro_monthly",
    });
    stubRevenueCatFetch(revenuecatSnapshot());
    expect(
      (
        await f.grant({
          id: "grant-expiry",
          type: "EXPIRATION",
          expiration_reason: "UNKNOWN",
          expiration_at_ms: Date.now() - 1,
          event_timestamp_ms: 3,
        })
      ).status,
    ).toBe(200);
    await expect(f.save()).rejects.toThrow(/Pro required/);
    expect(await f.row()).toMatchObject({ status: "lapsed" });
  });

  it("asks RevenueCat to retry when the lookup fails", async () => {
    const f = await fixture();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 503 })),
    );
    expect((await f.grant()).status).toBe(503);
    await expect(f.save()).rejects.toThrow(/Pro required/);
  });
});
