// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import { RECEIPT_RETENTION_MS } from "./paymentTelemetry";
import { newConvexTest } from "./test.setup";

const START = Date.UTC(2026, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("payment receipt retention", () => {
  it("leaves no receipt older than the retention window and deletes none newer, across the purge chain", async () => {
    let chained = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(0, 1, 99, 100, 101, 200, 201, 250),
        fc.integer({ min: 0, max: 5 }),
        async (expired, live) => {
          vi.setSystemTime(START);
          const t = newConvexTest();
          await t.run(async (ctx) => {
            for (let i = 0; i < expired; i++) {
              await ctx.db.insert("paymentAnalyticsReceipts", {
                eventId: `expired-${i}`,
              });
            }
          });
          vi.setSystemTime(START + 30 * DAY_MS);
          await t.run(async (ctx) => {
            for (let i = 0; i < live; i++) {
              await ctx.db.insert("paymentAnalyticsReceipts", {
                eventId: `live-${i}`,
              });
            }
          });
          vi.setSystemTime(START + RECEIPT_RETENTION_MS + DAY_MS);

          const seen = new Set<string>();
          let again = true;
          await t.mutation(internal.paymentTelemetry.purgeExpiredReceipts, {});
          while (again) {
            again = false;
            const jobs = await t.run((ctx) =>
              ctx.db.system.query("_scheduled_functions").collect(),
            );
            for (const job of jobs) {
              if (seen.has(job._id)) continue;
              seen.add(job._id);
              if (job.name.endsWith("purgeExpiredReceipts")) {
                chained++;
                again = true;
                await t.mutation(
                  internal.paymentTelemetry.purgeExpiredReceipts,
                  {},
                );
              }
            }
          }

          const remaining = await t.run((ctx) =>
            ctx.db.query("paymentAnalyticsReceipts").collect(),
          );
          expect(remaining.map((row) => row.eventId).sort()).toEqual(
            Array.from({ length: live }, (_, i) => `live-${i}`).sort(),
          );
        },
      ),
      { numRuns: 20 },
    );
    expect(chained).toBeGreaterThan(0);
  });
});
