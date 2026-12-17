import {
  parseRevenueCatSnapshot,
  readPositiveNumber,
  readRecord,
} from "./revenuecat";

const DAY_MS = 86_400_000;

export const INVITE_REWARD_DAYS = 30;
export const INVITE_YEARLY_CAP = 12;
export const INVITE_YEAR_MS = 365 * DAY_MS;
export const INVITE_REDEEM_WINDOW_MS = 7 * DAY_MS;

const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_LENGTH = 8;

export function newInviteCode(random: () => number = Math.random): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  }
  return code;
}

export function normalizeInviteCode(input: string): string | null {
  const last = input.trim().split("/").filter(Boolean).pop() ?? "";
  const code = last.replace(/[\s-]/g, "").toUpperCase();
  if (code.length !== CODE_LENGTH) return null;
  return [...code].every((char) => CODE_ALPHABET.includes(char)) ? code : null;
}

export function dayTwoWindow(joinedAt: number): {
  from: number;
  until: number;
} {
  return { from: joinedAt + DAY_MS, until: joinedAt + 2 * DAY_MS };
}

export function rewardCoverUntil(now: number, currentExpiry: number): number {
  return Math.max(now, currentExpiry) + INVITE_REWARD_DAYS * DAY_MS;
}

export type SharerAccess =
  | { kind: "lifetime" }
  | { kind: "renewing"; until: number; promoUntil: number }
  | { kind: "open"; until: number; promoUntil: number };

function expiryOf(value: unknown): number {
  const at = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(at) ? 0 : at;
}

export function sharerAccess(body: unknown, entitlement: string): SharerAccess {
  const snapshot = parseRevenueCatSnapshot(body, entitlement);
  if (snapshot.status === "lifetime") return { kind: "lifetime" };
  const now = readPositiveNumber(readRecord(body)?.request_date_ms) ?? 0;
  const subscriptions =
    readRecord(readRecord(readRecord(body)?.subscriber)?.subscriptions) ?? {};
  let promoUntil = 0;
  let renewingUntil = 0;
  for (const [productId, value] of Object.entries(subscriptions)) {
    const subscription = readRecord(value);
    const expires = expiryOf(subscription?.expires_date);
    if (
      productId.startsWith("rc_promo_") ||
      subscription?.store === "promotional"
    ) {
      promoUntil = Math.max(promoUntil, expires);
    } else if (expires > now && subscription?.unsubscribe_detected_at == null) {
      renewingUntil = Math.max(renewingUntil, expires);
    }
  }
  const active = snapshot.status === "lapsed" ? 0 : snapshot.expiresAt;
  if (renewingUntil > 0) {
    return { kind: "renewing", until: renewingUntil, promoUntil };
  }
  return { kind: "open", until: Math.max(active, promoUntil), promoUntil };
}
