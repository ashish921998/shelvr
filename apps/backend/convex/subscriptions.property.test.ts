// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { parsePaymentTelemetry } from "./model/paymentTelemetry";
import {
  newConvexTest,
  revenuecatSnapshot,
  seedNotes,
  signedInUser,
} from "./test.setup";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 12, 12);
const RUNS = 30;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("REVENUECAT_WEBHOOK_SECRET", "test-secret");
  vi.stubEnv("REVENUECAT_API_KEY", "appl_test");
  vi.stubEnv("REVENUECAT_ENTITLEMENT_ID", "Shelvr Pro");
  vi.stubEnv("AUTH_ENABLE_ANONYMOUS", "false");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

type Backend = ReturnType<typeof newConvexTest>;

async function newUser(t: Backend): Promise<Id<"users">> {
  return await t.run((ctx) => ctx.db.insert("users", {}));
}

async function rowFor(t: Backend, userId: string) {
  return await t.run(async (ctx) => {
    const row = await ctx.db
      .query("subscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    return row === null
      ? null
      : {
          status: row.status,
          expiresAt: row.expiresAt,
          productId: row.productId,
          eventTimestampMs: row.eventTimestampMs,
        };
  });
}

function webhook(t: Backend, event: Record<string, unknown>) {
  return t.fetch("/webhooks/revenuecat", {
    method: "POST",
    headers: { Authorization: "Bearer test-secret" },
    body: JSON.stringify({ event }),
  });
}

function stubFetchBy(
  respond: (url: string) => Response | Promise<Response>,
): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (url: string) => respond(String(url)));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const paid = fc.constantFrom("pro" as const, "trialing" as const);

describe("subscription rows follow event time", () => {
  it("keeps the event with the latest timestamp whatever order events arrive in", async () => {
    let reordered = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(
          fc.record({
            ts: fc.integer({ min: 1, max: 1000 }),
            status: paid,
            days: fc.integer({ min: 1, max: 400 }),
            authoritative: fc.boolean(),
          }),
          { selector: (e) => e.ts, minLength: 2, maxLength: 6 },
        ),
        async (delivery) => {
          const t = newConvexTest();
          const userId = await newUser(t);
          for (const e of delivery) {
            await t.mutation(internal.subscriptions.upsertSubscription, {
              userId,
              status: e.status,
              expiresAt: NOW + e.days * DAY_MS,
              productId: `product-${e.ts}`,
              eventTimestampMs: e.ts,
              authoritative: e.authoritative,
            });
          }
          const sorted = [...delivery].sort((a, b) => a.ts - b.ts);
          if (delivery.some((e, i) => e !== sorted[i])) reordered++;
          const latest = sorted[sorted.length - 1];
          expect(await rowFor(t, userId)).toEqual({
            status: latest.status,
            expiresAt: NOW + latest.days * DAY_MS,
            productId: `product-${latest.ts}`,
            eventTimestampMs: latest.ts,
          });
        },
      ),
      { numRuns: RUNS },
    );
    expect(reordered).toBeGreaterThan(0);
  });
});

