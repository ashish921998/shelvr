import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  env,
  internalMutation,
  internalQuery,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { supportApiKey, supportEmailReady } from "./feedback";
import { aiAllowed } from "./aiConsent";
import { authedMutation, authedQuery, liveOwner } from "./model/auth";
import { feedbackPlatformValidator } from "./model/feedbackFields";
import { logEvent } from "./model/log";
import { rateLimiter } from "./model/rateLimiter";
import { readBoundedText, BodyTooLargeError } from "./model/captureRequest";
import { resendRequest } from "./model/resend";
import {
  SUPPORT_BOT_HISTORY,
  SUPPORT_HISTORY_LIMIT,
  SUPPORT_REPLY_MAX_LENGTH,
  TEAM_MODE_WINDOW_MS,
  allowedSenders,
  effectiveMode,
  emailAddress,
  handoffReasonValidator,
  htmlToText,
  newReplyToken,
  normalizeSupportMessage,
  parseReceivedEmailEvent,
  replyText,
  supportAuthorValidator,
  supportModeValidator,
  tokenFromRecipients,
  transcript,
  verifyWebhookSignature,
  type HandoffReason,
} from "./model/supportChat";

const HANDOFF_TRANSCRIPT_MESSAGES = 20;
const HANDOFF_TRANSCRIPT_CHARS = 6000;
const INBOUND_MAX_BYTES = 256 * 1024;
const MAX_CONTEXT_LENGTH = 64;

const HANDOFF_LINES: Record<HandoffReason, string> = {
  asked: "The user asked to talk to a person.",
  bot: "The bot could not help and handed this over.",
  bot_error: "The bot failed to answer, so this came to you.",
  ai_off: "This user turned off AI processing, so the bot did not answer.",
};

const messageValidator = v.object({
  id: v.id("supportMessages"),
  author: supportAuthorValidator,
  body: v.string(),
  sentAt: v.number(),
});

