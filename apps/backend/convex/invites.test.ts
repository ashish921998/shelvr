// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { INVITE_YEARLY_CAP } from "./model/invite";
import { insertSave, newConvexTest, signedInUser } from "./test.setup";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function expectAbout(actual: number | undefined, expected: number) {
  expect(actual).toBeGreaterThanOrEqual(expected);
  expect(actual).toBeLessThan(expected + 60_000);
}

async function settleFor(
  f: { backend: { finishInProgressScheduledFunctions: () => Promise<void> } },
  ms: number,
) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    vi.advanceTimersByTime(Math.min(HOUR, end - Date.now()));
    await f.backend.finishInProgressScheduledFunctions();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("INVITES_ENABLED", "true");
  vi.stubEnv("REVENUECAT_API_KEY", "appl_test");
  vi.stubEnv("REVENUECAT_SECRET_API_KEY", "sk_test");
  vi.stubEnv("REVENUECAT_ENTITLEMENT_ID", "Shelvr Pro");
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

type PostAnswer = "ok" | "lost" | "dropped" | "refused" | "rate_limited";
type Plan = { until: number; renewing?: boolean; renewals?: number };

const iso = (at: number) => new Date(at).toISOString();

function subscriberBody(
  now: number,
  plan: Plan | undefined,
  promoUntil: number,
) {
  const subscriptions: Record<string, unknown> = {};
  if (plan) {
    subscriptions.pro_yearly = {
      expires_date: iso(plan.until),
      store: "app_store",
      period_type: "normal",
      unsubscribe_detected_at: plan.renewing ? null : iso(plan.until - DAY),
    };
  }
  if (promoUntil > 0) {
    subscriptions["rc_promo_Shelvr Pro_custom"] = {
      expires_date: iso(promoUntil),
      store: "promotional",
      period_type: "normal",
    };
  }
  const paidUntil = plan?.until ?? 0;
  const until = Math.max(paidUntil, promoUntil);
  return {
    request_date_ms: now,
    subscriber: {
      entitlements:
        until > 0
          ? {
              "Shelvr Pro": {
                product_identifier:
                  promoUntil > paidUntil
                    ? "rc_promo_Shelvr Pro_custom"
                    : "pro_yearly",
                expires_date: iso(until),
              },
            }
          : {},
      subscriptions,
    },
  };
}

function stubRevenueCat({
  paid,
  answers = [],
  readsDownAfterFirstPost = false,
  staleReadsAfterPost = 0,
  ignoreRepostWithinMs = 0,
  refundAfterFirstPost = false,
  planAfterFirstPost,
}: {
  paid?: Plan;
  answers?: PostAnswer[];
  readsDownAfterFirstPost?: boolean;
  staleReadsAfterPost?: number;
  ignoreRepostWithinMs?: number;
  refundAfterFirstPost?: boolean;
  planAfterFirstPost?: Plan;
} = {}) {
  let promoUntil = 0;
  let acceptedAt = -Infinity;
  let shownPromoUntil = 0;
  let staleReads = 0;
  let plan = paid && { ...paid, renewals: paid.renewals ?? 0 };
  const posts: number[] = [];
  const control = { readsDown: false };
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const asked = (JSON.parse(init.body as string) as { end_time_ms: number })
        .end_time_ms;
      const answer = answers[posts.length] ?? "ok";
      posts.push(asked);
      if (readsDownAfterFirstPost && posts.length === 1)
        control.readsDown = true;
      if (refundAfterFirstPost && posts.length === 1 && plan)
        plan.until = Date.now();
      if (planAfterFirstPost && posts.length === 1)
        plan = { ...planAfterFirstPost, renewals: 0 };
      if (answer === "refused") return new Response(null, { status: 400 });
      if (answer === "rate_limited") return new Response(null, { status: 429 });
      if (answer === "dropped") return new Response(null, { status: 503 });
      if (posts.length === 1) {
        shownPromoUntil = promoUntil;
        staleReads = staleReadsAfterPost;
      }
      if (Date.now() - acceptedAt >= ignoreRepostWithinMs) {
        promoUntil = Math.max(promoUntil, asked);
        acceptedAt = Date.now();
      }
      return answer === "lost"
        ? new Response(null, { status: 503 })
        : Response.json({});
    }
    if (control.readsDown) return new Response(null, { status: 503 });
    const now = Date.now();
    while (plan && plan.renewals > 0 && plan.until <= now) {
      plan.until += 30 * DAY;
      plan.renewals -= 1;
    }
    const stale = staleReads > 0;
    if (stale) staleReads -= 1;
    return Response.json(
      subscriberBody(now, plan, stale ? shownPromoUntil : promoUntil),
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return { posts, fetchMock, control };
}