describe("a transfer applies to every account or none", () => {
  const account = fc.record({
    existing: fc.constantFrom("none", "pro", "lifetime"),
    snapshot: fc.constantFrom("none", "pro", "trial"),
    days: fc.integer({ min: 1, max: 400 }),
  });

  it("either writes every snapshot or leaves every row as it was", async () => {
    let failedAfterSuccess = 0;
    let completed = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(account, { minLength: 2, maxLength: 4 }),
        fc.option(fc.nat(3), { nil: undefined }),
        async (accounts, failure) => {
          const t = newConvexTest();
          const ids: Id<"users">[] = [];
          for (const a of accounts) {
            const userId = await newUser(t);
            ids.push(userId);
            if (a.existing !== "none") {
              await t.run((ctx) =>
                ctx.db.insert("subscriptions", {
                  userId,
                  status: a.existing === "pro" ? "pro" : "lifetime",
                  expiresAt: a.existing === "pro" ? NOW + 5 * DAY_MS : 0,
                  updatedAt: 1,
                  eventTimestampMs: 1,
                }),
              );
            }
          }
          const failing =
            failure === undefined ? undefined : failure % ids.length;
          const snapshotFor = (index: number) => {
            const a = accounts[index];
            return a.snapshot === "none"
              ? revenuecatSnapshot()
              : revenuecatSnapshot({
                  productId: `product-${index}`,
                  expiresAt: NOW + a.days * DAY_MS,
                  periodType: a.snapshot === "trial" ? "trial" : "normal",
                });
          };
          stubFetchBy((url) => {
            const index = ids.findIndex((id) => url.endsWith(`/${id}`));
            return index === failing
              ? new Response(null, { status: 503 })
              : Response.json(snapshotFor(index));
          });
          const before = await Promise.all(ids.map((id) => rowFor(t, id)));
          const split = Math.floor(ids.length / 2);
          const response = await webhook(t, {
            type: "TRANSFER",
            transferred_from: ids.slice(0, split),
            transferred_to: ids.slice(split),
            event_timestamp_ms: 100,
          });
          const after = await Promise.all(ids.map((id) => rowFor(t, id)));
          if (failing !== undefined) {
            expect(response.status).toBe(503);
            expect(after).toEqual(before);
            if (failing > 0) failedAfterSuccess++;
            return;
          }
          completed++;
          expect(response.status).toBe(200);
          after.forEach((row, index) => {
            const a = accounts[index];
            expect(row).toMatchObject(
              a.snapshot === "none"
                ? { status: "lapsed", expiresAt: 0 }
                : {
                    status: a.snapshot === "trial" ? "trialing" : "pro",
                    expiresAt: NOW + a.days * DAY_MS,
                  },
            );
          });
        },
      ),
      {
        numRuns: RUNS,
        examples: [
          [
            [
              { existing: "pro", snapshot: "pro", days: 30 },
              { existing: "none", snapshot: "trial", days: 7 },
            ],
            undefined,
          ],
          [
            [
              { existing: "pro", snapshot: "pro", days: 30 },
              { existing: "none", snapshot: "trial", days: 7 },
            ],
            1,
          ],
        ],
      },
    );
    expect(failedAfterSuccess).toBeGreaterThan(0);
    expect(completed).toBeGreaterThan(0);
  });
});

