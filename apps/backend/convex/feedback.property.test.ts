// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { MAX_DELIVERY_ATTEMPTS } from "./feedback";
import { newConvexTest } from "./test.setup";

const START = Date.UTC(2026, 9, 12, 12);
const LEASE_MS = 90_000;
const RUNS = 30;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  for (const channel of ["log", "warn", "error"] as const) {
    vi.spyOn(console, channel).mockImplementation(() => undefined);
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Config = "full" | "apiOnly" | "none";
type Mode = "ok" | "throw" | "timeout" | number;
type Outcome = "uncertain" | "certain" | "delivered";
type Sent = { key: string; body: string; attempt: number; outcome: Outcome };
type TestCtx = ReturnType<typeof newConvexTest>;

function applyConfig(config: Config) {
  vi.stubEnv("RESEND_API_KEY", config === "none" ? "" : "re_key");
  vi.stubEnv(
    "RESEND_FEEDBACK_INBOX_EMAIL",
    config === "full" ? "inbox@example.com" : "",
  );
  vi.stubEnv(
    "RESEND_FEEDBACK_FROM_EMAIL",
    config === "full" ? "from@example.com" : "",
  );
}

function outcomeOf(mode: Mode): Outcome {
  if (mode === "ok") return "delivered";
  if (typeof mode === "number") {
    return [400, 401, 403, 422, 429].includes(mode) ? "certain" : "uncertain";
  }
  return "uncertain";
}

function certainOf(category: string | undefined): boolean {
  return (
    category === "invalid_request" ||
    category === "invalid_recipient" ||
    category === "auth_error" ||
    category === "rate_limited"
  );
}

type Calls = { key: string; body: string }[];

function stubProvider(mode: { current: Mode }, calls: Calls) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit = {}) => {
      calls.push({
        key: new Headers(init.headers).get("Idempotency-Key") ?? "",
        body: String(init.body ?? ""),
      });
      const now = mode.current;
      if (now === "throw") throw new TypeError("connection lost");
      if (now === "timeout") {
        throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
      }
      return new Response("{}", { status: now === "ok" ? 200 : now });
    }),
  );
}

const TERMINAL = new Set(["delivered", "expired", "exhausted"]);
const mode = fc.oneof(
  { weight: 4, arbitrary: fc.constant<Mode>("ok") },
  { weight: 2, arbitrary: fc.constant<Mode>("throw") },
  { weight: 1, arbitrary: fc.constant<Mode>("timeout") },
  {
    weight: 5,
    arbitrary: fc.constantFrom<Mode>(400, 401, 403, 422, 429, 500, 503),
  },
);
const command = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.record({ do: fc.constant("deliver" as const), mode }),
  },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("claim" as const) }) },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant("finish" as const),
      attempt: fc.integer({ min: 1, max: 6 }),
      delivered: fc.boolean(),
      category: fc.option(
        fc.constantFrom(
          "rate_limited",
          "invalid_request",
          "auth_error",
          "provider_error",
          "timeout",
          "network_error",
        ),
        { nil: undefined },
      ),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant("tick" as const),
      ms: fc.constantFrom(1_000, LEASE_MS + 1, 3_600_000, 23 * 3_600_000),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant("config" as const),
      config: fc.constantFrom<Config>("full", "apiOnly", "none"),
    }),
  },
);

async function seed(t: TestCtx): Promise<Id<"feedbackSubmissions">> {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email: "me@example.com" });
    return await ctx.db.insert("feedbackSubmissions", {
      userId,
      message: "hello",
      surface: "home",
      status: "pending",
      attempts: 0,
    });
  });
}

const read = (t: TestCtx, id: Id<"feedbackSubmissions">) =>
  t.run((ctx) => ctx.db.get(id));

