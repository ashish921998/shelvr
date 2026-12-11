import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { logEvent } from "./log";

export const SPACE_QUERY_RESERVE = 64;

export async function newestSavesFirst(
  ctx: QueryCtx,
  joins: readonly Doc<"spaceItems">[],
): Promise<Doc<"spaceItems">[]> {
  const byJoin = [...joins].sort((a, b) => b._creationTime - a._creationTime);
  const { databaseQueries } = await ctx.meta.getTransactionMetrics();
  if (byJoin.length * 2 + SPACE_QUERY_RESERVE > databaseQueries.remaining) {
    logEvent("info", "space_save_order_skipped", { joins: byJoin.length });
    return byJoin;
  }
  const savedAt = await Promise.all(
    byJoin.map(async (join) => {
      const row = await ctx.db
        .query("savePlaces")
        .withIndex("by_item", (q) => q.eq("itemId", join.itemId))
        .first();
      return row?.savedAt ?? join._creationTime;
    }),
  );
  return byJoin
    .map((join, i) => ({ join, at: savedAt[i] }))
    .sort((a, b) => b.at - a.at)
    .map(({ join }) => join);
}