describe("webhook events and RevenueCat's own record", () => {
  const event = fc.record({
    ts: fc.integer({ min: 1, max: 1000 }),
    refund: fc.boolean(),
    days: fc.integer({ min: 1, max: 400 }),
  });

  it("settles on the latest event whatever order they arrive in, an early refund included", async () => {
    let refundFirstThenOlder = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(event, {
          selector: (e) => e.ts,
          minLength: 2,
          maxLength: 5,
        }),
        fc.boolean(),
        fc.integer({ min: 1, max: 400 }),
        async (delivery, entitledAfterRefund, refundDays) => {
          const t = newConvexTest();
          const userId = await newUser(t);
          stubFetchBy(() =>
            Response.json(
              entitledAfterRefund
                ? revenuecatSnapshot({
                    productId: "annual",
                    expiresAt: NOW + refundDays * DAY_MS,
                  })
                : revenuecatSnapshot(),
            ),
          );
          for (const e of delivery) {
            const response = await webhook(
              t,
              e.refund
                ? {
                    app_user_id: userId,
                    type: "CANCELLATION",
                    cancel_reason: "CUSTOMER_SUPPORT",
                    product_id: "monthly",
                    expiration_at_ms: NOW - 1,
                    event_timestamp_ms: e.ts,
                  }
                : {
                    app_user_id: userId,
                    type: "RENEWAL",
                    product_id: "monthly",
                    period_type: "NORMAL",
                    expiration_at_ms: NOW + e.days * DAY_MS,
                    event_timestamp_ms: e.ts,
                  },
            );
            expect(response.status).toBe(200);
          }
          const latest = delivery.reduce((a, b) => (b.ts > a.ts ? b : a));
          const first = delivery[0];
          if (
            first.refund &&
            !entitledAfterRefund &&
            delivery.some((e) => e.ts < first.ts && !e.refund)
          )
            refundFirstThenOlder++;
          const expected = latest.refund
            ? entitledAfterRefund
              ? { status: "pro", expiresAt: NOW + refundDays * DAY_MS }
              : { status: "lapsed", expiresAt: 0 }
            : { status: "pro", expiresAt: NOW + latest.days * DAY_MS };
          expect(await rowFor(t, userId)).toMatchObject({
            ...expected,
            eventTimestampMs: latest.ts,
          });
        },
      ),
      { numRuns: 60 },
    );
    expect(refundFirstThenOlder).toBeGreaterThan(0);
  });

  const accessChanging = fc.constantFrom(
    { type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT" },
    { type: "CANCELLATION", cancel_reason: "BILLING_ERROR" },
    { type: "EXPIRATION", expiration_reason: "CUSTOMER_SUPPORT" },
    { type: "BILLING_ISSUE" },
    { type: "REFUND_REVERSED" },
  );
  const failure = fc.constantFrom(
    "http_500",
    "http_404",
    "network",
    "malformed",
    "no_product",
    "missing_key",
  );

  it("writes nothing and answers 503 when the RevenueCat lookup fails or is unconfigured", async () => {
    const reachedFetch = new Set<string>();
    await fc.assert(
      fc.asyncProperty(
        accessChanging,
        failure,
        fc.boolean(),
        async (kind, mode, seeded) => {
          const t = newConvexTest();
          const userId = await newUser(t);
          if (seeded) {
            await t.run((ctx) =>
              ctx.db.insert("subscriptions", {
                userId,
                status: "pro",
                productId: "monthly",
                expiresAt: NOW + 30 * DAY_MS,
                updatedAt: 1,
                eventTimestampMs: 1,
              }),
            );
          }
          vi.stubEnv(
            "REVENUECAT_API_KEY",
            mode === "missing_key" ? "" : "appl_test",
          );
          stubFetchBy(() => {
            reachedFetch.add(mode);
            switch (mode) {
              case "http_500":
                return new Response(null, { status: 500 });
              case "http_404":
                return new Response(null, { status: 404 });
              case "network":
                throw new TypeError("network down");
              case "malformed":
                return Response.json({ subscriber: null });
              default:
                return Response.json({
                  request_date_ms: NOW,
                  subscriber: {
                    entitlements: { "Shelvr Pro": {} },
                    subscriptions: {},
                  },
                });
            }
          });
          vi.spyOn(console, "error").mockImplementation(() => {});
          const jobsBefore = await t.run((ctx) =>
            ctx.db.system.query("_scheduled_functions").collect(),
          );
          const before = await rowFor(t, userId);
          const response = await webhook(t, {
            ...kind,
            id: "event-1",
            app_user_id: userId,
            product_id: "monthly",
            period_type: "NORMAL",
            environment: "SANDBOX",
            expiration_at_ms: NOW - 1,
            event_timestamp_ms: 2,
          });
          expect(response.status).toBe(503);
          expect(await rowFor(t, userId)).toEqual(before);
          expect(
            await t.run((ctx) =>
              ctx.db.query("paymentAnalyticsReceipts").collect(),
            ),
          ).toHaveLength(0);
          expect(
            await t.run((ctx) =>
              ctx.db.system.query("_scheduled_functions").collect(),
            ),
          ).toHaveLength(jobsBefore.length);
        },
      ),
      { numRuns: 60 },
    );
    expect([...reachedFetch].sort()).toEqual(
      ["http_404", "http_500", "malformed", "network", "no_product"].sort(),
    );
  });

  it("grants Pro only for the configured entitlement, falling back to the default when the setting is blank", async () => {
    const names = ["Shelvr Pro", "Gold", "Silver"] as const;
    let blankGranted = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("", "", "Shelvr Pro", "Gold"),
        fc.subarray([...names]),
        fc.integer({ min: 1, max: 400 }),
        async (configured, present, days) => {
          vi.stubEnv("REVENUECAT_ENTITLEMENT_ID", configured);
          const t = newConvexTest();
          const userId = await newUser(t);
          const expiresAt = NOW + days * DAY_MS;
          stubFetchBy(() =>
            Response.json({
              request_date_ms: NOW,
              subscriber: {
                entitlements: Object.fromEntries(
                  present.map((name) => [
                    name,
                    {
                      product_identifier: "annual",
                      expires_date: new Date(expiresAt).toISOString(),
                    },
                  ]),
                ),
                subscriptions: { annual: { period_type: "normal" } },
              },
            }),
          );
          const response = await webhook(t, {
            app_user_id: userId,
            type: "EXPIRATION",
            expiration_reason: "CUSTOMER_SUPPORT",
            product_id: "annual",
            expiration_at_ms: NOW - 1,
            event_timestamp_ms: 5,
          });
          expect(response.status).toBe(200);
          const wanted = configured === "" ? "Shelvr Pro" : configured;
          const granted = present.includes(wanted as (typeof names)[number]);
          if (configured === "" && granted) blankGranted++;
          expect(await rowFor(t, userId)).toMatchObject(
            granted
              ? { status: "pro", expiresAt }
              : { status: "lapsed", expiresAt: 0 },
          );
        },
      ),
      { numRuns: RUNS },
    );
    expect(blankGranted).toBeGreaterThan(0);
  });
});

