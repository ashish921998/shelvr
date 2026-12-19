// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePaymentTelemetry } from "./model/paymentTelemetry";
import {
  newConvexTest,
  revenuecatSnapshot,
  stubRevenueCatFetch,
} from "./test.setup";
import { internal } from "./_generated/api";
import { RECEIPT_RETENTION_MS } from "./paymentTelemetry";

const event = {
  id: "rc-event-1",
  app_user_id: "user-1",
  product_id: "monthly",
  type: "INITIAL_PURCHASE",
  period_type: "NORMAL",
  environment: "PRODUCTION",
  purchased_at_ms: 1700000000000,
  price: 4.99,
  country_code: "IN",
};

async function ownedEvent(t: ReturnType<typeof newConvexTest>) {
  const userId = await t.run((ctx) => ctx.db.insert("users", {}));
  return { ...event, app_user_id: userId };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("server-confirmed payments", () => {
  it.each([400, 401, 403, 422])(
    "surfaces permanent HTTP %s failures without scheduling retries",
    async (status) => {
      vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(new Response(null, { status })),
      );
      const t = newConvexTest();
      const payment = parsePaymentTelemetry({
        event: await ownedEvent(t),
      });
      if (!payment) throw new Error("Invalid test payment");
      await expect(
        t.action(internal.analytics.capturePayment, { payment }),
      ).rejects.toThrow(`HTTP ${status}`);
      expect(
        await t.run((ctx) =>
          ctx.db.system.query("_scheduled_functions").collect(),
        ),
      ).toHaveLength(0);
    },
  );

  it.each([429, 503])(
    "retries HTTP %s through six delivery attempts then surfaces failure",
    async (status) => {
      vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
      const fetchMock = vi
        .fn()
        .mockResolvedValue(new Response(null, { status }));
      vi.stubGlobal("fetch", fetchMock);
      const t = newConvexTest();
      const payment = parsePaymentTelemetry({
        event: await ownedEvent(t),
      });
      if (!payment) throw new Error("Invalid test payment");
      for (let attempt = 0; attempt < 5; attempt++) {
        await t.action(internal.analytics.capturePayment, {
          payment,
          attempt,
          deliveryId: "same-delivery",
        });
      }
      await expect(
        t.action(internal.analytics.capturePayment, {
          payment,
          attempt: 5,
          deliveryId: "same-delivery",
        }),
      ).rejects.toThrow(`HTTP ${status}`);
      expect(fetchMock).toHaveBeenCalledTimes(6);
      const jobs = await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      );
      expect(jobs).toHaveLength(5);
      expect(
        jobs.every((job) => job.args[0].deliveryId === "same-delivery"),
      ).toBe(true);
    },
  );

  it("retains a retry when configuration is missing and delivers after it is restored", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const t = newConvexTest();
    const payment = parsePaymentTelemetry({ event: await ownedEvent(t) });
    if (!payment) throw new Error("Invalid test payment");
    await t.action(internal.analytics.capturePayment, { payment });
    expect(fetchMock).not.toHaveBeenCalled();
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs).toHaveLength(1);
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    await t.action(internal.analytics.capturePayment, {
      payment,
      attempt: 1,
      deliveryId: jobs[0].args[0].deliveryId,
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).uuid).toBe(
      jobs[0].args[0].deliveryId,
    );
  });
  it("authenticates the webhook and schedules exactly one payment alongside entitlement sync", async () => {
    vi.stubEnv("REVENUECAT_WEBHOOK_SECRET", "test-secret");
    const t = newConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const body = JSON.stringify({
      event: {
        ...event,
        app_user_id: userId,
        environment: "SANDBOX",
        event_timestamp_ms: event.purchased_at_ms,
        expiration_at_ms: event.purchased_at_ms + 86400000,
      },
    });
    const rejected = await t.fetch("/webhooks/revenuecat", {
      method: "POST",
      body,
    });
    expect(rejected.status).toBe(401);
    expect(
      await t.run((ctx) => ctx.db.query("paymentAnalyticsReceipts").collect()),
    ).toHaveLength(0);
    for (let i = 0; i < 2; i++) {
      const accepted = await t.fetch("/webhooks/revenuecat", {
        method: "POST",
        body,
        headers: {
          authorization: "Bearer test-secret",
          "Content-Type": "application/json",
        },
      });
      expect(accepted.status).toBe(200);
    }
    expect(
      await t.run((ctx) => ctx.db.query("paymentAnalyticsReceipts").collect()),
    ).toHaveLength(1);
    const subscriptions = await t.run((ctx) =>
      ctx.db.query("subscriptions").collect(),
    );
    expect(subscriptions).toHaveLength(1);
    expect(subscriptions[0].status).toBe("lapsed");
    expect(
      await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      ),
    ).toHaveLength(1);
  });

  it("closes the trial funnel end to end: cancel, redelivery dedupe, uncancel, expire", async () => {
    vi.stubEnv("REVENUECAT_WEBHOOK_SECRET", "test-secret");
    const t = newConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));

    const post = async (id: string, overrides: Record<string, unknown>) => {
      const response = await t.fetch("/webhooks/revenuecat", {
        method: "POST",
        body: JSON.stringify({
          event: {
            id,
            app_user_id: userId,
            product_id: "yearly",
            environment: "SANDBOX",
            purchased_at_ms: 1700000000000,
            expiration_at_ms: 1700604800000,
            event_timestamp_ms: 1700000000000,
            ...overrides,
          },
        }),
        headers: {
          authorization: "Bearer test-secret",
          "Content-Type": "application/json",
        },
      });
      expect(response.status).toBe(200);
    };

    await post("rc-1", { type: "INITIAL_PURCHASE", period_type: "TRIAL" });
    const cancellation = {
      type: "CANCELLATION",
      period_type: "TRIAL",
      cancel_reason: "UNSUBSCRIBE",
      event_timestamp_ms: 1700086400000,
    };
    await post("rc-2", cancellation);
    await post("rc-2", cancellation);
    await post("rc-3", {
      type: "UNCANCELLATION",
      period_type: "TRIAL",
      event_timestamp_ms: 1700090000000,
    });
    vi.stubEnv("REVENUECAT_API_KEY", "appl_test");
    stubRevenueCatFetch(revenuecatSnapshot());
    await post("rc-4", {
      type: "EXPIRATION",
      period_type: "TRIAL",
      event_timestamp_ms: 1700604800000,
    });

    expect(
      await t.run((ctx) => ctx.db.query("paymentAnalyticsReceipts").collect()),
    ).toHaveLength(4);
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs.map((job) => job.args[0].payment.event)).toEqual([
      "trial_started",
      "trial_cancelled",
      "subscription_uncancelled",
      "trial_expired",
    ]);
    expect(jobs[1].args[0].payment).toMatchObject({
      cancel_reason: "UNSUBSCRIBE",
      cancel_category: "voluntary",
    });

    const subscriptions = await t.run((ctx) =>
      ctx.db.query("subscriptions").collect(),
    );
    expect(subscriptions).toHaveLength(1);
    expect(subscriptions[0].status).toBe("lapsed");
  });
  it("distinguishes a free trial, trial conversion, renewal, and lifetime purchase", () => {
    expect(parsePaymentTelemetry({ event })?.event).toBe("payment_succeeded");
    const trial = parsePaymentTelemetry({
      event: { ...event, period_type: "TRIAL", price: 0 },
    });
    expect(trial?.event).toBe("trial_started");
    expect(trial).not.toHaveProperty("revenue_usd");
    expect(
      parsePaymentTelemetry({
        event: { ...event, type: "RENEWAL", is_trial_conversion: true },
      })?.payment_kind,
    ).toBe("trial_conversion");
    expect(
      parsePaymentTelemetry({ event: { ...event, type: "RENEWAL" } })
        ?.payment_kind,
    ).toBe("renewal");
    expect(
      parsePaymentTelemetry({
        event: { ...event, type: "NON_RENEWING_PURCHASE" },
      })?.payment_kind,
    ).toBe("one_time");
    expect(
      parsePaymentTelemetry({ event: { ...event, environment: "SANDBOX" } })
        ?.environment,
    ).toBe("sandbox");
  });

  it.each([
    { type: "TRANSFER" },
    { type: "RESTORE" },
    { type: "CANCELLATION", event_timestamp_ms: undefined },
    { type: "EXPIRATION", event_timestamp_ms: undefined },
    { type: "UNCANCELLATION", event_timestamp_ms: undefined },
    { type: "CANCELLATION", period_type: "TRIAL", event_timestamp_ms: 0 },
    { type: "CANCELLATION", period_type: "TRIAL", event_timestamp_ms: NaN },
    { price: 0 },
    { price: -4.99 },
    { price: undefined },
    { price: NaN },
    { period_type: "PROMOTIONAL" },
    { is_family_share: true },
    { environment: undefined },
    { id: "" },
    { purchased_at_ms: undefined },
  ])("does not count nonpayments or malformed payloads: %j", (patch) => {
    expect(
      parsePaymentTelemetry({ event: { ...event, ...patch } }),
    ).toBeUndefined();
  });

  it("deduplicates webhook delivery independently of entitlement ordering", async () => {
    const t = newConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const payment = parsePaymentTelemetry({
      event: { ...event, app_user_id: userId },
    });
    if (!payment) throw new Error("Invalid fixture");
    await t.mutation(internal.paymentTelemetry.enqueue, { payment });
    await t.mutation(internal.paymentTelemetry.enqueue, { payment });
    await t.mutation(internal.paymentTelemetry.enqueue, {
      payment: {
        ...payment,
        eventId: "older-payment",
        timestamp: payment.timestamp - 1000,
      },
    });
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs).toHaveLength(2);
    expect(jobs.map((job) => job.args[0].payment.eventId)).toEqual([
      "rc-event-1",
      "older-payment",
    ]);
  });

  it("ignores unknown, deleted, and deleting accounts", async () => {
    const t = newConvexTest();
    const deleting = await t.run((ctx) =>
      ctx.db.insert("users", { deleting: true }),
    );
    for (const [eventId, appUserId] of [
      ["rc-event-1", "user-1"],
      ["rc-event-2", deleting as string],
    ]) {
      const payment = parsePaymentTelemetry({
        event: { ...event, id: eventId, app_user_id: appUserId },
      });
      if (!payment) throw new Error("Invalid fixture");
      await t.mutation(internal.paymentTelemetry.enqueue, { payment });
    }
    expect(
      await t.run((ctx) => ctx.db.query("paymentAnalyticsReceipts").collect()),
    ).toHaveLength(0);
    expect(
      await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      ),
    ).toHaveLength(0);
  });

  it("keeps the purchase timestamp and UUID on retry and labels sandbox charges separately", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    vi.stubEnv("POSTHOG_HOST", "https://analytics.example");
    vi.stubEnv("OBSERVABILITY_ENV", "production");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const t = newConvexTest();
    const payment = parsePaymentTelemetry({
      event: { ...(await ownedEvent(t)), environment: "SANDBOX" },
    });
    if (!payment) throw new Error("Invalid fixture");
    await t.action(internal.analytics.capturePayment, { payment });
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    const first = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(first.properties.environment).toBe("sandbox");
    expect(first.timestamp).toBe(new Date(event.purchased_at_ms).toISOString());
    expect(first.properties.revenue_usd).toBe(4.99);
    await t.action(internal.analytics.capturePayment, jobs[0].args[0]);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual(first);
  });

  it("delivers cancellation events with their reason classification and leaves purchase bodies unchanged", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    vi.stubEnv("OBSERVABILITY_ENV", "production");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const t = newConvexTest();
    const owned = await ownedEvent(t);
    const cancelled = parsePaymentTelemetry({
      event: {
        ...owned,
        type: "CANCELLATION",
        period_type: "TRIAL",
        event_timestamp_ms: 1700000100000,
        cancel_reason: "UNSUBSCRIBE",
      },
    });
    if (!cancelled) throw new Error("Invalid test fixture");
    await t.action(internal.analytics.capturePayment, { payment: cancelled });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({
      event: "trial_cancelled",
      timestamp: new Date(1700000100000).toISOString(),
    });
    expect(body.properties).toMatchObject({
      distinct_id: owned.app_user_id,
      store_environment: "production",
      payment_kind: "trial",
      cancel_reason: "UNSUBSCRIBE",
      cancel_category: "voluntary",
    });
    expect(body.properties).not.toHaveProperty("revenue_usd");
    const purchase = parsePaymentTelemetry({ event: owned });
    if (!purchase) throw new Error("Invalid test fixture");
    await t.action(internal.analytics.capturePayment, { payment: purchase });
    const purchaseBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(purchaseBody.properties).not.toHaveProperty("cancel_reason");
    expect(purchaseBody.properties).not.toHaveProperty("cancel_category");
  });
});

