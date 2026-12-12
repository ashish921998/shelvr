// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { TEAM_MODE_WINDOW_MS } from "./model/supportChat";
import { newConvexTest, setTestConsent, signedInUser } from "./test.setup";

const generateObject = vi.hoisted(() => vi.fn());
vi.mock("ai", async (original) => ({
  ...(await original<typeof import("ai")>()),
  generateObject,
}));

const INBOX = "ashish@example.com";
const DOMAIN = "reply.shelvr.app";
const SECRET_BYTES = "support-test-secret";

type Backend = ReturnType<typeof newConvexTest>;

beforeEach(() => {
  vi.stubEnv("RESEND_API_KEY", "re_test_key");
  vi.stubEnv("RESEND_FEEDBACK_INBOX_EMAIL", INBOX);
  vi.stubEnv("RESEND_FEEDBACK_FROM_EMAIL", "feedback@shelvr.app");
  vi.stubEnv("SUPPORT_REPLY_DOMAIN", DOMAIN);
  vi.stubEnv("RESEND_INBOUND_WEBHOOK_SECRET", `whsec_${btoa(SECRET_BYTES)}`);
  generateObject.mockReset();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type Sent = { to: string; reply_to?: string; subject: string; text: string };

function resendStub(received: { text?: string; html?: string } = {}) {
  const sent: Sent[] = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "https://api.resend.com/emails") {
      sent.push(JSON.parse(String(init?.body)) as Sent);
      return Response.json({ id: "sent" });
    }
    if (url.startsWith("https://api.resend.com/emails/receiving/"))
      return Response.json(received);
    return new Response("unexpected", { status: 500 });
  });
  vi.stubGlobal("fetch", fetch);
  return { sent, fetch };
}

function botAnswers(reply: string, handoff = false) {
  generateObject.mockResolvedValue({ object: { reply, handoff } });
}

async function drain(t: Backend) {
  await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
}

async function threadToken(t: Backend, userId: Id<"users">): Promise<string> {
  const row = await t.run((ctx) =>
    ctx.db
      .query("supportThreads")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique(),
  );
  return row!.replyToken;
}

async function sign(content: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET_BYTES),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(content)),
  );
  return btoa(String.fromCharCode(...mac));
}

async function postInbound(
  t: Backend,
  event: { emailId: string; from: string; to: string },
  options: { badSignature?: boolean } = {},
) {
  const body = JSON.stringify({
    type: "email.received",
    created_at: new Date().toISOString(),
    data: {
      email_id: event.emailId,
      from: event.from,
      to: [event.to],
      subject: "Re: Shelvr support chat",
    },
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await sign(`msg_${event.emailId}.${timestamp}.${body}`);
  return await t.fetch("/support/email", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "svix-id": `msg_${event.emailId}`,
      "svix-timestamp": timestamp,
      "svix-signature": `v1,${options.badSignature ? "AAAA" : signature}`,
    },
    body,
  });
}

