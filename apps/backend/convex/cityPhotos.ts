import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { aiAllowed } from "./aiConsent";
import {
  CITY_PHOTO_RECOVER_BATCH,
  CITY_PHOTO_RETRY_MS,
  shouldLookUp,
} from "./model/cityPhoto";
import { cityKey, MAX_CITY_CHARS, tidyCity } from "./model/trip";

const CITIES_PER_REQUEST = 10;
const BACKFILL_PAGE = 100;
const BACKFILL_SPACING_MS = 1500;

async function photoRow(ctx: QueryCtx, key: string) {
  return await ctx.db
    .query("cityPhotos")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
}

type Source = Pick<Doc<"items">, "_id" | "userId" | "cities">;
const SOURCES_PER_CITY = 2;
const SOURCE_READ_RESERVE = 4 * 1024 * 1024;

async function requests(ctx: QueryCtx, key: string) {
  return await ctx.db
    .query("cityPhotoRequests")
    .withIndex("by_key", (q) => q.eq("key", key))
    .take(SOURCES_PER_CITY);
}

async function sourceCity(ctx: QueryCtx, request: Doc<"cityPhotoRequests">) {
  const item = await ctx.db.get(request.itemId);
  if (item?.status !== "ready" || item.userId !== request.userId) return;
  const city = item.cities?.find((name) => cityKey(name) === request.key);
  if (city !== undefined && (await aiAllowed(ctx, request.userId)))
    return tidyCity(city);
}

async function eligibleCity(ctx: MutationCtx, row: Doc<"cityPhotos">) {
  for (const request of await requests(ctx, row.key)) {
    const city = await sourceCity(ctx, request);
    if (city !== undefined) return city;
    await ctx.db.delete(request._id);
  }
  await ctx.db.delete(row._id);
  return null;
}

export const cityToLookUp = internalMutation({
  args: { key: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { key }) => {
    const row = await photoRow(ctx, key);
    return row?.status === "pending" ? await eligibleCity(ctx, row) : null;
  },
});

async function scheduleLookUp(ctx: MutationCtx, key: string, delay: number) {
  await ctx.scheduler.runAfter(delay, internal.cityPhotoLookup.lookUp, { key });
}

async function evictSource(
  ctx: MutationCtx,
  current: Doc<"cityPhotoRequests">[],
  userId: string,
) {
  const [first, second] = current;
  const [replace, keep] =
    first.userId !== userId && second.userId === userId
      ? [second, first]
      : current;
  const { bytesRead } = await ctx.meta.getTransactionMetrics();
  const stale =
    bytesRead.remaining >= SOURCE_READ_RESERVE &&
    (await sourceCity(ctx, keep)) === undefined;
  await ctx.db.delete(stale ? keep._id : replace._id);
}

async function scheduleLookUps(
  ctx: MutationCtx,
  saves: readonly Source[],
  allowed: Map<string, boolean>,
  spacingMs: number,
  limit = Infinity,
): Promise<number> {
  const seen = new Map<string, Set<Id<"items">>>();
  const now = Date.now();
  let scheduled = 0;
  for (const item of saves) {
    if (!item.cities?.length) continue;
    if (!allowed.has(item.userId)) {
      allowed.set(item.userId, await aiAllowed(ctx, item.userId));
    }
    if (!allowed.get(item.userId)) continue;
    for (const raw of item.cities) {
      const city = tidyCity(raw);
      const key = cityKey(city);
      if (key === "" || city.length > MAX_CITY_CHARS) continue;
      const requestKey = `${item.userId}:${key}`;
      const sources = seen.get(requestKey) ?? new Set<Id<"items">>();
      if (sources.has(item._id) || sources.size === SOURCES_PER_CITY) continue;
      sources.add(item._id);
      seen.set(requestKey, sources);
      const row = await photoRow(ctx, key);
      const due = scheduled < limit && shouldLookUp(row, now);
      if (!due && row?.status !== "pending" && row?.status !== "failed")
        continue;
      const current = row === null ? [] : await requests(ctx, key);
      if (!current.some((request) => request.itemId === item._id)) {
        if (current.length === SOURCES_PER_CITY)
          await evictSource(ctx, current, item.userId);
        await ctx.db.insert("cityPhotoRequests", {
          key,
          userId: item.userId,
          itemId: item._id,
        });
      }
      if (!due) continue;
      if (row === null) {
        await ctx.db.insert("cityPhotos", {
          key,
          city,
          status: "pending",
          checkedAt: now,
        });
      } else {
        await ctx.db.patch(row._id, { status: "pending", checkedAt: now });
      }
      await scheduleLookUp(ctx, key, scheduled * spacingMs);
      scheduled++;
    }
  }
  return scheduled;
}