describe("cancellation lifecycle telemetry", () => {
  const cancelledAtMs = 1700000100000;
  const lifecycle = {
    ...event,
    type: "CANCELLATION",
    period_type: "TRIAL",
    event_timestamp_ms: cancelledAtMs,
    cancel_reason: "UNSUBSCRIBE",
  };

  it("emits trial_cancelled at the lifecycle moment with a voluntary category", () => {
    const parsed = parsePaymentTelemetry({ event: lifecycle });
    expect(parsed).toMatchObject({
      eventId: "rc-event-1",
      userId: "user-1",
      event: "trial_cancelled",
      timestamp: cancelledAtMs,
      environment: "production",
      product_id: "monthly",
      payment_kind: "trial",
      country_code: "IN",
      cancel_reason: "UNSUBSCRIBE",
      cancel_category: "voluntary",
    });
    expect(parsed).not.toHaveProperty("revenue_usd");
  });

  it.each([
    ["UNSUBSCRIBE", "voluntary"],
    ["PRICE_INCREASE", "voluntary"],
    ["CUSTOMER_SUPPORT", "refund"],
    ["BILLING_ERROR", "billing"],
    ["DEVELOPER_INITIATED", "developer"],
    ["UNKNOWN", "unknown"],
  ] as const)("classifies cancel_reason %s as %s", (reason, category) => {
    expect(
      parsePaymentTelemetry({
        event: { ...lifecycle, cancel_reason: reason },
      }),
    ).toMatchObject({
      event: "trial_cancelled",
      cancel_reason: reason,
      cancel_category: category,
    });
  });

  it("labels a cancellation without a reason unknown and omits cancel_reason", () => {
    const parsed = parsePaymentTelemetry({
      event: { ...lifecycle, cancel_reason: undefined },
    });
    expect(parsed).toMatchObject({
      event: "trial_cancelled",
      cancel_category: "unknown",
    });
    expect(parsed).not.toHaveProperty("cancel_reason");
  });

  it("maps inherited-property reasons like 'constructor' to unknown instead of poisoning the event", () => {
    const parsed = parsePaymentTelemetry({
      event: { ...lifecycle, cancel_reason: "constructor" },
    });
    expect(parsed).toMatchObject({
      event: "trial_cancelled",
      cancel_category: "unknown",
      cancel_reason: "constructor",
    });
  });

  it("emits subscription_cancelled for non-trial cancellations", () => {
    expect(
      parsePaymentTelemetry({
        event: { ...lifecycle, period_type: "NORMAL" },
      }),
    ).toMatchObject({
      event: "subscription_cancelled",
      payment_kind: "subscription",
      cancel_category: "voluntary",
    });
  });

  it("emits trial_expired for a lapsed unconverted trial only", () => {
    const parsed = parsePaymentTelemetry({
      event: { ...lifecycle, type: "EXPIRATION" },
    });
    expect(parsed).toMatchObject({
      event: "trial_expired",
      payment_kind: "trial_lapsed",
      timestamp: cancelledAtMs,
    });
    expect(parsed).not.toHaveProperty("cancel_category");
    expect(
      parsePaymentTelemetry({
        event: { ...lifecycle, type: "EXPIRATION", period_type: "NORMAL" },
      }),
    ).toBeUndefined();
  });

  it("emits subscription_uncancelled with the period split in payment_kind", () => {
    expect(
      parsePaymentTelemetry({
        event: { ...lifecycle, type: "UNCANCELLATION" },
      }),
    ).toMatchObject({
      event: "subscription_uncancelled",
      payment_kind: "trial",
    });
    expect(
      parsePaymentTelemetry({
        event: { ...lifecycle, type: "UNCANCELLATION", period_type: "NORMAL" },
      }),
    ).toMatchObject({
      event: "subscription_uncancelled",
      payment_kind: "subscription",
    });
  });
});

