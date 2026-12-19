// @vitest-environment edge-runtime
import * as fc from "fast-check";
import type { FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  failureReasonValidator,
  enrichmentValidator,
} from "./model/itemFields";
import { paymentTelemetryValidator } from "./model/paymentTelemetry";
import { saveSourceValidator } from "./model/saveSource";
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
type ClientIds = { sessionId?: string; operationId?: string };
type Capture = {
  name: string;
  action: FunctionReference<"action", "internal">;
  args: (
    t: Backend,
    userId: Id<"users">,
    client?: ClientIds,
  ) => Promise<CaptureArgs>;
};

const MARKER = "cons17-private";

async function seedItem(t: Backend, userId: Id<"users">) {
  return await t.run((ctx) =>
    ctx.db.insert("items", {
      userId,
      type: "note",
      status: "ready",
      title: `${MARKER} title`,
      description: `${MARKER} description`,
      url: `https://example.com/${MARKER}`,
      note: `${MARKER} note`,
      content: `${MARKER} content`,
      author: `${MARKER} author`,
      siteName: `${MARKER} site`,
      cities: [`${MARKER} city`],
      places: [`${MARKER} place`],
      tags: [`${MARKER} tag`],
      searchText: `${MARKER} search`,
    }),
  );
}

async function seedUser(t: Backend) {
  return await t.run((ctx) =>
    ctx.db.insert("users", {
      name: `${MARKER} name`,
      email: `${MARKER}@example.com`,
      emailKey: `${MARKER}@example.com`,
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
        revenue_usd: 4.99,
        country_code: "US",
        cancel_reason: "UNSUBSCRIBE",
        cancel_category: "voluntary",
      },
    }),
  },
  {
    name: "analytics.captureSave",
    action: internal.analytics.captureSave,
    args: async (t, userId, client) => ({
      itemId: await seedItem(t, userId),
      userId,
      itemType: "note",
      savedAt: 1000,
      saveSource: "share_extension",
      photoCount: 1,
      storedBytes: 2048,
      ...client,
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
      outcome: "failed",
      failureReason: "not_found",
      enrichment: "partial",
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

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const CLIENT_ID = new RegExp(
  `^(?:[a-z]{1,16}:){0,2}(?:${UUID}|[0-9a-f]{64})(?::\\d{1,4})?$`,
  "i",
);

function literals(validator: {
  members: readonly { value: unknown }[];
}): string[] {
  return validator.members.map((member) => String(member.value));
}

type Leaf =
  | "number"
  | "boolean"
  | "timestamp"
  | "row"
  | "client"
  | "server"
  | readonly string[];

const LEAVES: Record<string, Leaf> = {
  api_key: "server",
  event: [
    "trial_started",
    "item_saved",
    "passport_link_opened",
    "item_processed",
    "notification_sent",
    "account_created",
    "creator_pro_granted",
  ],
  uuid: "server",
  timestamp: "timestamp",
  "properties.distinct_id": "row",
  "properties.environment": ["development", "production", "sandbox"],
  "properties.store_environment": ["production", "sandbox"],
  "properties.$process_person_profile": "boolean",
  "properties.$geoip_disable": "boolean",
  "properties.$set.creator": "boolean",
  "properties.analytics_version": "number",
  "properties.revenuecat_event_id": "server",
  "properties.product_id": "server",
  "properties.payment_kind": "server",
  "properties.country_code": "server",
  "properties.cancel_reason": "server",
  "properties.revenue_usd": "number",
  "properties.cancel_category": literals(
    paymentTelemetryValidator.fields.cancel_category,
  ),
  "properties.item_id": "row",
  "properties.item_type": ["image", "link", "note"],
  "properties.saved_at": "number",
  "properties.save_session_id": "client",
  "properties.save_source": literals(saveSourceValidator),
  "properties.photo_count": "number",
  "properties.stored_bytes": "number",
  "properties.operation_id": "client",
  "properties.outcome": ["ready", "failed"],
  "properties.failure_reason": literals(failureReasonValidator),
  "properties.enrichment": literals(enrichmentValidator),
  "properties.processing_ms": "number",
  "properties.notification_id": "server",
  "properties.notification_kind": "server",
  "properties.item_count": "number",
  "properties.delivered": "boolean",
  "properties.account_created_at": "number",
  "properties.days": "number",
};

function leaves(value: unknown, path = ""): [string, unknown][] {
  if (value === null || typeof value !== "object") return [[path, value]];
  return Object.entries(value).flatMap(([key, child]) =>
    leaves(child, path ? `${path}.${key}` : key),
  );
}

function unexpectedLeaves(body: unknown, rows: string[]): string[] {
  return leaves(body).flatMap(([path, value]) => {
    const leaf = LEAVES[path];
    const ok =
      leaf === undefined
        ? false
        : Array.isArray(leaf)
          ? leaf.includes(value as string)
          : leaf === "number"
            ? typeof value === "number"
            : leaf === "boolean"
              ? typeof value === "boolean"
              : leaf === "timestamp"
                ? typeof value === "string" && !isNaN(Date.parse(value))
                : leaf === "row"
                  ? rows.includes(value as string)
                  : leaf === "client"
                    ? typeof value === "string" && CLIENT_ID.test(value)
                    : typeof value === "string";
    return ok ? [] : [`${path}=${JSON.stringify(value)}`];
  });
}

const starterId = fc
  .stringMatching(/^[0-9a-f]{64}$/)
  .map((hash) => `link:starter:${hash}`);

const uuidId = fc
  .tuple(
    fc.constantFrom("", "image:", "share:", "link:", "place:", "siri:"),
    fc.uuid(),
    fc.boolean(),
    fc.option(fc.nat({ max: 99 }), { nil: undefined }),
  )
  .map(
    ([prefix, id, upper, index]) =>
      prefix +
      (upper ? id.toUpperCase() : id) +
      (index === undefined ? "" : `:${index}`),
  );

const wellFormedId = fc.oneof(uuidId, starterId);

const freeText = fc.oneof(
  fc.string().map((text) => `${MARKER} ${text}`),
  fc.uuid().map((id) => `${id} ${MARKER}`),
  fc.uuid().map((id) => `${MARKER}:${id}`),
);

const clientId = fc.option(fc.oneof(wellFormedId, freeText), {
  nil: undefined,
});

describe("PostHog capture payloads", () => {
  it.each(CAPTURES)(
    "$name sends only ids, enums, numbers, booleans and timestamps",
    async (capture) => {
      await fc.assert(
        fc.asyncProperty(
          clientId,
          clientId,
          fc.integer({ min: 0, max: 1 }),
          async (sessionId, operationId, failures) => {
            const sent = stubPostHog(failures, 503) as unknown as {
              properties: Record<string, unknown>;
            }[];
            const t = newConvexTest();
            const userId = await seedUser(t);
            const args = await capture.args(t, userId, {
              sessionId,
              operationId,
            });
            await runUntilNoRetry(t, capture, args, async () => {});
            expect(sent).toHaveLength(failures + 1);
            const rows = [userId, args.itemId].filter(
              (id): id is string => typeof id === "string",
            );
            for (const body of sent) {
              expect(JSON.stringify(body)).not.toContain(MARKER);
              expect(unexpectedLeaves(body, rows)).toEqual([]);
              if (capture.name !== "analytics.captureSave") continue;
              for (const [key, given] of [
                ["save_session_id", sessionId],
                ["operation_id", operationId],
              ] as const) {
                expect(body.properties[key]).toBe(
                  given !== undefined && CLIENT_ID.test(given)
                    ? given
                    : undefined,
                );
              }
            }
          },
        ),
        { numRuns: RUNS },
      );
    },
  );
});