describe("support chat with the bot", () => {
  it("answers in the chat without emailing the team", async () => {
    const t = newConvexTest();
    const { sent } = resendStub();
    botAnswers("Open Profile, then Settings, then Restore purchases.");
    const { t: user } = await signedInUser(t);

    await user.mutation(api.support.send, { message: "  Pro is gone  " });
    await drain(t);

    const thread = await user.query(api.support.thread, {});
    expect(thread.mode).toBe("bot");
    expect(thread.messages.map(({ author, body }) => [author, body])).toEqual([
      ["user", "Pro is gone"],
      ["bot", "Open Profile, then Settings, then Restore purchases."],
    ]);
    expect(sent).toEqual([]);
    const call = generateObject.mock.calls[0][0] as {
      messages: { role: string; content: string }[];
    };
    expect(call.messages).toEqual([{ role: "user", content: "Pro is gone" }]);
  });

  it("hands off with the transcript when the bot cannot help", async () => {
    const t = newConvexTest();
    const { sent } = resendStub();
    botAnswers("I'm passing this to the Shelvr team.", true);
    const { t: user, userId } = await signedInUser(t, {
      email: "person@example.com",
    });

    await user.mutation(api.support.send, {
      message: "I was charged twice",
      platform: "ios",
      appVersion: "1.0.17",
    });
    await drain(t);

    expect((await user.query(api.support.thread, {})).mode).toBe("team");
    expect(sent).toHaveLength(1);
    const token = await threadToken(t, userId);
    expect(sent[0]).toMatchObject({
      to: INBOX,
      reply_to: `${token}@${DOMAIN}`,
      subject: `Shelvr support chat (${token.slice(0, 8)})`,
    });
    expect(sent[0].text).toContain("The bot could not help");
    expect(sent[0].text).toContain("User: I was charged twice");
    expect(sent[0].text).toContain("Bot: I'm passing this to the Shelvr team.");
    expect(sent[0].text).toContain("Account email: person@example.com");
  });

  it("hands off when the model fails", async () => {
    const t = newConvexTest();
    const { sent } = resendStub();
    generateObject.mockRejectedValue(new Error("model down"));
    const { t: user } = await signedInUser(t);

    await user.mutation(api.support.send, { message: "Hello?" });
    await drain(t);

    const thread = await user.query(api.support.thread, {});
    expect(thread.mode).toBe("team");
    expect(thread.messages.map(({ author }) => author)).toEqual(["user"]);
    expect(sent[0].text).toContain("The bot failed to answer");
  });

  it("hands off when the model returns no answer", async () => {
    const t = newConvexTest();
    const { sent } = resendStub();
    botAnswers("   ");
    const { t: user } = await signedInUser(t);

    await user.mutation(api.support.send, { message: "Hello?" });
    await drain(t);

    const thread = await user.query(api.support.thread, {});
    expect(thread.mode).toBe("team");
    expect(thread.messages.map(({ author }) => author)).toEqual(["user"]);
    expect(sent[0].text).toContain("The bot failed to answer");
  });

  it("never sends a declined account's message to the model", async () => {
    const t = newConvexTest();
    const { sent } = resendStub();
    const { t: user, userId } = await signedInUser(t);
    await t.run((ctx) => setTestConsent(ctx, userId, "declined"));

    const result = await user.mutation(api.support.send, { message: "Help" });
    await drain(t);

    expect(result.mode).toBe("team");
    expect(generateObject).not.toHaveBeenCalled();
    expect(sent[0].text).toContain("turned off AI processing");
  });

  it("drops a bot answer once a newer message is waiting", async () => {
    const t = newConvexTest();
    resendStub();
    botAnswers("Answer");
    const { t: user, userId } = await signedInUser(t);
    const first = await user.mutation(api.support.send, { message: "One" });
    await user.mutation(api.support.send, { message: "Two" });

    await t.mutation(internal.support.recordBotReply, {
      userId,
      messageId: first.messageId,
      reply: "Stale answer",
    });

    const thread = await user.query(api.support.thread, {});
    expect(thread.messages.map(({ body }) => body)).not.toContain(
      "Stale answer",
    );
  });
});