async function threadFor(
  ctx: QueryCtx,
  userId: string,
): Promise<Doc<"supportThreads"> | null> {
  return await ctx.db
    .query("supportThreads")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

async function ensureThread(
  ctx: MutationCtx,
  userId: string,
  now: number,
): Promise<Doc<"supportThreads">> {
  const existing = await threadFor(ctx, userId);
  if (existing !== null) return existing;
  const id = await ctx.db.insert("supportThreads", {
    userId,
    replyToken: newReplyToken(),
    mode: "bot",
    lastActivityAt: now,
  });
  const created = await ctx.db.get(id);
  if (created === null) throw new Error("Support thread missing.");
  return created;
}

async function recentMessages(
  ctx: QueryCtx,
  userId: string,
  limit: number,
): Promise<Doc<"supportMessages">[]> {
  const newestFirst = await ctx.db
    .query("supportMessages")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .order("desc")
    .take(limit);
  return newestFirst.reverse();
}

function boundContext(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const bounded = value.trim().slice(0, MAX_CONTEXT_LENGTH);
  return bounded.length > 0 ? bounded : undefined;
}

type ClientContext = {
  platform?: "ios" | "android";
  appVersion?: string;
  buildVariant?: string;
};

async function emailTeam(
  ctx: MutationCtx,
  userId: string,
  message: string,
  context: ClientContext,
): Promise<Id<"feedbackSubmissions"> | undefined> {
  if (!supportEmailReady()) return undefined;
  const submissionId = await ctx.db.insert("feedbackSubmissions", {
    userId,
    message,
    surface: "chat",
    ...(context.platform !== undefined ? { platform: context.platform } : {}),
    ...(boundContext(context.appVersion) !== undefined
      ? { appVersion: boundContext(context.appVersion) }
      : {}),
    ...(boundContext(context.buildVariant) !== undefined
      ? { buildVariant: boundContext(context.buildVariant) }
      : {}),
    status: "pending",
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.feedback.deliver, { submissionId });
  return submissionId;
}

async function handOff(
  ctx: MutationCtx,
  thread: Doc<"supportThreads">,
  reason: HandoffReason,
  context: ClientContext,
) {
  const now = Date.now();
  const history = await recentMessages(
    ctx,
    thread.userId,
    HANDOFF_TRANSCRIPT_MESSAGES,
  );
  const body = transcript(history).slice(-HANDOFF_TRANSCRIPT_CHARS);
  const latestDelivery = await emailTeam(
    ctx,
    thread.userId,
    `${HANDOFF_LINES[reason]}\n\n${body}`,
    context,
  );
  const mode = latestDelivery ? ("team" as const) : ("email" as const);
  await ctx.db.patch(thread._id, {
    mode,
    latestDelivery,
    handedOffAt: now,
    handoffReason: reason,
    lastActivityAt: now,
  });
  logEvent("info", "support_handoff", { reason, mode });
  return mode;
}

async function deliveryState(ctx: QueryCtx, row: Doc<"supportThreads"> | null) {
  if (!row || row.mode === "bot") return undefined;
  if (row.mode === "email" || !supportEmailReady())
    return "unavailable" as const;
  if (!row.latestDelivery) {
    return row.handedOffAt === undefined
      ? ("sent" as const)
      : ("unavailable" as const);
  }
  const delivery = await ctx.db.get(row.latestDelivery);
  if (delivery?.status === "delivered") return "sent" as const;
  if (delivery?.status === "pending") return "pending" as const;
  return "unavailable" as const;
}

function isUnread(
  row: Doc<"supportThreads"> | null,
  message: Doc<"supportMessages">,
) {
  if (message.author !== "team") return false;
  return row?.readThrough === undefined
    ? message.createdAt > (row?.userReadAt ?? 0)
    : message._creationTime > row.readThrough;
}

export const thread = authedQuery({
  args: {},
  returns: v.object({
    mode: supportModeValidator,
    teamUntil: v.optional(v.number()),
    canHandoff: v.boolean(),
    delivery: v.optional(
      v.union(
        v.literal("pending"),
        v.literal("sent"),
        v.literal("unavailable"),
      ),
    ),
    messages: v.array(messageValidator),
    unread: v.number(),
  }),
  handler: async (ctx) => {
    const row = await threadFor(ctx, ctx.userId);
    const messages = await recentMessages(
      ctx,
      ctx.userId,
      SUPPORT_HISTORY_LIMIT,
    );

    return {
      mode: row?.mode ?? "bot",
      canHandoff: supportEmailReady(),
      delivery: await deliveryState(ctx, row),
      teamUntil:
        row && row.mode !== "bot"
          ? row.lastActivityAt + TEAM_MODE_WINDOW_MS
          : undefined,
      messages: messages.map((message) => ({
        id: message._id,
        author: message.author,
        body: message.body,
        sentAt: message.createdAt,
      })),
      unread: messages.filter((message) => isUnread(row, message)).length,
    };
  },
});

export const unread = authedQuery({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const row = await threadFor(ctx, ctx.userId);
    if (row === null) return 0;

    const latest = await ctx.db
      .query("supportMessages")
      .withIndex("by_user", (q) => q.eq("userId", ctx.userId))
      .order("desc")
      .take(SUPPORT_HISTORY_LIMIT);
    return latest.filter((message) => isUnread(row, message)).length;
  },
});

export const send = authedMutation({
  args: {
    message: v.string(),
    platform: v.optional(feedbackPlatformValidator),
    appVersion: v.optional(v.string()),
    buildVariant: v.optional(v.string()),
  },
  returns: v.object({
    messageId: v.id("supportMessages"),
    mode: supportModeValidator,
  }),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    await rateLimiter.limit(ctx, "supportMessage", {
      key: userId,
      throws: true,
    });
    const body = normalizeSupportMessage(args.message);
    if (body === null) throw new Error("Support message is empty or too long.");
    const now = Date.now();
    const row = await ensureThread(ctx, userId, now);
    const mode = effectiveMode(row, now);
    const botVisible = mode === "bot" && (await aiAllowed(ctx, userId));
    const messageId = await ctx.db.insert("supportMessages", {
      userId,
      author: "user",
      botVisible,
      body,
      createdAt: now,
    });

    const context = {
      platform: args.platform,
      appVersion: args.appVersion,
      buildVariant: args.buildVariant,
    };
    if (mode !== "bot") {
      const latestDelivery = await emailTeam(ctx, userId, body, context);
      const next = latestDelivery ? ("team" as const) : ("email" as const);
      await ctx.db.patch(row._id, {
        mode: next,
        latestDelivery,
        lastActivityAt: now,
      });
      return { messageId, mode: next };
    }
    if (!botVisible) {
      const next = await handOff(ctx, row, "ai_off", context);
      return { messageId, mode: next };
    }
    await ctx.db.patch(row._id, {
      mode,
      lastActivityAt: now,
      latestDelivery: undefined,
    });
    await ctx.scheduler.runAfter(0, internal.supportBot.reply, {
      userId,
      messageId,
    });
    return { messageId, mode };
  },
});

