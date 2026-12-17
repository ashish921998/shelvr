import { v } from "convex/values";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { authedMutation, authedQuery, liveOwner } from "./model/auth";
import {
  dayTwoWindow,
  INVITE_REDEEM_WINDOW_MS,
  INVITE_YEAR_MS,
  INVITE_YEARLY_CAP,
  newInviteCode,
  normalizeInviteCode,
  rewardCoverUntil,
} from "./model/invite";
import { logEvent } from "./model/log";
import { rateLimiter } from "./model/rateLimiter";
import { revenueCat, revenueCatSecretKey } from "./model/revenuecatPromo";
import { reconcileRevenueCatCustomers } from "./model/revenuecatReconcile";

const COUNT_LIMIT = 100;
const CODE_TRIES = 5;
const COVER_SLACK_MS = 60_000;
const GRANT_RETRY_MS = [60_000, 10 * 60_000, 60 * 60_000];

const redeemStatus = v.union(
  v.literal("applied"),
  v.literal("not_found"),
  v.literal("own_code"),
  v.literal("already_redeemed"),
  v.literal("too_late"),
  v.literal("try_later"),
  v.literal("unavailable"),
);

function invitesEnabled(): boolean {
  return env.INVITES_ENABLED === "true";
}

export const getInvite = authedQuery({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      code: v.union(v.string(), v.null()),
      redeemUntil: v.union(v.number(), v.null()),
      earnedMonths: v.number(),
      pendingFriends: v.number(),
    }),
  ),
  handler: async (ctx) => {
    if (!invitesEnabled()) return null;
    const { userId } = ctx;
    const user = await ctx.db.get(userId);
    const code = await ctx.db
      .query("inviteCodes")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    const redeemed = await ctx.db
      .query("invites")
      .withIndex("by_friend", (q) => q.eq("friendId", userId))
      .first();
    const rewarded = await ctx.db
      .query("invites")
      .withIndex("by_referrer_and_status", (q) =>
        q.eq("referrerId", userId).eq("status", "rewarded"),
      )
      .take(COUNT_LIMIT);
    const pending = await ctx.db
      .query("invites")
      .withIndex("by_referrer_and_status", (q) =>
        q.eq("referrerId", userId).eq("status", "pending"),
      )
      .take(COUNT_LIMIT);
    return {
      code: code?.code ?? null,
      redeemUntil:
        redeemed === null && user !== null
          ? user._creationTime + INVITE_REDEEM_WINDOW_MS
          : null,
      earnedMonths: rewarded.length,
      pendingFriends: pending.length,
    };
  },
});

export const createInviteCode = authedMutation({
  args: {},
  returns: v.object({ code: v.string() }),
  handler: async (ctx) => {
    if (!invitesEnabled()) throw new Error("Invites are not available");
    const { userId } = ctx;
    const existing = await ctx.db
      .query("inviteCodes")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (existing !== null) return { code: existing.code };
    for (let attempt = 0; attempt < CODE_TRIES; attempt++) {
      const code = newInviteCode();
      const taken = await ctx.db
        .query("inviteCodes")
        .withIndex("by_code", (q) => q.eq("code", code))
        .first();
      if (taken === null) {
        await ctx.db.insert("inviteCodes", { userId, code });
        return { code };
      }
    }
    throw new Error("Could not make an invite code");
  },
});

