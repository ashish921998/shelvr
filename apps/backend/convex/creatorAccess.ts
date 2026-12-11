import { v } from "convex/values";
import { env, internalAction, internalQuery } from "./_generated/server";
import type { ActionCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { logEvent } from "./model/log";
import { deliverPostHogEvent, newDeliveryId } from "./model/posthogCapture";
import { reconcileRevenueCatCustomers } from "./model/revenuecatReconcile";

const DAY_MS = 86_400_000;
const MAX_DAYS = 3650;
const REVENUECAT_TIMEOUT_MS = 10_000;

async function liveUsersWithEmail(
  ctx: QueryCtx,
  email: string,
): Promise<Id<"users">[]> {
  const rows = await ctx.db
    .query("users")
    .withIndex("email", (q) => q.eq("email", email))
    .take(10);
  const ids: Id<"users">[] = [];
  for (const row of rows) {
    if (row.deleting !== true) ids.push(row._id);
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
    const typed = email.trim();
    const lower = typed.toLowerCase();
    const ids = new Set(await liveUsersWithEmail(ctx, typed));
    if (lower !== typed) {
      for (const id of await liveUsersWithEmail(ctx, lower)) ids.add(id);
    }
    const [userId, ...others] = [...ids];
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

async function revenueCat(
  path: string,
  key: string,
  init: { method: "GET" } | { method: "POST"; body: unknown },
): Promise<void> {
  const response = await fetch(`https://api.revenuecat.com/v1/${path}`, {
    method: init.method,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    ...(init.method === "POST" ? { body: JSON.stringify(init.body) } : {}),
    signal: AbortSignal.timeout(REVENUECAT_TIMEOUT_MS),
  });
  if (!response.ok) {
    logEvent("error", "creator_pro_grant_failed", {
      method: init.method,
      http_status: response.status,
    });
    throw new Error(
      `RevenueCat ${init.method} failed with HTTP ${response.status}`,
    );
  }
}

async function tagCreator(userId: Id<"users">, days: number): Promise<void> {
  const delivery = await deliverPostHogEvent({
    event: "creator_pro_granted",
    distinctId: userId,
    deliveryId: newDeliveryId(),
    properties: {
      analytics_version: 1,
      days,
      $set: { creator: true },
    },
  });
  if (delivery.status !== "delivered") {
    logEvent("warn", "creator_tag_not_delivered", { status: delivery.status });
  }
}

async function grant(
  ctx: ActionCtx,
  userId: Id<"users">,
  days: number,
  key: string,
): Promise<number> {
  const subscriber = `subscribers/${encodeURIComponent(userId)}`;
  const entitlement = encodeURIComponent(
    env.REVENUECAT_ENTITLEMENT_ID || "Shelvr Pro",
  );
  const expiresAt = Date.now() + days * DAY_MS;
  await revenueCat(subscriber, key, { method: "GET" });
  await revenueCat(
    `${subscriber}/entitlements/${entitlement}/promotional`,
    key,
    {
      method: "POST",
      body: { end_time_ms: expiresAt },
    },
  );
  await reconcileRevenueCatCustomers(ctx, [userId], Date.now(), {
    grantOnly: true,
  });
  return expiresAt;
}

export const grantCreatorPro = internalAction({
  args: { email: v.string(), days: v.number() },
  returns: v.object({ userId: v.id("users"), expiresAt: v.number() }),
  handler: async (
    ctx,
    { email, days },
  ): Promise<{ userId: Id<"users">; expiresAt: number }> => {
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
    const expiresAt = await grant(ctx, match.userId, days, key);
    await tagCreator(match.userId, days);
    logEvent("info", "creator_pro_granted", { days });
    return { userId: match.userId, expiresAt };
  },
});
