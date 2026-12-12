import { ConvexError, Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
  type ActionCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { authedMutation, liveOwner } from "./model/auth";
import {
  feedbackDeliveryStatusValidator,
  feedbackPlatformValidator,
  feedbackSurfaceValidator,
} from "./model/feedbackFields";
import { logEvent } from "./model/log";
import { rateLimiter } from "./model/rateLimiter";
import {
  REPLY_MARKER,
  allowedSenders,
  replyAddress,
} from "./model/supportChat";
import {
  classifyResendError,
  formatResendError,
  ResendResponseError,
  resendErrorCategoryValidator,
  resendRequest,
} from "./model/resend";

export const FEEDBACK_MESSAGE_MAX_LENGTH = 1000;
export const MAX_DELIVERY_ATTEMPTS = 10;
const DELIVERY_LEASE_MS = 90_000;
const DELIVERY_RETRY_WINDOW_MS = 23 * 60 * 60_000;
const RETRY_SCAN = 100;
const MAX_CONTEXT_LENGTH = 64;
const CLEARED_DELIVERY = {
  deliveryRequest: undefined,
  deliveryLeaseUntil: undefined,
};
const REJECTED_PAYLOADS = new Set<Infer<typeof resendErrorCategoryValidator>>([
  "invalid_request",
  "invalid_recipient",
]);

function deliveryKey(
  submissionId: Id<"feedbackSubmissions">,
  attempt: number,
): string {
  return `feedback/${submissionId}/${attempt}`;
}

const claimedDeliveryValidator = v.object({
  chat: v.optional(v.boolean()),
  key: v.string(),
  body: v.string(),
  attempt: v.number(),
});
type ClaimedDelivery = Infer<typeof claimedDeliveryValidator>;

type FeedbackInboxConfig = {
  apiKey: string;
  to: string;
  from: string;
};

export function supportApiKey() {
  return env.SUPPORT_RESEND_API_KEY ?? env.RESEND_API_KEY;
}

export function supportEmailReady(): boolean {
  return !!(
    feedbackInboxConfig(true) &&
    env.SUPPORT_REPLY_DOMAIN?.trim() &&
    env.RESEND_INBOUND_WEBHOOK_SECRET?.trim() &&
    allowedSenders(env.SUPPORT_REPLY_SENDERS, env.RESEND_FEEDBACK_INBOX_EMAIL)
      .size
  );
}

function feedbackInboxConfig(chat = false): FeedbackInboxConfig | null {
  const apiKey = chat ? supportApiKey() : env.RESEND_API_KEY;
  const to = env.RESEND_FEEDBACK_INBOX_EMAIL;
  const { RESEND_FEEDBACK_FROM_EMAIL: from } = env;
  if (!apiKey || !to || !from) return null;
  return { apiKey, to, from };
}

export function isFeedbackInboxConfigured(): boolean {
  return feedbackInboxConfig() !== null;
}

function normalizeFeedbackMessage(raw: string): string {
  const message = raw.trim();
  if (message.length === 0) {
    throw new ConvexError("Feedback message is empty.");
  }
  if (message.length > FEEDBACK_MESSAGE_MAX_LENGTH) {
    throw new ConvexError("Feedback message is too long.");
  }
  return message;
}

function boundContext(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const bounded = value.trim().slice(0, MAX_CONTEXT_LENGTH);
  return bounded.length > 0 ? bounded : undefined;
}

export const submitFeedback = authedMutation({
  args: {
    message: v.string(),
    surface: feedbackSurfaceValidator,
    platform: v.optional(feedbackPlatformValidator),
    appVersion: v.optional(v.string()),
    buildVariant: v.optional(v.string()),
  },
  returns: v.object({
    submissionId: v.id("feedbackSubmissions"),
    deliveryState: v.union(v.literal("scheduled"), v.literal("unconfigured")),
  }),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    await rateLimiter.limit(ctx, "feedbackSubmit", {
      key: userId,
      throws: true,
    });
    const message = normalizeFeedbackMessage(args.message);
    const configured = isFeedbackInboxConfigured();
    const submissionId = await ctx.db.insert("feedbackSubmissions", {
      userId,
      message,
      surface: args.surface,
      ...(args.platform !== undefined ? { platform: args.platform } : {}),
      ...(args.appVersion !== undefined
        ? { appVersion: boundContext(args.appVersion) }
        : {}),
      ...(args.buildVariant !== undefined
        ? { buildVariant: boundContext(args.buildVariant) }
        : {}),
      status: configured ? "pending" : "unconfigured",
      attempts: 0,
    });
    if (configured) {
      await ctx.scheduler.runAfter(0, internal.feedback.deliver, {
        submissionId,
      });
    }
    return {
      submissionId,
      deliveryState: configured
        ? ("scheduled" as const)
        : ("unconfigured" as const),
    };
  },
});

