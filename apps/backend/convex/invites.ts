import { v } from "convex/values";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { authedMutation, authedQuery, liveOwner } from "./model/auth";
import { isDevDeployment } from "./model/deployment";
import {
  afterGrant,
  DAY_TWO_READING_WAIT_MS,
  DAY_TWO_RECHECK_MS,
  dayTwoWindow,
  friendDayTwoSave,
  INVITE_REDEEM_WINDOW_MS,
  INVITE_YEAR_MS,
  INVITE_YEARLY_CAP,
  invitesEnabled,
  newInviteCode,
  normalizeInviteCode,
  rewardCoverUntil,
} from "./model/invite";
import type { GrantStep } from "./model/invite";
import { logEvent } from "./model/log";
import { rateLimiter } from "./model/rateLimiter";
import {
  grantPromotional,
  PROMOTIONAL_SLACK_MS,
  readCustomer,
  revenueCatEntitlement,
  revenueCatSecretKey,
} from "./model/revenuecatApi";
import { grantedByTestStore, parseSharerAccess } from "./model/revenuecat";
import { reconcileRevenueCatCustomers } from "./model/revenuecatReconcile";

const COUNT_LIMIT = 100;
const CODE_TRIES = 5;
const STALL_GRACE_MS = 60 * 60_000;
const STALL_BATCH = 100;

const redeemStatus = v.union(
  v.literal("applied"),
  v.literal("not_found"),
  v.literal("own_code"),
  v.literal("already_redeemed"),
  v.literal("too_late"),
  v.literal("try_later"),
  v.literal("unavailable"),
);

export const getInvite = authedQuery({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      code: v.union(v.string(), v.null()),
      redeemUntil: v.union(v.number(), v.null()),
      earnedMonths: v.number(),
      pendingFriends: v.number(),
      yearlyCap: v.number(),
      claimedThisYear: v.number(),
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
    const rewarded = await ctx.db
      .query("invites")
      .withIndex("by_referrer_and_status", (q) =>
        q.eq("referrerId", userId).eq("status", "rewarded"),
      )
      .take(COUNT_LIMIT);
    const banked = await ctx.db
      .query("invites")
      .withIndex("by_referrer_and_status", (q) =>
        q.eq("referrerId", userId).eq("status", "granting"),
      )
      .take(COUNT_LIMIT);
    const pending = await ctx.db
      .query("invites")
      .withIndex("by_referrer_and_status", (q) =>
        q.eq("referrerId", userId).eq("status", "pending"),
      )
      .take(COUNT_LIMIT);
    const claimedThisYear = await ctx.db
      .query("invites")
      .withIndex("by_referrer_and_claimedAt", (q) =>
        q
          .eq("referrerId", userId)
          .gte("claimedAt", Date.now() - INVITE_YEAR_MS),
      )
      .take(INVITE_YEARLY_CAP);
    return {
      code: code?.code ?? null,
      redeemUntil:
        user !== null && user.inviteRedeemedAt === undefined
          ? user._creationTime + INVITE_REDEEM_WINDOW_MS
          : null,
      earnedMonths: rewarded.length + banked.length,
      pendingFriends: pending.length,
      yearlyCap: INVITE_YEARLY_CAP,
      claimedThisYear: claimedThisYear.filter(
        (invite) =>
          invite.status === "rewarded" || invite.status === "granting",
      ).length,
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
    const user = await liveOwner(ctx, userId);
    if (user?.inviteRedeemedAt !== undefined) {
      return { status: "already_redeemed" as const };
    }
    const now = Date.now();
    if (user === null || now > user._creationTime + INVITE_REDEEM_WINDOW_MS) {
      return { status: "too_late" as const };
    }
    const { until } = dayTwoWindow(user._creationTime);
    const inviteId = await ctx.db.insert("invites", {
      referrerId: referrer._id,
      friendId: userId,
      status: "pending",
    });
    await ctx.db.patch(userId, { inviteRedeemedAt: now });
    await ctx.scheduler.runAt(
      Math.max(now, until),
      internal.invites.checkInvite,
      { inviteId },
    );
    logEvent("info", "invite_redeemed", {});
    return { status: "applied" as const };
  },
});

