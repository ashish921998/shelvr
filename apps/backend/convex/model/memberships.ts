import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export type MembershipStatus = "suggested" | "saved" | "dismissed";

export function effectiveStatus(row: Doc<"spaceItems">): MembershipStatus {
  return row.status ?? "saved";
}

export async function getMembership(
  ctx: QueryCtx,
  itemId: Id<"items">,
  spaceId: Id<"spaces">,
): Promise<Doc<"spaceItems"> | null> {
  return await ctx.db
    .query("spaceItems")
    .withIndex("by_item_and_space", (q) =>
      q.eq("itemId", itemId).eq("spaceId", spaceId),
    )
    .first();
}

export async function deleteMembershipsForItem(
  ctx: MutationCtx,
  itemId: Id<"items">,
): Promise<void> {
  const joins = await ctx.db
    .query("spaceItems")
    .withIndex("by_item", (q) => q.eq("itemId", itemId))
    .collect();
  for (const join of joins) {
    await ctx.db.delete(join._id);
  }
}