async function fixture() {
  const backend = newConvexTest();
  const referrer = await signedInUser(backend);
  vi.advanceTimersByTime(HOUR);
  const friend = await signedInUser(backend);
  const joinedAt = await backend.run(
    async (ctx) => (await ctx.db.get(friend.userId))!._creationTime,
  );
  const { code } = await referrer.t.mutation(api.invites.createInviteCode, {});
  const redeem = (input: string, as = friend) =>
    as.t.mutation(api.invites.redeemInviteCode, { code: input });
  const saveAt = async (
    hoursAfterJoining: number,
    who = friend,
    reading: Partial<Doc<"items">> = { status: "ready", places: ["Lupe's"] },
  ) => {
    vi.advanceTimersByTime(
      Math.max(0, joinedAt + hoursAfterJoining * HOUR - Date.now()),
    );
    return await backend.run(
      async (ctx) =>
        await insertSave(ctx, {
          userId: who.userId,
          type: "link",
          status: "processing",
          processingRunId: "seed-run",
          processingStartedAt: Date.now(),
          url: "https://example.com/place",
          tags: [],
          searchText: "",
          ...reading,
        }),
    );
  };
  const finishReading = (itemId: Id<"items">, fields: Partial<Doc<"items">>) =>
    backend.run(async (ctx) => {
      await ctx.db.patch(itemId, { status: "ready", ...fields });
    });
  const drain = () =>
    backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
  const invite = () =>
    backend.run(async (ctx) => await ctx.db.query("invites").first());
  const sharerView = () => referrer.t.query(api.invites.getInvite, {});
  return {
    backend,
    referrer,
    friend,
    joinedAt,
    code,
    redeem,
    saveAt,
    finishReading,
    drain,
    invite,
    sharerView,
  };
}

describe("invite counts", () => {
  it("counts every pending friend past 100 and drops each friend only once", async () => {
    const f = await fixture();
    await f.redeem(f.code);
    for (let i = 0; i < 100; i++) {
      const friend = await signedInUser(f.backend);
      expect(await f.redeem(f.code, friend)).toEqual({ status: "applied" });
    }
    expect(await f.sharerView()).toMatchObject({ pendingFriends: 101 });
    await f.friend.t.mutation(api.users.deleteCurrentUserAccount, {});
    expect(await f.sharerView()).toMatchObject({ pendingFriends: 100 });
    await f.drain();
    expect(await f.sharerView()).toMatchObject({
      pendingFriends: 0,
      earnedMonths: 0,
    });
  });

  it("keeps older counts accurate when redemptions and deletions fall between backfill pages", async () => {
    const f = await fixture();
    const referrerId = f.referrer.userId;
    await f.backend.run(async (ctx) => {
      const code = await ctx.db.query("inviteCodes").first();
      await ctx.db.replace(code!._id, { userId: referrerId, code: f.code });
      for (let i = 0; i < 600; i++) {
        await ctx.db.insert("invites", {
          referrerId,
          friendId:
            i === 599 ? f.friend.userId : await ctx.db.insert("users", {}),
          status: i < 101 ? "rewarded" : "pending",
        });
      }
    });
    expect(await f.sharerView()).toMatchObject({
      pendingFriends: 499,
      earnedMonths: 101,
    });
    await f.backend.mutation(internal.invites.backfillCounts, { referrerId });
    await f.friend.t.mutation(api.users.deleteCurrentUserAccount, {});
    await f.redeem(f.code, await signedInUser(f.backend));
    await f.backend.mutation(internal.invites.backfillCounts, { referrerId });
    await f.backend.mutation(internal.invites.backfillCounts, { referrerId });
    expect(await f.sharerView()).toMatchObject({
      pendingFriends: 499,
      earnedMonths: 101,
    });
    await f.drain();
    expect(await f.sharerView()).toMatchObject({
      pendingFriends: 498,
      earnedMonths: 101,
    });
  });

  it("counts older rows on the next redemption and skips a deleting referrer", async () => {
    const f = await fixture();
    const referrerId = f.referrer.userId;
    const codeId = await f.backend.run(async (ctx) => {
      const code = await ctx.db.query("inviteCodes").first();
      await ctx.db.replace(code!._id, { userId: referrerId, code: f.code });
      await ctx.db.insert("invites", { referrerId, status: "rewarded" });
      return code!._id;
    });
    await f.redeem(f.code);
    await f.drain();
    const stored = await f.backend.run((ctx) => ctx.db.get(codeId));
    expect(stored?.counts).toEqual({ pendingFriends: 0, earnedMonths: 1 });
    await f.backend.run(async (ctx) => {
      await ctx.db.insert("invites", { referrerId, status: "rewarded" });
      await ctx.db.patch(referrerId, { deleting: true });
    });
    await f.backend.mutation(internal.invites.backfillCounts, { referrerId });
    expect(await f.backend.run((ctx) => ctx.db.get(codeId))).toEqual(stored);
  });

  it("keeps sharing and claims available while an idle oversized code catches up", async () => {
    const backend = newConvexTest({ transactionLimits: true });
    const { userId: referrerId, t } = await signedInUser(backend);
    const claimedAt = Date.now();
    await backend.run(async (ctx) => {
      await ctx.db.insert("inviteCodes", {
        userId: referrerId,
        code: "ABCDEFGH",
      });
      await ctx.db.insert("invites", {
        referrerId,
        status: "rewarded",
        claimedAt,
      });
      for (let i = 0; i < 15_001; i++) {
        await ctx.db.insert("invites", { referrerId, status: "pending" });
      }
    });
    const controls = {
      code: "ABCDEFGH",
      redeemUntil: expect.any(Number),
      earnedMonths: 1,
      yearlyCap: INVITE_YEARLY_CAP,
      claimsCountUntil: [claimedAt + 365 * DAY],
    };
    expect(await t.query(api.invites.getInvite, {})).toMatchObject({
      ...controls,
      pendingFriends: 14_999,
    });
    await backend.mutation(internal.invites.resumeStalledGrants, {});
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect(await t.query(api.invites.getInvite, {})).toMatchObject({
      ...controls,
      pendingFriends: 15_001,
    });
  });

  it("uses the enabled invite sweep to count idle codes once and skip deleting owners", async () => {
    const backend = newConvexTest({ transactionLimits: true });
    const { t, userId } = await signedInUser(backend);
    const other = await signedInUser(backend);
    const deleting = await signedInUser(backend);
    const codeIds = await backend.run(async (ctx) => {
      const ids = [];
      for (const referrerId of [userId, other.userId, deleting.userId]) {
        ids.push(
          await ctx.db.insert("inviteCodes", {
            userId: referrerId,
            code: String(ids.length),
          }),
        );
        await ctx.db.insert("invites", { referrerId, status: "pending" });
        await ctx.db.insert("invites", { referrerId, status: "rewarded" });
        await ctx.db.insert("invites", { referrerId, status: "lapsed" });
      }
      await ctx.db.patch(deleting.userId, { deleting: true });
      return ids;
    });
    vi.stubEnv("INVITES_ENABLED", "false");
    await backend.mutation(internal.invites.resumeStalledGrants, {});
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect(
      (await backend.run((ctx) => ctx.db.get(codeIds[0])))?.counts,
    ).toBeUndefined();
    vi.stubEnv("INVITES_ENABLED", "true");
    await backend.mutation(internal.invites.resumeStalledGrants, {});
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    await backend.mutation(internal.invites.resumeStalledGrants, {});
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    const expected = { pendingFriends: 1, earnedMonths: 1 };
    for (const id of codeIds.slice(0, 2)) {
      expect((await backend.run((ctx) => ctx.db.get(id)))?.counts).toEqual(
        expected,
      );
    }
    expect(
      (await backend.run((ctx) => ctx.db.get(codeIds[2])))?.counts,
    ).toBeUndefined();
    expect(await t.query(api.invites.getInvite, {})).toMatchObject(expected);
    const jobs = await backend.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs.every((job) => job.name.includes("backfillIdle"))).toBe(true);
    expect(jobs.length).toBeLessThanOrEqual(2);
  });

  it("reaches an idle owner beyond a full batch of unavailable codes without writing to them", async () => {
    const backend = newConvexTest({ transactionLimits: true });
    const { userId } = await signedInUser(backend);
    const codeId = await backend.run(async (ctx) => {
      const unavailable = await ctx.db.insert("users", { deleting: true });
      for (let i = 0; i < 251; i++) {
        await ctx.db.insert("invites", {
          referrerId: unavailable,
          status: "rewarded",
        });
      }
      await ctx.db.insert("invites", { referrerId: userId, status: "pending" });
      return await ctx.db.insert("inviteCodes", { userId, code: "ABCDEFGH" });
    });
    await backend.mutation(internal.invites.resumeStalledGrants, {});
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    const stored = await backend.run((ctx) => ctx.db.get(codeId));
    expect(stored?.counts).toEqual({ pendingFriends: 1, earnedMonths: 0 });
    const invites = await backend.run((ctx) =>
      ctx.db.query("invites").collect(),
    );
    expect(invites.filter((row) => row.counted)).toMatchObject([
      { referrerId: userId },
    ]);
  });
});

