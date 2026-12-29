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

const LEGACY_READ_LIMIT = 15_000;
const COUNT_BATCH = 250;
const COUNT_STATUSES = ["rewarded", "granting", "pending"] as const;
const EMPTY_COUNTS = { pendingFriends: 0, earnedMonths: 0 };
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

type InviteStatus = Doc<"invites">["status"];
type Counts = NonNullable<Doc<"inviteCodes">["counts"]>;

function countInvite(
  counts: Counts,
  status: InviteStatus | undefined,
  delta: number,
) {
  if (status === "pending") counts.pendingFriends += delta;
  if (status === "granting" || status === "rewarded")
    counts.earnedMonths += delta;
}

const idleCursor = v.object({ status: v.string(), referrerId: v.id("users") });

async function legacyInvites(
  ctx: QueryCtx,
  referrerId: Id<"users"> | undefined,
  limit: number,
  after?: typeof idleCursor.type,
) {
  const rows: Doc<"invites">[] = [];
  const start = after
    ? COUNT_STATUSES.findIndex((status) => status === after.status)
    : 0;
  for (const status of COUNT_STATUSES.slice(start)) {
    const batch = await ctx.db
      .query("invites")
      .withIndex("by_counted_and_status_and_referrerId", (q) => {
        const active = q.eq("counted", undefined).eq("status", status);
        if (referrerId !== undefined)
          return active.eq("referrerId", referrerId);
        return after?.status === status
          ? active.gt("referrerId", after.referrerId)
          : active;
      })
      .take(limit - rows.length);
    rows.push(...batch);
    if (rows.length === limit) break;
  }
  return rows;
}

async function liveCode(ctx: QueryCtx, referrerId: Id<"users">) {
  if ((await liveOwner(ctx, referrerId)) === null) return null;
  return await ctx.db
    .query("inviteCodes")
    .withIndex("by_user", (q) => q.eq("userId", referrerId))
    .first();
}

async function adjustCodeCounts(
  ctx: MutationCtx,
  code: Doc<"inviteCodes">,
  previous: InviteStatus | undefined,
  next: InviteStatus | undefined,
) {
  const counts = code.counts ?? { ...EMPTY_COUNTS };
  countInvite(counts, previous, -1);
  countInvite(counts, next, 1);
  await ctx.db.patch(code._id, { counts });
  if (!code.counts)
    await ctx.scheduler.runAfter(0, internal.invites.backfillCounts, {
      referrerId: code.userId,
    });
}

export async function updateInviteCounts(
  ctx: MutationCtx,
  invite: Doc<"invites">,
  next?: InviteStatus,
) {
  const code = await liveCode(ctx, invite.referrerId);
  if (code === null) return false;
  const previous = invite.counted ? invite.status : undefined;
  await adjustCodeCounts(ctx, code, previous, next);
  return true;
}

async function countLegacyBatch(ctx: MutationCtx, rows: Doc<"invites">[]) {
  let counted = 0;
  for (const [owner, invites] of Map.groupBy(rows, (row) => row.referrerId)) {
    const code = await liveCode(ctx, owner);
    if (code === null) continue;
    const counts = code.counts ?? { ...EMPTY_COUNTS };
    for (const invite of invites) {
      countInvite(counts, invite.status, 1);
      await ctx.db.patch(invite._id, { counted: true });
    }
    await ctx.db.patch(code._id, { counts });
    counted += invites.length;
  }
  return counted;
}

export const backfillCounts = internalMutation({
  args: { referrerId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { referrerId }): Promise<null> => {
    const rows = await legacyInvites(ctx, referrerId, COUNT_BATCH);
    if ((await countLegacyBatch(ctx, rows)) === COUNT_BATCH) {
      await ctx.scheduler.runAfter(0, internal.invites.backfillCounts, {
        referrerId,
      });
    }
    return null;
  },
});

export const backfillIdle = internalMutation({
  args: { after: v.optional(idleCursor) },
  returns: v.null(),
  handler: async (ctx, { after }): Promise<null> => {
    if (!invitesEnabled()) return null;
    const rows = await legacyInvites(ctx, undefined, COUNT_BATCH, after);
    const counted = await countLegacyBatch(ctx, rows);
    if (counted === 0 && rows.length === COUNT_BATCH) {
      const { status, referrerId } = rows[rows.length - 1];
      await ctx.scheduler.runAfter(0, internal.invites.backfillIdle, {
        after: { status, referrerId },
      });
    }
    return null;
  },
});

async function changeStatus(
  ctx: MutationCtx,
  invite: Doc<"invites">,
  patch: Partial<Doc<"invites">> & { status: InviteStatus },
) {
  const counted = await updateInviteCounts(ctx, invite, patch.status);
  await ctx.db.patch(invite._id, counted ? { ...patch, counted: true } : patch);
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
      yearlyCap: v.number(),
      claimsCountUntil: v.array(v.number()),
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
    const counts = code?.counts ?? { ...EMPTY_COUNTS };
    const legacy = await legacyInvites(ctx, userId, LEGACY_READ_LIMIT);
    for (const invite of legacy) countInvite(counts, invite.status, 1);
    const recentClaims = await ctx.db
      .query("invites")
      .withIndex("by_referrer_and_claimedAt", (q) =>
        q.eq("referrerId", userId).gt("claimedAt", 0),
      )
      .order("desc")
      .take(INVITE_YEARLY_CAP);
    return {
      code: code?.code ?? null,
      redeemUntil:
        user !== null && user.inviteRedeemedAt === undefined
          ? user._creationTime + INVITE_REDEEM_WINDOW_MS
          : null,
      ...counts,
      yearlyCap: INVITE_YEARLY_CAP,
      claimsCountUntil: recentClaims.flatMap((invite) =>
        invite.claimedAt === undefined
          ? []
          : [invite.claimedAt + INVITE_YEAR_MS],
      ),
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
        await ctx.db.insert("inviteCodes", {
          userId,
          code,
          counts: EMPTY_COUNTS,
        });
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
      counted: true,
    });
    await adjustCodeCounts(ctx, owner, undefined, "pending");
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
      await changeStatus(ctx, invite, { status: "lapsed" });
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
      await changeStatus(ctx, invite, { status: "lapsed" });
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
  const { referrerId } = invite;
  const now = Date.now();
  if (invite.claimedAt === undefined) {
    const claimed = await ctx.db
      .query("invites")
      .withIndex("by_referrer_and_claimedAt", (q) =>
        q.eq("referrerId", referrerId).gte("claimedAt", now - INVITE_YEAR_MS),
      )
      .take(INVITE_YEARLY_CAP);
    if (claimed.length >= INVITE_YEARLY_CAP) {
      await changeStatus(ctx, invite, { status: "capped" });
      logEvent("info", "invite_capped", {});
      return;
    }
  }
  const inFlight = await nextGrant(ctx, referrerId);
  await changeStatus(ctx, invite, {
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
      await changeStatus(ctx, invite, {
        status: "rewarded",
        grantDueAt: undefined,
      });
      logEvent("info", "invite_rewarded", {});
    } else {
      await changeStatus(ctx, invite, {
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
    if (
      invitesEnabled() &&
      (await legacyInvites(ctx, undefined, 1)).length > 0
    ) {
      await ctx.scheduler.runAfter(0, internal.invites.backfillIdle, {});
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
