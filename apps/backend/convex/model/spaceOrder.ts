import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { logEvent } from "./log";

export const SPACE_QUERY_RESERVE = 64;
export const SPACE_READ_RESERVE = 1024 * 1024;

function skipped(
  byJoin: Doc<"spaceItems">[],
  reason: "queries" | "bytes",
): Doc<"spaceItems">[] {
  logEvent("info", "space_save_order_skipped", {
    joins: byJoin.length,
    reason,
  });
  return byJoin;
}

export async function newestSavesFirst(
  ctx: QueryCtx,
  joins: readonly Doc<"spaceItems">[],
  readReserve = 2 * SPACE_READ_RESERVE,
): Promise<Doc<"spaceItems">[]> {
  const byJoin = [...joins].sort((a, b) => b._creationTime - a._creationTime);
  const { databaseQueries } = await ctx.meta.getTransactionMetrics();
  if (byJoin.length * 2 + SPACE_QUERY_RESERVE > databaseQueries.remaining) {
    return skipped(byJoin, "queries");
  }
  const savedAt = new Map<Doc<"spaceItems">["_id"], number>();
  for (const join of byJoin) {
    const { bytesRead } = await ctx.meta.getTransactionMetrics();
    if (bytesRead.remaining < readReserve) {
      return skipped(byJoin, "bytes");
    }
    const row = await ctx.db
      .query("savePlaces")
      .withIndex("by_item", (q) => q.eq("itemId", join.itemId))
      .first();
    savedAt.set(join._id, row?.savedAt ?? join._creationTime);
  }
  return byJoin.sort(
    (a, b) =>
      (savedAt.get(b._id) ?? b._creationTime) -
      (savedAt.get(a._id) ?? a._creationTime),
  );
}