describe("invite codes", () => {
  it("gives the sharer a month of Pro once the friend saves on day 2", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();

    expect(await f.redeem(f.code.toLowerCase())).toEqual({ status: "applied" });
    expect(await f.sharerView()).toMatchObject({
      pendingFriends: 1,
      earnedMonths: 0,
    });
    await f.saveAt(30);
    await f.drain();

    expect(revenueCat.posts).toHaveLength(1);
    expectAbout(revenueCat.posts[0], f.joinedAt + 2 * DAY + 30 * DAY);
    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    expect(await f.sharerView()).toMatchObject({
      pendingFriends: 0,
      earnedMonths: 1,
    });
    const sub = await f.backend.run(async (ctx) =>
      ctx.db
        .query("subscriptions")
        .withIndex("by_user", (q) => q.eq("userId", f.referrer.userId))
        .unique(),
    );
    expect(sub).toMatchObject({ status: "pro" });
  });

  it("grants nothing when the friend only saved on their first day", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();

    await f.redeem(f.code);
    await f.saveAt(10);
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "lapsed" });
    expect(revenueCat.fetchMock).not.toHaveBeenCalled();
  });

  it("starts the month right after a plan that will not renew", async () => {
    const f = await fixture();
    const paidUntil = f.joinedAt + 100 * DAY;
    const revenueCat = stubRevenueCat({ paid: { until: paidUntil } });

    await f.redeem(`https://shelvr.app/invite/${f.code}`);
    await f.saveAt(40);
    await f.drain();

    expect(revenueCat.posts).toEqual([paidUntil + 30 * DAY]);
  });

  it("holds the month while the sharer's plan renews and grants it when the plan ends", async () => {
    const f = await fixture();
    const paidUntil = f.joinedAt + 20 * DAY;
    const revenueCat = stubRevenueCat({
      paid: { until: paidUntil, renewing: true, renewals: 1 },
    });

    await f.redeem(f.code);
    await f.saveAt(30);
    for (const step of [20 * HOUR, 1, 1]) {
      vi.advanceTimersByTime(step);
      await f.backend.finishInProgressScheduledFunctions();
    }
    expect(revenueCat.posts).toEqual([]);
    expect(await f.invite()).toMatchObject({ status: "granting" });
    expect(await f.sharerView()).toMatchObject({ earnedMonths: 1 });

    await f.drain();

    expect(revenueCat.posts).toHaveLength(1);
    expectAbout(revenueCat.posts[0], paidUntil + 30 * DAY + HOUR + 30 * DAY);
    expect(await f.invite()).toMatchObject({ status: "rewarded" });
  });

  it("grants once when RevenueCat took the grant but its answer was lost", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({ answers: ["lost"] });

    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();

    expect(revenueCat.posts).toHaveLength(1);
    expect(await f.invite()).toMatchObject({ status: "rewarded" });
  });

  it("stops at the yearly cap of months", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    await f.backend.run(async (ctx) => {
      for (let i = 0; i < INVITE_YEARLY_CAP; i++) {
        const other = await ctx.db.insert("users", {});
        await ctx.db.insert("invites", {
          friendId: other,
          referrerId: f.referrer.userId,
          status: "rewarded",
          claimedAt: Date.now() - i * DAY,
        });
      }
    });

    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();

    const capped = await f.backend.run(async (ctx) =>
      ctx.db
        .query("invites")
        .withIndex("by_friend", (q) => q.eq("friendId", f.friend.userId))
        .unique(),
    );
    expect(capped).toMatchObject({ status: "capped" });
    expect(revenueCat.posts).toEqual([]);
  });

  it("returns when each of the newest claims stops counting toward the cap", async () => {
    const f = await fixture();
    await f.backend.run(async (ctx) => {
      for (const [days, status] of [
        [366, "rewarded"],
        [10, "rewarded"],
        [5, "failed"],
      ] as const) {
        const other = await ctx.db.insert("users", {});
        await ctx.db.insert("invites", {
          friendId: other,
          referrerId: f.referrer.userId,
          status,
          claimedAt: Date.now() - days * DAY,
        });
      }
    });

    const view = await f.sharerView();
    expect(view).toMatchObject({ yearlyCap: INVITE_YEARLY_CAP });
    expect(view?.claimsCountUntil).toHaveLength(3);
    expect(
      view?.claimsCountUntil.filter((until) => until > Date.now()),
    ).toHaveLength(2);
  });

  it("refuses an unknown code, the sharer's own code, a second code and a late code", async () => {
    const f = await fixture();
    expect(await f.redeem("ZZZZZZZZ")).toEqual({ status: "not_found" });
    expect(await f.redeem("ABC")).toEqual({ status: "not_found" });
    expect(await f.redeem(f.code, f.referrer)).toEqual({ status: "own_code" });
    expect(await f.redeem(f.code)).toEqual({ status: "applied" });
    expect(await f.redeem(f.code)).toEqual({ status: "already_redeemed" });

    vi.advanceTimersByTime(8 * DAY);
    const late = await signedInUser(f.backend);
    vi.advanceTimersByTime(8 * DAY);
    expect(await f.redeem(f.code, late)).toEqual({ status: "too_late" });
  });

  it("tells the friend until when they can enter a code", async () => {
    const f = await fixture();
    const view = () => f.friend.t.query(api.invites.getInvite, {});
    expect(await view()).toMatchObject({ redeemUntil: f.joinedAt + 7 * DAY });
    await f.redeem(f.code);
    expect(await view()).toMatchObject({ redeemUntil: null });
  });

  it("keeps one code per person", async () => {
    const f = await fixture();
    const again = await f.referrer.t.mutation(api.invites.createInviteCode, {});
    expect(again.code).toBe(f.code);
    expect(await f.sharerView()).toMatchObject({ code: f.code });
  });

  it("tells the web invite page whether invites are on", async () => {
    const backend = newConvexTest();
    const read = async () => {
      const response = await backend.fetch("/invites/enabled");
      return {
        body: (await response.json()) as unknown,
        cache: response.headers.get("cache-control"),
      };
    };
    expect(await read()).toEqual({
      body: { enabled: true },
      cache: "public, max-age=60",
    });
    vi.stubEnv("INVITES_ENABLED", "");
    expect((await read()).body).toEqual({ enabled: false });
  });

  it("shows nothing and refuses codes while the switch is off", async () => {
    const f = await fixture();
    vi.stubEnv("INVITES_ENABLED", "");
    expect(await f.sharerView()).toBeNull();
    expect(await f.redeem(f.code)).toEqual({ status: "unavailable" });
  });

  it("lets the friend's invite lapse when the sharer deleted their account", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    await f.redeem(f.code);
    await f.backend.run(async (ctx) => {
      await ctx.db.patch(f.referrer.userId, { deleting: true });
    });
    await f.saveAt(30);
    await f.drain();
    expect(await f.invite()).toMatchObject({ status: "lapsed" });
    expect(revenueCat.posts).toEqual([]);
  });

  it("gives two months when two friends qualify a few seconds apart", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({ answers: ["dropped"] });
    vi.advanceTimersByTime(30_000);
    const second = await signedInUser(f.backend);

    await f.redeem(f.code);
    await f.redeem(f.code, second);
    await f.saveAt(30);
    await f.saveAt(30, second);
    await f.drain();

    const [dropped, first, next] = revenueCat.posts;
    expectAbout(dropped, f.joinedAt + 2 * DAY + 30 * DAY);
    expectAbout(first, f.joinedAt + 2 * DAY + 30 * DAY + 60_000);
    expect(next).toBe(first! + 30 * DAY);
    expect(await f.sharerView()).toMatchObject({ earnedMonths: 2 });
  });

  it("does not stack a friend's month on one RevenueCat refused", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({ answers: ["refused"] });
    vi.advanceTimersByTime(30_000);
    const second = await signedInUser(f.backend);

    await f.redeem(f.code);
    await f.redeem(f.code, second);
    await f.saveAt(30);
    await f.saveAt(30, second);
    await f.drain();

    const [refused, granted] = revenueCat.posts;
    expectAbout(refused, f.joinedAt + 2 * DAY + 30 * DAY);
    expectAbout(granted, f.joinedAt + 2 * DAY + 30_000 + 30 * DAY);
    const failed = await f.invite();
    expect(failed).toMatchObject({ status: "failed" });

    expect(await f.sharerView()).toMatchObject({
      pendingFriends: 0,
      earnedMonths: 1,
    });

    await f.backend.mutation(internal.invites.retryFailedReward, {
      inviteId: failed!._id,
    });
    await f.drain();
    expect(revenueCat.posts[2]).toBe(granted! + 30 * DAY);
    expect(await f.sharerView()).toMatchObject({ earnedMonths: 2 });
  });

  it("keeps the sharer's month when the friend deletes their account", async () => {
    const f = await fixture();
    stubRevenueCat();
    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();

    await f.friend.t.mutation(api.users.deleteCurrentUserAccount, {});
    await f.drain();

    expect(await f.sharerView()).toMatchObject({ earnedMonths: 1 });
    const row = await f.invite();
    expect(row).toMatchObject({ status: "rewarded" });
    expect(row?.friendId).toBeUndefined();
  });

  it("refuses a second code after the first sharer deleted their account", async () => {
    const f = await fixture();
    stubRevenueCat();
    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();

    await f.referrer.t.mutation(api.users.deleteCurrentUserAccount, {});
    await f.drain();
    expect(await f.invite()).toBeNull();

    const other = await signedInUser(f.backend);
    const { code } = await other.t.mutation(api.invites.createInviteCode, {});
    expect(await f.redeem(code)).toEqual({ status: "already_redeemed" });
    expect(await f.friend.t.query(api.invites.getInvite, {})).toMatchObject({
      redeemUntil: null,
    });
  });

  it("waits for a missing RevenueCat key and grants once it is set", async () => {
    const f = await fixture();
    vi.stubEnv("REVENUECAT_SECRET_API_KEY", "");
    const revenueCat = stubRevenueCat();
    await f.redeem(f.code);
    await f.saveAt(30);
    await settleFor(f, 3 * DAY);
    const waiting = await f.invite();
    expect(waiting).toMatchObject({ status: "granting" });
    expect(waiting?.claimedAt).toBeDefined();
    expect(await f.sharerView()).toMatchObject({ earnedMonths: 1 });

    vi.stubEnv("REVENUECAT_SECRET_API_KEY", "sk_test");
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    expect(revenueCat.posts).toHaveLength(1);
  });

  it("gives a full month when a refused reward is retried later", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({ answers: ["refused"] });
    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();
    const failed = await f.invite();
    expect(failed).toMatchObject({ status: "failed" });

    vi.advanceTimersByTime(20 * DAY);
    const retriedAt = Date.now();
    await f.backend.mutation(internal.invites.retryFailedReward, {
      inviteId: failed!._id,
    });
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    expect(revenueCat.posts).toHaveLength(2);
    expectAbout(revenueCat.posts[1], retriedAt + 30 * DAY);
  });

  it("retries a rate-limited grant on its own", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({ answers: ["rate_limited"] });
    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();

    expect(revenueCat.posts).toHaveLength(2);
    expect(await f.invite()).toMatchObject({ status: "rewarded" });
  });

  it("holds an uncertain grant and the sharer's next friend until RevenueCat answers", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({
      answers: ["lost"],
      readsDownAfterFirstPost: true,
    });
    vi.advanceTimersByTime(30_000);
    const second = await signedInUser(f.backend);
    await f.redeem(f.code);
    await f.redeem(f.code, second);
    await f.saveAt(30);
    await f.saveAt(30, second);
    await settleFor(f, 3 * DAY);
    expect(revenueCat.posts).toHaveLength(1);
    expect(await f.invite()).toMatchObject({ status: "granting" });

    revenueCat.control.readsDown = false;
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    const [landed, next] = revenueCat.posts;
    expect(revenueCat.posts).toHaveLength(2);
    expect(next).toBe(landed! + 30 * DAY);
  });

  it("gives the sharer Pro locally once a grant whose answer was lost is confirmed", async () => {
    const f = await fixture();
    stubRevenueCat({ answers: ["lost"] });
    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    const row = await f.backend.run((ctx) =>
      ctx.db
        .query("subscriptions")
        .withIndex("by_user", (q) => q.eq("userId", f.referrer.userId))
        .first(),
    );
    expect(row?.status).toBe("pro");
  });

  it("grants a full month from the attempt that finally lands", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({
      answers: ["dropped", "dropped", "dropped", "dropped", "dropped"],
    });
    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    expect(revenueCat.posts).toHaveLength(6);
    expectAbout(
      revenueCat.posts[5],
      revenueCat.posts[0]! + 60_000 + 10 * 60_000 + HOUR + 6 * HOUR + DAY,
    );
  });

  it("keeps a qualified reward that RevenueCat refused when the friend deletes their account", async () => {
    const f = await fixture();
    stubRevenueCat({ answers: ["refused"] });
    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();

    await f.friend.t.mutation(api.users.deleteCurrentUserAccount, {});
    await f.drain();

    const row = await f.invite();
    expect(row).toMatchObject({ status: "failed" });
    expect(row?.friendId).toBeUndefined();
  });

  it("counts a day-2 place save the friend deleted before the check", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    await f.redeem(f.code);
    const itemId = await f.saveAt(30);
    await f.friend.t.mutation(api.items.deleteItem, { id: itemId });
    await f.drain();

    expect(revenueCat.posts).toHaveLength(1);
    expect(await f.sharerView()).toMatchObject({ earnedMonths: 1 });
  });

  it("does not count a deleted day-2 save that had no place", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    await f.redeem(f.code);
    const itemId = await f.saveAt(30, f.friend, { status: "ready" });
    await f.friend.t.mutation(api.items.deleteItem, { id: itemId });
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "lapsed" });
    expect(revenueCat.posts).toEqual([]);
  });

  it("does not count a day-2 note or link whose reading found no place", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    await f.redeem(f.code);
    await f.saveAt(30, f.friend, { status: "ready", places: [] });
    await f.saveAt(31, f.friend, {
      type: "note",
      status: "ready",
      url: undefined,
      content: "Call mum",
    });
    await f.saveAt(32, f.friend, { status: "failed" });
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "lapsed" });
    expect(revenueCat.posts).toEqual([]);
  });

  it("checks again for a day-2 save still being read and counts its place", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    await f.redeem(f.code);
    const itemId = await f.saveAt(47.5, f.friend, {});
    await settleFor(f, f.joinedAt + 49 * HOUR - Date.now());
    expect(await f.invite()).toMatchObject({ status: "pending" });

    await f.finishReading(itemId, { places: ["Lupe's"] });
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    expect(revenueCat.posts).toHaveLength(1);
  });

  it("lapses once a day-2 save still being read ends with no place", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    await f.redeem(f.code);
    const itemId = await f.saveAt(47.5, f.friend, {});
    await settleFor(f, f.joinedAt + 49 * HOUR - Date.now());
    expect(await f.invite()).toMatchObject({ status: "pending" });

    await f.finishReading(itemId, {});
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "lapsed" });
    expect(revenueCat.posts).toEqual([]);
  });

  it("stops waiting for a day-2 save whose reading never ends", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    await f.redeem(f.code);
    await f.saveAt(47.5, f.friend, {});
    await settleFor(f, f.joinedAt + 71 * HOUR - Date.now());
    expect(await f.invite()).toMatchObject({ status: "pending" });

    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "lapsed" });
    expect(Date.now()).toBeLessThan(f.joinedAt + 74 * HOUR);
    expect(revenueCat.posts).toEqual([]);
  });

  it("counts a day-2 save made before the friend entered the code", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    await f.saveAt(26);
    vi.advanceTimersByTime(4 * HOUR);
    await f.redeem(f.code);
    await f.drain();

    expect(revenueCat.posts).toHaveLength(1);
    expect(await f.invite()).toMatchObject({ status: "rewarded" });
  });

  it("counts a day-2 save made before the code even if the friend deletes it", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    const itemId = await f.saveAt(26);
    vi.advanceTimersByTime(4 * HOUR);
    await f.redeem(f.code);
    await f.friend.t.mutation(api.items.deleteItem, { id: itemId });
    await f.drain();

    expect(revenueCat.posts).toHaveLength(1);
    expect(await f.invite()).toMatchObject({ status: "rewarded" });
  });

  it("does not count the places a saved list adds on day 2", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    vi.advanceTimersByTime(30_000);
    const friend = await signedInUser(f.backend, { pro: true });
    const joinedAt = await f.backend.run(
      async (ctx) => (await ctx.db.get(friend.userId))!._creationTime,
    );
    await f.redeem(f.code, friend);
    vi.advanceTimersByTime(joinedAt + 10 * HOUR - Date.now());
    const listId = await f.backend.run(
      async (ctx) =>
        await insertSave(ctx, {
          userId: friend.userId,
          type: "link",
          status: "ready",
          processingRunId: "list-run",
          url: "https://maps.app.goo.gl/list",
          tags: [],
          searchText: "",
        }),
    );
    vi.advanceTimersByTime(20 * HOUR);
    const added = await f.backend.mutation(internal.items.addPlaceListParts, {
      itemId: listId,
      runId: "list-run",
      parts: [
        {
          title: "Tacos",
          cities: [],
          places: ["Lupe's"],
          pins: [],
          content: "",
        },
        { title: "Coffee", cities: [], places: [], pins: [], content: "" },
      ],
    });
    expect(added).toBe(2);
    const parts = await f.backend.run((ctx) =>
      ctx.db
        .query("items")
        .withIndex("by_user", (q) => q.eq("userId", friend.userId))
        .collect(),
    );
    expect(parts.some((part) => part.places?.includes("Lupe's"))).toBe(true);
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "lapsed" });
    expect(revenueCat.posts).toEqual([]);
  });

  it("ignores a grant attempt that a newer attempt replaced", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({ answers: ["dropped"] });
    await f.redeem(f.code);
    await f.saveAt(30);
    for (const step of [18 * HOUR, 1, 1]) {
      vi.advanceTimersByTime(step);
      await f.backend.finishInProgressScheduledFunctions();
    }
    const waiting = await f.invite();
    expect(waiting).toMatchObject({ status: "granting", grantRun: 2 });
    expect(revenueCat.posts).toHaveLength(1);

    await f.backend.action(internal.invites.grantReward, {
      inviteId: waiting!._id,
      run: 1,
      attempt: 0,
    });
    await f.backend.mutation(internal.invites.finishGrant, {
      inviteId: waiting!._id,
      run: 1,
      attempt: 0,
      step: { kind: "refused" },
    });

    expect(revenueCat.posts).toHaveLength(1);
    expect(await f.invite()).toEqual(waiting);
    await f.drain();
    expect(revenueCat.posts).toHaveLength(2);
    expect(await f.invite()).toMatchObject({ status: "rewarded" });
  });

  it("rewards a grant only once RevenueCat shows it after a stale read", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({ staleReadsAfterPost: 1 });
    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();

    expect(revenueCat.posts).toHaveLength(1);
    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    const sub = await f.backend.run((ctx) =>
      ctx.db
        .query("subscriptions")
        .withIndex("by_user", (q) => q.eq("userId", f.referrer.userId))
        .unique(),
    );
    expect(sub).toMatchObject({ status: "pro" });
    expect(sub!.expiresAt).toBeGreaterThanOrEqual(
      revenueCat.posts[0]! - 60_000,
    );
  });

  it("grants one month when reads stay stale past a repeat RevenueCat ignores", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({
      staleReadsAfterPost: 2,
      ignoreRepostWithinMs: 2 * HOUR,
    });
    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    const first = revenueCat.posts[0]!;
    expect(Math.max(...revenueCat.posts) - first).toBeLessThan(DAY);
  });

  it("does not post a grant for a sharer who starts deleting their account mid-read", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    const read = revenueCat.fetchMock.getMockImplementation()!;
    revenueCat.fetchMock.mockImplementation(async (url, init) => {
      if (init?.method !== "POST") {
        await f.backend.run((ctx) =>
          ctx.db.patch(f.referrer.userId, { deleting: true }),
        );
      }
      return await read(url, init);
    });
    await f.redeem(f.code);
    await f.saveAt(30);
    await settleFor(f, 3 * DAY);

    expect(revenueCat.posts).toHaveLength(0);
  });

  it("rewards a delivered month whose term ended while RevenueCat could not be read", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({
      answers: ["lost"],
      readsDownAfterFirstPost: true,
    });
    await f.redeem(f.code);
    await f.saveAt(30);
    await settleFor(f, 33 * DAY);
    expect(await f.invite()).toMatchObject({ status: "granting" });

    revenueCat.control.readsDown = false;
    await settleFor(f, 3 * DAY);

    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    expect(revenueCat.posts).toHaveLength(1);
  });

  it("grants one month when a refund lowers the end between attempts", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({
      paid: { until: f.joinedAt + 90 * DAY, renewing: false },
      answers: ["dropped", "lost"],
      refundAfterFirstPost: true,
    });
    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    expect(revenueCat.posts).toHaveLength(2);
    expect(revenueCat.posts[1]!).toBeLessThan(revenueCat.posts[0]!);
  });

  it("syncs a later month still running when reads come back after the lowest end", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({
      answers: ["dropped", "lost"],
      planAfterFirstPost: { until: f.joinedAt + 90 * DAY, renewing: false },
    });
    const answer = revenueCat.fetchMock.getMockImplementation()!;
    revenueCat.fetchMock.mockImplementation(async (url, init) => {
      const response = await answer(url, init);
      if (init?.method === "POST" && revenueCat.posts.length === 2) {
        revenueCat.control.readsDown = true;
      }
      return response;
    });
    await f.redeem(f.code);
    await f.saveAt(30);
    await settleFor(f, 33 * DAY);
    expect(await f.invite()).toMatchObject({ status: "granting" });

    revenueCat.control.readsDown = false;
    await settleFor(f, 3 * DAY);

    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    expect(revenueCat.posts).toHaveLength(2);
    const sub = await f.backend.run((ctx) =>
      ctx.db
        .query("subscriptions")
        .withIndex("by_user", (q) => q.eq("userId", f.referrer.userId))
        .unique(),
    );
    expect(sub).toMatchObject({ status: "pro" });
    expect(sub!.expiresAt).toBeGreaterThanOrEqual(
      revenueCat.posts[1]! - 60_000,
    );
  });

  it("confirms the sharer's own Pro through the later month that landed", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({
      answers: ["dropped", "lost"],
      planAfterFirstPost: { until: f.joinedAt + 90 * DAY, renewing: false },
    });
    const blockedUntil = f.joinedAt + 51 * HOUR;
    await f.backend.run(async (ctx) => {
      await ctx.db.insert("subscriptions", {
        userId: f.referrer.userId,
        status: "pro",
        expiresAt: f.joinedAt + 90 * DAY,
        eventTimestampMs: blockedUntil,
        updatedAt: Date.now(),
      });
    });
    await f.redeem(f.code);
    await f.saveAt(30);
    await settleFor(f, f.joinedAt + 50 * HOUR - Date.now());
    expect(await f.invite()).toMatchObject({ status: "granting" });

    await f.drain();
    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    expect(revenueCat.posts).toHaveLength(2);
    const sub = await f.backend.run((ctx) =>
      ctx.db
        .query("subscriptions")
        .withIndex("by_user", (q) => q.eq("userId", f.referrer.userId))
        .unique(),
    );
    expect(sub!.expiresAt).toBeGreaterThanOrEqual(
      revenueCat.posts[1]! - 60_000,
    );
  });

  it("stacks the next friend's month on a grant RevenueCat was slow to show", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({ staleReadsAfterPost: 2 });
    vi.advanceTimersByTime(30_000);
    const second = await signedInUser(f.backend);
    await f.redeem(f.code);
    await f.redeem(f.code, second);
    await f.saveAt(30);
    await f.saveAt(30, second);
    await f.drain();

    const last = revenueCat.posts.at(-1)!;
    const before = Math.max(...revenueCat.posts.slice(0, -1));
    expect(last).toBe(before + 30 * DAY);
    expect(await f.sharerView()).toMatchObject({ earnedMonths: 2 });
  });

  it("waits to reward until the sharer's Shelvr subscription covers the month", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    await f.redeem(f.code);
    await f.saveAt(30);
    const blockedUntil = f.joinedAt + 51 * HOUR;
    await f.backend.run(async (ctx) => {
      await ctx.db.insert("subscriptions", {
        userId: f.referrer.userId,
        status: "lapsed",
        expiresAt: 0,
        eventTimestampMs: blockedUntil,
        updatedAt: Date.now(),
      });
    });
    await settleFor(f, f.joinedAt + 50 * HOUR - Date.now());
    expect(revenueCat.posts).toHaveLength(1);
    expect(await f.invite()).toMatchObject({ status: "granting" });

    await f.drain();
    expect(await f.invite()).toMatchObject({ status: "rewarded" });
    expect(revenueCat.posts).toHaveLength(1);
  });

  it("does not reward a production sharer whose Pro comes from the Test Store", async () => {
    vi.stubEnv("CONVEX_SITE_URL", "https://amiable-setter-120.convex.site");
    const f = await fixture();
    const posts: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          posts.push(init.body);
          return Response.json({});
        }
        return Response.json({
          request_date_ms: Date.now(),
          subscriber: {
            entitlements: {
              "Shelvr Pro": {
                product_identifier: "test_lifetime",
                expires_date: null,
              },
            },
            subscriptions: {},
            non_subscriptions: {
              test_lifetime: [{ store: "test_store" }],
            },
          },
        });
      }),
    );
    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();

    expect(await f.invite()).toMatchObject({ status: "failed" });
    expect(posts).toEqual([]);
  });

  it("resumes a sharer's grants when a grant job was lost", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    vi.advanceTimersByTime(30_000);
    const second = await signedInUser(f.backend);
    await f.redeem(f.code);
    await f.redeem(f.code, second);
    await f.saveAt(30);
    await f.saveAt(30, second);
    vi.advanceTimersByTime(48 * HOUR - 30 * HOUR);
    await f.backend.finishInProgressScheduledFunctions();
    await f.backend.run(async (ctx) => {
      for (const job of await ctx.db.system
        .query("_scheduled_functions")
        .collect()) {
        if (job.state.kind === "pending" && job.name.includes("grantReward")) {
          await ctx.scheduler.cancel(job._id);
        }
      }
    });
    await f.drain();
    expect(revenueCat.posts).toHaveLength(0);

    vi.advanceTimersByTime(2 * HOUR);
    const legacy = await signedInUser(f.backend);
    await f.backend.run(async (ctx) => {
      await ctx.db.insert("inviteCodes", {
        userId: legacy.userId,
        code: "ABCDEFGH",
      });
      await ctx.db.insert("invites", {
        referrerId: legacy.userId,
        status: "pending",
      });
    });
    await f.backend.mutation(internal.invites.resumeStalledGrants, {});
    await f.drain();

    expect(revenueCat.posts).toHaveLength(2);
    expect(await f.sharerView()).toMatchObject({ earnedMonths: 2 });
    expect(await legacy.t.query(api.invites.getInvite, {})).toMatchObject({
      pendingFriends: 1,
    });
  });
});