describe("feedback delivery", () => {
  it("sends one email per submission, replays the stored request, and counts only the current attempt's finish", async () => {
    const hits = { newKeyAfterCertain: 0, replays: 0, staleFinishes: 0 };
    await fc.assert(
      fc.asyncProperty(
        fc.array(command, { minLength: 1, maxLength: 24 }),
        async (commands) => {
          vi.setSystemTime(START);
          const t = newConvexTest();
          const id = await seed(t);
          const calls: Calls = [];
          const current = { current: "ok" as Mode };
          stubProvider(current, calls);
          let config: Config = "full";
          applyConfig(config);

          const sent: Sent[] = [];
          let leaseUntil: number | undefined;
          const resolve = (
            key: string,
            outcome: Outcome,
            rejected: boolean,
          ) => {
            if (!rejected) return;
            for (const s of sent) if (s.key === key) s.outcome = outcome;
          };
          const record = (
            claim: { key: string; body: string; attempt: number },
            outcome: Outcome,
            rejected = false,
          ) => {
            expect(sent.some((s) => s.outcome === "delivered")).toBe(false);
            const earlier = sent.filter((s) => s.key === claim.key);
            for (const s of earlier) expect(claim.body).toBe(s.body);
            if (earlier.length === 0 && sent.length > 0) {
              expect(sent.every((s) => s.outcome === "certain")).toBe(true);
              hits.newKeyAfterCertain++;
            }
            if (earlier.length > 0) hits.replays++;
            sent.push({ ...claim, outcome });
            resolve(claim.key, outcome, rejected);
            expect(sent.length).toBeLessThanOrEqual(MAX_DELIVERY_ATTEMPTS);
          };

          for (const cmd of commands) {
            const row = (await read(t, id))!;
            const leased = leaseUntil !== undefined && Date.now() < leaseUntil;
            const mustReplay =
              row.deliveryRequest !== undefined &&
              !TERMINAL.has(row.status) &&
              !leased &&
              row.attempts < MAX_DELIVERY_ATTEMPTS &&
              Date.now() - row.deliveryRequest.startedAt <
                23 * 3_600_000 - 1_000 &&
              config !== "none";

            if (cmd.do === "tick") {
              vi.setSystemTime(Date.now() + cmd.ms);
            } else if (cmd.do === "config") {
              config = cmd.config;
              applyConfig(config);
            } else if (cmd.do === "claim") {
              const claim = await t.mutation(internal.feedback.claimDelivery, {
                submissionId: id,
              });
              if (leased) expect(claim).toBeNull();
              if (claim === null) {
                if (mustReplay) expect(claim).not.toBeNull();
              } else {
                expect(leased).toBe(false);
                record(claim, "uncertain");
                leaseUntil = Date.now() + LEASE_MS;
              }
            } else if (cmd.do === "deliver") {
              current.current = cmd.mode;
              const before = calls.length;
              await t.action(internal.feedback.deliver, { submissionId: id });
              const made = calls.slice(before);
              expect(made.length).toBeLessThanOrEqual(1);
              if (leased) expect(made).toEqual([]);
              if (mustReplay) expect(made).toHaveLength(1);
              const after = (await read(t, id))!;
              if (made.length === 1) {
                record(
                  { ...made[0]!, attempt: after.attempts },
                  outcomeOf(cmd.mode),
                  cmd.mode === 400 || cmd.mode === 422,
                );
                leaseUntil = undefined;
              }
            } else {
              const stale =
                cmd.attempt !== row.attempts || TERMINAL.has(row.status);
              await t.mutation(internal.feedback.finishDelivery, {
                submissionId: id,
                attempt: cmd.attempt,
                status: cmd.delivered ? "delivered" : "failed",
                errorCategory: cmd.delivered ? undefined : cmd.category,
              });
              const after = await read(t, id);
              if (stale) {
                hits.staleFinishes++;
                expect(after).toEqual(row);
              } else {
                leaseUntil = undefined;
                const last = sent.at(-1);
                if (last !== undefined && last.attempt === cmd.attempt) {
                  last.outcome = cmd.delivered
                    ? "delivered"
                    : certainOf(cmd.category ?? "network_error")
                      ? "certain"
                      : "uncertain";
                  resolve(
                    last.key,
                    last.outcome,
                    cmd.category === "invalid_request",
                  );
                }
              }
            }
          }
        },
      ),
      { numRuns: RUNS * 6 },
    );
    expect(hits.replays).toBeGreaterThan(0);
    expect(hits.newKeyAfterCertain).toBeGreaterThan(0);
    expect(hits.staleFinishes).toBeGreaterThan(0);
  });

  it("deletes a deleting or missing owner's feedback whatever the config, and never sends it", async () => {
    let deleted = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<Config>("full", "apiOnly", "none"),
        fc.constantFrom<"pending" | "failed" | "unconfigured">(
          "pending",
          "failed",
          "unconfigured",
        ),
        fc.boolean(),
        fc.boolean(),
        async (config, status, stored, ownerGone) => {
          const t = newConvexTest();
          const id = await seed(t);
          await t.run(async (ctx) => {
            const row = (await ctx.db.get(id)) as Doc<"feedbackSubmissions">;
            await ctx.db.patch(id, {
              status,
              attempts: stored ? 1 : 0,
              ...(stored
                ? {
                    deliveryRequest: {
                      key: `feedback/${id}/1`,
                      body: "{}",
                      startedAt: Date.now(),
                    },
                  }
                : {}),
            });
            const userId = ctx.db.normalizeId("users", row.userId)!;
            if (ownerGone) await ctx.db.delete(userId);
            else await ctx.db.patch(userId, { deleting: true });
          });
          const calls: Calls = [];
          stubProvider({ current: "ok" }, calls);
          applyConfig(config);
          await t.action(internal.feedback.deliver, { submissionId: id });
          expect(calls).toEqual([]);
          expect(await read(t, id)).toBeNull();
          deleted++;
        },
      ),
      { numRuns: RUNS * 6 },
    );
    expect(deleted).toBeGreaterThan(0);
  });
});