export async function requestCityPhotos(
  ctx: MutationCtx,
  saves: readonly Source[],
): Promise<void> {
  await scheduleLookUps(ctx, saves, new Map(), 0, CITIES_PER_REQUEST);
}

export async function cityPhotoUrls(
  ctx: QueryCtx,
  cities: readonly string[],
): Promise<Map<string, string>> {
  const keys = [...new Set(cities.map(cityKey))].filter((key) => key !== "");
  const rows = await Promise.all(keys.map((key) => photoRow(ctx, key)));
  const urls = new Map<string, string>();
  keys.forEach((key, index) => {
    const row = rows[index];
    if (row?.status === "found" && row.url !== undefined) {
      urls.set(key, row.url);
    }
  });
  return urls;
}

export const store = internalMutation({
  args: {
    key: v.string(),
    status: v.union(
      v.literal("found"),
      v.literal("missing"),
      v.literal("failed"),
    ),
    url: v.optional(v.string()),
    file: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await photoRow(ctx, args.key);
    if (row === null || row.status === "found") return null;
    if (row.status !== "pending" && args.status !== "found") return null;
    if (args.status !== "failed") {
      for (const request of await requests(ctx, args.key))
        await ctx.db.delete(request._id);
    }
    await ctx.db.patch(row._id, {
      status: args.status,
      url: args.status === "found" ? args.url : undefined,
      file: args.status === "found" ? args.file : undefined,
      checkedAt: Date.now(),
    });
    return null;
  },
});

export const backfillPage = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("items")
      .paginate({ cursor: args.cursor, numItems: BACKFILL_PAGE });
    const allowed = new Map<string, boolean>();
    const scheduled = await scheduleLookUps(
      ctx,
      page.page.filter((item) => item.status === "ready"),
      allowed,
      BACKFILL_SPACING_MS,
    );
    if (!page.isDone) {
      await ctx.scheduler.runAfter(
        scheduled * BACKFILL_SPACING_MS,
        internal.cityPhotos.backfillPage,
        { cursor: page.continueCursor },
      );
    }
    return null;
  },
});

export const recoverStale = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const cutoff = Date.now() - CITY_PHOTO_RETRY_MS;
    const stale = async (status: "failed" | "pending") =>
      await ctx.db
        .query("cityPhotos")
        .withIndex("by_status_and_checkedAt", (q) =>
          q.eq("status", status).lt("checkedAt", cutoff),
        )
        .take(CITY_PHOTO_RECOVER_BATCH);
    const oldest = [...(await stale("failed")), ...(await stale("pending"))]
      .sort((a, b) => a.checkedAt - b.checkedAt)
      .slice(0, CITY_PHOTO_RECOVER_BATCH);
    let scheduled = 0;
    for (const row of oldest) {
      const { bytesRead } = await ctx.meta.getTransactionMetrics();
      if (bytesRead.remaining < SOURCE_READ_RESERVE) break;
      if ((await eligibleCity(ctx, row)) === null) continue;
      await ctx.db.patch(row._id, { status: "pending", checkedAt: Date.now() });
      await scheduleLookUp(ctx, row.key, scheduled * BACKFILL_SPACING_MS);
      scheduled++;
    }
    return null;
  },
});
