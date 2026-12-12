import { describe, expect, it } from "vitest";
import {
  REPLY_MARKER,
  TEAM_MODE_WINDOW_MS,
  allowedSenders,
  effectiveMode,
  emailAddress,
  htmlToText,
  newReplyToken,
  parseReceivedEmailEvent,
  replyText,
  tokenFromRecipients,
  verifyWebhookSignature,
} from "./supportChat";

const TOKEN = "0123456789abcdef0123456789abcdef";

async function sign(secretBytes: string, content: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secretBytes),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(content)),
  );
  return btoa(String.fromCharCode(...mac));
}

describe("replyText", () => {
  it("keeps only the reply above a Gmail quote header", () => {
    const text = [
      "Hi! Restore purchases should fix it.",
      "",
      "On Fri, Dec 12, 2026 at 1:00 PM Shelvr <",
      "feedback@shelvr.app> wrote:",
      "> New message in Shelvr support chat.",
    ].join("\n");
    expect(replyText(text)).toBe("Hi! Restore purchases should fix it.");
  });

  it("stops at the reply marker, an Outlook header or a phone signature", () => {
    expect(replyText(`Fixed now.\n\n${REPLY_MARKER}\nold`)).toBe("Fixed now.");
    expect(replyText("Try again?\r\n\r\nFrom: Shelvr\r\nSent: today")).toBe(
      "Try again?",
    );
    expect(replyText("Done\n\nSent from my iPhone")).toBe("Done");
  });

  it("returns nothing when the email holds only quoted text", () => {
    expect(replyText("> quoted\n> more")).toBe("");
  });
});

describe("addresses", () => {
  it("finds the thread token among recipients on the reply domain only", () => {
    expect(
      tokenFromRecipients(
        ["Other <x@shelvr.app>", `Shelvr <${TOKEN}@Reply.Shelvr.app>`],
        "reply.shelvr.app",
      ),
    ).toBe(TOKEN);
    expect(
      tokenFromRecipients([`${TOKEN}@elsewhere.app`], "reply.shelvr.app"),
    ).toBeNull();
    expect(
      tokenFromRecipients(["guess@reply.shelvr.app"], "reply.shelvr.app"),
    ).toBeNull();
  });

  it("reads senders from the list or falls back to the inbox", () => {
    expect([...allowedSenders("A@x.com, b@y.com", "c@z.com")]).toEqual([
      "a@x.com",
      "b@y.com",
    ]);
    expect([...allowedSenders(undefined, "Me <c@z.com>")]).toEqual(["c@z.com"]);
    expect(emailAddress("not an address")).toBeNull();
  });

  it("makes a new unguessable token each time", () => {
    const token = newReplyToken();
    expect(token).toMatch(/^[a-f0-9]{32}$/);
    expect(newReplyToken()).not.toBe(token);
  });
});

describe("effectiveMode", () => {
  it("returns to the bot once the team has been quiet for the window", () => {
    const now = 10 * TEAM_MODE_WINDOW_MS;
    expect(effectiveMode(null, now)).toBe("bot");
    expect(
      effectiveMode({ mode: "team", lastActivityAt: now - 1000 }, now),
    ).toBe("team");
    expect(
      effectiveMode(
        { mode: "team", lastActivityAt: now - TEAM_MODE_WINDOW_MS },
        now,
      ),
    ).toBe("bot");
  });
});

describe("verifyWebhookSignature", () => {
  const secretBytes = "shelvr-test-secret";
  const secret = `whsec_${btoa(secretBytes)}`;
  const body = '{"type":"email.received"}';
  const now = 1_800_000_000_000;
  const timestamp = String(now / 1000);

  it("accepts a current v1 signature among several", async () => {
    const valid = await sign(secretBytes, `msg_1.${timestamp}.${body}`);
    await expect(
      verifyWebhookSignature(
        secret,
        { id: "msg_1", timestamp, signature: `v1,bogus v1,${valid}` },
        body,
        now,
      ),
    ).resolves.toBe(true);
  });

  it("rejects a changed body, a stale timestamp and missing headers", async () => {
    const valid = await sign(secretBytes, `msg_1.${timestamp}.${body}`);
    const headers = { id: "msg_1", timestamp, signature: `v1,${valid}` };
    await expect(
      verifyWebhookSignature(secret, headers, `${body} `, now),
    ).resolves.toBe(false);
    await expect(
      verifyWebhookSignature(secret, headers, body, now + 6 * 60 * 1000),
    ).resolves.toBe(false);
    await expect(
      verifyWebhookSignature(
        secret,
        { ...headers, signature: null },
        body,
        now,
      ),
    ).resolves.toBe(false);
  });
});

describe("parseReceivedEmailEvent", () => {
  it("reads the received email's id, sender and recipients", () => {
    expect(
      parseReceivedEmailEvent({
        type: "email.received",
        data: {
          email_id: "e1",
          from: "Ashish <a@b.com>",
          to: ["x@y.com"],
          received_for: ["z@y.com"],
        },
      }),
    ).toEqual({
      emailId: "e1",
      from: "Ashish <a@b.com>",
      to: ["x@y.com", "z@y.com"],
    });
    expect(
      parseReceivedEmailEvent({ type: "email.sent", data: {} }),
    ).toBeNull();
  });
});

describe("htmlToText", () => {
  it("keeps the text and drops a quoted block", () => {
    expect(
      htmlToText("<p>Hello &amp; welcome</p><blockquote>old</blockquote>"),
    ).toBe("Hello & welcome\n");
  });

  it("drops scripts, styles and broken tags", () => {
    expect(
      htmlToText(
        "<style>p{color:red}</style><p>Hi<br>there</p><SCRIPT>x()</script ><<b>script>a</b>",
      ),
    ).toBe("Hi\nthere\nscript>a");
    expect(htmlToText("Done<script>never closed")).toBe("Done");
  });
});
