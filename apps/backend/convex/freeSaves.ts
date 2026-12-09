import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  env,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { authedQuery } from "./model/auth";
import { logEvent } from "./model/log";
import { saveError } from "./model/saveErrors";
import { hasProEntitlement, hasProEntitlementAt } from "./subscriptions";

export const FREE_SAVE_LIMIT = 10;

export function freeSavesEnabled(): boolean {
  return env.FREE_SAVES_ENABLED === "true";
}

async function countFreeSaves(
  ctx: QueryCtx | MutationCtx,
  userId: string,
  status: "pending" | "placed",
): Promise<number> {
  const rows = await ctx.db
    .query("freeSaves")
    .withIndex("by_user_and_status", (q) =>
      q.eq("userId", userId).eq("status", status),
    )
    .take(FREE_SAVE_LIMIT);
  return rows.length;
}

function slotStatus(
  row: Doc<"freeSaves">,
  item: Doc<"items"> | null,
): Doc<"freeSaves">["status"] {
  if (row.status !== "pending") return row.status;
  if (item?.status === "ready" && (item.cities?.length ?? 0) > 0) {
    return "placed";
  }
  return item?.status === "processing" ? "pending" : "released";
}

async function pendingSlots(ctx: QueryCtx | MutationCtx, userId: string) {
  const rows = await ctx.db
    .query("freeSaves")
    .withIndex("by_user_and_status", (q) =>
      q.eq("userId", userId).eq("status", "pending"),
    )
    .take(FREE_SAVE_LIMIT);
  return await Promise.all(
    rows.map(async (row) => ({
      row,
      status: slotStatus(row, await ctx.db.get(row.itemId)),
    })),
  );
}

async function heldFreeSaves(
  ctx: MutationCtx,
  userId: string,
): Promise<number> {
  for (const { row, status } of await pendingSlots(ctx, userId)) {
    if (status !== row.status) await ctx.db.patch(row._id, { status });
  }
  return (
    (await countFreeSaves(ctx, userId, "pending")) +
    (await countFreeSaves(ctx, userId, "placed"))
  );
}

export async function claimSave(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<boolean> {
  if (await hasProEntitlement(ctx, userId)) return false;
  if (!freeSavesEnabled()) throw saveError("pro_required");
  if ((await heldFreeSaves(ctx, userId)) >= FREE_SAVE_LIMIT) {
    logEvent("info", "free_saves_exhausted_refusal", {});
    throw saveError("pro_required");
  }
  return true;
}

export async function recordFreeSave(
  ctx: MutationCtx,
  userId: string,
  itemId: Id<"items">,
): Promise<void> {
  await ctx.db.insert("freeSaves", { userId, itemId, status: "pending" });
}

export async function isFreeSave(
  ctx: QueryCtx | MutationCtx,
  itemId: Id<"items">,
): Promise<boolean> {
  const row = await ctx.db
    .query("freeSaves")
    .withIndex("by_item", (q) => q.eq("itemId", itemId))
    .unique();
  return row !== null;
}

export async function reclaimFreeSave(
  ctx: MutationCtx,
  userId: Id<"users">,
  itemId: Id<"items">,
): Promise<void> {
  const row = await ctx.db
    .query("freeSaves")
    .withIndex("by_item", (q) => q.eq("itemId", itemId))
    .unique();
  if (row === null || row.status !== "released") return;
  if (await claimSave(ctx, userId)) {
    await ctx.db.patch(row._id, { status: "pending" });
  }
}

export async function coversListParts(
  ctx: MutationCtx,
  userId: string,
  itemId: Id<"items">,
  partsHaveCity: boolean,
): Promise<boolean> {
  const row = await ctx.db
    .query("freeSaves")
    .withIndex("by_item", (q) => q.eq("itemId", itemId))
    .unique();
  if (row === null) return false;
  const status = slotStatus(row, await ctx.db.get(itemId));
  if (status !== "released" || !partsHaveCity) return true;
  if (!freeSavesEnabled()) return false;
  if ((await heldFreeSaves(ctx, userId)) >= FREE_SAVE_LIMIT) return false;
  await ctx.db.patch(row._id, { status: "placed" });
  return true;
}

export async function settleFreeSave(
  ctx: MutationCtx,
  itemId: Id<"items">,
): Promise<void> {
  const row = await ctx.db
    .query("freeSaves")
    .withIndex("by_item", (q) => q.eq("itemId", itemId))
    .unique();
  if (row === null || row.status !== "pending") return;
  const status = slotStatus(row, await ctx.db.get(itemId));
  if (status !== row.status) await ctx.db.patch(row._id, { status });
}

export const freePlanOpen = query({
  args: {},
  returns: v.boolean(),
  handler: async () => freeSavesEnabled(),
});

export const getFreeSaves = authedQuery({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      limit: v.number(),
      used: v.number(),
      left: v.number(),
      pending: v.number(),
      open: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    const { userId } = ctx;
    if (await hasProEntitlementAt(ctx, userId, Date.now())) return null;
    const open = freeSavesEnabled();
    const slots = await pendingSlots(ctx, userId);
    const pending = slots.filter((slot) => slot.status === "pending").length;
    const used =
      slots.filter((slot) => slot.status === "placed").length +
      pending +
      (await countFreeSaves(ctx, userId, "placed"));
    if (!open && used === 0) return null;
    return {
      limit: FREE_SAVE_LIMIT,
      used,
      left: open ? Math.max(0, FREE_SAVE_LIMIT - used) : 0,
      pending,
      open,
    };
  },
});