describe("talking to the team", () => {
  it("emails each later message on its own while the team has the chat", async () => {
    const t = newConvexTest();
    const { sent } = resendStub();
    const { t: user } = await signedInUser(t);

    await user.mutation(api.support.requestHuman, {});
    await drain(t);
    await user.mutation(api.support.send, { message: "Still stuck" });
    await drain(t);

    expect(generateObject).not.toHaveBeenCalled();
    expect(sent).toHaveLength(2);
    expect(sent[0].text).toContain("The user asked to talk to a person.");
    expect(sent[1].text).toContain("Still stuck");
    expect(sent[1].text).not.toContain("asked to talk");
  });

  it("goes back to the bot after the team has been quiet", async () => {
    const t = newConvexTest();
    resendStub();
    botAnswers("Bot again");
    const { t: user } = await signedInUser(t);
    await user.mutation(api.support.requestHuman, {});
    await drain(t);

    vi.setSystemTime(Date.now() + TEAM_MODE_WINDOW_MS + 1);
    const result = await user.mutation(api.support.send, { message: "Hi" });
    await drain(t);

    expect(result.mode).toBe("bot");
    expect(generateObject).toHaveBeenCalledOnce();
  });

  it("tells the app when the team's turn ends", async () => {
    const t = newConvexTest();
    resendStub();
    const { t: user } = await signedInUser(t);
    expect((await user.query(api.support.thread, {})).teamUntil).toBe(
      undefined,
    );

    await user.mutation(api.support.requestHuman, {});
    const asked = Date.now();
    await drain(t);

    const thread = await user.query(api.support.thread, {});
    expect(thread.mode).toBe("team");
    expect(thread.teamUntil).toBeGreaterThanOrEqual(
      asked + TEAM_MODE_WINDOW_MS,
    );
  });

  it("puts the team's email reply in the chat once, without the quoted history", async () => {
    const t = newConvexTest();
    const { fetch } = resendStub({
      text: "Fixed it on our side.\n\nOn Fri, Dec 12, 2026 Shelvr wrote:\n> Help",
    });
    const { t: user, userId } = await signedInUser(t);
    await user.mutation(api.support.requestHuman, {});
    await drain(t);
    const token = await threadToken(t, userId);
    const event = {
      emailId: "inbound-1",
      from: `Ashish <${INBOX}>`,
      to: `${token}@${DOMAIN}`,
    };

    expect((await postInbound(t, event)).status).toBe(200);
    expect((await postInbound(t, event)).status).toBe(200);
    await drain(t);

    const thread = await user.query(api.support.thread, {});
    expect(
      thread.messages.filter(({ author }) => author === "team"),
    ).toMatchObject([{ body: "Fixed it on our side." }]);
    expect(thread.unread).toBe(1);
    expect(await user.query(api.support.unread, {})).toBe(1);
    expect(
      fetch.mock.calls.some(([url]) =>
        String(url).endsWith("/emails/receiving/inbound-1"),
      ),
    ).toBe(true);

    await user.mutation(api.support.markRead, {
      messageId: thread.messages.at(-1)!.id,
    });
    expect(await user.query(api.support.unread, {})).toBe(0);
  });

  it("ignores mail from other senders and refuses an unsigned request", async () => {
    const t = newConvexTest();
    resendStub({ text: "Hijack" });
    const { t: user, userId } = await signedInUser(t);
    await user.mutation(api.support.requestHuman, {});
    await drain(t);
    const token = await threadToken(t, userId);
    const to = `${token}@${DOMAIN}`;

    expect(
      (await postInbound(t, { emailId: "e1", from: "evil@example.com", to }))
        .status,
    ).toBe(200);
    expect(
      (
        await postInbound(
          t,
          { emailId: "e2", from: INBOX, to },
          { badSignature: true },
        )
      ).status,
    ).toBe(401);

    const thread = await user.query(api.support.thread, {});
    expect(thread.messages.some(({ author }) => author === "team")).toBe(false);
  });

  it("closes the reply's push when the person has no device", async () => {
    const t = newConvexTest();
    resendStub({ text: "Hello from the team" });
    const { t: user, userId } = await signedInUser(t);
    await user.mutation(api.support.requestHuman, {});
    await drain(t);
    const token = await threadToken(t, userId);

    await postInbound(t, {
      emailId: "e3",
      from: INBOX,
      to: `${token}@${DOMAIN}`,
    });
    await drain(t);

    const reply = await t.run((ctx) =>
      ctx.db
        .query("supportMessages")
        .withIndex("by_inbound_email", (q) => q.eq("inboundEmailId", "e3"))
        .unique(),
    );
    expect(reply).toMatchObject({
      deliveryStatus: "failed",
      deliveryError: "no_devices",
    });
  });
});