export const checkInvite = internalMutation({
  args: { inviteId: v.id("invites") },
  returns: v.null(),
  handler: async (ctx, { inviteId }) => {
    const invite = await ctx.db.get(inviteId);
    if (invite?.status !== "pending" || invite.friendId === undefined) {
      return null;
    }
    const friend = await liveOwner(ctx, invite.friendId);
    const referrer = await liveOwner(ctx, invite.referrerId);
    if (friend === null || referrer === null) {
      await ctx.db.patch(inviteId, { status: "lapsed" });
      logEvent("info", "invite_lapsed", { reason: "account_gone" });
      return null;
    }
    const save =
      invite.dayTwoSaveAt === undefined
        ? await friendDayTwoSave(ctx, friend)
        : "counts";
    const now = Date.now();
    const { until } = dayTwoWindow(friend._creationTime);
    if (save === "reading" && now < until + DAY_TWO_READING_WAIT_MS) {
      await ctx.scheduler.runAt(
        now + DAY_TWO_RECHECK_MS,
        internal.invites.checkInvite,
        { inviteId },
      );
      return null;
    }
    if (save !== "counts") {
      await ctx.db.patch(inviteId, { status: "lapsed" });
      logEvent("info", "invite_lapsed", { reason: "no_day_two_save" });
      return null;
    }
    await claimMonth(ctx, invite);
    return null;
  },
});

async function claimMonth(
  ctx: MutationCtx,
  invite: Doc<"invites">,
): Promise<void> {
  const { _id: inviteId, referrerId } = invite;
  const now = Date.now();
  if (invite.claimedAt === undefined) {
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
  }
  const inFlight = await nextGrant(ctx, referrerId);
  await ctx.db.patch(inviteId, {
    status: "granting",
    claimedAt: invite.claimedAt ?? now,
  });
  if (inFlight === null) await scheduleGrant(ctx, invite, now, 0);
}

async function scheduleGrant(
  ctx: MutationCtx,
  invite: Doc<"invites">,
  at: number,
  attempt: number,
): Promise<void> {
  const run = (invite.grantRun ?? 0) + 1;
  await ctx.db.patch(invite._id, { grantRun: run, grantDueAt: at });
  await ctx.scheduler.runAt(at, internal.invites.grantReward, {
    inviteId: invite._id,
    run,
    attempt,
  });
}

async function nextGrant(
  ctx: MutationCtx,
  referrerId: Id<"users">,
): Promise<Doc<"invites"> | null> {
  return await ctx.db
    .query("invites")
    .withIndex("by_referrer_and_status", (q) =>
      q.eq("referrerId", referrerId).eq("status", "granting"),
    )
    .first();
}

async function grantingRun(
  ctx: QueryCtx,
  inviteId: Id<"invites">,
  run: number,
): Promise<Doc<"invites"> | null> {
  const invite = await ctx.db.get(inviteId);
  return invite?.status === "granting" && invite.grantRun === run
    ? invite
    : null;
}

export const retryFailedReward = internalMutation({
  args: { inviteId: v.id("invites") },
  returns: v.null(),
  handler: async (ctx, { inviteId }) => {
    const invite = await ctx.db.get(inviteId);
    if (invite === null || invite.status !== "failed") return null;
    await claimMonth(ctx, invite);
    return null;
  },
});

export const grantTarget = internalQuery({
  args: { inviteId: v.id("invites"), run: v.number() },
  returns: v.union(
    v.null(),
    v.object({
      referrerId: v.id("users"),
      coverUntil: v.optional(v.number()),
    }),
  ),
  handler: async (ctx, { inviteId, run }) => {
    const invite = await grantingRun(ctx, inviteId, run);
    if (invite === null) return null;
    if ((await liveOwner(ctx, invite.referrerId)) === null) return null;
    return { referrerId: invite.referrerId, coverUntil: invite.coverUntil };
  },
});

export const setCover = internalMutation({
  args: { inviteId: v.id("invites"), run: v.number(), coverUntil: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { inviteId, run, coverUntil }) => {
    const invite = await grantingRun(ctx, inviteId, run);
    if (invite === null) return false;
    if ((await liveOwner(ctx, invite.referrerId)) === null) return false;
    await ctx.db.patch(inviteId, {
      coverUntil: Math.min(invite.coverUntil ?? coverUntil, coverUntil),
    });
    return true;
  },
});

const grantStep = v.union(
  v.object({ kind: v.literal("rewarded") }),
  v.object({ kind: v.literal("refused") }),
  v.object({ kind: v.literal("wait"), renewsAt: v.number() }),
  v.object({ kind: v.literal("retry") }),
);

export const finishGrant = internalMutation({
  args: {
    inviteId: v.id("invites"),
    run: v.number(),
    attempt: v.number(),
    step: grantStep,
  },
  returns: v.null(),
  handler: async (ctx, { inviteId, run, attempt, step }) => {
    const invite = await grantingRun(ctx, inviteId, run);
    if (invite === null) return null;
    if ((await liveOwner(ctx, invite.referrerId)) === null) return null;
    const next = afterGrant(step, attempt, Date.now());
    if (next.kind === "schedule") {
      if (next.stalled) logEvent("error", "invite_grant_stalled", {});
      await scheduleGrant(ctx, invite, next.at, next.attempt);
      return null;
    }
    if (next.status === "rewarded") {
      await ctx.db.patch(inviteId, {
        status: "rewarded",
        grantDueAt: undefined,
      });
      logEvent("info", "invite_rewarded", {});
    } else {
      await ctx.db.patch(inviteId, {
        status: "failed",
        coverUntil: undefined,
        grantDueAt: undefined,
      });
      logEvent("error", "invite_failed", {
        outcome: "refused",
        invite_id: inviteId,
      });
    }
    const queued = await nextGrant(ctx, invite.referrerId);
    if (queued !== null) await scheduleGrant(ctx, queued, Date.now(), 0);
    return null;
  },
});