export const claimDelivery = internalMutation({
  args: { submissionId: v.id("feedbackSubmissions") },
  returns: v.union(v.null(), claimedDeliveryValidator),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.submissionId);
    const now = Date.now();
    if (
      row === null ||
      (row.surface === "chat" && row.status === "unconfigured") ||
      row.status === "delivered" ||
      row.status === "expired" ||
      row.status === "exhausted" ||
      (row.deliveryLeaseUntil ?? 0) > now
    ) {
      return null;
    }
    if (
      row.deliveryRequest !== undefined &&
      now - row.deliveryRequest.startedAt >= DELIVERY_RETRY_WINDOW_MS
    ) {
      await ctx.db.patch(args.submissionId, {
        status: "expired",
        deliveryError: undefined,
        ...CLEARED_DELIVERY,
      });
      return null;
    }
    if (row.attempts >= MAX_DELIVERY_ATTEMPTS) {
      await ctx.db.patch(args.submissionId, {
        status: "exhausted",
        ...CLEARED_DELIVERY,
      });
      return null;
    }
    const user = await liveOwner(ctx, row.userId);
    if (user === null) {
      await ctx.db.delete(args.submissionId);
      return null;
    }
    const attempt = row.attempts + 1;
    const chat = row.surface === "chat";
    const config = feedbackInboxConfig(chat);
    const token = await chatThreadToken(ctx, row);
    if (chat && (!supportEmailReady() || !token)) {
      await ctx.db.patch(row._id, { status: "unconfigured" });
      return null;
    }
    const request =
      row.deliveryRequest ??
      (config === null
        ? null
        : {
            key: deliveryKey(row._id, attempt),
            body: feedbackEmailBody(config, row, user.email, token),
            startedAt: now,
          });
    if (!(chat ? supportApiKey() : env.RESEND_API_KEY) || request === null) {
      if (row.status !== "unconfigured") {
        await ctx.db.patch(args.submissionId, { status: "unconfigured" });
      }
      return null;
    }
    await ctx.db.patch(args.submissionId, {
      attempts: attempt,
      deliveryLeaseUntil: now + DELIVERY_LEASE_MS,
      deliveryRequest: request,
    });
    return {
      attempt,
      key: request.key,
      body: request.body,
      ...(chat ? { chat } : {}),
    };
  },
});

export const finishDelivery = internalMutation({
  args: {
    submissionId: v.id("feedbackSubmissions"),
    attempt: v.number(),
    status: v.union(v.literal("delivered"), v.literal("failed")),
    errorCategory: v.optional(resendErrorCategoryValidator),
    errorStatus: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.submissionId);
    if (
      row === null ||
      row.status === "delivered" ||
      row.status === "expired" ||
      row.status === "exhausted" ||
      args.attempt !== row.attempts
    )
      return null;
    if (args.status === "delivered") {
      await ctx.db.patch(args.submissionId, {
        status: "delivered",
        deliveredAt: Date.now(),
        deliveryError: undefined,
        ...CLEARED_DELIVERY,
      });
      return null;
    }
    const category = args.errorCategory ?? "network_error";
    const exhausted = row.attempts >= MAX_DELIVERY_ATTEMPTS;
    await ctx.db.patch(args.submissionId, {
      status: exhausted ? "exhausted" : "failed",
      deliveryLeaseUntil: undefined,
      ...(exhausted ||
      REJECTED_PAYLOADS.has(category) ||
      (category === "auth_error" &&
        row.deliveryRequest?.key === deliveryKey(row._id, row.attempts))
        ? { deliveryRequest: undefined }
        : {}),
      deliveryError: formatResendError(category, args.errorStatus),
    });
    return null;
  },
});

async function chatThreadToken(
  ctx: QueryCtx,
  row: Doc<"feedbackSubmissions">,
): Promise<string | undefined> {
  if (row.surface !== "chat") return undefined;
  const thread = await ctx.db
    .query("supportThreads")
    .withIndex("by_user", (q) => q.eq("userId", row.userId))
    .unique();
  return thread?.replyToken;
}