describe("support reply pushes", () => {
  it("skips Android devices, which have no support screen", async () => {
    const t = newConvexTest();
    resendStub({ text: "Hello from the team" });
    const { t: user, userId } = await signedInUser(t);
    await t.run((ctx) =>
      ctx.db.insert("notificationDevices", {
        userId,
        token: "ExponentPushToken[android]",
        platform: "android",
        enabled: true,
        lastSeenAt: Date.now(),
      }),
    );
    await user.mutation(api.support.requestHuman, {});
    await drain(t);
    const token = await threadToken(t, userId);

    await postInbound(t, {
      emailId: "e4",
      from: INBOX,
      to: `${token}@${DOMAIN}`,
    });
    await drain(t);

    const reply = await t.run((ctx) =>
      ctx.db
        .query("supportMessages")
        .withIndex("by_inbound_email", (q) => q.eq("inboundEmailId", "e4"))
        .unique(),
    );
    expect(reply).toMatchObject({
      deliveryStatus: "failed",
      deliveryError: "no_devices",
    });
  });
});

describe("support chat callers", () => {
  it("refuses a signed-out caller", async () => {
    const t = newConvexTest();
    await expect(
      t.mutation(api.support.send, { message: "hi" }),
    ).rejects.toThrow(/Not authenticated/);
  });

  it("rejects an empty message", async () => {
    const t = newConvexTest();
    const { t: user } = await signedInUser(t);
    await expect(
      user.mutation(api.support.send, { message: "   " }),
    ).rejects.toThrow(/empty or too long/);
  });
});