export const resumeStalledGrants = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const overdue = await ctx.db
      .query("invites")
      .withIndex("by_status_and_grantDueAt", (q) =>
        q
          .eq("status", "granting")
          .gt("grantDueAt", 0)
          .lt("grantDueAt", now - STALL_GRACE_MS),
      )
      .take(STALL_BATCH);
    for (const invite of overdue) {
      await scheduleGrant(ctx, invite, now, 0);
      logEvent("warn", "invite_grant_resumed", {});
    }
    return null;
  },
});

type GrantRun = {
  inviteId: Id<"invites">;
  run: number;
  referrerId: Id<"users">;
  coverUntil?: number;
};

async function grantOnce(
  ctx: ActionCtx,
  grant: GrantRun,
  key: string,
): Promise<GrantStep | null> {
  const { referrerId } = grant;
  const read = await readCustomer(referrerId, key);
  if (!read.ok) return { kind: "retry" };
  const entitlement = revenueCatEntitlement();
  if (!isDevDeployment() && grantedByTestStore(read.body, entitlement)) {
    logEvent("warn", "invite_reward_test_store", {});
    return { kind: "refused" };
  }
  const access = parseSharerAccess(read.body, entitlement);
  if (access.kind === "lifetime") return { kind: "rewarded" };
  if (
    grant.coverUntil !== undefined &&
    access.promoUntil >= grant.coverUntil - PROMOTIONAL_SLACK_MS
  ) {
    if (access.promoUntil <= Date.now()) {
      return { kind: "rewarded" };
    }
    return await confirmGranted(ctx, referrerId, access.promoUntil, key);
  }
  if (access.kind === "renewing") {
    return { kind: "wait", renewsAt: access.until };
  }
  const coverUntil = rewardCoverUntil(Date.now(), access.until);
  if (
    !(await ctx.runMutation(internal.invites.setCover, {
      inviteId: grant.inviteId,
      run: grant.run,
      coverUntil,
    }))
  ) {
    return null;
  }
  const post = await grantPromotional(referrerId, coverUntil, key);
  if (post.outcome !== "ok") {
    logEvent("error", "invite_reward_request_failed", {
      method: "POST",
      http_status: post.httpStatus,
    });
  }
  if (post.outcome === "refused") return { kind: "refused" };
  if (post.outcome !== "ok") return { kind: "retry" };
  return await confirmGranted(ctx, referrerId, coverUntil, key);
}

async function confirmGranted(
  ctx: ActionCtx,
  referrerId: Id<"users">,
  coverUntil: number,
  key: string,
): Promise<GrantStep> {
  const needed = coverUntil - PROMOTIONAL_SLACK_MS;
  let read;
  try {
    [read] = await reconcileRevenueCatCustomers(ctx, [referrerId], Date.now(), {
      grantOnly: true,
      apiKey: key,
    });
  } catch {
    logEvent("warn", "invite_reward_reconcile_failed", {});
    return { kind: "retry" };
  }
  const shown =
    read !== undefined &&
    (read.status === "lifetime" ||
      (read.status !== "lapsed" && read.expiresAt >= needed));
  const covered =
    shown &&
    (await ctx.runQuery(internal.subscriptions.entitledNow, {
      userId: referrerId,
      now: needed,
    }));
  if (!covered) {
    logEvent("warn", "invite_reward_unconfirmed", { shown });
    return { kind: "retry" };
  }
  return { kind: "rewarded" };
}

export const grantReward = internalAction({
  args: { inviteId: v.id("invites"), run: v.number(), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { inviteId, run, attempt }): Promise<null> => {
    const target = await ctx.runQuery(internal.invites.grantTarget, {
      inviteId,
      run,
    });
    if (target === null) return null;
    const key = revenueCatSecretKey();
    let step: GrantStep | null;
    try {
      step =
        key === undefined
          ? { kind: "retry" }
          : await grantOnce(ctx, { inviteId, run, ...target }, key);
    } catch {
      step = { kind: "retry" };
    }
    if (step === null) return null;
    await ctx.runMutation(internal.invites.finishGrant, {
      inviteId,
      run,
      attempt,
      step,
    });
    return null;
  },
});
