import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { liveOwner } from "./auth";
import { overBudget } from "./countScan";
import type { Removal } from "./placeRemovals";
import type { CatalogRow } from "./saveVenues";

const MAX_REMOVALS = 200;

function memo<T>(read: (key: string) => Promise<T>) {
  const known = new Map<string, Promise<T>>();
  return (key: string): Promise<T> => {
    let value = known.get(key);
    if (value === undefined) {
      value = read(key);
      known.set(key, value);
    }
    return value;
  };
}

export function ownerLiveness(ctx: QueryCtx) {
  return memo(async (userId) => (await liveOwner(ctx, userId)) !== null);
}

export function catalogLookup(ctx: QueryCtx) {
  return memo((appleId) => catalogRows(ctx, appleId));
}

export async function saveRemovals(
  ctx: QueryCtx,
  item: Doc<"items">,
): Promise<{ removals: Removal[]; truncated: boolean }> {
  const rows: Doc<"placeRemovals">[] = [];
  const query = ctx.db
    .query("placeRemovals")
    .withIndex("by_user", (q) =>
      q.eq("userId", item.userId).gte("_creationTime", item._creationTime),
    );
  for await (const row of query) {
    rows.push(row);
    if (rows.length > MAX_REMOVALS || (await overBudget(ctx))) break;
  }
  return {
    removals: rows
      .slice(0, MAX_REMOVALS)
      .map(({ _id, userId: _userId, ...row }) => row),
    truncated: rows.length > MAX_REMOVALS,
  };
}

async function catalogRows(
  ctx: QueryCtx,
  appleId: string,
): Promise<CatalogRow[]> {
  const rows = await ctx.db
    .query("places")
    .withIndex("by_apple_id", (q) => q.eq("appleId", appleId))
    .take(2);
  return rows.map(({ _id, status, city, lat, lng }) => ({
    _id,
    status,
    city,
    lat,
    lng,
  }));
}

export async function projectionRows(
  ctx: QueryCtx,
  itemId: Id<"items">,
): Promise<Doc<"savePlaces">[]> {
  return await ctx.db
    .query("savePlaces")
    .withIndex("by_item", (q) => q.eq("itemId", itemId))
    .take(2);
}