describe("support handoff boundaries", () => {
  it.each([
    "RESEND_API_KEY",
    "RESEND_FEEDBACK_INBOX_EMAIL",
    "RESEND_FEEDBACK_FROM_EMAIL",
    "SUPPORT_REPLY_DOMAIN",
    "RESEND_INBOUND_WEBHOOK_SECRET",
  ])("offers direct email when %s is missing", async (key) => {
    const t = newConvexTest();
    const { sent } = resendStub();
    vi.stubEnv(key, undefined);
    const { t: user } = await signedInUser(t);
    await user.mutation(api.support.requestHuman, {});
    await drain(t);
    expect(await user.query(api.support.thread, {})).toMatchObject({
      mode: "email",
      delivery: "unavailable",
      canHandoff: false,
    });
    expect(sent).toHaveLength(0);
    expect(
      await t.run((ctx) => ctx.db.query("feedbackSubmissions").first()),
    ).toBeNull();
  });

  it("does not promise an in-chat reply when the bot cannot hand off", async () => {
    const t = newConvexTest();
    vi.stubEnv("SUPPORT_REPLY_DOMAIN", undefined);
    botAnswers("Someone will reply here", true);
    const { t: user } = await signedInUser(t);
    await user.mutation(api.support.send, { message: "Help with billing" });
    await drain(t);
    const thread = await user.query(api.support.thread, {});
    expect(thread.delivery).toBe("unavailable");
    expect(thread.messages.map((m) => m.author)).toEqual(["user"]);
  });

  it("distinguishes pending, rejected and accepted handoff email", async () => {
    const t = newConvexTest();
    const { t: user } = await signedInUser(t);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("unavailable", { status: 503 })),
    );
    await user.mutation(api.support.requestHuman, {});
    expect((await user.query(api.support.thread, {})).delivery).toBe("pending");
    await drain(t);
    expect((await user.query(api.support.thread, {})).delivery).toBe(
      "unavailable",
    );
    const { sent } = resendStub();
    await t.action(internal.feedback.retryFailedDeliveries, {});
    await drain(t);
    expect(sent).toHaveLength(1);
    expect((await user.query(api.support.thread, {})).delivery).toBe("sent");
  });

  it("a delayed reply cannot confirm a failed follow-up", async () => {
    const t = newConvexTest();
    const { t: user, userId } = await signedInUser(t);
    resendStub();
    await user.mutation(api.support.requestHuman, {});
    await drain(t);
    const token = await threadToken(t, userId);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("unavailable", { status: 503 })),
    );
    await user.mutation(api.support.send, { message: "Follow-up" });
    await drain(t);
    await t.mutation(internal.support.recordTeamReply, {
      token,
      emailId: "late",
      body: "Reply to first message",
    });
    await drain(t);
    expect((await user.query(api.support.thread, {})).delivery).toBe(
      "unavailable",
    );
  });

  it("never sends pre-configuration chat attempts when the mail service comes online", async () => {
    const t = newConvexTest();
    const { t: user, userId } = await signedInUser(t);
    const { sent } = resendStub();
    await user.mutation(api.support.requestHuman, {});
    await drain(t);
    const old = await t.run((ctx) =>
      ctx.db.insert("feedbackSubmissions", {
        userId,
        surface: "chat",
        message: "Old message",
        status: "unconfigured",
        attempts: 0,
      }),
    );
    await t.action(internal.feedback.retryFailedDeliveries, {});
    await drain(t);
    expect(
      await t.query(internal.feedback.listSubmissionsNeedingDelivery, {}),
    ).not.toContain(old);
    expect(sent).toHaveLength(1);
  });

  it("uses chat credentials without enabling unrelated feedback", async () => {
    const t = newConvexTest();
    vi.stubEnv("RESEND_API_KEY", undefined);
    vi.stubEnv("SUPPORT_RESEND_API_KEY", "chat-test");
    const { sent } = resendStub();
    const { t: user } = await signedInUser(t);
    const other = await user.mutation(api.feedback.submitFeedback, {
      surface: "profile",
      message: "Other",
    });
    await user.mutation(api.support.requestHuman, {});
    await drain(t);
    expect(other.deliveryState).toBe("unconfigured");
    expect(sent).toHaveLength(1);
    expect(sent[0].reply_to).toContain(DOMAIN);
  });

  it("only acknowledges the viewed reply, even when a later reply has the same timestamp", async () => {
    const t = newConvexTest();
    resendStub();
    const { t: user, userId } = await signedInUser(t);
    const { t: other } = await signedInUser(t);
    await user.mutation(api.support.requestHuman, {});
    await drain(t);
    const token = await threadToken(t, userId);
    const reply = async (emailId: string) => {
      await t.mutation(internal.support.recordTeamReply, {
        token,
        emailId,
        body: emailId,
      });
      await drain(t);
      const thread = await user.query(api.support.thread, {});
      return thread.messages.at(-1)!.id;
    };
    const first = await reply("first");
    const second = await reply("second");
    await other.mutation(api.support.markRead, { messageId: second });
    await user.mutation(api.support.send, { message: "An unrelated update" });
    await drain(t);
    expect(await user.query(api.support.unread, {})).toBe(2);
    await user.mutation(api.support.markRead, { messageId: first });
    expect(await user.query(api.support.unread, {})).toBe(1);
    expect((await user.query(api.support.thread, {})).unread).toBe(1);
    await user.mutation(api.support.markRead, { messageId: second });
    await user.mutation(api.support.markRead, { messageId: first });
    expect(await user.query(api.support.unread, {})).toBe(0);
  });

  it("keeps both sides of the human conversation out of the next model call", async () => {
    const t = newConvexTest();
    resendStub();
    botAnswers("Hi");
    const { t: user, userId } = await signedInUser(t);
    await user.mutation(api.support.requestHuman, {});
    await user.mutation(api.support.send, { message: "For a person only" });
    await drain(t);
    const token = await threadToken(t, userId);
    await t.mutation(internal.support.recordTeamReply, {
      token,
      emailId: "test",
      body: "Team response",
    });
    await drain(t);
    expect(generateObject).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + TEAM_MODE_WINDOW_MS + 1);
    await user.mutation(api.support.send, { message: "New question" });
    await drain(t);
    expect(generateObject.mock.calls[0][0].messages).toEqual([
      { role: "user", content: "New question" },
    ]);
    expect((await user.query(api.support.thread, {})).messages).toHaveLength(4);
  });
});
