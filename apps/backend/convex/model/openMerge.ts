import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export const OPEN_MERGE_STATES = ["reviews", "links"] as const;

async function openMerge(ctx: QueryCtx): Promise<Doc<"placeMerges"> | null> {
  for (const state of OPEN_MERGE_STATES) {
    const found = await ctx.db
      .query("placeMerges")
      .withIndex("by_state", (q) => q.eq("state", state))
      .first();
    if (found) return found;
  }
  return null;
}

export async function requireNoMerge(ctx: QueryCtx): Promise<void> {
  const open = await openMerge(ctx);
  if (open)
    throw new Error(
      `Merge ${open._id} has not finished. Resume it with tools/place-identity.mjs first`,
    );
}
