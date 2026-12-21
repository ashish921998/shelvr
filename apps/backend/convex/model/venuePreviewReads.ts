import { type PropertyValidators, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { liveOwner } from "./auth";
import type { Removal } from "./placeRemovals";
import type { CatalogRow } from "./saveVenues";

const DEFAULT_PAGE = 25;
const MAX_PAGE = 100;
const PAGE_BYTES = 4 * 1024 * 1024;
const READ_BUDGET = 8 * 1024 * 1024;
const MAX_REMOVALS = 200;

export const cursorArgs = {
  cursor: v.union(v.string(), v.null()),
  pageSize: v.optional(v.number()),
};

export function pageSizeOf(pageSize: number | undefined): number {
  const size = pageSize ?? DEFAULT_PAGE;
  if (!Number.isInteger(size) || size < 1 || size > MAX_PAGE)
    throw new Error("pageSize must be an integer from 1 to 100");
  return size;
}

export function paging(cursor: string | null, pageSize: number | undefined) {
  return {
    numItems: pageSizeOf(pageSize),
    cursor,
    maximumBytesRead: PAGE_BYTES,
  };
}

export const OVER_BUDGET = { kind: "overBudget" } as const;

export function pageResult<Fields extends PropertyValidators>(fields: Fields) {
  return v.union(
    v.object({
      kind: v.literal("page"),
      ...fields,
      isDone: v.boolean(),
      continueCursor: v.string(),
    }),
    v.object({ kind: v.literal("overBudget") }),
  );
}

export async function overBudget(ctx: QueryCtx): Promise<boolean> {
  const { bytesRead } = await ctx.meta.getTransactionMetrics();
  return bytesRead.used > READ_BUDGET;
}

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

export type Scan = { pages: number; maxPages: number; complete: boolean };

export async function scan<
  P extends { isDone: boolean; continueCursor: string },
>(
  state: Scan,
  pageSize: number,
  read: (
    cursor: string | null,
    pageSize: number,
  ) => Promise<(P & { kind: "page" }) | typeof OVER_BUDGET>,
  fold: (page: P) => void,
): Promise<void> {
  let cursor: string | null = null;
  let size = pageSize;
  while (state.pages < state.maxPages) {
    const page = await read(cursor, size);
    state.pages++;
    if (page.kind === "overBudget") {
      if (size === 1) break;
      size = Math.ceil(size / 2);
      continue;
    }
    fold(page);
    if (page.isDone) return;
    cursor = page.continueCursor;
  }
  state.complete = false;
}
