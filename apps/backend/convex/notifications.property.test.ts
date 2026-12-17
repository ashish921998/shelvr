// @vitest-environment edge-runtime
import * as fc from "fast-check";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import { sha256Hex } from "./model/captureTokens";
import { recipientError, type Recipient } from "./model/notificationFields";
import { DEFAULT_REMINDER_HOUR } from "./model/saveReminders";
import { DUE_DIGEST_BATCH_SIZE } from "./notifications";
import { newConvexTest, signedInUser } from "./test.setup";

const NOW = Date.UTC(2026, 9, 12, 12);
const HOUR_MS = 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

const TOKENS = ["token-0", "token-1"] as const;
const SECRETS = ["secret-0", "secret-1"] as const;
const REGISTRATION = "r".repeat(36);

const registration = fc.record({
  user: fc.constantFrom("a", "b"),
  token: fc.constantFrom(...TOKENS),
  secret: fc.option(fc.constantFrom(...SECRETS), { nil: undefined }),
});
const step = fc.oneof(
  {
    weight: 5,
    arbitrary: registration.map((r) => ({ do: "register" as const, ...r })),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant("unregister" as const),
      token: fc.constantFrom(...TOKENS),
      secret: fc.constantFrom(...SECRETS),
    }),
  },
);

function deviceByToken(base: ReturnType<typeof newConvexTest>, token: string) {
  return base.run((ctx) =>
    ctx.db
      .query("notificationDevices")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique(),
  );
}

type Device = Awaited<ReturnType<typeof deviceByToken>>;

function expectOtherToken(
  before: Device,
  after: Device,
  hash: string | undefined,
): boolean {
  const retired =
    hash !== undefined &&
    before?.enabled === true &&
    before.installSecretHash === hash;
  expect(after).toEqual(retired ? { ...before, enabled: false } : before);
  return retired;
}

describe("push device tokens", () => {
  it("move to another account only when disabled or proven by the install secret, and refuse with a stable error code", async () => {
    const seen = {
      refused: 0,
      moved: 0,
      movedDisabled: 0,
      movedProven: 0,
      unregistered: 0,
      otherRetired: 0,
      otherKept: 0,
    };
    await fc.assert(
      fc.asyncProperty(
        fc.array(step, { minLength: 1, maxLength: 14 }),
        async (steps) => {
          const base = newConvexTest();
          const a = await signedInUser(base);
          const b = await signedInUser(base);
          const as = { a, b };
          const device = (token: string) => deviceByToken(base, token);

          for (const s of steps) {
            if (s.do === "unregister") {
              const before = await device(s.token);
              const retires =
                before !== null &&
                before.enabled &&
                before.registrationId === REGISTRATION &&
                before.installSecretHash === (await sha256Hex(s.secret));
              await base.mutation(api.notifications.unregisterInstallation, {
                token: s.token,
                installSecret: s.secret,
                registrationId: REGISTRATION,
              });
              const after = await device(s.token);
              if (retires) {
                seen.unregistered++;
                expect(after).toEqual({ ...before, enabled: false });
              } else {
                expect(after).toEqual(before);
              }
              continue;
            }
            const before = await device(s.token);
            const otherToken = TOKENS.find((token) => token !== s.token)!;
            const otherBefore = await device(otherToken);
            const hash =
              s.secret === undefined ? undefined : await sha256Hex(s.secret);
            const me = as[s.user as "a" | "b"];
            const proven =
              before !== null &&
              s.secret !== undefined &&
              before.installSecretHash === (await sha256Hex(s.secret));
            const mayMove =
              before === null ||
              before.userId === me.userId ||
              !before.enabled ||
              proven;
            const attempt = me.t.mutation(api.notifications.registerDevice, {
              token: s.token,
              platform: "ios",
              ...(s.secret === undefined
                ? {}
                : { installSecret: s.secret, registrationId: REGISTRATION }),
            });
            if (mayMove) {
              await attempt;
              const after = await device(s.token);
              expect(after?.userId).toBe(me.userId);
              expect(after?.enabled).toBe(true);
              expect(after?.installSecretHash).toBe(
                hash ??
                  (before?.userId === me.userId
                    ? before.installSecretHash
                    : undefined),
              );
              const otherAfter = await device(otherToken);
              if (expectOtherToken(otherBefore, otherAfter, hash))
                seen.otherRetired++;
              else if (otherBefore?.enabled === true) seen.otherKept++;
              if (before !== null && before.userId !== me.userId) {
                seen.moved++;
                if (!before.enabled) seen.movedDisabled++;
                if (proven) seen.movedProven++;
              }
            } else {
              seen.refused++;
              const error = await attempt.then(
                () => undefined,
                (thrown: unknown) => thrown,
              );
              expect(error).toBeInstanceOf(ConvexError);
              expect((error as ConvexError<{ code: string }>).data.code).toBe(
                "notification_token_owned_by_another_account",
              );
              expect(await device(s.token)).toEqual(before);
              expect(await device(otherToken)).toEqual(otherBefore);
            }
          }
        },
      ),
      { numRuns: 60 },
    );
    expect(seen.refused).toBeGreaterThan(0);
    expect(seen.movedDisabled).toBeGreaterThan(0);
    expect(seen.movedProven).toBeGreaterThan(0);
    expect(seen.unregistered).toBeGreaterThan(0);
    expect(seen.otherRetired).toBeGreaterThan(0);
    expect(seen.otherKept).toBeGreaterThan(0);
  });
});