function chatReplyTo(token: string | undefined): string | undefined {
  const domain = env.SUPPORT_REPLY_DOMAIN;
  return token === undefined || !domain
    ? undefined
    : replyAddress(token, domain);
}

function feedbackEmailBody(
  config: FeedbackInboxConfig,
  row: Doc<"feedbackSubmissions">,
  accountEmail: string | undefined,
  chatToken: string | undefined,
): string {
  const chat = row.surface === "chat";
  const threadReplyTo = chatReplyTo(chatToken);
  const replyTo = chat ? threadReplyTo : accountEmail;
  const lines = [
    ...(threadReplyTo !== undefined ? [REPLY_MARKER, ""] : []),
    chat
      ? "New message in Shelvr support chat."
      : `New Shelvr feedback from the ${row.surface} form.`,
    "",
    row.message,
    "",
    "—",
    `Submission ID: ${row._id}`,
    `Surface: ${row.surface}`,
    `Platform: ${row.platform ?? "unknown"}`,
    `App version: ${row.appVersion ?? "unknown"}`,
    `Build: ${row.buildVariant ?? "unknown"}`,
    `Account email: ${accountEmail ?? "not available"}`,
    `Submitted: ${new Date(row._creationTime).toISOString()}`,
  ];
  return JSON.stringify({
    from: config.from,
    to: config.to,
    subject: chat
      ? `Shelvr support chat (${(chatToken ?? row.userId).slice(0, 8)})`
      : `Shelvr feedback (${row.surface})`,
    text: lines.join("\n"),
    ...(replyTo === undefined ? {} : { reply_to: replyTo }),
  });
}

async function sendFeedbackEmail(
  apiKey: string,
  { key, body }: ClaimedDelivery,
): Promise<void> {
  const response = await resendRequest(
    apiKey,
    "Shelvr-Feedback/1.0",
    "/emails",
    {
      method: "POST",
      headers: { "Idempotency-Key": key },
      body,
    },
  );
  if (!response.ok) {
    throw new ResendResponseError("send", response.status);
  }
}

async function attemptDelivery(
  ctx: ActionCtx,
  submissionId: Id<"feedbackSubmissions">,
): Promise<void> {
  const claimed: ClaimedDelivery | null = await ctx.runMutation(
    internal.feedback.claimDelivery,
    { submissionId },
  );
  if (claimed === null) return;
  const apiKey = claimed.chat ? supportApiKey() : env.RESEND_API_KEY;
  if (!apiKey) return;
  try {
    await sendFeedbackEmail(apiKey, claimed);
    logEvent("info", "feedback_delivered", {
      submission_id: submissionId,
      attempt: claimed.attempt,
    });
    await ctx.runMutation(internal.feedback.finishDelivery, {
      submissionId,
      attempt: claimed.attempt,
      status: "delivered",
    });
  } catch (error) {
    const { category, status } = classifyResendError(error, "invalid_request");
    logEvent("error", "feedback_delivery_failed", {
      submission_id: submissionId,
      category,
      status,
      attempt: claimed.attempt,
    });
    await ctx.runMutation(internal.feedback.finishDelivery, {
      submissionId,
      attempt: claimed.attempt,
      status: "failed",
      errorCategory: category,
      errorStatus: status,
    });
  }
}

export const deliver = internalAction({
  args: { submissionId: v.id("feedbackSubmissions") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await attemptDelivery(ctx, args.submissionId);
    return null;
  },
});

export const listSubmissionsNeedingDelivery = internalQuery({
  args: {},
  returns: v.array(v.id("feedbackSubmissions")),
  handler: async (ctx) => {
    const statuses: Infer<typeof feedbackDeliveryStatusValidator>[] = [
      "pending",
      "failed",
      "unconfigured",
    ];
    const out: Id<"feedbackSubmissions">[] = [];
    for (const status of statuses) {
      const page = await ctx.db
        .query("feedbackSubmissions")
        .withIndex("by_status_attempts", (q) => q.eq("status", status))
        .take(RETRY_SCAN);
      for (const row of page) out.push(row._id);
    }
    return out;
  },
});

export const retryFailedDeliveries = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const submissionIds = await ctx.runQuery(
      internal.feedback.listSubmissionsNeedingDelivery,
      {},
    );
    for (const submissionId of submissionIds) {
      await ctx.scheduler.runAfter(0, internal.feedback.deliver, {
        submissionId,
      });
    }
    return null;
  },
});
