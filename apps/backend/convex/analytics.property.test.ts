// @vitest-environment edge-runtime
import * as fc from "fast-check";
import type { FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { newConvexTest } from "./test.setup";

const RUNS = 25;
const MAX_FAILURES = 3;

const SENDERS = Object.entries(
  import.meta.glob<string>(
    [
      "./**/*.ts",
      "!./**/*.test.ts",
      "!./_generated/**",
      "!./model/posthogCapture.ts",
    ],
    { query: "?raw", import: "default", eager: true },
  ),
);

function callSites(name: string): string[] {
  return SENDERS.flatMap(([path, source]) =>
    Array<string>(source.split(`${name}(`).length - 1).fill(path),
  ).sort();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

type Backend = ReturnType<typeof newConvexTest>;
type CaptureArgs = Record<string, unknown>;
type Capture = {
  name: string;
  action: FunctionReference<"action", "internal">;
  args: (t: Backend, userId: Id<"users">) => Promise<CaptureArgs>;
};

async function seedItem(t: Backend, userId: Id<"users">) {
  return await t.run((ctx) =>
    ctx.db.insert("items", {
      userId,
      type: "note",
      status: "ready",
      tags: [],
      searchText: "",
    }),
  );
}

const CAPTURES: Capture[] = [
  {
    name: "analytics.capturePayment",
    action: internal.analytics.capturePayment,
    args: async (_t, userId) => ({
      payment: {
        eventId: "rc-event-1",
        userId,
        event: "trial_started",
        timestamp: 1000,
        environment: "production",
        product_id: "monthly",
        payment_kind: "trial",
      },
    }),
  },
  {
    name: "analytics.captureSave",
    action: internal.analytics.captureSave,
    args: async (t, userId) => ({
      itemId: await seedItem(t, userId),
      userId,
      itemType: "note",
      savedAt: 1000,
    }),
  },
  {
    name: "analytics.capturePassportLinkOpen",
    action: internal.analytics.capturePassportLinkOpen,
    args: async (_t, userId) => ({ ownerId: userId, openedAt: 1000 }),
  },
  {
    name: "analytics.captureItemProcessed",
    action: internal.analytics.captureItemProcessed,
    args: async (t, userId) => ({
      itemId: await seedItem(t, userId),
      userId,
      itemType: "note",
      outcome: "ready",
      processingMs: 10,
      finishedAt: 1000,
    }),
  },
  {
    name: "analytics.captureNotification",
    action: internal.analytics.captureNotification,
    args: async (_t, userId) => ({
      userId,
      notificationId: "notification-1",
      kind: "weekly_digest",
      itemCount: 2,
      delivered: true,
      sentAt: 1000,
    }),
  },
  {
    name: "accountTelemetry.capture",
    action: internal.accountTelemetry.capture,
    args: async (_t, userId) => ({ userId, createdAt: 1000 }),
  },
  {
    name: "creatorAccess.tagCreator",
    action: internal.creatorAccess.tagCreator,
    args: async (_t, userId) => ({ userId, days: 90, deliveryId: "tag-1" }),
  },
];

async function endAccount(
  t: Backend,
  userId: Id<"users">,
  ending: "deleting" | "gone",
) {
  await t.run((ctx) =>
    ending === "gone"
      ? ctx.db.delete(userId)
      : ctx.db.patch(userId, { deleting: true }),
  );
}

type Sent = { properties: { distinct_id: string } };

function stubPostHog(failures: number, failure: number | "network") {
  const sent: Sent[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      if (sent.length > failures) return new Response("{}", { status: 200 });
      if (failure === "network") throw new Error("offline");
      return new Response(null, { status: failure });
    }),
  );
  return sent;
}

async function scheduledJobs(t: Backend) {
  return await t.run((ctx) =>
    ctx.db.system.query("_scheduled_functions").collect(),
  );
}

async function runUntilNoRetry(
  t: Backend,
  capture: Capture,
  first: CaptureArgs,
  beforeAttempt: (attempt: number) => Promise<void>,
) {
  let args: CaptureArgs | null = first;
  let attempts = 0;
  while (args !== null) {
    await beforeAttempt(attempts);
    const queued = (await scheduledJobs(t)).length;
    await t.action(capture.action, args as never);
    attempts += 1;
    const jobs = await scheduledJobs(t);
    args =
      jobs.length > queued ? (jobs[jobs.length - 1].args[0] ?? null) : null;
  }
  return attempts;
}

describe("PostHog capture and the account's owner", () => {
  it("covers every sender: only ai.ts sends without an owner check", () => {
    expect(callSites("deliverServiceEvent")).toEqual(["./ai.ts"]);
    expect(callSites("deliverAccountEvent")).toHaveLength(CAPTURES.length);
  });

  it.each(CAPTURES)(
    "$name sends nothing and retries nothing once its owner is deleting or gone",
    async (capture) => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom("deleting" as const, "gone" as const),
          fc.constantFrom(429, 500, 503, "network" as const),
          fc.integer({ min: 0, max: MAX_FAILURES }),
          fc.integer({ min: 0, max: MAX_FAILURES }),
          async (ending, failure, failures, leavesBefore) => {
            fc.pre(leavesBefore <= failures);
            const sent = stubPostHog(failures, failure);
            const t = newConvexTest();
            const userId = await t.run((ctx) => ctx.db.insert("users", {}));
            const attempts = await runUntilNoRetry(
              t,
              capture,
              await capture.args(t, userId),
              async (attempt) => {
                if (attempt === leavesBefore)
                  await endAccount(t, userId, ending);
              },
            );
            expect(sent).toHaveLength(leavesBefore);
            expect(attempts).toBe(leavesBefore + 1);
          },
        ),
        { numRuns: RUNS },
      );
    },
  );

  it.each(CAPTURES)(
    "$name keeps retrying until PostHog accepts the event while its owner stays live",
    async (capture) => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(429, 500, 503, "network" as const),
          fc.integer({ min: 0, max: MAX_FAILURES }),
          async (failure, failures) => {
            const sent = stubPostHog(failures, failure);
            const t = newConvexTest();
            const userId = await t.run((ctx) => ctx.db.insert("users", {}));
            const attempts = await runUntilNoRetry(
              t,
              capture,
              await capture.args(t, userId),
              async () => {},
            );
            expect(attempts).toBe(failures + 1);
            expect(sent.map((body) => body.properties.distinct_id)).toEqual(
              Array.from({ length: failures + 1 }, () => userId),
            );
          },
        ),
        { numRuns: RUNS },
      );
    },
  );
});
