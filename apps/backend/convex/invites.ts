import { v } from "convex/values";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { authedMutation, authedQuery, liveOwner } from "./model/auth";
import {
  afterGrant,
  dayTwoWindow,
  INVITE_REDEEM_WINDOW_MS,
  INVITE_YEAR_MS,
  INVITE_YEARLY_CAP,
  newInviteCode,
  normalizeInviteCode,
  rewardCoverUntil,
  sharerAccess,
} from "./model/invite";
import type { GrantStep, SharerAccess } from "./model/invite";
import { logEvent } from "./model/log";
import { rateLimiter } from "./model/rateLimiter";
import { revenueCat, revenueCatSecretKey } from "./model/revenuecatPromo";
import { reconcileRevenueCatCustomers } from "./model/revenuecatReconcile";

const COUNT_LIMIT = 100;
const CODE_TRIES = 5;
const COVER_SLACK_MS = 60_000;
const READ_TIMEOUT_MS = 10_000;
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
    return {
      code: code?.code ?? null,
      redeemUntil:
        redeemed === null && user !== null
          ? user._creationTime + INVITE_REDEEM_WINDOW_MS
          : null,
      earnedMonths: rewarded.length + banked.length,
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
    const { from, until } = dayTwoWindow(user._creationTime);
    const savedAlready =
      now > from
        ? await ctx.db
            .query("items")
            .withIndex("by_user", (q) =>
              q
                .eq("userId", userId)
                .gte("_creationTime", from)
                .lt("_creationTime", Math.min(until, now)),
            )
            .first()
        : null;
    const inviteId = await ctx.db.insert("invites", {
      referrerId: referrer._id,
      friendId: userId,
      status: "pending",
      ...(savedAlready === null
        ? {}
        : { dayTwoSaveAt: savedAlready._creationTime }),
    });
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
    if (invite.dayTwoSaveAt === undefined) {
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
  const invite = await ctx.db.get(inviteId);
  if (invite === null) return;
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
    await claimMonth(ctx, inviteId, invite.referrerId);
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
    return {
      referrerId: invite.referrerId,
      ...(invite.coverUntil === undefined
        ? {}
        : { coverUntil: invite.coverUntil }),
    };
  },
});

export const setCover = internalMutation({
  args: { inviteId: v.id("invites"), run: v.number(), coverUntil: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { inviteId, run, coverUntil }) => {
    if ((await grantingRun(ctx, inviteId, run)) === null) return false;
    await ctx.db.patch(inviteId, { coverUntil });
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
      logEvent("error", "invite_failed", { outcome: "refused" });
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

async function readSharer(
  referrerId: Id<"users">,
  key: string,
  entitlement: string,
): Promise<SharerAccess> {
  const response = await fetch(
    `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(referrerId)}`,
    {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    },
  );
  if (!response.ok) throw new Error("RevenueCat customer lookup failed");
  return sharerAccess(await response.json(), entitlement);
}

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
  const entitlement = env.REVENUECAT_ENTITLEMENT_ID || "Shelvr Pro";
  const access = await readSharer(referrerId, key, entitlement);
  if (access.kind === "lifetime") return { kind: "rewarded" };
  if (
    grant.coverUntil !== undefined &&
    access.promoUntil >= grant.coverUntil - COVER_SLACK_MS
  ) {
    return await syncGranted(ctx, referrerId, key);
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
  const post = await revenueCat(
    `subscribers/${encodeURIComponent(referrerId)}/entitlements/${encodeURIComponent(entitlement)}/promotional`,
    key,
    { method: "POST", body: { end_time_ms: coverUntil } },
    "invite_reward_request_failed",
    { retryRateLimit: true },
  );
  if (post === "refused") return { kind: "refused" };
  if (post === "unanswered") return { kind: "retry" };
  return await syncGranted(ctx, referrerId, key);
}

async function syncGranted(
  ctx: ActionCtx,
  referrerId: Id<"users">,
  key: string,
): Promise<GrantStep> {
  try {
    await reconcileRevenueCatCustomers(ctx, [referrerId], Date.now(), {
      grantOnly: true,
      apiKey: key,
    });
  } catch {
    logEvent("warn", "invite_reward_reconcile_failed", {});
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