describe("weekly digest sweep", () => {
  it("prepares every due digest exactly once across the sweep chain", async () => {
    let chained = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(
          0,
          1,
          DUE_DIGEST_BATCH_SIZE - 1,
          DUE_DIGEST_BATCH_SIZE,
          DUE_DIGEST_BATCH_SIZE + 1,
          DUE_DIGEST_BATCH_SIZE * 2,
          DUE_DIGEST_BATCH_SIZE * 2 + 1,
        ),
        fc.integer({ min: 0, max: 3 }),
        async (dueCount, notDue) => {
          const t = newConvexTest();
          const due = new Set<string>();
          await t.run(async (ctx) => {
            for (let i = 0; i < dueCount + notDue; i++) {
              const userId = await ctx.db.insert("users", {});
              const isDue = i < dueCount;
              if (isDue) due.add(userId);
              await ctx.db.insert("notificationPreferences", {
                userId,
                weeklyShelfEnabled: i % 2 === 0 || isDue,
                nextDigestAt: isDue ? NOW - 1000 - i : NOW + HOUR_MS,
                updatedAt: NOW,
              });
            }
          });

          const seenJobs = new Set<string>();
          const prepared: string[] = [];
          let next: { now?: number; cursor?: string } | undefined = {
            now: NOW,
          };
          while (next !== undefined) {
            await t.mutation(
              internal.notifications.prepareDueWeeklyDigests,
              next,
            );
            next = undefined;
            const jobs = await t.run((ctx) =>
              ctx.db.system.query("_scheduled_functions").collect(),
            );
            for (const job of jobs) {
              if (seenJobs.has(job._id)) continue;
              seenJobs.add(job._id);
              const args = job.args[0] as Record<string, string>;
              if (job.name.endsWith("prepareWeeklyDigest")) {
                prepared.push(args.userId!);
              } else if (job.name.endsWith("prepareDueWeeklyDigests")) {
                next = args;
                chained++;
              }
            }
          }
          expect(prepared.sort()).toEqual([...due].sort());
        },
      ),
      { numRuns: 14, examples: [[DUE_DIGEST_BATCH_SIZE + 1, 0]] },
    );
    expect(chained).toBeGreaterThan(0);
  });
});

const ZONES = [
  "UTC",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/Berlin",
  "Asia/Kolkata",
  "Asia/Tokyo",
  "Pacific/Auckland",
] as const;

function wallClock(instant: number, zone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    weekday: "long",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(instant);
  const part = (type: string) =>
    parts.find((entry) => entry.type === type)?.value;
  return {
    weekday: part("weekday"),
    hour: Number(part("hour")),
    minute: Number(part("minute")),
  };
}

describe("time zone changes", () => {
  it("book both the weekly digest and the reminder in the new zone through every entry point", async () => {
    const entries = new Set<string>();
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...ZONES),
        fc.constantFrom(...ZONES),
        fc.constantFrom("setPreferences", "registerDevice", "setSaveReminders"),
        fc.integer({ min: 0, max: 200 * 24 }),
        async (from, to, entry, hoursLater) => {
          fc.pre(from !== to);
          entries.add(entry);
          vi.setSystemTime(NOW);
          const base = newConvexTest();
          const { t } = await signedInUser(base);
          await t.mutation(api.notifications.setPreferences, {
            weeklyShelfEnabled: true,
            timezone: from,
          });
          await t.mutation(api.notifications.setSaveReminders, {
            enabled: true,
          });
          vi.setSystemTime(NOW + hoursLater * HOUR_MS);
          const now = Date.now();

          if (entry === "setPreferences") {
            await t.mutation(api.notifications.setPreferences, {
              weeklyShelfEnabled: true,
              timezone: to,
            });
          } else if (entry === "registerDevice") {
            await t.mutation(api.notifications.registerDevice, {
              token: "token-0",
              platform: "ios",
              timezone: to,
            });
          } else {
            await t.mutation(api.notifications.setSaveReminders, {
              enabled: true,
              timezone: to,
            });
          }

          const prefs = await base.run((ctx) =>
            ctx.db.query("notificationPreferences").unique(),
          );
          expect(prefs?.timezone).toBe(to);
          const digest = prefs!.nextDigestAt;
          expect(digest).toBeGreaterThan(now);
          expect(digest - now).toBeLessThanOrEqual(7 * 24 * HOUR_MS + HOUR_MS);
          expect(wallClock(digest, to)).toEqual({
            weekday: "Sunday",
            hour: 9,
            minute: 0,
          });
          const reminder = prefs!.nextReminderAt!;
          expect(reminder).toBeGreaterThan(now);
          expect(reminder - now).toBeLessThanOrEqual(25 * HOUR_MS);
          expect(wallClock(reminder, to)).toMatchObject({
            hour: DEFAULT_REMINDER_HOUR,
            minute: 0,
          });
        },
      ),
      { numRuns: 60 },
    );
    expect(entries.size).toBe(3);
  });
});

describe("push delivery outcomes", () => {
  it("sends a refused push back to pending unless the refusal is permanent, keeping who it was for", () => {
    const terminal = [
      "DeviceNotRegistered",
      "MessageTooBig",
      "InvalidCredentials",
      "MismatchSenderId",
    ];
    fc.assert(
      fc.property(
        fc.record({
          token: fc.string({ minLength: 1 }),
          locale: fc.option(fc.constantFrom("en", "fr", "ja"), {
            nil: undefined,
          }),
          state: fc.constantFrom("pending" as const, "delivered" as const),
        }),
        fc.oneof(
          fc.constantFrom(...terminal),
          fc.constantFrom("MessageRateExceeded", "ExpoServerError", "timeout"),
          fc.string({ maxLength: 12 }),
        ),
        (recipient, error) => {
          const next = recipientError(recipient as Recipient, error);
          expect(next).toMatchObject({
            token: recipient.token,
            locale: recipient.locale,
            error,
            state: terminal.includes(error) ? "failed" : "pending",
          });
        },
      ),
    );
  });
});