describe("Pro-only reads", () => {
  const rowKind = fc.constantFrom(
    "none",
    "pro",
    "trialing",
    "lapsed",
    "lifetime",
  );

  it("return saves only while the subscription is live, whatever clock the client sends", async () => {
    let expiredButClientBehind = 0;
    let served = 0;
    await fc.assert(
      fc.asyncProperty(
        rowKind,
        fc.integer({ min: -3, max: 3 }),
        fc.option(fc.integer({ min: -5, max: 5 }), { nil: undefined }),
        async (kind, expiryDays, clientDays) => {
          const t = newConvexTest();
          const { userId, t: user } = await signedInUser(t);
          await seedNotes(t, userId, 1);
          const expiresAt = NOW + expiryDays * DAY_MS;
          if (kind !== "none") {
            await t.run((ctx) =>
              ctx.db.insert("subscriptions", {
                userId,
                status: kind,
                expiresAt,
                updatedAt: NOW,
              }),
            );
          }
          const clientNow =
            clientDays === undefined ? undefined : NOW + clientDays * DAY_MS;
          const result = await user.query(api.items.listRecentItems, {
            limit: 5,
            ...(clientNow === undefined ? {} : { now: clientNow }),
          });
          const live =
            kind === "lifetime" ||
            ((kind === "pro" || kind === "trialing") &&
              expiresAt > NOW &&
              (clientNow === undefined || expiresAt > clientNow));
          if (
            (kind === "pro" || kind === "trialing") &&
            expiresAt <= NOW &&
            clientNow !== undefined &&
            clientNow < expiresAt
          )
            expiredButClientBehind++;
          if (live) served++;
          expect(result.length > 0).toBe(live);
        },
      ),
      { numRuns: 160 },
    );
    expect(expiredButClientBehind).toBeGreaterThan(0);
    expect(served).toBeGreaterThan(0);
  });
});

describe("steering claims", () => {
  it("are granted only for a ready save its owner saved into their own space with live Pro", async () => {
    let granted = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          itemStatus: fc.constantFrom("ready", "ready", "processing", "failed"),
          spaceOwner: fc.constantFrom("owner", "owner", "stranger"),
          membership: fc.constantFrom(
            "saved",
            "saved",
            "legacy",
            "suggested",
            "dismissed",
            "none",
          ),
          pro: fc.constantFrom("live", "live", "expired", "lapsed", "none"),
          budgetCharged: fc.option(fc.boolean(), { nil: undefined }),
        }),
        async (s) => {
          const t = newConvexTest();
          const owner = await newUser(t);
          const stranger = await newUser(t);
          if (s.pro !== "none") {
            await t.run((ctx) =>
              ctx.db.insert("subscriptions", {
                userId: owner,
                status: s.pro === "lapsed" ? "lapsed" : "pro",
                expiresAt: NOW + (s.pro === "live" ? 1 : -1) * DAY_MS,
                updatedAt: NOW,
              }),
            );
          }
          const { itemId, spaceId } = await t.run(async (ctx) => {
            const itemId = await ctx.db.insert("items", {
              userId: owner,
              type: "note",
              status: s.itemStatus,
              tags: [],
              searchText: "note",
              note: "note",
            });
            const spaceId = await ctx.db.insert("spaces", {
              userId: s.spaceOwner === "owner" ? owner : stranger,
              name: "Space",
            });
            if (s.membership !== "none") {
              await ctx.db.insert("spaceItems", {
                userId: owner,
                spaceId,
                itemId,
                ...(s.membership === "legacy" ? {} : { status: s.membership }),
              });
            }
            return { itemId, spaceId };
          });
          const claimed = await t.mutation(
            internal.spaces.claimSteeringInternal,
            {
              itemId,
              spaceId,
              ...(s.budgetCharged === undefined
                ? {}
                : { budgetCharged: s.budgetCharged }),
            },
          );
          const eligible =
            s.itemStatus === "ready" &&
            s.spaceOwner === "owner" &&
            (s.membership === "saved" || s.membership === "legacy") &&
            s.pro === "live";
          if (eligible) granted++;
          expect(claimed).toBe(eligible);
        },
      ),
      { numRuns: 120 },
    );
    expect(granted).toBeGreaterThan(0);
  });

  it("stop being granted once the steering budget is spent, unless the budget was already charged", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t, { pro: true });
    const { itemId, spaceId } = await t.run(async (ctx) => {
      const itemId = await ctx.db.insert("items", {
        userId,
        type: "note",
        status: "ready",
        tags: [],
        searchText: "note",
        note: "note",
      });
      const spaceId = await ctx.db.insert("spaces", { userId, name: "Space" });
      await ctx.db.insert("spaceItems", {
        userId,
        spaceId,
        itemId,
        status: "saved",
      });
      return { itemId, spaceId };
    });
    let denied = false;
    for (let i = 0; i < 60 && !denied; i++) {
      denied = !(await t.mutation(internal.spaces.claimSteeringInternal, {
        itemId,
        spaceId,
      }));
    }
    expect(denied).toBe(true);
    expect(
      await t.mutation(internal.spaces.claimSteeringInternal, {
        itemId,
        spaceId,
        budgetCharged: true,
      }),
    ).toBe(true);
  });
});

