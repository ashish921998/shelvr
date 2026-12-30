import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { env } from "../_generated/server";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { liveOwner } from "./auth";

const DAY_MS = 86_400_000;

export const INVITE_REWARD_DAYS = 30;
export const INVITE_YEARLY_CAP = 3;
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

type InviteStatus = Doc<"invites">["status"];
type Counts = NonNullable<Doc<"inviteCodes">["counts"]>;

function countInvite(
  counts: Counts,
  status: InviteStatus | undefined,
  delta: 1 | -1,
) {
  if (status === "pending") counts.pendingFriends += delta;
  if (status === "granting" || status === "rewarded")
    counts.earnedMonths += delta;
}

export function inviteCounts(
  stored?: Counts,
  uncounted: readonly Doc<"invites">[] = [],
): Counts {
  const counts = { pendingFriends: 0, earnedMonths: 0, ...stored };
  for (const invite of uncounted) countInvite(counts, invite.status, 1);
  return counts;
}

export async function inviteCodeOf(ctx: QueryCtx, userId: Id<"users">) {
  return ctx.db
    .query("inviteCodes")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
}

async function liveCode(ctx: QueryCtx, referrerId: Id<"users">) {
  if ((await liveOwner(ctx, referrerId)) === null) return null;
  return await inviteCodeOf(ctx, referrerId);
}

export async function adjustCodeCounts(
  ctx: MutationCtx,
  code: Doc<"inviteCodes">,
  previous: InviteStatus | undefined,
  next: InviteStatus | undefined,
) {
  const counts = inviteCounts(code.counts);
  countInvite(counts, previous, -1);
  countInvite(counts, next, 1);
  await ctx.db.patch(code._id, { counts });
  if (!code.counts)
    await ctx.scheduler.runAfter(0, internal.invites.backfillCounts, {
      referrerId: code.userId,
    });
}

async function updateInviteCounts(
  ctx: MutationCtx,
  invite: Doc<"invites">,
  next?: InviteStatus,
) {
  const code = await liveCode(ctx, invite.referrerId);
  if (code === null) return false;
  const previous = invite.counted ? invite.status : undefined;
  await adjustCodeCounts(ctx, code, previous, next);
  return true;
}

export async function countLegacyBatch(
  ctx: MutationCtx,
  rows: Doc<"invites">[],
) {
  let counted = 0;
  for (const [owner, invites] of Map.groupBy(rows, (row) => row.referrerId)) {
    const code = await liveCode(ctx, owner);
    if (code === null) continue;
    const counts = inviteCounts(code.counts, invites);
    await Promise.all(
      invites.map((invite) => ctx.db.patch(invite._id, { counted: true })),
    );
    await ctx.db.patch(code._id, { counts });
    counted += invites.length;
  }
  return counted;
}

export async function changeInviteStatus(
  ctx: MutationCtx,
  invite: Doc<"invites">,
  patch: Pick<
    Doc<"invites">,
    "status" | "claimedAt" | "grantDueAt" | "coverUntil"
  >,
) {
  const counted = await updateInviteCounts(ctx, invite, patch.status);
  await ctx.db.patch(invite._id, counted ? { ...patch, counted: true } : patch);
}

export async function removeInvitedFriend(
  ctx: MutationCtx,
  invite: Doc<"invites">,
) {
  if (invite.status !== "pending" && invite.status !== "lapsed") {
    await ctx.db.patch(invite._id, { friendId: undefined });
    return;
  }
  if (invite.status === "pending") await updateInviteCounts(ctx, invite);
  await ctx.db.delete(invite._id);
}

export function dayTwoWindow(joinedAt: number): {
  from: number;
  until: number;
} {
  return { from: joinedAt + DAY_MS, until: joinedAt + 2 * DAY_MS };
}

export const DAY_TWO_READING_WAIT_MS = DAY_MS;
export const DAY_TWO_RECHECK_MS = 60 * 60_000;

export type DayTwoSave = "counts" | "reading" | "none";

function dayTwoSave(save: Doc<"items">, joinedAt: number): DayTwoSave {
  const { from, until } = dayTwoWindow(joinedAt);
  const listPart = save.type === "link" && save.processingRunId === undefined;
  if (listPart || save._creationTime < from || save._creationTime >= until) {
    return "none";
  }
  if (save.status === "processing") return "reading";
  return (save.places?.length ?? 0) > 0 ? "counts" : "none";
}

export async function friendDayTwoSave(
  ctx: QueryCtx,
  friend: Doc<"users">,
): Promise<DayTwoSave> {
  const { from, until } = dayTwoWindow(friend._creationTime);
  const saves = ctx.db
    .query("items")
    .withIndex("by_user", (q) =>
      q
        .eq("userId", friend._id)
        .gte("_creationTime", from)
        .lt("_creationTime", until),
    );
  let found: DayTwoSave = "none";
  for await (const save of saves) {
    const kind = dayTwoSave(save, friend._creationTime);
    if (kind === "counts") return kind;
    if (kind === "reading") found = kind;
  }
  return found;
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
  if (friend !== null && dayTwoSave(save, friend._creationTime) === "counts") {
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