export const markRead = authedMutation({
  args: { messageId: v.optional(v.id("supportMessages")) },
  returns: v.null(),
  handler: async (ctx, { messageId }) => {
    if (!messageId) return null;
    const message = await ctx.db.get(messageId);
    if (message?.userId !== ctx.userId || message.author !== "team")
      return null;
    const row = await threadFor(ctx, ctx.userId);
    if (row && isUnread(row, message)) {
      await ctx.db.patch(row._id, { readThrough: message._creationTime });
    }
    return null;
  },
});

export const requestHuman = authedMutation({
  args: {
    platform: v.optional(feedbackPlatformValidator),
    appVersion: v.optional(v.string()),
    buildVariant: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    await rateLimiter.limit(ctx, "supportMessage", {
      key: userId,
      throws: true,
    });
    const now = Date.now();
    const row = await ensureThread(ctx, userId, now);
    if (effectiveMode(row, now) === "team") return null;
    await handOff(ctx, row, "asked", args);
    return null;
  },
});

async function latestUserMessage(
  ctx: QueryCtx,
  userId: string,
): Promise<Doc<"supportMessages"> | null> {
  const latest = await ctx.db
    .query("supportMessages")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .order("desc")
    .take(SUPPORT_BOT_HISTORY);
  return latest.find((message) => message.author === "user") ?? null;
}

async function botTurnOpen(
  ctx: QueryCtx,
  userId: string,
  messageId: Id<"supportMessages">,
  now: number,
): Promise<Doc<"supportThreads"> | null> {
  if ((await liveOwner(ctx, userId)) === null) return null;
  const row = await threadFor(ctx, userId);
  if (row === null || effectiveMode(row, now) !== "bot") return null;
  const latest = await latestUserMessage(ctx, userId);
  return latest?._id === messageId && latest.botVisible ? row : null;
}

export const botContext = internalQuery({
  args: {
    userId: v.string(),
    messageId: v.id("supportMessages"),
    now: v.number(),
  },
  returns: v.union(
    v.null(),
    v.object({
      allowed: v.boolean(),
      history: v.array(
        v.object({ author: supportAuthorValidator, body: v.string() }),
      ),
    }),
  ),
  handler: async (ctx, { userId, messageId, now }) => {
    if ((await botTurnOpen(ctx, userId, messageId, now)) === null) return null;
    const history = await recentMessages(ctx, userId, SUPPORT_BOT_HISTORY);
    return {
      allowed: await aiAllowed(ctx, userId),
      history: history
        .slice(
          history.findLastIndex((m) => !m.botVisible || m.author === "team") +
            1,
        )
        .map(({ author, body }) => ({ author, body })),
    };
  },
});

export const recordBotReply = internalMutation({
  args: {
    userId: v.string(),
    messageId: v.id("supportMessages"),
    reply: v.optional(v.string()),
    handoff: v.optional(handoffReasonValidator),
  },
  returns: v.null(),
  handler: async (ctx, { userId, messageId, reply, handoff }) => {
    const now = Date.now();
    const row = await botTurnOpen(ctx, userId, messageId, now);
    if (row === null) return null;
    const body = reply?.trim().slice(0, SUPPORT_REPLY_MAX_LENGTH);
    if (body && !(await aiAllowed(ctx, userId))) {
      await handOff(ctx, row, "ai_off", {});
      return null;
    }
    if (body && (!handoff || supportEmailReady())) {
      await ctx.db.insert("supportMessages", {
        userId,
        author: "bot",
        botVisible: true,
        body,
        createdAt: now,
      });
      await ctx.db.patch(row._id, { lastActivityAt: now });
    }
    const reason = handoff ?? (body ? undefined : "bot_error");
    if (reason !== undefined) await handOff(ctx, row, reason, {});
    return null;
  },
});

