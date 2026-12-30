import { vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  insertSave,
  newConvexTest,
  signedInUser,
  type TestBackend,
} from "./test.setup";

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export function enableInvites() {
  vi.useFakeTimers();
  vi.stubEnv("INVITES_ENABLED", "true");
  return () => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  };
}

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

export function stubRevenueCat({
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
      if (typeof init.body !== "string")
        throw new Error("Expected a JSON grant");
      const asked: number = JSON.parse(init.body).end_time_ms;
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

export async function fixture() {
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
    return await backend.run((ctx) =>
      insertSave(ctx, {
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
    backend.run((ctx) => ctx.db.patch(itemId, { status: "ready", ...fields }));
  const drain = () =>
    backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
  const invite = () => backend.run((ctx) => ctx.db.query("invites").first());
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

export async function sweepInvites(backend: TestBackend) {
  await backend.mutation(internal.invites.resumeStalledGrants, {});
  await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
}
