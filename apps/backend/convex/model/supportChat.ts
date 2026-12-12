import { v, type Infer } from "convex/values";
import { decodeEntities, stripTags } from "./htmlText";
import { constantTimeBytesEqual } from "./secureCompare";

export const SUPPORT_MESSAGE_MAX_LENGTH = 2000;
export const SUPPORT_REPLY_MAX_LENGTH = 4000;
export const SUPPORT_HISTORY_LIMIT = 100;
export const SUPPORT_BOT_HISTORY = 20;
export const TEAM_MODE_WINDOW_MS = 72 * 60 * 60 * 1000;
export const SIGNATURE_TOLERANCE_MS = 5 * 60 * 1000;
export const REPLY_MARKER = "Reply above this line to answer in the app.";

export const supportAuthorValidator = v.union(
  v.literal("user"),
  v.literal("bot"),
  v.literal("team"),
);
export type SupportAuthor = Infer<typeof supportAuthorValidator>;

export const supportModeValidator = v.union(
  v.literal("bot"),
  v.literal("team"),
  v.literal("email"),
);
export type SupportMode = Infer<typeof supportModeValidator>;

export const handoffReasonValidator = v.union(
  v.literal("asked"),
  v.literal("bot"),
  v.literal("bot_error"),
  v.literal("ai_off"),
);
export type HandoffReason = Infer<typeof handoffReasonValidator>;

const TOKEN_PATTERN = /^[a-f0-9]{32}$/;

export function newReplyToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export function effectiveMode(
  thread: { mode: SupportMode; lastActivityAt: number } | null,
  now: number,
): SupportMode {
  if (thread === null || thread.mode === "bot") return "bot";
  return now - thread.lastActivityAt < TEAM_MODE_WINDOW_MS
    ? thread.mode
    : "bot";
}

export function normalizeSupportMessage(raw: string): string | null {
  const message = raw.trim();
  if (message.length === 0 || message.length > SUPPORT_MESSAGE_MAX_LENGTH)
    return null;
  return message;
}

export function emailAddress(raw: string): string | null {
  const bracketed = /<([^<>\s]+@[^<>\s]+)>/.exec(raw);
  const candidate = (bracketed?.[1] ?? raw).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+$/.test(candidate) ? candidate : null;
}

export function replyAddress(token: string, domain: string): string {
  return `${token}@${domain.trim().toLowerCase()}`;
}

export function tokenFromRecipients(
  recipients: readonly string[],
  domain: string,
): string | null {
  const wanted = domain.trim().toLowerCase();
  for (const raw of recipients) {
    const address = emailAddress(raw);
    if (address === null) continue;
    const at = address.lastIndexOf("@");
    const local = address.slice(0, at);
    if (address.slice(at + 1) === wanted && TOKEN_PATTERN.test(local))
      return local;
  }
  return null;
}

export function allowedSenders(
  configured: string | undefined,
  fallback: string | undefined,
): Set<string> {
  const listed = (configured ?? fallback ?? "")
    .split(",")
    .map((entry) => emailAddress(entry))
    .filter((entry): entry is string => entry !== null);
  return new Set(listed);
}

const QUOTE_STARTS = [
  /^>/,
  /^-{2,}\s*original message\s*-{2,}/i,
  /^-{2,}\s*forwarded message\s*-{2,}/i,
  /^_{5,}\s*$/,
  /^from:\s.+/i,
  /^-- ?$/,
  /^sent from my /i,
];

function quoteHeaderAt(lines: string[], index: number): boolean {
  if (!/^on\s/i.test(lines[index].trim())) return false;
  return lines
    .slice(index, index + 3)
    .some((line) => /wrote:\s*$/i.test(line.trim()));
}

function withoutElements(html: string, names: string[]): string {
  const lower = html.toLowerCase();
  let text = "";
  let from = 0;
  for (;;) {
    const starts = names
      .map((name) => ({ name, at: lower.indexOf(`<${name}`, from) }))
      .filter(({ at }) => at !== -1)
      .sort((a, b) => a.at - b.at);
    if (starts.length === 0) return text + html.slice(from);
    const { name, at } = starts[0];
    text += html.slice(from, at);
    const end = lower.indexOf(`</${name}`, at);
    if (end === -1) return text;
    const close = lower.indexOf(">", end);
    if (close === -1) return text;
    from = close + 1;
  }
}

export function htmlToText(html: string): string {
  const quote = html.search(/<blockquote/i);
  const body = withoutElements(quote === -1 ? html : html.slice(0, quote), [
    "script",
    "style",
  ])
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n");
  return decodeEntities(stripTags(body));
}

export function replyText(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const trimmed = line.trim();
    if (trimmed.includes(REPLY_MARKER)) break;
    if (QUOTE_STARTS.some((pattern) => pattern.test(trimmed))) break;
    if (quoteHeaderAt(lines, index)) break;
    kept.push(line.trimEnd());
  }
  return kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, SUPPORT_REPLY_MAX_LENGTH);
}

export function transcript(
  messages: readonly { author: SupportAuthor; body: string }[],
): string {
  const label: Record<SupportAuthor, string> = {
    user: "User",
    bot: "Bot",
    team: "You",
  };
  return messages
    .map((message) => `${label[message.author]}: ${message.body}`)
    .join("\n\n");
}

const encoder = new TextEncoder();

function base64Bytes(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++)
      bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

function bytesBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function verifyWebhookSignature(
  secret: string,
  headers: {
    id: string | null;
    timestamp: string | null;
    signature: string | null;
  },
  body: string,
  now: number,
): Promise<boolean> {
  const { id, timestamp, signature } = headers;
  if (id === null || timestamp === null || signature === null) return false;
  if (!/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now - Number(timestamp) * 1000) > SIGNATURE_TOLERANCE_MS)
    return false;
  const keyBytes = base64Bytes(secret.replace(/^whsec_/, ""));
  if (keyBytes === null || keyBytes.length === 0) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const expected = encoder.encode(
    bytesBase64(
      new Uint8Array(
        await crypto.subtle.sign(
          "HMAC",
          key,
          encoder.encode(`${id}.${timestamp}.${body}`),
        ),
      ),
    ),
  );
  return signature.split(" ").some((entry) => {
    const [version, value] = entry.split(",", 2);
    return (
      version === "v1" &&
      value !== undefined &&
      constantTimeBytesEqual(expected, encoder.encode(value))
    );
  });
}

export type ReceivedEmailEvent = {
  emailId: string;
  from: string;
  to: string[];
};

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

export function parseReceivedEmailEvent(
  payload: unknown,
): ReceivedEmailEvent | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { type, data } = payload as { type?: unknown; data?: unknown };
  if (type !== "email.received" || typeof data !== "object" || data === null)
    return null;
  const fields = data as Record<string, unknown>;
  if (typeof fields.email_id !== "string" || typeof fields.from !== "string")
    return null;
  return {
    emailId: fields.email_id,
    from: fields.from,
    to: [...stringList(fields.to), ...stringList(fields.received_for)],
  };
}