export const recordTeamReply = internalMutation({
  args: { token: v.string(), emailId: v.string(), body: v.string() },
  returns: v.union(
    v.literal("recorded"),
    v.literal("duplicate"),
    v.literal("unknown"),
  ),
  handler: async (ctx, { token, emailId, body }) => {
    const row = await ctx.db
      .query("supportThreads")
      .withIndex("by_reply_token", (q) => q.eq("replyToken", token))
      .unique();
    if (row === null || (await liveOwner(ctx, row.userId)) === null)
      return "unknown";
    const seen = await ctx.db
      .query("supportMessages")
      .withIndex("by_inbound_email", (q) => q.eq("inboundEmailId", emailId))
      .first();
    if (seen !== null) return "duplicate";
    const now = Date.now();
    const messageId = await ctx.db.insert("supportMessages", {
      userId: row.userId,
      author: "team",
      body,
      inboundEmailId: emailId,
      createdAt: now,
      deliveryStatus: "pending",
      deliveryNextAttemptAt: now,
    });
    await ctx.db.patch(row._id, {
      mode: "team",
      lastActivityAt: now,
      handedOffAt: undefined,
      latestDelivery: undefined,
    });
    await ctx.scheduler.runAfter(
      0,
      internal.notificationDelivery.sendSupportReply,
      { messageId },
    );
    return "recorded";
  },
});

async function receivedEmailText(
  apiKey: string,
  emailId: string,
): Promise<string | null> {
  const response = await resendRequest(
    apiKey,
    "Shelvr-Support/1.0",
    `/emails/receiving/${encodeURIComponent(emailId)}`,
    { method: "GET" },
  );
  if (!response.ok) throw new Error(`resend_receiving_${response.status}`);
  const email = (await response.json()) as { text?: unknown; html?: unknown };
  if (typeof email.text === "string" && email.text.trim().length > 0)
    return email.text;
  return typeof email.html === "string" ? htmlToText(email.html) : null;
}

function inboundConfig() {
  const secret = env.RESEND_INBOUND_WEBHOOK_SECRET;
  const domain = env.SUPPORT_REPLY_DOMAIN;
  const apiKey = supportApiKey();
  if (!secret || !domain || !apiKey) return null;
  return {
    secret,
    domain,
    apiKey,
    senders: allowedSenders(
      env.SUPPORT_REPLY_SENDERS,
      env.RESEND_FEEDBACK_INBOX_EMAIL,
    ),
  };
}

function ignored(reason: string): Response {
  logEvent("warn", "support_email_ignored", { reason });
  return new Response(null, { status: 200 });
}

export async function receiveSupportEmail(
  ctx: ActionCtx,
  req: Request,
): Promise<Response> {
  const config = inboundConfig();
  if (config === null) return new Response(null, { status: 404 });
  let raw: string;
  try {
    raw = await readBoundedText(req, INBOUND_MAX_BYTES);
  } catch (error) {
    return new Response(null, {
      status: error instanceof BodyTooLargeError ? 413 : 400,
    });
  }
  const verified = await verifyWebhookSignature(
    config.secret,
    {
      id: req.headers.get("svix-id"),
      timestamp: req.headers.get("svix-timestamp"),
      signature: req.headers.get("svix-signature"),
    },
    raw,
    Date.now(),
  );
  if (!verified) return new Response(null, { status: 401 });
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 400 });
  }
  const event = parseReceivedEmailEvent(payload);
  if (event === null) return ignored("not_received_email");
  const token = tokenFromRecipients(event.to, config.domain);
  if (token === null) return ignored("no_thread_address");
  const sender = emailAddress(event.from);
  if (sender === null || !config.senders.has(sender))
    return ignored("sender_not_allowed");
  let text: string | null;
  try {
    text = await receivedEmailText(config.apiKey, event.emailId);
  } catch {
    logEvent("error", "support_email_fetch_failed", {});
    return new Response(null, { status: 502 });
  }
  const body = text === null ? "" : replyText(text);
  if (body.length === 0) return ignored("empty_reply");
  const status = await ctx.runMutation(internal.support.recordTeamReply, {
    token,
    emailId: event.emailId,
    body,
  });
  logEvent("info", "support_email_received", { status });
  return new Response(null, { status: 200 });
}