describe("receipt retention", () => {
  it("purges rows past the retention window and keeps live ones", async () => {
    const t = newConvexTest();
    await t.run((ctx) =>
      ctx.db.insert("paymentAnalyticsReceipts", { eventId: "old" }),
    );
    vi.advanceTimersByTime(30 * 24 * 60 * 60 * 1000);
    await t.run((ctx) =>
      ctx.db.insert("paymentAnalyticsReceipts", { eventId: "live" }),
    );
    vi.advanceTimersByTime(RECEIPT_RETENTION_MS);
    await t.mutation(internal.paymentTelemetry.purgeExpiredReceipts, {});
    const remaining = await t.run((ctx) =>
      ctx.db.query("paymentAnalyticsReceipts").collect(),
    );
    expect(remaining.map((row) => row.eventId)).toEqual(["live"]);
  });

  it("keeps live rows when run before the retention window passes", async () => {
    const t = newConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const payment = parsePaymentTelemetry({
      event: { ...event, app_user_id: userId },
    });
    if (!payment) throw new Error("Invalid fixture");
    await t.mutation(internal.paymentTelemetry.enqueue, { payment });
    await t.mutation(internal.paymentTelemetry.purgeExpiredReceipts, {});
    expect(
      await t.run((ctx) => ctx.db.query("paymentAnalyticsReceipts").collect()),
    ).toHaveLength(1);
  });

  it("chains across pages until every expired row is purged", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      for (let i = 0; i < 250; i++) {
        await ctx.db.insert("paymentAnalyticsReceipts", {
          eventId: `expired-${i}`,
        });
      }
    });
    vi.advanceTimersByTime(30 * 24 * 60 * 60 * 1000);
    await t.run((ctx) =>
      ctx.db.insert("paymentAnalyticsReceipts", { eventId: "live" }),
    );
    vi.advanceTimersByTime(RECEIPT_RETENTION_MS - 60_000);
    await t.mutation(internal.paymentTelemetry.purgeExpiredReceipts, {});
    await t.mutation(internal.paymentTelemetry.purgeExpiredReceipts, {});
    await t.mutation(internal.paymentTelemetry.purgeExpiredReceipts, {});
    const remaining = await t.run((ctx) =>
      ctx.db.query("paymentAnalyticsReceipts").collect(),
    );
    expect(remaining.map((row) => row.eventId)).toEqual(["live"]);
  });
});