describe("payment analytics", () => {
  const purchase = (id: string, userId: string) => ({
    id,
    app_user_id: userId,
    product_id: "monthly",
    type: "INITIAL_PURCHASE",
    period_type: "NORMAL",
    environment: "SANDBOX",
    purchased_at_ms: NOW,
    event_timestamp_ms: NOW,
    expiration_at_ms: NOW + 30 * DAY_MS,
    price: 4.99,
  });

  it("records one event per RevenueCat event id however often the webhook is delivered", async () => {
    let redelivered = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 0, max: 3 }), {
          minLength: 1,
          maxLength: 9,
        }),
        async (deliveries) => {
          const t = newConvexTest();
          const userId = await newUser(t);
          for (const [index, id] of deliveries.entries()) {
            const response = await webhook(t, {
              ...purchase(`rc-event-${id}`, userId),
              event_timestamp_ms: NOW + index,
            });
            expect(response.status).toBe(200);
          }
          const distinct = new Set(deliveries);
          if (distinct.size < deliveries.length) redelivered++;
          const jobs = await t.run((ctx) =>
            ctx.db.system.query("_scheduled_functions").collect(),
          );
          const captured = jobs
            .filter((job) => job.name.includes("capturePayment"))
            .map((job) => job.args[0].payment.eventId)
            .sort();
          expect(captured).toEqual(
            [...distinct].map((id) => `rc-event-${id}`).sort(),
          );
        },
      ),
      { numRuns: RUNS },
    );
    expect(redelivered).toBeGreaterThan(0);
  });

  it("keeps one delivery id and timestamp across every retry of a payment", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    let retried = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 4 }),
        fc.constantFrom(429, 500, 503),
        async (failures, status) => {
          const bodies: { uuid: string; timestamp: string }[] = [];
          vi.stubGlobal(
            "fetch",
            vi.fn(async (_url: string, init: { body: string }) => {
              bodies.push(JSON.parse(init.body));
              return new Response(null, {
                status: bodies.length <= failures ? status : 200,
              });
            }),
          );
          const t = newConvexTest();
          const payment = parsePaymentTelemetry({
            event: {
              ...purchase("rc-event-retry", "user-1"),
              purchased_at_ms: NOW - DAY_MS,
            },
          });
          if (!payment) throw new Error("Invalid test payment");
          let args: Record<string, unknown> = { payment };
          for (let attempt = 0; attempt <= failures; attempt++) {
            await t.action(internal.analytics.capturePayment, args as never);
            if (attempt < failures) {
              const jobs = await t.run((ctx) =>
                ctx.db.system.query("_scheduled_functions").collect(),
              );
              expect(jobs).toHaveLength(attempt + 1);
              args = jobs[attempt].args[0];
              expect(args.attempt).toBe(attempt + 1);
            }
          }
          expect(bodies).toHaveLength(failures + 1);
          if (failures > 0) retried++;
          expect(new Set(bodies.map((b) => b.uuid)).size).toBe(1);
          for (const body of bodies) {
            expect(new Date(body.timestamp).getTime()).toBe(NOW - DAY_MS);
          }
        },
      ),
      { numRuns: RUNS },
    );
    expect(retried).toBeGreaterThan(0);
  });
});
