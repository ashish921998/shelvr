import { v } from "convex/values";
import { env, internalAction, internalQuery } from "./_generated/server";
import type { ActionCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { liveOwner } from "./model/auth";
import { emailKey } from "./model/emailKey";
import { logEvent } from "./model/log";
import {
  deliverPostHogEvent,
  newDeliveryId,
  scheduleCaptureRetry,
} from "./model/posthogCapture";
import { reconcileRevenueCatCustomers } from "./model/revenuecatReconcile";

const DAY_MS = 86_400_000;
const MAX_DAYS = 3650;
const REVENUECAT_TIMEOUT_MS = 10_000;
const EMAIL_PAGE = 10;

async function liveUsersWithEmail(
  ctx: QueryCtx,
  key: string,
): Promise<Id<"users">[] | "too_many"> {
  const rows = await ctx.db
    .query("users")
    .withIndex("by_email_key", (q) => q.eq("emailKey", key))
    .take(EMAIL_PAGE);
  if (rows.length === EMAIL_PAGE) return "too_many";
  const ids: Id<"users">[] = [];
  for (const row of rows) {
    const owner = await liveOwner(ctx, row._id);
    if (owner !== null) ids.push(owner._id);
  }
  return ids;
}

type EmailMatch =
  | { status: "found"; userId: Id<"users"> }
  | { status: "missing" }
  | { status: "ambiguous" };

export const liveUserByEmail = internalQuery({
  args: { email: v.string() },
  returns: v.union(
    v.object({ status: v.literal("found"), userId: v.id("users") }),
    v.object({ status: v.literal("missing") }),
    v.object({ status: v.literal("ambiguous") }),
  ),
  handler: async (ctx, { email }): Promise<EmailMatch> => {
    const found = await liveUsersWithEmail(ctx, emailKey(email));
    if (found === "too_many") return { status: "ambiguous" };
    const [userId, ...others] = found;
    if (userId === undefined) return { status: "missing" };
    if (others.length > 0) return { status: "ambiguous" };
    return { status: "found", userId };
  },
});

function revenueCatSecretKey(): string | undefined {
  if (env.REVENUECAT_SECRET_API_KEY) return env.REVENUECAT_SECRET_API_KEY;
  const shared = env.REVENUECAT_API_KEY;
  return shared?.startsWith("sk_") ? shared : undefined;
}

type RevenueCatOutcome = "ok" | "refused" | "unanswered";

async function revenueCat(
  path: string,
  key: string,
  init: { method: "GET" } | { method: "POST"; body: unknown },
): Promise<RevenueCatOutcome> {
  let status: number;
  try {
    const response = await fetch(`https://api.revenuecat.com/v1/${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      ...(init.method === "POST" ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(REVENUECAT_TIMEOUT_MS),
    });
    status = response.status;
  } catch {
    status = 0;
  }
  if (status >= 200 && status < 300) return "ok";
  logEvent("error", "creator_pro_grant_failed", {
    method: init.method,
    http_status: status,
  });
  return status >= 400 && status < 500 ? "refused" : "unanswered";
}

const MAX_TAG_ATTEMPTS = 3;

export const isLiveOwner = internalQuery({
  args: { userId: v.id("users") },
  returns: v.boolean(),
  handler: async (ctx, { userId }) => (await liveOwner(ctx, userId)) !== null,
});

export const tagCreator = internalAction({
  args: {
    userId: v.id("users"),
    days: v.number(),
    deliveryId: v.string(),
    attempt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    if (
      !(await ctx.runQuery(internal.creatorAccess.isLiveOwner, {
        userId: args.userId,
      }))
    ) {
      logEvent("info", "creator_tag_skipped", { reason: "not_live_owner" });
      return null;
    }
    const delivery = await deliverPostHogEvent({
      event: "creator_pro_granted",
      distinctId: args.userId,
      deliveryId: args.deliveryId,
      properties: {
        analytics_version: 1,
        days: args.days,
        $set: { creator: true },
      },
    });
    if (delivery.status === "delivered") return null;
    const retried =
      delivery.status === "retryable" &&
      (await scheduleCaptureRetry(
        args.attempt ?? 0,
        MAX_TAG_ATTEMPTS,
        (delayMs, nextAttempt) =>
          ctx.scheduler.runAfter(delayMs, internal.creatorAccess.tagCreator, {
            ...args,
            attempt: nextAttempt,
          }),
      ));
    if (!retried) {
      logEvent("warn", "creator_tag_not_delivered", {
        status: delivery.status,
      });
    }
    return null;
  },
});

type GrantRequest = {
  outcome: "granted" | "uncertain";
  coverUntil: number;
};

async function requestGrant(
  userId: Id<"users">,
  days: number,
  key: string,
): Promise<GrantRequest> {
  const subscriber = `subscribers/${encodeURIComponent(userId)}`;
  const entitlement = encodeURIComponent(
    env.REVENUECAT_ENTITLEMENT_ID || "Shelvr Pro",
  );
  const read = await revenueCat(subscriber, key, { method: "GET" });
  if (read !== "ok") {
    throw new Error(
      "RevenueCat could not read this customer. Nothing was granted.",
    );
  }
  const coverUntil = Date.now() + days * DAY_MS;
  const post = await revenueCat(
    `${subscriber}/entitlements/${entitlement}/promotional`,
    key,
    {
      method: "POST",
      body: { end_time_ms: coverUntil },
    },
  );
  if (post === "refused") {
    throw new Error("RevenueCat refused the grant. Nothing was granted.");
  }
  return { outcome: post === "ok" ? "granted" : "uncertain", coverUntil };
}

const COVER_SLACK_MS = 60_000;

type PendingGrant = {
  userId: Id<"users">;
  days: number;
  promotionOnly: boolean;
  coverUntil: number;
};

async function confirmGrant(
  ctx: ActionCtx,
  grant: PendingGrant,
  key: string,
): Promise<number | null> {
  const { userId, days, promotionOnly } = grant;
  const needed = grant.coverUntil - COVER_SLACK_MS;
  const [read] = await reconcileRevenueCatCustomers(ctx, [userId], Date.now(), {
    grantOnly: true,
    apiKey: key,
  });
  if (read === undefined || read.status === "lapsed") {
    throw new Error("RevenueCat does not show Pro for this customer");
  }
  if (promotionOnly && !read.productId?.startsWith("rc_promo_")) {
    throw new Error("RevenueCat does not show the promotion");
  }
  if (read.status !== "lifetime" && read.expiresAt < needed) {
    throw new Error("RevenueCat does not show the full grant");
  }
  const covered: boolean = await ctx.runQuery(
    internal.subscriptions.entitledNow,
    { userId, now: needed },
  );
  if (!covered) throw new Error("Shelvr does not give Pro for the full grant");
  await ctx.scheduler.runAfter(0, internal.creatorAccess.tagCreator, {
    userId,
    days,
    deliveryId: newDeliveryId(),
  });
  logEvent("info", "creator_pro_granted", { days });
  return read.status === "lifetime" ? null : read.expiresAt;
}

const CONFIRM_RETRY_MS = [60_000, 10 * 60_000, 60 * 60_000];

async function retryConfirm(
  ctx: ActionCtx,
  grant: PendingGrant,
  attempt: number,
): Promise<boolean> {
  const delayMs = CONFIRM_RETRY_MS[attempt];
  if (delayMs === undefined) {
    logEvent("error", "creator_pro_unconfirmed", { days: grant.days });
    return false;
  }
  await ctx.scheduler.runAfter(delayMs, internal.creatorAccess.confirmLater, {
    ...grant,
    attempt: attempt + 1,
  });
  return true;
}

export const confirmLater = internalAction({
  args: {
    userId: v.id("users"),
    days: v.number(),
    attempt: v.number(),
    promotionOnly: v.boolean(),
    coverUntil: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { attempt, ...grant }): Promise<null> => {
    const key = revenueCatSecretKey();
    try {
      if (key === undefined) throw new Error("RevenueCat secret key missing");
      await confirmGrant(ctx, grant, key);
    } catch {
      await retryConfirm(ctx, grant, attempt);
    }
    return null;
  },
});

function unconfirmedMessage(uncertain: boolean, retrying: boolean): string {
  const start = uncertain
    ? "RevenueCat did not answer the grant, and Shelvr could not confirm it landed."
    : "RevenueCat took the grant, but Shelvr could not confirm Pro for this customer.";
  const later = retrying ? " Shelvr will check again in the background." : "";
  return `${start}${later} Check the customer in RevenueCat before running this again.`;
}

export const grantCreatorPro = internalAction({
  args: { email: v.string(), days: v.number() },
  returns: v.object({
    userId: v.id("users"),
    expiresAt: v.union(v.number(), v.null()),
  }),
  handler: async (
    ctx,
    { email, days },
  ): Promise<{ userId: Id<"users">; expiresAt: number | null }> => {
    if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
      throw new Error(`days must be a whole number from 1 to ${MAX_DAYS}`);
    }
    const match: EmailMatch = await ctx.runQuery(
      internal.creatorAccess.liveUserByEmail,
      {
        email,
      },
    );
    if (match.status === "missing") {
      throw new Error(
        "No account uses this email. Ask the creator to sign in to Shelvr first.",
      );
    }
    if (match.status === "ambiguous") {
      throw new Error("More than one account uses this email.");
    }
    const key = revenueCatSecretKey();
    if (key === undefined) {
      throw new Error(
        "Set REVENUECAT_SECRET_API_KEY to a RevenueCat secret API key.",
      );
    }
    const requested = await requestGrant(match.userId, days, key);
    const grant: PendingGrant = {
      userId: match.userId,
      days,
      promotionOnly: requested.outcome === "uncertain",
      coverUntil: requested.coverUntil,
    };
    let expiresAt: number | null;
    try {
      expiresAt = await confirmGrant(ctx, grant, key);
    } catch {
      const retrying = await retryConfirm(ctx, grant, 0);
      throw new Error(unconfirmedMessage(grant.promotionOnly, retrying));
    }
    return { userId: match.userId, expiresAt };
  },
});