describe("payment owner", () => {
  async function webhook() {
    vi.stubEnv("REVENUECAT_WEBHOOK_SECRET", "test-secret");
    const t = newConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const post = async (fields: Record<string, unknown>) => {
      const response = await t.fetch("/webhooks/revenuecat", {
        method: "POST",
        body: JSON.stringify({
          event: {
            ...event,
            environment: "SANDBOX",
            event_timestamp_ms: event.purchased_at_ms,
            expiration_at_ms: event.purchased_at_ms + 86400000,
            ...fields,
          },
        }),
        headers: { authorization: "Bearer test-secret" },
      });
      expect(response.status).toBe(200);
    };
    const captured = async () => {
      const jobs = await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      );
      return jobs
        .filter((job) => job.name.includes("capturePayment"))
        .map((job) => job.args[0].payment);
    };
    const receipts = () =>
      t.run((ctx) => ctx.db.query("paymentAnalyticsReceipts").collect());
    return { userId, post, captured, receipts };
  }

  it("attributes a signed-in purchase to the account", async () => {
    const w = await webhook();
    await w.post({
      id: "signed-in",
      app_user_id: w.userId,
      period_type: "TRIAL",
      price: 0,
    });
    expect(await w.captured()).toMatchObject([
      { eventId: "signed-in", userId: w.userId, event: "trial_started" },
    ]);
    expect(await w.receipts()).toHaveLength(1);
  });

  it("attributes a purchase made before sign-in to the account it attaches to", async () => {
    const w = await webhook();
    const anonymous = "$RCAnonymousID:0f1e2d3c";
    const conversion = {
      id: "conversion",
      type: "RENEWAL",
      is_trial_conversion: true,
      app_user_id: anonymous,
      aliases: [anonymous, w.userId],
      event_timestamp_ms: event.purchased_at_ms + 86400000,
      purchased_at_ms: event.purchased_at_ms + 86400000,
    };

    await w.post({
      id: "anonymous-trial",
      app_user_id: anonymous,
      aliases: [anonymous],
      period_type: "TRIAL",
      price: 0,
    });
    expect(await w.captured()).toEqual([]);
    expect(await w.receipts()).toEqual([]);

    await w.post(conversion);
    await w.post(conversion);
    expect(await w.captured()).toMatchObject([
      {
        eventId: "conversion",
        userId: w.userId,
        event: "payment_succeeded",
        payment_kind: "trial_conversion",
      },
    ]);
    expect(await w.receipts()).toHaveLength(1);
  });
});
