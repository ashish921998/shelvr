import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { dayTwoWindow } from "./invite";

export async function noteDayTwoSave(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<void> {
  const invite = await ctx.db
    .query("invites")
    .withIndex("by_friend", (q) => q.eq("friendId", userId))
    .first();
  if (invite?.status !== "pending" || invite.dayTwoSaveAt !== undefined) {
    return;
  }
  const user = await ctx.db.get(userId);
  if (user === null) return;
  const { from, until } = dayTwoWindow(user._creationTime);
  const now = Date.now();
  if (now >= from && now < until) {
    await ctx.db.patch(invite._id, { dayTwoSaveAt: now });
  }
}