export const redeemInviteCode = authedMutation({
  args: { code: v.string() },
  returns: v.object({ status: redeemStatus }),
  handler: async (ctx, args) => {
    if (!invitesEnabled()) return { status: "unavailable" as const };
    const { userId } = ctx;
    const limit = await rateLimiter.limit(ctx, "inviteRedeem", {
      key: userId,
    });
    if (!limit.ok) return { status: "try_later" as const };
    const code = normalizeInviteCode(args.code);
    const owner =
      code === null
        ? null
        : await ctx.db
            .query("inviteCodes")
            .withIndex("by_code", (q) => q.eq("code", code))
            .first();
    if (owner === null) return { status: "not_found" as const };
    if (owner.userId === userId) return { status: "own_code" as const };
    const referrer = await liveOwner(ctx, owner.userId);
    if (referrer === null) return { status: "not_found" as const };
    const earlier = await ctx.db
      .query("invites")
      .withIndex("by_friend", (q) => q.eq("friendId", userId))
      .first();
    if (earlier !== null) return { status: "already_redeemed" as const };
    const user = await liveOwner(ctx, userId);
    const now = Date.now();
    if (user === null || now > user._creationTime + INVITE_REDEEM_WINDOW_MS) {
      return { status: "too_late" as const };
    }
    const checkAt = Math.max(now, dayTwoWindow(user._creationTime).until);
    const inviteId = await ctx.db.insert("invites", {
      referrerId: referrer._id,
      friendId: userId,
      status: "pending",
      checkAt,
    });
    await ctx.scheduler.runAt(checkAt, internal.invites.checkInvite, {
      inviteId,
    });
    logEvent("info", "invite_redeemed", {});
    return { status: "applied" as const };
  },
});

export const checkInvite = internalMutation({
  args: { inviteId: v.id("invites") },
  returns: v.null(),
  handler: async (ctx, { inviteId }) => {
    const invite = await ctx.db.get(inviteId);
    if (invite === null || invite.status !== "pending") return null;
    const friend =
      invite.friendId === undefined
        ? null
        : await liveOwner(ctx, invite.friendId);
    const referrer = await liveOwner(ctx, invite.referrerId);
    if (friend === null || referrer === null) {
      await ctx.db.patch(inviteId, { status: "lapsed" });
      logEvent("info", "invite_lapsed", { reason: "account_gone" });
      return null;
    }
    const { from, until } = dayTwoWindow(friend._creationTime);
    const dayTwoSave = await ctx.db
      .query("items")
      .withIndex("by_user", (q) =>
        q
          .eq("userId", friend._id)
          .gte("_creationTime", from)
          .lt("_creationTime", until),
      )
      .first();
    if (dayTwoSave === null) {
      await ctx.db.patch(inviteId, { status: "lapsed" });
      logEvent("info", "invite_lapsed", { reason: "no_day_two_save" });
      return null;
    }
    await claimMonth(ctx, inviteId, referrer._id);
    return null;
  },
});

async function claimMonth(
  ctx: MutationCtx,
  inviteId: Id<"invites">,
  referrerId: Id<"users">,
): Promise<void> {
  const now = Date.now();
  const claimed = await ctx.db
    .query("invites")
    .withIndex("by_referrer_and_claimedAt", (q) =>
      q.eq("referrerId", referrerId).gte("claimedAt", now - INVITE_YEAR_MS),
    )
    .take(INVITE_YEARLY_CAP);
  if (claimed.length >= INVITE_YEARLY_CAP) {
    await ctx.db.patch(inviteId, { status: "capped" });
    logEvent("info", "invite_capped", {});
    return;
  }
  await ctx.db.patch(inviteId, { status: "granting", claimedAt: now });
  await ctx.scheduler.runAfter(0, internal.invites.grantReward, {
    inviteId,
    attempt: 0,
  });
}

export const retryFailedReward = internalMutation({
  args: { inviteId: v.id("invites") },
  returns: v.null(),
  handler: async (ctx, { inviteId }) => {
    const invite = await ctx.db.get(inviteId);
    if (invite === null || invite.status !== "failed") return null;
    await claimMonth(ctx, inviteId, invite.referrerId);
    return null;
  },
});

export const grantTarget = internalQuery({
  args: { inviteId: v.id("invites") },
  returns: v.union(
    v.null(),
    v.object({
      referrerId: v.id("users"),
      coverUntil: v.optional(v.number()),
    }),
  ),
  handler: async (ctx, { inviteId }) => {
    const invite = await ctx.db.get(inviteId);
    if (invite === null || invite.status !== "granting") return null;
    if ((await liveOwner(ctx, invite.referrerId)) === null) return null;
    return {
      referrerId: invite.referrerId,
      ...(invite.coverUntil === undefined
        ? {}
        : { coverUntil: invite.coverUntil }),
    };
  },
});

