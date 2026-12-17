import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  isEntitled,
  isEntitledStatus,
  type SubscriptionStatus,
} from "./entitlement";
import { parseRevenueCatSnapshot } from "./revenuecat";

const status = fc.constantFrom<SubscriptionStatus | "none">(
  "trialing",
  "pro",
  "lapsed",
  "lifetime",
  "none",
);
const time = fc.integer({ min: 0, max: 4_102_444_800_000 });
const expiresAt = fc.option(time, { nil: undefined });

describe("isEntitled", () => {
  it("never gives access to a lapsed or missing subscription, and never takes it from a lifetime one", () => {
    fc.assert(
      fc.property(expiresAt, time, (expires, now) => {
        expect(isEntitled("lapsed", expires, now)).toBe(false);
        expect(isEntitled("none", expires, now)).toBe(false);
        expect(isEntitled("lifetime", expires, now)).toBe(true);
      }),
    );
  });

  it("gives a trial or subscription access until it expires and never after", () => {
    fc.assert(
      fc.property(
        fc.constantFrom<SubscriptionStatus>("trialing", "pro"),
        expiresAt,
        time,
        (paid, expires, now) => {
          expect(isEntitled(paid, expires, now)).toBe(
            expires !== undefined && now < expires,
          );
        },
      ),
    );
  });

  it("never gives access back as time passes", () => {
    fc.assert(
      fc.property(status, expiresAt, time, time, (s, expires, a, b) => {
        const [earlier, later] = a <= b ? [a, b] : [b, a];
        if (!isEntitled(s, expires, earlier)) {
          expect(isEntitled(s, expires, later)).toBe(false);
        }
      }),
    );
  });

  it("is never more generous than the clock-free status check", () => {
    fc.assert(
      fc.property(status, expiresAt, time, (s, expires, now) => {
        if (isEntitled(s, expires, now)) {
          expect(isEntitledStatus(s)).toBe(true);
        }
      }),
    );
  });
});

const NAMES = ["Shelvr Pro", "Gold", "Silver", "Bronze"];

function customer(
  now: number,
  entitlements: Record<string, Record<string, unknown>>,
  trial = false,
) {
  return {
    request_date_ms: now,
    subscriber: {
      entitlements,
      subscriptions: {
        annual: { period_type: trial ? "trial" : "normal" },
      },
    },
  };
}

describe("parseRevenueCatSnapshot", () => {
  it("grants access only for the configured entitlement", () => {
    let granted = 0;
    fc.assert(
      fc.property(
        fc.subarray(NAMES),
        fc.constantFrom(...NAMES),
        time,
        fc.integer({ min: 1, max: 1_000_000 }),
        (present, configured, now, ahead) => {
          const body = customer(
            now,
            Object.fromEntries(
              present.map((name) => [
                name,
                {
                  product_identifier: "annual",
                  expires_date: new Date(now + ahead).toISOString(),
                },
              ]),
            ),
          );
          const snapshot = parseRevenueCatSnapshot(body, configured);
          if (present.includes(configured)) {
            granted++;
            expect(snapshot.status).toBe("pro");
            expect(snapshot.expiresAt).toBe(now + ahead);
          } else {
            expect(snapshot).toEqual({ status: "lapsed", expiresAt: 0 });
          }
        },
      ),
    );
    expect(granted).toBeGreaterThan(0);
  });

  it("throws on a response or entitlement it cannot read instead of guessing", () => {
    const badEntitlement = fc.constantFrom(
      {},
      { product_identifier: "" },
      { product_identifier: "annual" },
      { product_identifier: "annual", expires_date: "not a date" },
      { product_identifier: "annual", expires_date: 12 },
      {
        product_identifier: "annual",
        expires_date: "2030-01-01T00:00:00Z",
        grace_period_expires_date: "nope",
      },
    );
    fc.assert(
      fc.property(badEntitlement, time, (entitlement, now) => {
        expect(() =>
          parseRevenueCatSnapshot(customer(now, { "Shelvr Pro": entitlement })),
        ).toThrow();
      }),
    );
    const brokenBody = fc.constantFrom(
      null,
      "text",
      [],
      {},
      { request_date_ms: 1 },
      { request_date_ms: 1, subscriber: {} },
      { request_date_ms: 1, subscriber: { entitlements: {} } },
      { request_date_ms: 1, subscriber: { subscriptions: {} } },
      {
        request_date_ms: "1",
        subscriber: { entitlements: {}, subscriptions: {} },
      },
    );
    fc.assert(
      fc.property(brokenBody, (body) => {
        expect(() => parseRevenueCatSnapshot(body)).toThrow();
      }),
    );
  });

  it("keeps Pro through the billing grace window and ends it with the later of expiry and grace", () => {
    let insideGrace = 0;
    fc.assert(
      fc.property(
        time,
        fc.integer({ min: -1_000_000, max: 1_000_000 }),
        fc.option(fc.integer({ min: -1_000_000, max: 1_000_000 }), {
          nil: undefined,
        }),
        fc.boolean(),
        (now, expiryOffset, graceOffset, trial) => {
          const expires = now + expiryOffset;
          const grace =
            graceOffset === undefined ? undefined : now + graceOffset;
          const snapshot = parseRevenueCatSnapshot(
            customer(
              now,
              {
                "Shelvr Pro": {
                  product_identifier: "annual",
                  expires_date: new Date(expires).toISOString(),
                  ...(grace === undefined
                    ? {}
                    : {
                        grace_period_expires_date: new Date(
                          grace,
                        ).toISOString(),
                      }),
                },
              },
              trial,
            ),
          );
          const lastDay = Math.max(expires, grace ?? expires);
          if (expires <= now && grace !== undefined && grace > now)
            insideGrace++;
          expect(snapshot.expiresAt).toBe(lastDay);
          expect(snapshot.status).toBe(
            lastDay <= now ? "lapsed" : trial ? "trialing" : "pro",
          );
        },
      ),
    );
    expect(insideGrace).toBeGreaterThan(0);
  });
});
