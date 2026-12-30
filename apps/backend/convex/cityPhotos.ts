import { type Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { aiAllowed } from "./aiConsent";
import { sha256Hex } from "./model/captureTokens";
import {
  CITY_PHOTO_RECOVER_BATCH,
  CITY_PHOTO_RETRY_MS,
  hasBundledCityPhoto,
  shouldLookUp,
} from "./model/cityPhoto";
import { cityKey, MAX_CITY_CHARS, tidyCity } from "./model/trip";

const CITIES_PER_REQUEST = 10;
const BACKFILL_PAGE = 100;
const BACKFILL_CITIES = 500;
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
  if (hasBundledCityPhoto(request.key)) return;
  const item = await ctx.db.get(request.itemId);
  if (item?.status !== "ready" || item.userId !== request.userId) return;
  const city = item.cities?.find((name) => cityKey(name) === request.key);
  if (city !== undefined && (await aiAllowed(ctx, request.userId)))
    return tidyCity(city);
}

async function lookupSource(ctx: QueryCtx, key: string) {
  const stale: Doc<"cityPhotoRequests">["_id"][] = [];
  for (const request of await requests(ctx, key)) {
    const city = await sourceCity(ctx, request);
    if (city !== undefined) return { city, stale };
    stale.push(request._id);
  }
  return { city: null, stale };
}

export const hasPhotoSource = internalQuery({
  args: { key: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { key }) => (await lookupSource(ctx, key)).city !== null,
});

async function eligibleCity(ctx: MutationCtx, row: Doc<"cityPhotos">) {
  const { city, stale } = await lookupSource(ctx, row.key);
  for (const id of stale) await ctx.db.delete(id);
  if (city === null) await ctx.db.delete(row._id);
  return city;
}

export const cityToLookUp = internalMutation({
  args: { key: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { key }) => {
    const row = await photoRow(ctx, key);
    return row?.status === "pending" ? await eligibleCity(ctx, row) : null;
  },
});

async function enqueuePhoto(
  ctx: MutationCtx,
  photo: Doc<"cityPhotos"> | { key: string; city: string },
  delay: number,
) {
  const pending = { status: "pending", checkedAt: Date.now() } as const;
  if ("_id" in photo) await ctx.db.patch(photo._id, pending);
  else await ctx.db.insert("cityPhotos", { ...photo, ...pending });
  await ctx.scheduler.runAfter(delay, internal.cityPhotoLookup.lookUp, {
    key: photo.key,
  });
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

function* citySources(saves: readonly Source[]) {
  const seen = new Map<string, Set<Source["_id"]>>();
  for (const { _id: itemId, userId, cities } of saves) {
    for (const raw of cities ?? []) {
      const city = tidyCity(raw);
      if (!city || city.length > MAX_CITY_CHARS) continue;
      const key = cityKey(city);
      if (hasBundledCityPhoto(key)) continue;
      const requestKey = `${userId}:${key}`;
      const sources = seen.get(requestKey) ?? new Set<Source["_id"]>();
      if (sources.has(itemId) || sources.size === SOURCES_PER_CITY) continue;
      sources.add(itemId);
      seen.set(requestKey, sources);
      yield { itemId, userId, key, city };
    }
  }
}

async function scheduleLookUps(
  ctx: MutationCtx,
  saves: readonly Source[],
  allowed: Map<string, boolean>,
  spacingMs: number,
  limit = Infinity,
): Promise<number> {
  const now = Date.now();
  let scheduled = 0;
  for (const { itemId, userId, key, city } of citySources(saves)) {
    if (!allowed.has(userId)) allowed.set(userId, await aiAllowed(ctx, userId));
    if (!allowed.get(userId)) continue;

    const row = await photoRow(ctx, key);
    const due = scheduled < limit && shouldLookUp(row, now);
    if (!due && row?.status !== "pending" && row?.status !== "failed") continue;

    const current = row === null ? [] : await requests(ctx, key);
    if (!current.some((request) => request.itemId === itemId)) {
      if (current.length === SOURCES_PER_CITY)
        await evictSource(ctx, current, userId);
      await ctx.db.insert("cityPhotoRequests", { key, userId, itemId });
    }
    if (!due) continue;
    await enqueuePhoto(ctx, row ?? { key, city }, scheduled * spacingMs);
    scheduled++;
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

const backfillArgs = v.object({
  cursor: v.union(v.string(), v.null()),
  resume: v.optional(
    v.object({
      itemId: v.id("items"),
      offset: v.number(),
      citiesHash: v.string(),
    }),
  ),
});

async function backfillBatch(
  ctx: QueryCtx,
  { cursor, resume }: Infer<typeof backfillArgs>,
) {
  const result = await ctx.db.query("items").paginate({
    cursor,
    numItems: BACKFILL_PAGE,
    maximumBytesRead: 4 * 1024 * 1024,
  });
  const start = result.page.findIndex((item) => item._id === resume?.itemId);
  const page: Doc<"items">[] = [];
  let remaining = BACKFILL_CITIES;
  for (const item of result.page.slice(Math.max(0, start))) {
    if (!item.cities?.length) continue;
    const checkpoint = item._id === resume?.itemId ? resume : undefined;
    if (!checkpoint && item.cities.length <= remaining) {
      page.push(item);
      remaining -= item.cities.length;
      continue;
    }
    const citiesHash = await sha256Hex(JSON.stringify(item.cities));
    const offset =
      checkpoint?.citiesHash === citiesHash ? checkpoint.offset : 0;
    const end = offset + remaining;
    const cities = item.cities.slice(offset, end);
    page.push({ ...item, cities });
    if (end < item.cities.length) {
      const next = {
        cursor,
        resume: { itemId: item._id, offset: end, citiesHash },
      };
      return { page, next };
    }
    remaining -= cities.length;
  }
  return {
    page,
    next: result.isDone ? null : { cursor: result.continueCursor },
  };
}

export const backfillPage = internalMutation({
  args: backfillArgs.fields,
  returns: v.null(),
  handler: async (ctx, args) => {
    const page = await backfillBatch(ctx, args);
    const allowed = new Map<string, boolean>();
    const scheduled = await scheduleLookUps(
      ctx,
      page.page.filter((item) => item.status === "ready"),
      allowed,
      BACKFILL_SPACING_MS,
    );
    if (page.next !== null) {
      await ctx.scheduler.runAfter(
        scheduled * BACKFILL_SPACING_MS,
        internal.cityPhotos.backfillPage,
        page.next,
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
      await enqueuePhoto(ctx, row, scheduled * BACKFILL_SPACING_MS);
      scheduled++;
    }
    return null;
  },
});
