import type { Doc, Id } from "../_generated/dataModel";
import { env } from "../_generated/server";
import type { MutationCtx, QueryCtx } from "../_generated/server";

const DAY_MS = 86_400_000;

export const INVITE_REWARD_DAYS = 30;
export const INVITE_YEARLY_CAP = 12;
export const INVITE_YEAR_MS = 365 * DAY_MS;
export const INVITE_REDEEM_WINDOW_MS = 7 * DAY_MS;

export function invitesEnabled(): boolean {
  return env.INVITES_ENABLED === "true";
}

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

function isDayTwoSave(save: Doc<"items">, joinedAt: number): boolean {
  const { from, until } = dayTwoWindow(joinedAt);
  const listPart = save.type === "link" && save.processingRunId === undefined;
  return !listPart && save._creationTime >= from && save._creationTime < until;
}

export async function hasDayTwoSave(
  ctx: QueryCtx,
  friend: Doc<"users">,
): Promise<boolean> {
  const { from, until } = dayTwoWindow(friend._creationTime);
  const saves = ctx.db
    .query("items")
    .withIndex("by_user", (q) =>
      q
        .eq("userId", friend._id)
        .gte("_creationTime", from)
        .lt("_creationTime", until),
    );
  for await (const save of saves) {
    if (isDayTwoSave(save, friend._creationTime)) return true;
  }
  return false;
}

export async function keepDeletedDayTwoSave(
  ctx: MutationCtx,
  userId: Id<"users">,
  save: Doc<"items">,
): Promise<void> {
  const invite = await ctx.db
    .query("invites")
    .withIndex("by_friend", (q) => q.eq("friendId", userId))
    .first();
  if (invite?.status !== "pending" || invite.dayTwoSaveAt !== undefined) {
    return;
  }
  const friend = await ctx.db.get(userId);
  if (friend !== null && isDayTwoSave(save, friend._creationTime)) {
    await ctx.db.patch(invite._id, { dayTwoSaveAt: save._creationTime });
  }
}

export function rewardCoverUntil(now: number, currentExpiry: number): number {
  return Math.max(now, currentExpiry) + INVITE_REWARD_DAYS * DAY_MS;
}

const GRANT_RETRY_MS = [60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000];
const LATE_RETRY_MS = DAY_MS;
const RENEWAL_WAIT_MS = 60 * 60_000;
const MAX_WAIT_MS = 7 * DAY_MS;

export type GrantStep =
  | { kind: "rewarded" }
  | { kind: "refused" }
  | { kind: "wait"; renewsAt: number }
  | { kind: "retry" };

export type GrantNext =
  | { kind: "settle"; status: "rewarded" | "failed" }
  | { kind: "schedule"; at: number; attempt: number; stalled: boolean };

export function afterGrant(
  step: GrantStep,
  attempt: number,
  now: number,
): GrantNext {
  switch (step.kind) {
    case "rewarded":
      return { kind: "settle", status: "rewarded" };
    case "refused":
      return { kind: "settle", status: "failed" };
    case "wait":
      return {
        kind: "schedule",
        at: Math.min(step.renewsAt + RENEWAL_WAIT_MS, now + MAX_WAIT_MS),
        attempt: 0,
        stalled: false,
      };
    case "retry":
      return {
        kind: "schedule",
        at: now + (GRANT_RETRY_MS[attempt] ?? LATE_RETRY_MS),
        attempt: attempt + 1,
        stalled: attempt >= GRANT_RETRY_MS.length,
      };
  }
}
