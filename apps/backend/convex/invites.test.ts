// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import {
  insertSave,
  newConvexTest,
  revenuecatSnapshot,
  signedInUser,
} from "./test.setup";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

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

function stubRevenueCat({
  paidUntil = 0,
  answerFirstPost = true,
}: { paidUntil?: number; answerFirstPost?: boolean } = {}) {
  let promoUntil = 0;
  const posts: number[] = [];
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      promoUntil = (JSON.parse(init.body as string) as { end_time_ms: number })
        .end_time_ms;
      posts.push(promoUntil);
      const answered = answerFirstPost || posts.length > 1;
      return answered ? Response.json({}) : new Response(null, { status: 503 });
    }
    const until = Math.max(paidUntil, promoUntil);
    if (until <= Date.now()) return Response.json(revenuecatSnapshot());
    return Response.json(
      revenuecatSnapshot({
        productId:
          promoUntil > paidUntil ? "rc_promo_Shelvr_Pro_custom" : "pro_monthly",
        expiresAt: until,
      }),
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return { posts, fetchMock };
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
  const saveAt = async (hoursAfterJoining: number) => {
    vi.advanceTimersByTime(joinedAt + hoursAfterJoining * HOUR - Date.now());
    await backend.run(async (ctx) => {
      await insertSave(ctx, {
        userId: friend.userId,
        type: "link",
        status: "processing",
        processingRunId: "seed-run",
        processingStartedAt: Date.now(),
        url: "https://example.com/place",
        tags: [],
        searchText: "",
      });
    });
  };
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
    drain,
    invite,
    sharerView,
  };
}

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

    expect(revenueCat.posts).toEqual([f.joinedAt + 2 * DAY + 30 * DAY]);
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

  it("starts the month when the sharer's current Pro ends", async () => {
    const f = await fixture();
    const paidUntil = f.joinedAt + 100 * DAY;
    const revenueCat = stubRevenueCat({ paidUntil });

    await f.redeem(`https://shelvr.app/invite/${f.code}`);
    await f.saveAt(40);
    await f.drain();

    expect(revenueCat.posts).toEqual([paidUntil + 30 * DAY]);
  });

  it("grants once when RevenueCat took the grant but its answer was lost", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat({ answerFirstPost: false });

    await f.redeem(f.code);
    await f.saveAt(30);
    await f.drain();

    expect(revenueCat.posts).toHaveLength(1);
    expect(await f.invite()).toMatchObject({ status: "rewarded" });
  });

  it("stops at 12 months in a year", async () => {
    const f = await fixture();
    const revenueCat = stubRevenueCat();
    await f.backend.run(async (ctx) => {
      for (let i = 0; i < 12; i++) {
        const other = await ctx.db.insert("users", {});
        await ctx.db.insert("invites", {
          userId: other,
          referrerId: f.referrer.userId,
          status: "rewarded",
          checkAt: Date.now(),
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
        .withIndex("by_user", (q) => q.eq("userId", f.friend.userId))
        .unique(),
    );
    expect(capped).toMatchObject({ status: "capped" });
    expect(revenueCat.posts).toEqual([]);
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
});