export const reserveMonth = internalMutation({
  args: { inviteId: v.id("invites"), proUntil: v.number() },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, { inviteId, proUntil }) => {
    const invite = await ctx.db.get(inviteId);
    if (invite === null || invite.status !== "granting") return null;
    if (invite.coverUntil !== undefined) return invite.coverUntil;
    const latest = await ctx.db
      .query("invites")
      .withIndex("by_referrer_and_coverUntil", (q) =>
        q.eq("referrerId", invite.referrerId),
      )
      .order("desc")
      .first();
    const coverUntil = rewardCoverUntil(
      Date.now(),
      Math.max(proUntil, latest?.coverUntil ?? 0),
    );
    await ctx.db.patch(inviteId, { coverUntil });
    return coverUntil;
  },
});

export const settleGrant = internalMutation({
  args: {
    inviteId: v.id("invites"),
    outcome: v.union(
      v.literal("rewarded"),
      v.literal("refused"),
      v.literal("failed"),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { inviteId, outcome }) => {
    const invite = await ctx.db.get(inviteId);
    if (invite === null || invite.status !== "granting") return null;
    if (outcome === "rewarded") {
      await ctx.db.patch(inviteId, { status: "rewarded" });
      logEvent("info", "invite_rewarded", {});
      return null;
    }
    await ctx.db.patch(inviteId, {
      status: "failed",
      claimedAt: undefined,
      ...(outcome === "refused" ? { coverUntil: undefined } : {}),
    });
    logEvent("error", "invite_failed", { outcome });
    return null;
  },
});

type GrantOutcome =
  | "rewarded"
  | "refused"
  | "failed"
  | "unanswered"
  | "stopped";

async function grantOnce(
  ctx: ActionCtx,
  inviteId: Id<"invites">,
  target: { referrerId: Id<"users">; coverUntil?: number },
  key: string,
): Promise<GrantOutcome> {
  const { referrerId } = target;
  const [read] = await reconcileRevenueCatCustomers(
    ctx,
    [referrerId],
    Date.now(),
    { grantOnly: true, apiKey: key },
  );
  if (read?.status === "lifetime") return "rewarded";
  const expiry =
    read === undefined || read.status === "lapsed" ? 0 : read.expiresAt;
  if (
    target.coverUntil !== undefined &&
    expiry >= target.coverUntil - COVER_SLACK_MS
  ) {
    return "rewarded";
  }
  const coverUntil: number | null =
    target.coverUntil ??
    (await ctx.runMutation(internal.invites.reserveMonth, {
      inviteId,
      proUntil: expiry,
    }));
  if (coverUntil === null) return "stopped";
  const entitlement = env.REVENUECAT_ENTITLEMENT_ID || "Shelvr Pro";
  const post = await revenueCat(
    `subscribers/${encodeURIComponent(referrerId)}/entitlements/${encodeURIComponent(entitlement)}/promotional`,
    key,
    { method: "POST", body: { end_time_ms: coverUntil } },
    "invite_reward_request_failed",
  );
  if (post === "refused") return "refused";
  if (post === "unanswered") return "unanswered";
  await reconcileRevenueCatCustomers(ctx, [referrerId], Date.now(), {
    grantOnly: true,
    apiKey: key,
  });
  return "rewarded";
}

export const grantReward = internalAction({
  args: { inviteId: v.id("invites"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { inviteId, attempt }): Promise<null> => {
    const target = await ctx.runQuery(internal.invites.grantTarget, {
      inviteId,
    });
    if (target === null) return null;
    const key = revenueCatSecretKey();
    let outcome: GrantOutcome;
    try {
      outcome =
        key === undefined
          ? "failed"
          : await grantOnce(ctx, inviteId, target, key);
    } catch {
      outcome = "unanswered";
    }
    if (outcome === "stopped") return null;
    const retryMs = GRANT_RETRY_MS[attempt];
    if (outcome === "unanswered" && retryMs !== undefined) {
      await ctx.scheduler.runAfter(retryMs, internal.invites.grantReward, {
        inviteId,
        attempt: attempt + 1,
      });
      return null;
    }
    await ctx.runMutation(internal.invites.settleGrant, {
      inviteId,
      outcome:
        outcome === "rewarded" || outcome === "refused" ? outcome : "failed",
    });
    return null;
  },
});
