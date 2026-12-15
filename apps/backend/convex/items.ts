import {
  visibleSave,
  visibleCitySave,
  visibleItemPlaces,
  userRemovals,
  type Removal,
} from "./model/placeRemovals";
import { getAuthSessionId } from "@convex-dev/auth/server";
import { ConvexError, v, type Infer } from "convex/values";
import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { internalQuery, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  liveOwner,
  senderFirstName,
  authedMutation,
  authedQuery,
} from "./model/auth";
import {
  hasProEntitlement,
  hasProEntitlementAt,
  hasProEntitlementStatus,
  requireProEntitlement,
} from "./subscriptions";
import {
  claimSave,
  coversListParts,
  isFreeSave,
  reclaimFreeSave,
  recordFreeSave,
  settleFreeSave,
} from "./freeSaves";
import { logEvent } from "./model/log";
import { rateLimiter } from "./model/rateLimiter";
import { approximateDocBytes, takeWithinBytes } from "./model/readBudget";
import { userVisits, visitMatcher } from "./model/placeVisits";
import {
  cityKey,
  countCities,
  uniquePlacePins,
  pinsForCity,
} from "./model/trip";
import {
  deleteMembership,
  deleteMembershipsForItem,
  effectiveStatus,
  getMembership,
  insertMembership,
} from "./model/memberships";
import { normalizeExternalUrl } from "./model/externalUrl";
import { MAX_LIST_PARTS, withListPins } from "./model/placeList";
import { sha256Hex } from "./model/captureTokens";
import {
  articleMediaValidator,
  enrichmentValidator,
  failureReasonValidator,
  intentKindValidator,
  intentValidator,
  isStaleProcessing,
  isTerminalFailure,
  MAX_ITEM_TITLE_CHARS,
  MAX_NOTE_TEXT_CHARS,
  normalizeCities,
  normalizePlaceCuisines,
  normalizePlaceName,
  normalizePlaces,
  placeCuisinesValidator,
  placeLocationsValidator,
  placePinsValidator,
  postMediaValidator,
  PROCESSING_STALE_MS,
  recipeValidator,
} from "./model/itemFields";
import {
  imageSizeError,
  imageSizeErrorCode,
  MAX_PHOTOS_PER_ACCOUNT,
} from "./model/imagePolicy";
import { saveError } from "./model/saveErrors";
import { MAX_DEMO_RETRIES } from "./model/demoErrors";
import { aiAllowed } from "./aiConsent";
import { cityPhotoUrls, requestCityPhotos } from "./cityPhotos";
import { aiConsentRequiredError } from "./model/aiConsent";
import { nextUpKind } from "./model/nextUp";
import { openedTooRecently, reminderSubject } from "./model/saveReminders";
import { saveSourceValidator, type SaveSource } from "./model/saveSource";
import { buildSearchText, searchQueryText } from "./model/searchText";
import {
  hasSimilarSignal,
  rankSimilar,
  similarSearchTerms,
} from "./model/similarity";
import {
  completionPatch,
  failurePatch,
  type ItemPatch,
  runFields,
} from "./model/settlement";
import { safeDeleteStorage } from "./model/storage";
import {
  placeSaveOf,
  syncSavePlace,
  syncSavePlaceOf,
  type PlaceSave,
} from "./model/savePlaces";

export { intentKindValidator, intentValidator, PROCESSING_STALE_MS };

const LIST_CAP = 1000;
// ponytail: cities come from the newest 1000 ready saves only; past that, keep a
// per-user city count table updated in finalizeItem and deleteItem.
export const CITY_SCAN_ROWS = 1000;
const CITY_SCAN_BYTES = 4 * 1024 * 1024;
const CITY_PAGE_BYTES = 7 * 1024 * 1024;
export const CITY_ITEMS_MAX = 200;

export const LIST_PAGE_MAX = 100;
const LIST_PAGE_MAX_BYTES = 4 * 1024 * 1024;

export const RECENT_ITEMS_MAX = 20;

const NEXT_UP_SCAN_ROWS = 100;
const NEXT_UP_SCAN_BYTES = 2 * 1024 * 1024;
export const NEXT_UP_SKIP_MAX = 50;

const itemTypeValidator = v.union(
  v.literal("image"),
  v.literal("link"),
  v.literal("note"),
);

const itemStatusValidator = v.union(
  v.literal("processing"),
  v.literal("ready"),
  v.literal("failed"),
);

export const productValidator = v.object({
  title: v.string(),
  url: v.string(),
  price: v.optional(v.string()),
  merchant: v.optional(v.string()),
  thumbnailUrl: v.optional(v.string()),
});

const productsStatusValidator = v.union(
  v.literal("searching"),
  v.literal("ready"),
  v.literal("failed"),
  v.literal("unavailable"),
);

const itemFields = {
  _id: v.id("items"),
  _creationTime: v.number(),
  userId: v.string(),
  fixtureKey: v.optional(v.string()),
  type: itemTypeValidator,
  status: itemStatusValidator,
  title: v.optional(v.string()),
  titleSource: v.optional(v.literal("user")),
  description: v.optional(v.string()),
  url: v.optional(v.string()),
  storageId: v.optional(v.id("_storage")),
  aspectRatio: v.optional(v.number()),
  capturedAt: v.optional(v.number()),
  latitude: v.optional(v.number()),
  longitude: v.optional(v.number()),
  placePins: v.optional(placePinsValidator),
  isSticker: v.optional(v.boolean()),
  tags: v.array(v.string()),
  content: v.optional(v.string()),
  recipe: v.optional(recipeValidator),
  siteName: v.optional(v.string()),
  author: v.optional(v.string()),
  heroImageUrl: v.optional(v.string()),
  media: v.optional(v.array(postMediaValidator)),
  articleMedia: v.optional(v.array(articleMediaValidator)),
  note: v.optional(v.string()),
  intents: v.optional(v.array(intentValidator)),
  cities: v.optional(v.array(v.string())),
  products: v.optional(v.array(productValidator)),
  productsStatus: v.optional(productsStatusValidator),
  failureReason: v.optional(failureReasonValidator),
  enrichment: v.optional(enrichmentValidator),
  stepFailed: v.optional(v.boolean()),
  processingRunId: v.optional(v.string()),
  processingStartedAt: v.optional(v.number()),
  searchText: v.string(),
};

/** Every write that sets `status: "processing"` must spread this in. */
export function beginProcessingRun(): {
  status: "processing";
  processingRunId: string;
  processingStartedAt: number;
} {
  return {
    status: "processing",
    processingRunId: crypto.randomUUID(),
    processingStartedAt: Date.now(),
  };
}

const runWriteOutcomeValidator = v.union(
  v.literal("applied"),
  v.literal("stale_run"),
  v.literal("settled"),
  v.literal("missing"),
);

export const enrichedItemValidator = v.object({
  ...itemFields,
  imageUrl: v.union(v.string(), v.null()),
  placesSkipped: v.optional(v.literal(true)),
});

const enrichedItemWithSpacesValidator = v.object({
  ...itemFields,
  imageUrl: v.union(v.string(), v.null()),
  placesSkipped: v.optional(v.literal(true)),
  spaces: v.array(
    v.object({
      _id: v.id("spaces"),
      name: v.string(),
    }),
  ),
});

export const itemCardValidator = enrichedItemValidator
  .omit(
    "userId",
    "content",
    "articleMedia",
    "recipe",
    "searchText",
    "products",
    "productsStatus",
  )
  .extend({
    hasRecipe: v.optional(v.literal(true)),
  });

export type ItemCard = Infer<typeof itemCardValidator>;

function withoutServerFields(
  item: Doc<"items">,
): Omit<
  Doc<"items">,
  | "productsSearchStartedAt"
  | "places"
  | "placesHeard"
  | "placeLocations"
  | "placeCuisines"
  | "placesEdited"
> {
  const {
    placesEdited: _placesEdited,
    places: _places,
    placesHeard: _placesHeard,
    placeLocations: _placeLocations,
    placeCuisines: _placeCuisines,
    productsSearchStartedAt: _searchStartedAt,
    ...rest
  } = item;
  return rest;
}

export async function enrichItem(
  ctx: QueryCtx,
  item: Doc<"items">,
  removals?: readonly Removal[],
) {
  const imageUrl = item.storageId
    ? await ctx.storage.getUrl(item.storageId)
    : null;
  return {
    ...withoutServerFields(await visibleSave(ctx, item, removals)),
    imageUrl,
    heroImageUrl: item.type === "link" ? (imageUrl ?? undefined) : undefined,
    ...(item.status === "ready" && item.places === undefined
      ? { placesSkipped: true as const }
      : {}),
  };
}

export async function toItemCard(
  ctx: QueryCtx,
  item: Doc<"items">,
  removals?: readonly Removal[],
): Promise<ItemCard> {
  const {
    userId: _userId,
    content: _content,
    articleMedia: _articleMedia,
    recipe,
    searchText: _searchText,
    products: _products,
    productsStatus: _productsStatus,
    ...card
  } = await enrichItem(ctx, item, removals);
  return recipe ? { ...card, hasRecipe: true } : card;
}

export async function enrichItems(ctx: QueryCtx, items: Doc<"items">[]) {
  const removals = items.length ? await userRemovals(ctx, items[0].userId) : [];
  return await Promise.all(
    items.map((item) => enrichItem(ctx, item, removals)),
  );
}

export async function toItemCards(ctx: QueryCtx, items: Doc<"items">[]) {
  const removals = items.length ? await userRemovals(ctx, items[0].userId) : [];
  return await Promise.all(
    items.map((item) => toItemCard(ctx, item, removals)),
  );
}

async function readySavePlaceRows(
  ctx: QueryCtx,
  userId: string,
): Promise<Doc<"savePlaces">[]> {
  const { rows, bytes } = await takeWithinBytes(
    ctx.db
      .query("savePlaces")
      .withIndex("by_user_and_savedAt", (q) => q.eq("userId", userId))
      .order("desc"),
    {
      maxRows: CITY_SCAN_ROWS,
      maxBytes: CITY_SCAN_BYTES,
      sizeOf: (row) => approximateDocBytes(placeSaveOf(row)),
    },
  );
  if (rows.length >= CITY_SCAN_ROWS || bytes >= CITY_SCAN_BYTES) {
    logEvent("info", "ready_scan_limit_reached", {
      rows: rows.length,
      limit: rows.length >= CITY_SCAN_ROWS ? "rows" : "bytes",
    });
  }
  return rows;
}

export async function rawReadyPlaceSavesNewestFirst(
  ctx: QueryCtx,
  userId: string,
): Promise<PlaceSave[]> {
  return (await readySavePlaceRows(ctx, userId)).map(placeSaveOf);
}

export async function readyPlaceSavesNewestFirst(
  ctx: QueryCtx,
  userId: string,
  removals?: readonly Removal[],
): Promise<PlaceSave[]> {
  const [saves, decisions] = await Promise.all([
    rawReadyPlaceSavesNewestFirst(ctx, userId),
    removals ?? userRemovals(ctx, userId),
  ]);
  return saves.map((save) => visibleCitySave(save, decisions));
}

/** The user's ready saves in one city, newest first, capped at `limit`. */
export async function readyCitySaves(
  ctx: QueryCtx,
  userId: string,
  city: string,
  limit = CITY_ITEMS_MAX,
  removals?: readonly Removal[],
  maxBytes = CITY_SCAN_BYTES,
): Promise<Doc<"items">[]> {
  if (cityKey(city) === "") return [];
  const decisions = removals ?? (await userRemovals(ctx, userId));
  const saves = await readyPlaceSavesNewestFirst(ctx, userId, decisions);
  return await fullReadySaves(
    ctx,
    citySaves(saves, city, limit),
    decisions,
    maxBytes,
  );
}

export async function rawFullReadySaves(
  ctx: QueryCtx,
  saves: readonly PlaceSave[],
  maxBytes = CITY_SCAN_BYTES,
): Promise<Doc<"items">[]> {
  const { rows, bytes } = await takeWithinBytes(fullSaves(ctx, saves), {
    maxRows: saves.length,
    maxBytes,
  });
  if (bytes >= maxBytes) {
    logEvent("info", "ready_scan_limit_reached", {
      rows: rows.length,
      limit: "bytes",
    });
  }
  return rows.filter((item) => item.status === "ready");
}

export async function fullReadySaves(
  ctx: QueryCtx,
  saves: readonly PlaceSave[],
  decisions: readonly Removal[],
  maxBytes = CITY_SCAN_BYTES,
): Promise<Doc<"items">[]> {
  return (await rawFullReadySaves(ctx, saves, maxBytes)).map((item) =>
    visibleCitySave(item, decisions),
  );
}

export function citySaves<T extends { cities?: string[] }>(
  saves: readonly T[],
  city: string,
  limit = CITY_ITEMS_MAX,
): T[] {
  const wanted = cityKey(city);
  if (wanted === "") return [];
  return saves
    .filter((item) => (item.cities ?? []).some((c) => cityKey(c) === wanted))
    .slice(0, limit);
}

function coverCandidates(items: PlaceSave[], key: string): PlaceSave[] {
  return (
    items
      .filter(
        (item) =>
          (item.storageId !== undefined || item.heroImageUrl !== undefined) &&
          (item.cities ?? []).some((name) => cityKey(name) === key),
      )
      // Stable, so saves naming as many cities stay newest first.
      .sort(
        (a, b) =>
          new Set((a.cities ?? []).map(cityKey)).size -
          new Set((b.cities ?? []).map(cityKey)).size,
      )
  );
}

/**
 * One photo per city, in display order. A save naming several cities (a
 * Lisbon reel with a Sintra day trip) would otherwise give each the same
 * cover, so a city takes the newest photo from a save naming fewest cities
 * that no earlier city already shows, and repeats one only when it has no other.
 */
async function cityCovers(
  ctx: QueryCtx,
  items: PlaceSave[],
  cities: string[],
): Promise<Map<string, string>> {
  const urls = new Map<Id<"items">, string | null>();
  const photo = async (item: PlaceSave) => {
    if (!urls.has(item._id)) {
      const url = item.storageId
        ? await ctx.storage.getUrl(item.storageId)
        : (item.heroImageUrl ?? null);
      urls.set(item._id, url ?? null);
    }
    return urls.get(item._id) ?? null;
  };
  const order = new Map<string, PlaceSave[]>();
  for (const city of cities) {
    const key = cityKey(city);
    if (key !== "" && !order.has(key)) {
      order.set(key, coverCandidates(items, key));
    }
  }
  const firsts = new Set(
    [...order.values()].flatMap((candidates) => candidates.slice(0, 1)),
  );
  await Promise.all([...firsts].map((item) => photo(item)));
  const shown = new Set<string>();
  const covers = new Map<string, string>();
  for (const [key, candidates] of order) {
    let fallback: string | null = null;
    for (const item of candidates) {
      const url = await photo(item);
      if (url === null) continue;
      fallback ??= url;
      if (!shown.has(url)) {
        covers.set(key, url);
        break;
      }
    }
    if (!covers.has(key) && fallback !== null) covers.set(key, fallback);
    const cover = covers.get(key);
    if (cover !== undefined) shown.add(cover);
  }
  return covers;
}

async function* fullSaves(
  ctx: QueryCtx,
  saves: readonly PlaceSave[],
): AsyncIterable<Doc<"items">> {
  for (const save of saves) {
    const item = await ctx.db.get(save._id);
    if (item !== null) yield item;
  }
}

export const listCities = authedQuery({
  args: {},
  returns: v.array(
    v.object({
      city: v.string(),
      count: v.number(),
      placeCount: v.optional(v.number()),
      visitedCount: v.optional(v.number()),
      cover: v.union(v.string(), v.null()),
      photo: v.optional(v.string()),
    }),
  ),
  handler: async (ctx) => {
    const items = await readyPlaceSavesNewestFirst(ctx, ctx.userId);
    const visits = await userVisits(ctx, ctx.userId, items);
    const cities = countCities(items)
      .map(({ city, count }) => {
        const pins = uniquePlacePins(
          items
            .filter((item) =>
              (item.cities ?? []).some(
                (name) => cityKey(name) === cityKey(city),
              ),
            )
            .slice(0, CITY_ITEMS_MAX)
            .flatMap((item) => pinsForCity(item, city)),
        );
        const visited = visitMatcher(visits, pins);
        const visitedCount = pins.filter((pin) => visited(pin)).length;
        return {
          city,
          // Older installed clients use count as the number of saves.
          count,
          placeCount: pins.length,
          ...(visitedCount > 0 ? { visitedCount } : {}),
        };
      })
      .sort(
        (a, b) => b.placeCount - a.placeCount || (a.city < b.city ? -1 : 1),
      );
    const names = cities.map(({ city }) => city);
    const [photos, covers] = await Promise.all([
      cityPhotoUrls(ctx, names),
      cityCovers(ctx, items, names),
    ]);
    return cities.map((entry) => {
      const key = cityKey(entry.city);
      const photo = photos.get(key);
      return {
        ...entry,
        cover: covers.get(key) ?? photo ?? null,
        ...(photo === undefined ? {} : { photo }),
      };
    });
  },
});

const citySaveValidator = v.object({
  _id: v.id("items"),
  _creationTime: v.number(),
  type: v.optional(itemTypeValidator),
  status: v.literal("ready"),
  title: v.optional(v.string()),
  url: v.optional(v.string()),
  siteName: v.optional(v.string()),
  author: v.optional(v.string()),
  tags: v.array(v.string()),
  cities: v.optional(v.array(v.string())),
  intents: v.optional(v.array(intentValidator)),
  placePins: v.optional(placePinsValidator),
  imageUrl: v.union(v.string(), v.null()),
  heroImageUrl: v.optional(v.string()),
});

async function citySaveRow(
  ctx: QueryCtx,
  row: Doc<"savePlaces">,
  save: PlaceSave,
  city: string,
): Promise<Infer<typeof citySaveValidator>> {
  const imageUrl = save.storageId
    ? await ctx.storage.getUrl(save.storageId)
    : null;
  return {
    _id: save._id,
    _creationTime: save._creationTime,
    status: "ready",
    tags: save.tags,
    ...(row.type === undefined ? {} : { type: row.type }),
    ...(row.title === undefined ? {} : { title: row.title }),
    ...(row.url === undefined ? {} : { url: row.url }),
    ...(row.siteName === undefined ? {} : { siteName: row.siteName }),
    ...(row.author === undefined ? {} : { author: row.author }),
    ...(save.cities === undefined ? {} : { cities: save.cities }),
    ...(save.intents === undefined ? {} : { intents: save.intents }),
    placePins: pinsForCity(save, city),
    imageUrl,
    ...(row.type === "link" && imageUrl !== null
      ? { heroImageUrl: imageUrl }
      : {}),
  };
}

export const listCitySaves = authedQuery({
  args: { city: v.string() },
  returns: v.array(citySaveValidator),
  handler: async (ctx, args) => {
    const wanted = cityKey(args.city);
    if (wanted === "") return [];
    const [rows, removals] = await Promise.all([
      readySavePlaceRows(ctx, ctx.userId),
      userRemovals(ctx, ctx.userId),
    ]);
    const picked = rows.flatMap((row) => {
      const save = visibleCitySave(placeSaveOf(row), removals);
      return (save.cities ?? []).some((city) => cityKey(city) === wanted)
        ? [{ row, save }]
        : [];
    });
    return await Promise.all(
      picked
        .slice(0, CITY_ITEMS_MAX)
        .map(({ row, save }) => citySaveRow(ctx, row, save, args.city)),
    );
  },
});

export const listCityItems = authedQuery({
  args: { city: v.string() },
  returns: v.array(enrichedItemValidator),
  handler: async (ctx, args) => {
    const items = await readyCitySaves(
      ctx,
      ctx.userId,
      args.city,
      CITY_ITEMS_MAX,
      undefined,
      CITY_PAGE_BYTES,
    );
    return await Promise.all(
      items.map((item) =>
        enrichItem(
          ctx,
          { ...item, placePins: pinsForCity(item, args.city) },
          [],
        ),
      ),
    );
  },
});

export const listItems = authedQuery({
  args: {},
  returns: v.array(enrichedItemValidator),
  handler: async (ctx) => {
    const { userId } = ctx;
    const items = await ctx.db
      .query("items")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(LIST_CAP);
    return await enrichItems(ctx, items);
  },
});

const SAVE_PROGRESS_GOAL = 3;
const SAVE_PROGRESS_MAX_READ = 20;

export const saveProgress = authedQuery({
  args: {},
  returns: v.object({ saved: v.number(), goal: v.number() }),
  handler: async (ctx) => {
    const { userId } = ctx;
    const demo = await ctx.db
      .query("onboardingDemos")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    let saved = 0;
    let read = 0;
    for await (const item of ctx.db
      .query("items")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", userId).eq("status", "ready"),
      )) {
      if (item._id !== demo?.itemId && item.fixtureKey === undefined) saved++;
      read++;
      if (saved >= SAVE_PROGRESS_GOAL || read >= SAVE_PROGRESS_MAX_READ) break;
    }
    return {
      saved: Math.min(saved, SAVE_PROGRESS_GOAL),
      goal: SAVE_PROGRESS_GOAL,
    };
  },
});

export const listItemsPage = authedQuery({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(itemCardValidator),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const opts = args.paginationOpts;
    const result = await ctx.db
      .query("items")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .paginate({
        ...opts,
        numItems: Math.min(opts.numItems, LIST_PAGE_MAX),
        maximumBytesRead: Math.min(
          opts.maximumBytesRead ?? Infinity,
          LIST_PAGE_MAX_BYTES,
        ),
      });
    return {
      ...result,
      page: await toItemCards(ctx, result.page),
    };
  },
});

export const listRecentItems = authedQuery({
  args: { limit: v.number(), now: v.optional(v.number()) },
  returns: v.array(itemCardValidator),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const entitled =
      (await hasProEntitlementStatus(ctx, userId)) &&
      (args.now === undefined ||
        (await hasProEntitlementAt(ctx, userId, args.now)));
    if (!entitled) return [];
    const limit = Math.min(
      Math.max(1, Math.floor(args.limit)),
      RECENT_ITEMS_MAX,
    );
    const ready = await ctx.db
      .query("items")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", userId).eq("status", "ready"),
      )
      .order("desc")
      .take(limit);
    return await toItemCards(ctx, ready);
  },
});

/** `now` is passed in because a Convex query does not rerun as time passes. */
export const nextUp = authedQuery({
  args: { now: v.number(), skip: v.array(v.id("items")) },
  returns: v.union(
    v.null(),
    v.object({
      kind: v.union(
        v.literal("read"),
        v.literal("cook"),
        v.literal("watch"),
        v.literal("open"),
      ),
      subject: v.string(),
      item: itemCardValidator,
    }),
  ),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    if (
      !(await hasProEntitlementStatus(ctx, userId)) ||
      !(await hasProEntitlementAt(ctx, userId, args.now))
    )
      return null;
    const skip = new Set<string>(args.skip.slice(-NEXT_UP_SKIP_MAX));
    const { rows } = await takeWithinBytes(
      ctx.db
        .query("items")
        .withIndex("by_user_and_status", (q) =>
          q.eq("userId", userId).eq("status", "ready"),
        )
        .order("desc"),
      { maxRows: NEXT_UP_SCAN_ROWS, maxBytes: NEXT_UP_SCAN_BYTES },
    );
    const demo = await ctx.db
      .query("onboardingDemos")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    for (const item of rows) {
      if (skip.has(item._id) || item._id === demo?.itemId) continue;
      const kind = nextUpKind(item, args.now);
      if (kind === undefined) continue;
      const reminder = kind === "cook" ? "cook" : "read";
      const subject = reminderSubject(item, reminder);
      if (subject === undefined) continue;
      const read = await ctx.db
        .query("itemReads")
        .withIndex("by_user_and_item", (q) =>
          q.eq("userId", userId).eq("itemId", item._id),
        )
        .unique();
      if (openedTooRecently(reminder, read?.lastOpenedAt, args.now)) continue;
      return { kind, subject, item: await toItemCard(ctx, item) };
    }
    return null;
  },
});

export const listLocatedItems = authedQuery({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("items"),
      title: v.optional(v.string()),
      latitude: v.number(),
      longitude: v.number(),
      imageUrl: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx) => {
    const { userId } = ctx;
    const photos = await ctx.db
      .query("items")
      .withIndex("by_user_and_type", (q) =>
        q.eq("userId", userId).eq("type", "image"),
      )
      .order("desc")
      .take(MAX_PHOTOS_PER_ACCOUNT);
    const located = photos.filter(
      (item): item is Doc<"items"> & { latitude: number; longitude: number } =>
        item.latitude !== undefined && item.longitude !== undefined,
    );
    return await Promise.all(
      located.map(async (item) => ({
        _id: item._id,
        title: item.title,
        latitude: item.latitude,
        longitude: item.longitude,
        imageUrl: item.storageId
          ? await ctx.storage.getUrl(item.storageId)
          : null,
      })),
    );
  },
});

async function linkOperation(ctx: QueryCtx, item: Doc<"items">) {
  const op = await ctx.db
    .query("itemOperations")
    .withIndex("by_item", (q) => q.eq("itemId", item._id))
    .first();
  return op?.kind === "link" && op.userId === item.userId ? op : null;
}

async function clearSharePreview(ctx: MutationCtx, item: Doc<"items">) {
  if (item.type !== "link") return;
  const op = await linkOperation(ctx, item);
  if (op?.sharePreview) await ctx.db.patch(op._id, { sharePreview: undefined });
}

export const previewSharePlaces = internalMutation({
  args: {
    itemId: v.id("items"),
    runId: v.string(),
    names: v.array(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (
      !item ||
      item.status !== "processing" ||
      !ownsRun(item, args.runId) ||
      !(await aiAllowed(ctx, item.userId))
    )
      return null;
    const op = await linkOperation(ctx, item);
    const names = normalizePlaces(args.names).slice(0, 3);
    if (
      op &&
      names.length &&
      (op.sharePreview?.runId !== args.runId ||
        names.length > op.sharePreview.names.length)
    ) {
      await ctx.db.patch(op._id, {
        sharePreview: { runId: args.runId, names },
      });
    }
    return null;
  },
});

export const shareProgressValidator = v.union(
  v.null(),
  v.object({
    status: itemStatusValidator,
    previewNames: v.optional(v.array(v.string())),
    places: v.optional(v.array(v.string())),
    cities: v.optional(v.array(v.string())),
    placePins: v.optional(placePinsValidator),
    partial: v.optional(v.literal(true)),
    placesSkipped: v.optional(v.literal(true)),
    aiOff: v.optional(v.literal(true)),
  }),
);

export async function readShareProgress(
  ctx: QueryCtx,
  userId: Id<"users">,
  id: Id<"items">,
) {
  const item = await ctx.db.get(id);
  if (!item || item.userId !== userId || item.type !== "link") return null;
  const { status } = item;
  if (status === "processing") {
    const preview = (await linkOperation(ctx, item))?.sharePreview;
    if (
      preview &&
      preview.runId === item.processingRunId &&
      (await aiAllowed(ctx, userId))
    ) {
      const visible = await visibleSave(ctx, {
        ...item,
        places: preview.names,
      });
      return { status, previewNames: visible.places };
    }
    return { status };
  }
  if (status !== "ready") return { status };
  const { places, cities, placePins } = await visibleSave(ctx, item);
  return {
    status,
    places,
    cities,
    placePins,
    ...(item.enrichment === "partial" ? { partial: true as const } : {}),
    ...(item.places === undefined ? { placesSkipped: true as const } : {}),
    ...(item.enrichment === "partial" && !(await aiAllowed(ctx, userId))
      ? { aiOff: true as const }
      : {}),
  };
}

export const shareProgress = authedQuery({
  args: { id: v.id("items") },
  returns: shareProgressValidator,
  handler: (ctx, { id }) => readShareProgress(ctx, ctx.userId, id),
});

export const itemForOperation = authedQuery({
  args: { operationId: v.string() },
  returns: v.union(v.id("items"), v.null()),
  handler: async (ctx, { operationId }) => {
    const op = await ctx.db
      .query("itemOperations")
      .withIndex("by_user_operation", (q) =>
        q.eq("userId", ctx.userId).eq("operationId", operationId),
      )
      .unique();
    if (op?.kind !== "link" || !op.itemId) return null;
    const item = await ctx.db.get(op.itemId);
    return item?.userId === ctx.userId ? item._id : null;
  },
});

export const getItem = authedQuery({
  args: { id: v.id("items") },
  returns: v.union(enrichedItemWithSpacesValidator, v.null()),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const item = await ctx.db.get(args.id);
    if (item === null || item.userId !== userId) {
      return null;
    }
    const joins = await ctx.db
      .query("spaceItems")
      .withIndex("by_item", (q) => q.eq("itemId", item._id))
      .collect();
    // The space reads and the image URL go out together.
    const [rows, enriched] = await Promise.all([
      Promise.all(
        joins
          .filter((join) => effectiveStatus(join) === "saved")
          .map((join) => ctx.db.get(join.spaceId)),
      ),
      enrichItem(ctx, item),
    ]);
    const spaces = rows
      .filter((space): space is Doc<"spaces"> => space !== null)
      .map((space) => ({ _id: space._id, name: space.name }));
    return { ...enriched, spaces };
  },
});

export const searchItems = authedQuery({
  args: { query: v.string() },
  returns: v.array(
    enrichedItemValidator.extend({
      places: v.optional(v.array(v.string())),
    }),
  ),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const query = searchQueryText(args.query);
    if (query === "") {
      return [];
    }
    const items = await ctx.db
      .query("items")
      .withSearchIndex("search_text", (q) =>
        q.search("searchText", query).eq("userId", userId),
      )
      .take(50);
    const removals = await userRemovals(ctx, userId);
    return await Promise.all(
      items.map(async (raw) => {
        const item = visibleItemPlaces(raw, removals);
        return { ...(await enrichItem(ctx, item, [])), places: item.places };
      }),
    );
  },
});

/** Run after deploying any change to buildSearchText; safe to restart from a null cursor. */
export const backfillPlaceSearch = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const batch = await ctx.db.query("items").paginate({
      cursor,
      numItems: 25,
      maximumBytesRead: 2 * 1024 * 1024,
    });
    for (const item of batch.page) {
      if (!(await liveOwner(ctx, item.userId))) continue;
      const searchText = buildSearchText(item);
      if (searchText !== item.searchText) {
        await ctx.db.patch(item._id, { searchText });
      }
    }
    if (!batch.isDone) {
      await ctx.scheduler.runAfter(0, internal.items.backfillPlaceSearch, {
        cursor: batch.continueCursor,
      });
    }
    return null;
  },
});

const SIMILAR_CANDIDATES = 300;
const SIMILAR_SEARCH_CANDIDATES = 100;
// Headroom under Convex's 16 MiB per-query read limit.
const SIMILAR_READ_BYTES = 13 * 1024 * 1024;
const SIMILAR_SEARCH_BYTES = 3 * 1024 * 1024;
const SIMILAR_RECENT_MIN_BYTES = SIMILAR_READ_BYTES - SIMILAR_SEARCH_BYTES;

export const similarItems = authedQuery({
  args: { id: v.id("items") },
  returns: v.array(itemCardValidator),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const item = await ctx.db.get(args.id);
    if (item === null || item.userId !== userId || item.status !== "ready") {
      return [];
    }
    if (!hasSimilarSignal(item)) {
      return [];
    }

    const terms = similarSearchTerms(item);
    const searched =
      terms.length === 0
        ? { rows: [], bytes: 0 }
        : await takeWithinBytes(
            ctx.db
              .query("items")
              .withSearchIndex("search_text", (q) =>
                q.search("searchText", terms.join(" ")).eq("userId", userId),
              ),
            {
              maxRows: SIMILAR_SEARCH_CANDIDATES,
              maxBytes: SIMILAR_SEARCH_BYTES,
            },
          );

    const recent = await takeWithinBytes(
      ctx.db
        .query("items")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .order("desc"),
      {
        maxRows: SIMILAR_CANDIDATES,
        maxBytes: Math.max(
          SIMILAR_READ_BYTES - searched.bytes,
          SIMILAR_RECENT_MIN_BYTES,
        ),
      },
    );

    const candidates = new Map<Id<"items">, Doc<"items">>();
    for (const candidate of [...recent.rows, ...searched.rows]) {
      candidates.set(candidate._id, candidate);
    }

    return await toItemCards(ctx, rankSimilar(item, candidates.values()));
  },
});

async function saveIntoSpace(
  ctx: MutationCtx,
  userId: string,
  itemId: Id<"items">,
  spaceId: Id<"spaces">,
): Promise<void> {
  const space = await ctx.db.get(spaceId);
  if (space === null || space.userId !== userId) {
    throw new ConvexError({
      code: "space_not_found",
      message: "Space not found",
    });
  }
  const item = await ctx.db.get(itemId);
  await insertMembership(ctx, {
    userId,
    spaceId,
    itemId,
    status: "saved",
    savedAt: item?._creationTime ?? Date.now(),
  });
}

const OPERATION_ID_MIN = 8;
const OPERATION_ID_MAX = 200;

function requireOperationId(operationId: string): void {
  if (
    typeof operationId !== "string" ||
    operationId.length < OPERATION_ID_MIN ||
    operationId.length > OPERATION_ID_MAX
  ) {
    throw new Error("Invalid operationId");
  }
}

type OperationKind = "image" | "link" | "note";

async function loadItemOperation(
  ctx: QueryCtx | MutationCtx,
  userId: string,
  operationId: string,
  kind: OperationKind = "image",
): Promise<Doc<"itemOperations"> | null> {
  const op = await ctx.db
    .query("itemOperations")
    .withIndex("by_user_operation", (q) =>
      q.eq("userId", userId).eq("operationId", operationId),
    )
    .unique();
  if (op === null) {
    return null;
  }
  if (op.kind !== kind) {
    throw new Error("Operation kind mismatch");
  }
  return op;
}

const STORAGE_IN_USE = "Storage object is already in use";

/** Convex direct uploads carry no uploader identity, so this proves "unreferenced", not "owned by the caller". */
async function isStorageUnreferenced(
  ctx: MutationCtx,
  storageId: Id<"_storage">,
  excludeOperation?: Id<"itemOperations">,
): Promise<boolean> {
  const item = await ctx.db
    .query("items")
    .withIndex("by_storage", (q) => q.eq("storageId", storageId))
    .first();
  if (item !== null) {
    return false;
  }
  const ops = await ctx.db
    .query("itemOperations")
    .withIndex("by_storage", (q) => q.eq("storageId", storageId))
    .take(2);
  return ops.every((op) => op._id === excludeOperation);
}

async function countPhotos(ctx: QueryCtx, userId: string): Promise<number> {
  const photos = await ctx.db
    .query("items")
    .withIndex("by_user_and_type", (q) =>
      q.eq("userId", userId).eq("type", "image"),
    )
    .take(MAX_PHOTOS_PER_ACCOUNT);
  return photos.length;
}

async function requirePhotoQuota(
  ctx: MutationCtx,
  userId: string,
): Promise<number> {
  const count = await countPhotos(ctx, userId);
  if (count >= MAX_PHOTOS_PER_ACCOUNT) {
    throw saveError("photo_limit");
  }
  return count;
}

export const photoUsage = authedQuery({
  args: {},
  returns: v.object({ count: v.number(), limit: v.number() }),
  handler: async (ctx) => {
    const { userId } = ctx;
    return {
      count: await countPhotos(ctx, userId),
      limit: MAX_PHOTOS_PER_ACCOUNT,
    };
  },
});

type BeginImageImportResult =
  | { kind: "upload"; uploadUrl: string }
  | { kind: "complete"; itemId: Id<"items"> };

function validateImageMetadata(args: {
  aspectRatio?: number;
  latitude?: number;
  longitude?: number;
}): void {
  if (
    args.aspectRatio !== undefined &&
    (!Number.isFinite(args.aspectRatio) || args.aspectRatio <= 0)
  ) {
    throw new Error("Invalid aspectRatio");
  }
  const hasLocation =
    args.latitude !== undefined && args.longitude !== undefined;
  if (
    (args.latitude !== undefined || args.longitude !== undefined) &&
    (!hasLocation ||
      !Number.isFinite(args.latitude) ||
      Math.abs(args.latitude!) > 90 ||
      !Number.isFinite(args.longitude) ||
      Math.abs(args.longitude!) > 180)
  ) {
    throw new Error("Invalid location");
  }
}

export const beginImageImport = authedMutation({
  args: { operationId: v.string() },
  returns: v.union(
    v.object({ kind: v.literal("upload"), uploadUrl: v.string() }),
    v.object({ kind: v.literal("complete"), itemId: v.id("items") }),
  ),
  handler: async (ctx, args): Promise<BeginImageImportResult> => {
    const { userId } = ctx;
    return await beginImageImportForUser(ctx, userId, args.operationId);
  },
});

export async function beginImageImportForUser(
  ctx: MutationCtx,
  userId: Id<"users">,
  operationId: string,
): Promise<BeginImageImportResult> {
  requireOperationId(operationId);
  const op = await loadItemOperation(ctx, userId, operationId);
  const now = Date.now();

  if (op?.status === "complete" && op.itemId !== undefined) {
    const item = await ctx.db.get(op.itemId);
    if (item !== null) {
      return { kind: "complete", itemId: op.itemId };
    }
  }

  await requireProEntitlement(ctx, userId);
  const photoCount = await requirePhotoQuota(ctx, userId);
  if (
    op?.status === "pending" &&
    op.uploadUrl &&
    op.uploadUrlIssuedAt !== undefined &&
    now - op.uploadUrlIssuedAt < 55 * 60 * 1000
  ) {
    return { kind: "upload", uploadUrl: op.uploadUrl };
  }
  await rateLimiter.limit(ctx, "imageBegin", { key: userId, throws: true });
  if (op?.status !== "pending") {
    const pending = await ctx.db
      .query("itemOperations")
      .withIndex("by_user_and_kind_and_status", (q) =>
        q.eq("userId", userId).eq("kind", "image").eq("status", "pending"),
      )
      .take(30);
    if (pending.length >= 30) throw new Error("Too many pending image imports");
    if (photoCount + pending.length >= MAX_PHOTOS_PER_ACCOUNT)
      throw saveError("photo_limit");
  }

  // Math.random is deterministic in a Convex mutation, so the platform upload URL supplies the entropy.
  const platformUrl = await ctx.storage.generateUploadUrl();
  const uploadToken = await sha256Hex(platformUrl);
  const uploadTokenHash = await sha256Hex(uploadToken);
  const siteOrigin =
    process.env.CONVEX_SITE_URL ??
    new URL(platformUrl).origin.replace(".convex.cloud", ".convex.site");
  const uploadUrl = `${siteOrigin.replace(/\/+$/, "")}/image-upload?token=${uploadToken}`;
  if (op === null) {
    // Convex has no unique indexes: OCC retries a racing begin, which then finds this row.
    await ctx.db.insert("itemOperations", {
      userId,
      operationId: operationId,
      kind: "image",
      status: "pending",
      updatedAt: now,
      uploadUrl,
      uploadUrlIssuedAt: now,
      uploadTokenHash,
    });
    return {
      kind: "upload",
      uploadUrl,
    };
  }

  if (op.status === "complete") {
    if (
      op.storageId !== undefined &&
      (await isStorageUnreferenced(ctx, op.storageId, op._id))
    ) {
      await safeDeleteStorage(ctx, op.storageId);
    }
    await ctx.db.patch(op._id, {
      status: "pending",
      itemId: undefined,
      storageId: undefined,
      updatedAt: now,
      uploadUrl,
      uploadUrlIssuedAt: now,
      uploadTokenHash,
      uploadClaimedAt: undefined,
    });
    return {
      kind: "upload",
      uploadUrl,
    };
  }

  await ctx.db.patch(op._id, {
    updatedAt: now,
    uploadUrl,
    uploadUrlIssuedAt: now,
    uploadTokenHash,
    uploadClaimedAt: undefined,
  });
  return {
    kind: "upload",
    uploadUrl,
  };
}

export const attachImageUpload = authedMutation({
  args: {
    operationId: v.string(),
    storageId: v.id("_storage"),
  },
  returns: v.object({
    storageId: v.id("_storage"),
    error: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    return await attachImageUploadForUser(ctx, userId, args);
  },
});

export const claimImageUpload = internalMutation({
  args: { tokenHash: v.string() },
  returns: v.union(
    v.object({
      kind: v.literal("accept"),
      operationId: v.id("itemOperations"),
      claimTime: v.number(),
    }),
    v.object({ kind: v.literal("stored"), storageId: v.id("_storage") }),
    v.object({ kind: v.literal("busy") }),
    v.object({ kind: v.literal("reject") }),
  ),
  handler: async (ctx, { tokenHash }) => {
    const op = await ctx.db
      .query("itemOperations")
      .withIndex("by_upload_token_hash", (q) =>
        q.eq("uploadTokenHash", tokenHash),
      )
      .unique();
    const now = Date.now();
    if (
      !op ||
      op.kind !== "image" ||
      now - (op.uploadUrlIssuedAt ?? 0) >= 60 * 60 * 1000
    )
      return { kind: "reject" as const };
    const userId = ctx.db.normalizeId("users", op.userId);
    if (!userId) return { kind: "reject" as const };
    await requireProEntitlement(ctx, userId);
    if (op.storageId)
      return { kind: "stored" as const, storageId: op.storageId };
    if (op.status !== "pending") return { kind: "reject" as const };
    if (op.uploadClaimedAt !== undefined && now - op.uploadClaimedAt < 60_000)
      return { kind: "busy" as const };
    await rateLimiter.limit(ctx, "imageUpload", {
      key: op.userId,
      throws: true,
    });
    await ctx.db.patch(op._id, { uploadClaimedAt: now, updatedAt: now });
    return { kind: "accept" as const, operationId: op._id, claimTime: now };
  },
});

export const finishImageUpload = internalMutation({
  args: {
    operationId: v.id("itemOperations"),
    claimTime: v.number(),
    storageId: v.optional(v.id("_storage")),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const op = await ctx.db.get(args.operationId);
    if (
      !op ||
      op.status !== "pending" ||
      op.uploadClaimedAt !== args.claimTime ||
      op.storageId
    ) {
      if (args.storageId && (await isStorageUnreferenced(ctx, args.storageId)))
        await safeDeleteStorage(ctx, args.storageId);
      return false;
    }
    await ctx.db.patch(op._id, {
      storageId: args.storageId,
      uploadClaimedAt: undefined,
      updatedAt: Date.now(),
    });
    return true;
  },
});

export async function attachImageUploadForUser(
  ctx: MutationCtx,
  userId: Id<"users">,
  args: { operationId: string; storageId: Id<"_storage"> },
): Promise<{ storageId: Id<"_storage">; error?: string }> {
  await requireProEntitlement(ctx, userId);
  requireOperationId(args.operationId);
  const op = await loadItemOperation(ctx, userId, args.operationId);
  const now = Date.now();

  const validatesNewUpload =
    op?.status !== "complete" &&
    (!op?.storageId || op.storageId === args.storageId);
  const metadata = validatesNewUpload
    ? await ctx.db.system.get("_storage", args.storageId)
    : null;
  if (validatesNewUpload) {
    const error = metadata ? imageSizeError(metadata.size) : undefined;
    if (error) {
      if (!(await isStorageUnreferenced(ctx, args.storageId, op?._id))) {
        throw new Error(STORAGE_IN_USE);
      }
      await safeDeleteStorage(ctx, args.storageId);
      if (op) {
        await ctx.db.patch(op._id, { storageId: undefined, updatedAt: now });
      }
      // Return, don't throw: throwing would roll back storage cleanup.
      return { storageId: args.storageId, error };
    }
  }

  if (op === null) {
    if (metadata === null) {
      throw new Error("Storage object not found");
    }
    if (!(await isStorageUnreferenced(ctx, args.storageId))) {
      throw new Error(STORAGE_IN_USE);
    }
    await ctx.db.insert("itemOperations", {
      userId,
      operationId: args.operationId,
      kind: "image",
      status: "pending",
      storageId: args.storageId,
      updatedAt: now,
    });
    return { storageId: args.storageId };
  }

  if (op.status === "complete") {
    if (
      args.storageId !== op.storageId &&
      (await isStorageUnreferenced(ctx, args.storageId))
    ) {
      await safeDeleteStorage(ctx, args.storageId);
    }
    return { storageId: op.storageId ?? args.storageId };
  }

  if (op.storageId !== undefined && op.storageId !== args.storageId) {
    if (await isStorageUnreferenced(ctx, args.storageId)) {
      await safeDeleteStorage(ctx, args.storageId);
    }
    await ctx.db.patch(op._id, { updatedAt: now });
    return { storageId: op.storageId };
  }
  if (op.storageId === undefined) {
    if (metadata === null) {
      throw new Error("Storage object not found");
    }
    if (!(await isStorageUnreferenced(ctx, args.storageId))) {
      throw new Error(STORAGE_IN_USE);
    }
  }
  await ctx.db.patch(op._id, { storageId: args.storageId, updatedAt: now });
  return { storageId: args.storageId };
}

const finalizeImageImportArgs = v.object({
  operationId: v.string(),
  analyticsSessionId: v.optional(v.string()),
  saveSource: v.optional(saveSourceValidator),
  aspectRatio: v.optional(v.number()),
  isSticker: v.optional(v.boolean()),
  capturedAt: v.optional(v.number()),
  latitude: v.optional(v.number()),
  longitude: v.optional(v.number()),
  spaceId: v.optional(v.id("spaces")),
});

type FinalizeImageImportArgs = Infer<typeof finalizeImageImportArgs> & {
  captureContext?: string;
};

export const finalizeImageImport = authedMutation({
  args: finalizeImageImportArgs.fields,
  returns: v.id("items"),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    return await finalizeImageImportForUser(ctx, userId, args);
  },
});

export async function finalizeImageImportForUser(
  ctx: MutationCtx,
  userId: Id<"users">,
  args: FinalizeImageImportArgs,
): Promise<Id<"items">> {
  requireOperationId(args.operationId);

  const op = await loadItemOperation(ctx, userId, args.operationId);

  if (op !== null && op.status === "complete" && op.itemId !== undefined) {
    return op.itemId;
  }

  await requireProEntitlement(ctx, userId);
  const photoCount = await requirePhotoQuota(ctx, userId);
  let storedBytes: number | undefined;
  if (op?.storageId) {
    const metadata = await ctx.db.system.get("_storage", op.storageId);
    if (!metadata) throw new Error("Storage object not found");
    const sizeCode = imageSizeErrorCode(metadata.size);
    if (sizeCode) throw saveError(sizeCode);
    storedBytes = metadata.size;
  }
  await rateLimiter.limit(ctx, "itemCreate", { key: userId, throws: true });

  validateImageMetadata(args);

  if (op === null) {
    throw new Error("Operation has no attached upload");
  }
  if (op.storageId === undefined) {
    throw new Error("Operation has no attached upload");
  }

  const run = beginProcessingRun();
  const itemId = await ctx.db.insert("items", {
    userId,
    type: "image",
    ...run,
    storageId: op.storageId,
    aspectRatio: args.aspectRatio,
    isSticker: args.isSticker,
    capturedAt: args.capturedAt,
    latitude: args.latitude,
    longitude: args.longitude,
    tags: [],
    searchText: "",
  });
  await syncSavePlace(ctx, itemId);
  if (args.spaceId !== undefined) {
    await saveIntoSpace(ctx, userId, itemId, args.spaceId);
  }
  await ctx.db.patch(op._id, {
    status: "complete",
    itemId,
    updatedAt: Date.now(),
  });
  await ctx.scheduler.runAfter(0, internal.ai.processItem, {
    itemId,
    runId: run.processingRunId,
    captureContext: args.captureContext,
  });
  await scheduleSaveTelemetry(ctx, itemId, {
    sessionId: args.analyticsSessionId,
    saveSource: args.saveSource,
    operationId: args.operationId,
    photoCount: photoCount + 1,
    storedBytes,
  });
  return itemId;
}

export const getImportOperation = authedQuery({
  args: { operationId: v.string() },
  returns: v.union(
    v.object({
      status: v.union(v.literal("pending"), v.literal("complete")),
      itemId: v.optional(v.id("items")),
      storageId: v.optional(v.id("_storage")),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const op = await ctx.db
      .query("itemOperations")
      .withIndex("by_user_operation", (q) =>
        q.eq("userId", userId).eq("operationId", args.operationId),
      )
      .unique();
    if (op === null) {
      return null;
    }
    return {
      status: op.status,
      itemId: op.itemId,
      storageId: op.storageId,
    };
  },
});

export const STALE_IMPORT_CUTOFF_MS = 24 * 60 * 60 * 1000;

const CLEANUP_PAGE_SIZE = 100;

export const cleanupStaleImageImports = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx): Promise<null> => {
    const cutoff = Date.now() - STALE_IMPORT_CUTOFF_MS;
    const stale = await ctx.db
      .query("itemOperations")
      .withIndex("by_kind_status_updated", (q) =>
        q.eq("kind", "image").eq("status", "pending").lt("updatedAt", cutoff),
      )
      .take(CLEANUP_PAGE_SIZE);
    for (const op of stale) {
      if (
        op.storageId !== undefined &&
        (await isStorageUnreferenced(ctx, op.storageId, op._id))
      ) {
        await safeDeleteStorage(ctx, op.storageId);
      }
      await ctx.db.delete(op._id);
    }
    if (stale.length === CLEANUP_PAGE_SIZE) {
      await ctx.scheduler.runAfter(
        0,
        internal.items.cleanupStaleImageImports,
        {},
      );
    }
    return null;
  },
});

export const ORPHAN_SWEEP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function orphanSweepFrom(
  args: { cursor?: string; from?: number; full?: boolean },
  cutoff: number,
): number | undefined {
  if (args.cursor !== undefined) {
    return args.from;
  }
  if (args.full === true) {
    return undefined;
  }
  return args.from ?? cutoff - ORPHAN_SWEEP_WINDOW_MS;
}

export const cleanupOrphanStorage = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    cutoff: v.optional(v.number()),
    from: v.optional(v.number()),
    full: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const cutoff = args.cutoff ?? Date.now() - 2 * STALE_IMPORT_CUTOFF_MS;
    const from = orphanSweepFrom(args, cutoff);
    const page = await ctx.db.system
      .query("_storage")
      .withIndex("by_creation_time", (q) =>
        from === undefined
          ? q.lt("_creationTime", cutoff)
          : q.gte("_creationTime", from).lt("_creationTime", cutoff),
      )
      .paginate({ cursor: args.cursor ?? null, numItems: CLEANUP_PAGE_SIZE });
    for (const blob of page.page) {
      if (await isStorageUnreferenced(ctx, blob._id)) {
        await safeDeleteStorage(ctx, blob._id);
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.items.cleanupOrphanStorage, {
        cursor: page.continueCursor,
        cutoff,
        ...(from === undefined ? {} : { from }),
        ...(args.full === true ? { full: true } : {}),
      });
    }
    return null;
  },
});

export async function createItemWithOperation(
  ctx: MutationCtx,
  userId: Id<"users">,
  kind: Extract<OperationKind, "link" | "note">,
  payload: { url: string } | { note: string },
  options: {
    operationId?: string;
    shareCredential?: Id<"captureTokens">;
    spaceId?: Id<"spaces">;
    analyticsSessionId?: string;
    saveSource?: SaveSource;
    captureContext?: string;
  },
): Promise<Id<"items">> {
  const now = Date.now();

  validateLinkOrNotePayload(kind, payload);

  if (options.operationId !== undefined) {
    requireOperationId(options.operationId);
    const op = await loadItemOperation(ctx, userId, options.operationId, kind);
    if (op !== null) {
      if (op.status === "complete" && op.itemId !== undefined) {
        const item = await ctx.db.get(op.itemId);
        if (item !== null) {
          return op.itemId;
        }
      }
      await ctx.db.patch(op._id, { status: "pending", itemId: undefined });
    }

    await rateLimiter.limit(ctx, "itemCreate", { key: userId, throws: true });
    const itemId = await createLinkOrNote(ctx, userId, kind, payload, options);
    if (op === null) {
      await ctx.db.insert("itemOperations", {
        userId,
        operationId: options.operationId,
        kind,
        status: "complete",
        itemId,
        shareCredential: options.shareCredential,
        updatedAt: now,
      });
    } else {
      await ctx.db.patch(op._id, {
        status: "complete",
        itemId,
        shareCredential: options.shareCredential,
        updatedAt: now,
      });
    }
    return itemId;
  }

  await rateLimiter.limit(ctx, "itemCreate", { key: userId, throws: true });
  return await createLinkOrNote(ctx, userId, kind, payload, options);
}

function validateLinkOrNotePayload(
  kind: Extract<OperationKind, "link" | "note">,
  payload: { url: string } | { note: string },
): void {
  if (kind === "link") {
    if (
      !("url" in payload) ||
      typeof payload.url !== "string" ||
      payload.url === ""
    ) {
      throw new Error("Invalid URL");
    }
    return;
  }
  if (!("note" in payload) || payload.note.trim() === "") {
    throw new Error("Note text is empty");
  }
  if (payload.note.length > MAX_NOTE_TEXT_CHARS) {
    throw new Error("Note text is too long");
  }
}

async function createLinkOrNote(
  ctx: MutationCtx,
  userId: Id<"users">,
  kind: Extract<OperationKind, "link" | "note">,
  payload: { url: string } | { note: string },
  options: {
    spaceId?: Id<"spaces">;
    analyticsSessionId?: string;
    saveSource?: SaveSource;
    operationId?: string;
    captureContext?: string;
  },
): Promise<Id<"items">> {
  const free = await claimSave(ctx, userId);
  const run = beginProcessingRun();
  const itemId = await ctx.db.insert("items", {
    userId,
    type: kind,
    ...run,
    ...(kind === "link" && "url" in payload ? { url: payload.url } : {}),
    ...(kind === "note" && "note" in payload ? { note: payload.note } : {}),
    tags: [],
    searchText:
      kind === "note" && "note" in payload
        ? buildSearchText({ tags: [], note: payload.note })
        : "",
  });
  await syncSavePlace(ctx, itemId);
  if (free) await recordFreeSave(ctx, userId, itemId);
  if (options.spaceId !== undefined) {
    await saveIntoSpace(ctx, userId, itemId, options.spaceId);
  }
  await ctx.scheduler.runAfter(0, internal.ai.processItem, {
    itemId,
    runId: run.processingRunId,
    captureContext: options.captureContext,
    ...(kind === "link" &&
    options.saveSource === "share_extension" &&
    options.operationId
      ? { previewShare: true }
      : {}),
  });
  await scheduleSaveTelemetry(ctx, itemId, {
    sessionId: options.analyticsSessionId,
    saveSource: options.saveSource,
    operationId: options.operationId,
  });
  return itemId;
}

export async function createReadyPlaceSave(
  ctx: MutationCtx,
  userId: Id<"users">,
  place: { name: string; city: string },
  note: string,
  locateAfterMs: number,
): Promise<Id<"items">> {
  const free = await claimSave(ctx, userId);
  const cities = normalizeCities([place.city]);
  const name = normalizePlaceName(place.name, cities);
  const itemId = await ctx.db.insert("items", {
    userId,
    type: "note",
    status: "ready",
    title: name,
    note,
    tags: [],
    intents: [],
    cities,
    places: [name],
    placesEdited: true,
    titleSource: "user",
    searchText: buildSearchText({ title: name, tags: [], note, cities }),
  });
  await syncSavePlace(ctx, itemId);
  if (free) {
    await recordFreeSave(ctx, userId, itemId);
    await settleFreeSave(ctx, itemId);
  }
  await scheduleSaveTelemetry(ctx, itemId);
  await ctx.scheduler.runAfter(locateAfterMs, internal.placePins.locateItem, {
    itemId,
  });
  if (await aiAllowed(ctx, userId)) await requestCityPhotos(ctx, cities);
  return itemId;
}

async function scheduleSaveTelemetry(
  ctx: MutationCtx,
  itemId: Id<"items">,
  telemetry?: {
    sessionId?: string;
    saveSource?: SaveSource;
    operationId?: string;
    photoCount?: number;
    storedBytes?: number;
  },
): Promise<void> {
  const item = await ctx.db.get(itemId);
  if (!item) return;
  await ctx.scheduler.runAfter(0, internal.analytics.captureSave, {
    itemId,
    userId: item.userId,
    itemType: item.type,
    savedAt: item._creationTime,
    ...telemetry,
    sessionId: telemetry?.sessionId?.slice(0, 128),
  });
}

async function scheduleProcessedTelemetry(
  ctx: MutationCtx,
  item: Pick<
    Doc<"items">,
    "_id" | "_creationTime" | "userId" | "type" | "processingStartedAt"
  >,
  outcome:
    | { status: "ready"; enrichment?: Infer<typeof enrichmentValidator> }
    | {
        status: "failed";
        failureReason: Infer<typeof failureReasonValidator>;
      },
): Promise<void> {
  const now = Date.now();
  await ctx.scheduler.runAfter(0, internal.analytics.captureItemProcessed, {
    itemId: item._id,
    userId: item.userId,
    itemType: item.type,
    outcome: outcome.status,
    ...(outcome.status === "failed"
      ? { failureReason: outcome.failureReason }
      : { enrichment: outcome.enrichment }),
    processingMs: Math.max(
      0,
      now - (item.processingStartedAt ?? item._creationTime),
    ),
    finishedAt: now,
  });
}

export function isShareTarget(url: string) {
  const { hostname } = new URL(url);
  return ["instagram.com", "tiktok.com"].some(
    (host) => hostname === host || hostname.endsWith("." + host),
  );
}

async function sessionShareCredential(
  ctx: QueryCtx,
  userId: Id<"users">,
  url: string,
) {
  if (!isShareTarget(url)) return undefined;
  const sessionId = await getAuthSessionId(ctx);
  if (!sessionId) return undefined;
  const tokens = await ctx.db
    .query("captureTokens")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .order("desc")
    .take(50);
  return tokens.find((token) => token.shareSessionId === sessionId)?._id;
}

export const createLinkItem = authedMutation({
  args: {
    url: v.string(),
    spaceId: v.optional(v.id("spaces")),
    operationId: v.optional(v.string()),
    analyticsSessionId: v.optional(v.string()),
    saveSource: v.optional(saveSourceValidator),
  },
  returns: v.id("items"),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const url = normalizeExternalUrl(args.url);
    const shareCredential =
      args.saveSource === "share_extension" &&
      args.operationId?.startsWith("share:") &&
      !args.spaceId
        ? await sessionShareCredential(ctx, userId, url)
        : undefined;
    return await createItemWithOperation(
      ctx,
      userId,
      "link",
      { url },
      {
        operationId: args.operationId,
        shareCredential,
        spaceId: args.spaceId,
        analyticsSessionId: args.analyticsSessionId,
        saveSource: args.saveSource,
      },
    );
  },
});

export const createNoteItem = authedMutation({
  args: {
    text: v.string(),
    spaceId: v.optional(v.id("spaces")),
    operationId: v.optional(v.string()),
    analyticsSessionId: v.optional(v.string()),
    saveSource: v.optional(saveSourceValidator),
  },
  returns: v.id("items"),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    return await createItemWithOperation(
      ctx,
      userId,
      "note",
      { note: args.text },
      {
        operationId: args.operationId,
        spaceId: args.spaceId,
        analyticsSessionId: args.analyticsSessionId,
        saveSource: args.saveSource ?? "note",
      },
    );
  },
});

const MAX_IMPORT_BATCH = 50;

export const IMPORT_STAGGER_MS = 1000;

const MAX_IMPORT_STAGGER_OFFSET = 1000;

const importLinksResultValidator = v.object({
  created: v.number(),
  skipped: v.number(),
  invalid: v.number(),
  notProcessed: v.number(),
  rateLimited: v.boolean(),
});

async function hasSavedLink(
  ctx: QueryCtx,
  userId: string,
  url: string,
): Promise<boolean> {
  const match = await ctx.db
    .query("items")
    .withIndex("by_user_and_url", (q) => q.eq("userId", userId).eq("url", url))
    .first();
  return match !== null;
}

export const importLinks = authedMutation({
  args: {
    urls: v.array(v.string()),
    staggerOffset: v.optional(v.number()),
  },
  returns: importLinksResultValidator,
  handler: async (ctx, args) => {
    const { userId } = ctx;
    await requireProEntitlement(ctx, userId);
    if (args.urls.length > MAX_IMPORT_BATCH) {
      throw new ConvexError(
        `Import accepts at most ${MAX_IMPORT_BATCH} URLs per call`,
      );
    }

    let skipped = 0;
    let invalid = 0;
    const fresh: string[] = [];
    for (const raw of args.urls) {
      const trimmed = raw.trim();
      if (trimmed === "") continue;
      let url: string;
      try {
        url = normalizeExternalUrl(trimmed);
      } catch {
        invalid++;
        continue;
      }
      if (fresh.includes(url) || (await hasSavedLink(ctx, userId, url))) {
        skipped++;
        continue;
      }
      fresh.push(url);
    }
    if (fresh.length === 0) {
      return {
        created: 0,
        skipped,
        invalid,
        notProcessed: 0,
        rateLimited: false,
      };
    }

    const { ok } = await rateLimiter.limit(ctx, "bulkImport", {
      key: userId,
      count: fresh.length,
    });
    if (!ok) {
      return {
        created: 0,
        skipped,
        invalid,
        notProcessed: fresh.length,
        rateLimited: true,
      };
    }

    const offset = Number.isFinite(args.staggerOffset)
      ? Math.min(
          Math.max(Math.floor(args.staggerOffset ?? 0), 0),
          MAX_IMPORT_STAGGER_OFFSET,
        )
      : 0;
    for (const [index, url] of fresh.entries()) {
      const run = beginProcessingRun();
      const itemId = await ctx.db.insert("items", {
        userId,
        type: "link",
        ...run,
        url,
        tags: [],
        searchText: "",
      });
      await syncSavePlace(ctx, itemId);
      await ctx.scheduler.runAfter(
        (offset + index) * IMPORT_STAGGER_MS,
        internal.ai.processItem,
        { itemId, runId: run.processingRunId },
      );
      await scheduleSaveTelemetry(ctx, itemId);
    }
    return {
      created: fresh.length,
      skipped,
      invalid,
      notProcessed: 0,
      rateLimited: false,
    };
  },
});

export const NOTE_REFRESH_DELAY_MS = 20_000;

async function noteRunDelay(
  ctx: MutationCtx,
  item: Doc<"items">,
): Promise<number> {
  if (item.status !== "processing") {
    return NOTE_REFRESH_DELAY_MS;
  }
  const { ok, retryAfter } = await rateLimiter.limit(ctx, "noteRefresh", {
    key: item.userId,
  });
  return ok
    ? NOTE_REFRESH_DELAY_MS
    : Math.max(NOTE_REFRESH_DELAY_MS, retryAfter ?? 0);
}

export const updateNoteItem = authedMutation({
  args: {
    id: v.id("items"),
    title: v.optional(v.string()),
    text: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    await requireProEntitlement(ctx, userId);
    const item = await ctx.db.get(args.id);
    if (item === null || item.userId !== userId || item.type !== "note") {
      throw new Error("Item not found");
    }
    const text = args.text ?? item.note ?? "";
    if (text.trim() === "") {
      throw new Error("Note text is empty");
    }
    if (text.length > MAX_NOTE_TEXT_CHARS) {
      throw new Error("Note text is too long");
    }
    const currentTypedTitle =
      item.titleSource === "user" ? item.title : undefined;
    const typedTitle = args.title?.trim() ?? currentTypedTitle ?? "";
    if (typedTitle.length > MAX_ITEM_TITLE_CHARS) {
      throw new Error("Title is too long");
    }
    const textChanged = text !== item.note;
    const titleChanged = (typedTitle || undefined) !== currentTypedTitle;
    if (!textChanged && !titleChanged) {
      return null;
    }
    const title =
      typedTitle !== ""
        ? typedTitle
        : item.titleSource === "user"
          ? undefined
          : item.title;
    const runDelay =
      (textChanged || (titleChanged && typedTitle === "")) &&
      item.status !== "failed"
        ? await noteRunDelay(ctx, item)
        : undefined;
    const refreshRunId =
      runDelay !== undefined ? crypto.randomUUID() : undefined;
    await ctx.db.patch(item._id, {
      note: text,
      title,
      titleSource: typedTitle !== "" ? "user" : undefined,
      searchText: buildSearchText({
        title,
        cities: item.cities,
        places: item.places,
        description: item.description,
        placePins: item.placePins,
        tags: item.tags,
        note: text,
        content: item.content,
      }),
      ...(refreshRunId !== undefined ? { processingRunId: refreshRunId } : {}),
      ...(refreshRunId !== undefined && item.status === "processing"
        ? { processingStartedAt: Date.now() }
        : {}),
    });
    await syncSavePlace(ctx, item._id);
    if (refreshRunId !== undefined) {
      await ctx.scheduler.runAfter(
        runDelay ?? NOTE_REFRESH_DELAY_MS,
        internal.ai.processItem,
        {
          itemId: item._id,
          runId: refreshRunId,
          refresh: item.status === "ready",
        },
      );
    }
    return null;
  },
});

export const findLinks = authedMutation({
  args: { id: v.id("items") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    await requireProEntitlement(ctx, userId);
    const item = await ctx.db.get(args.id);
    if (item === null || item.userId !== userId) {
      throw new Error("Item not found");
    }
    if (
      item.status !== "ready" ||
      item.productsStatus === "searching" ||
      item.productsStatus === "unavailable"
    ) {
      return null;
    }
    if (item.type === "image") {
      const metadata = item.storageId
        ? await ctx.db.system.get("_storage", item.storageId)
        : null;
      if (!metadata || imageSizeError(metadata.size)) {
        await ctx.db.patch(item._id, { productsStatus: "unavailable" });
        return null;
      }
    }
    if (!(await aiAllowed(ctx, userId))) {
      throw aiConsentRequiredError();
    }
    await rateLimiter.limit(ctx, "findLinks", { key: userId, throws: true });
    const startedAt = Date.now();
    await ctx.db.patch(item._id, {
      productsStatus: "searching",
      productsSearchStartedAt: startedAt,
    });
    await ctx.scheduler.runAfter(0, internal.ai.findProductLinks, {
      itemId: item._id,
    });
    await ctx.scheduler.runAfter(
      PROCESSING_STALE_MS,
      internal.items.expireProductSearch,
      { itemId: item._id, startedAt },
    );
    return null;
  },
});

async function freeDemoRetry(
  ctx: MutationCtx,
  userId: Id<"users">,
  itemId: Id<"items">,
): Promise<Doc<"onboardingDemos"> | null> {
  const demo = await ctx.db
    .query("onboardingDemos")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  if (demo === null || demo.itemId !== itemId) return null;
  if ((demo.retryCount ?? 0) >= MAX_DEMO_RETRIES) return null;
  if (await hasProEntitlement(ctx, userId)) return null;
  return demo;
}

const retryOutcomeValidator = v.union(
  v.literal("scheduled"),
  v.literal("processing"),
  v.literal("notRetryable"),
  v.literal("aiOff"),
);

async function retrySave(
  ctx: MutationCtx,
  userId: Id<"users">,
  id: Id<"items">,
): Promise<Infer<typeof retryOutcomeValidator>> {
  const item = await ctx.db.get(id);
  if (item === null || item.userId !== userId) {
    throw new Error("Item not found");
  }
  if (
    item.status === "ready" &&
    item.enrichment === "partial" &&
    !(await aiAllowed(ctx, userId))
  ) {
    return "aiOff";
  }
  const freeDemo = await freeDemoRetry(ctx, userId, id);
  const freeSave = freeDemo === null && (await isFreeSave(ctx, id));
  if (freeDemo === null && !freeSave) {
    await requireProEntitlement(ctx, userId);
  }
  const stale = isStaleProcessing(item, Date.now());
  const retryable =
    (item.status === "failed" && !isTerminalFailure(item.failureReason)) ||
    (item.status === "ready" && item.enrichment === "partial") ||
    stale;
  if (!retryable) {
    return item.status === "processing" ? "processing" : "notRetryable";
  }
  if (freeSave) await reclaimFreeSave(ctx, userId, id);
  if (freeDemo !== null) {
    await rateLimiter.limit(ctx, "demoRetry", { key: userId, throws: true });
    await ctx.db.patch(freeDemo._id, {
      retryCount: (freeDemo.retryCount ?? 0) + 1,
    });
  } else {
    await rateLimiter.limit(ctx, "reprocessItem", {
      key: userId,
      throws: true,
    });
  }
  const run = beginProcessingRun();
  await ctx.db.patch(id, {
    ...run,
    failureReason: undefined,
  });
  await syncSavePlace(ctx, id);
  await ctx.scheduler.runAfter(0, internal.ai.processItem, {
    itemId: id,
    runId: run.processingRunId,
  });
  return "scheduled";
}

export const reprocessItem = authedMutation({
  args: { id: v.id("items") },
  // True when a new run was scheduled; false when the server does not consider the item retryable.
  returns: v.boolean(),
  handler: async (ctx, args) =>
    (await retrySave(ctx, ctx.userId, args.id)) === "scheduled",
});

export const retryItem = authedMutation({
  args: { id: v.id("items") },
  returns: retryOutcomeValidator,
  handler: async (ctx, args) => await retrySave(ctx, ctx.userId, args.id),
});

export const deleteItem = authedMutation({
  args: { id: v.id("items") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const item = await ctx.db.get(args.id);
    if (item === null || item.userId !== userId) {
      throw new Error("Item not found");
    }
    await deleteMembershipsForItem(ctx, item._id);
    const operations = await ctx.db
      .query("itemOperations")
      .withIndex("by_item", (q) => q.eq("itemId", item._id))
      .collect();
    for (const op of operations) {
      await ctx.db.delete(op._id);
    }
    const reads = await ctx.db
      .query("itemReads")
      .withIndex("by_item", (q) => q.eq("itemId", item._id))
      .collect();
    for (const read of reads) {
      await ctx.db.delete(read._id);
    }
    const shareLinks = await ctx.db
      .query("shareLinks")
      .withIndex("by_item", (q) => q.eq("itemId", item._id))
      .collect();
    for (const link of shareLinks) {
      await ctx.db.delete(link._id);
    }
    if (item.storageId) {
      await safeDeleteStorage(ctx, item.storageId);
    }
    await ctx.db.delete(item._id);
    await syncSavePlace(ctx, item._id);
    await settleFreeSave(ctx, item._id);
    return null;
  },
});

export const createShareLink = authedMutation({
  args: {
    itemId: v.id("items"),
    // Set by clients that call `settleShareLink` afterwards; without it the link is never withdrawn.
    settles: v.optional(v.boolean()),
  },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const item = await ctx.db.get(args.itemId);
    if (item === null || item.userId !== userId) {
      throw new Error("Item not found");
    }
    if (!isShareable(item)) return null;

    const existing = await ctx.db
      .query("shareLinks")
      .withIndex("by_item", (q) => q.eq("itemId", item._id))
      .first();
    if (existing !== null) {
      if (existing.confirmedAt === undefined || existing.pending === true) {
        await ctx.db.patch(existing._id, {
          confirmedAt: existing.confirmedAt ?? Date.now(),
          pending: undefined,
        });
      }
      return existing.token;
    }

    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const token = Array.from(bytes, (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    await ctx.db.insert("shareLinks", {
      token,
      userId,
      itemId: item._id,
      ...(args.settles === true ? { pending: true } : {}),
    });
    return token;
  },
});

export const settleShareLink = authedMutation({
  args: { itemId: v.id("items"), shared: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const item = await ctx.db.get(args.itemId);
    if (item === null || item.userId !== userId) {
      throw new Error("Item not found");
    }
    const links = await ctx.db
      .query("shareLinks")
      .withIndex("by_item", (q) => q.eq("itemId", item._id))
      .take(10);
    for (const link of links) {
      if (args.shared) {
        if (link.confirmedAt === undefined || link.pending === true) {
          await ctx.db.patch(link._id, {
            confirmedAt: link.confirmedAt ?? Date.now(),
            pending: undefined,
          });
        }
      } else if (link.pending === true && link.confirmedAt === undefined) {
        await ctx.db.delete(link._id);
      }
    }
    return null;
  },
});

function isShareable(item: Doc<"items">): boolean {
  return item.status === "ready" && item.type !== "image";
}

/** The save as a processing run reads it: with its places, which a rerun keeps. */
export const getItemInternal = internalQuery({
  args: { itemId: v.id("items") },
  returns: v.union(
    v.object({
      ...itemFields,
      places: v.optional(v.array(v.string())),
      placesHeard: v.optional(v.boolean()),
      placeLocations: v.optional(placeLocationsValidator),
      placeCuisines: v.optional(placeCuisinesValidator),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (item === null) return null;
    const { places, placesHeard, placeLocations, placeCuisines } = item;
    return {
      ...withoutServerFields(item),
      ...(places ? { places } : {}),
      ...(placesHeard !== undefined ? { placesHeard } : {}),
      ...(placeLocations !== undefined ? { placeLocations } : {}),
      ...(placeCuisines !== undefined ? { placeCuisines } : {}),
    };
  },
});

export const getSharePreview = internalQuery({
  args: { token: v.string() },
  returns: v.union(
    v.object({
      type: itemTypeValidator,
      title: v.string(),
      description: v.optional(v.string()),
      imageUrl: v.optional(v.string()),
      sourceUrl: v.optional(v.string()),
      noteText: v.optional(v.string()),
      senderName: v.optional(v.string()),
    }),
    v.null(),
  ),
  handler: async (ctx, { token }) => {
    const link = await ctx.db
      .query("shareLinks")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    if (link === null) return null;
    if ((await liveOwner(ctx, link.userId)) === null) return null;
    const item = await ctx.db.get(link.itemId);
    if (!item || item.userId !== link.userId || !isShareable(item)) return null;

    const imageUrl = item.storageId
      ? await ctx.storage.getUrl(item.storageId)
      : null;
    return {
      type: item.type,
      title: item.title ?? "A save from Shelvr",
      description: item.description,
      imageUrl: imageUrl ?? undefined,
      sourceUrl: item.type === "link" ? item.url : undefined,
      noteText: item.type === "note" ? item.note?.slice(0, 500) : undefined,
      senderName: await senderFirstName(ctx, link.userId),
    };
  },
});

export const listReadyItemsInternal = internalQuery({
  args: { userId: v.string(), limit: v.number() },
  returns: v.array(v.object(itemFields)),
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(1, Math.floor(args.limit)), 200);
    const rows = await ctx.db
      .query("items")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", args.userId).eq("status", "ready"),
      )
      .order("desc")
      .take(limit);
    return rows.map(withoutServerFields);
  },
});

function ownsRun(item: Doc<"items">, runId: string | undefined): boolean {
  return item.processingRunId === runId;
}

export const claimNoteRefresh = internalMutation({
  args: { itemId: v.id("items"), runId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (
      item === null ||
      item.type !== "note" ||
      item.status !== "ready" ||
      !ownsRun(item, args.runId)
    ) {
      return false;
    }
    const { ok } = await rateLimiter.limit(ctx, "noteRefresh", {
      key: item.userId,
    });
    return ok;
  },
});

export const finalizeItem = internalMutation({
  args: {
    itemId: v.id("items"),
    runId: v.optional(v.string()),
    ...runFields,
  },
  returns: runWriteOutcomeValidator,
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    const allowed = item !== null && (await aiAllowed(ctx, item.userId));
    if (item === null) {
      return "missing";
    }
    if (!ownsRun(item, args.runId)) {
      return "stale_run";
    }
    await clearSharePreview(ctx, item);
    const patch = completionPatch(item, args, allowed);
    await ctx.db.patch(args.itemId, patch);
    await syncSavePlace(ctx, args.itemId);
    await settleFreeSave(ctx, args.itemId);
    if (allowed) {
      await requestCityPhotos(ctx, patch.cities ?? item.cities ?? []);
    }
    if (
      allowed &&
      ((patch.places?.length ?? 0) > 0 ||
        patch.intents?.some((i) => i.kind === "open_maps") ||
        (item.placePins?.length ?? 0) > 0)
    ) {
      await ctx.scheduler.runAfter(0, internal.placePins.locateItem, {
        itemId: args.itemId,
      });
    }
    const { storageId, enrichment } = args.reading;
    if (
      storageId !== undefined &&
      item.storageId !== undefined &&
      item.storageId !== storageId &&
      (await isStorageUnreferenced(ctx, item.storageId))
    ) {
      await safeDeleteStorage(ctx, item.storageId);
    }
    if (item.status !== "ready") {
      await scheduleProcessedTelemetry(ctx, item, {
        status: "ready",
        enrichment,
      });
    }
    return "applied";
  },
});

const listPinsValidator = v.array(
  v.object({ name: v.string(), lat: v.number(), lng: v.number() }),
);

const placeListPartValidator = v.object({
  title: v.string(),
  cities: v.array(v.string()),
  places: v.array(v.string()),
  pins: listPinsValidator,
  content: v.string(),
});

/**
 * Pins a list save's places at the points the list gives, before the run settles it, so the Apple lookup
 * finalizeItem schedules finds them pinned and cannot move them to a same-named place elsewhere.
 */
export const pinListPlaces = internalMutation({
  args: {
    itemId: v.id("items"),
    runId: v.optional(v.string()),
    cities: v.array(v.string()),
    pins: listPinsValidator,
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (
      item === null ||
      !ownsRun(item, args.runId) ||
      item.placesEdited ||
      (await liveOwner(ctx, item.userId)) === null ||
      !(await aiAllowed(ctx, item.userId))
    ) {
      return false;
    }
    await ctx.db.patch(args.itemId, {
      placePins: withListPins(
        item.placePins ?? [],
        args.pins,
        normalizeCities(args.cities),
      ),
    });
    await syncSavePlace(ctx, args.itemId);
    return true;
  },
});

/**
 * Once the run settled a list save: names its list pins, and adds the rest of the list as one ready save per
 * part while the owner still has Pro; a part already saved stays as it is.
 */
export const addPlaceListParts = internalMutation({
  args: {
    itemId: v.id("items"),
    runId: v.optional(v.string()),
    parts: v.array(placeListPartValidator),
    placeCuisines: v.optional(placeCuisinesValidator),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    const owner = item === null ? null : await liveOwner(ctx, item.userId);
    if (
      item === null ||
      owner === null ||
      item.url === undefined ||
      item.status !== "ready" ||
      !ownsRun(item, args.runId) ||
      !(await aiAllowed(ctx, item.userId))
    ) {
      return 0;
    }
    if ((item.placePins?.length ?? 0) > 0) {
      await ctx.scheduler.runAfter(0, internal.placePins.identifyPins, {
        itemId: args.itemId,
      });
    }
    // The other parts are new saves, so they need Pro now, not just when the list was saved.
    const url = item.url;
    const saved = await ctx.db
      .query("items")
      .withIndex("by_user_and_url", (q) =>
        q.eq("userId", item.userId).eq("url", url),
      )
      .take(MAX_LIST_PARTS * 2);
    const titles = new Set(saved.map((row) => row.title));
    const fresh = args.parts.slice(0, MAX_LIST_PARTS).filter((part) => {
      if (titles.has(part.title)) return false;
      titles.add(part.title);
      return true;
    });
    if (
      !(await hasProEntitlement(ctx, owner._id)) &&
      !(await coversListParts(
        ctx,
        owner._id,
        item._id,
        fresh.some((part) => normalizeCities(part.cities).length > 0),
      ))
    ) {
      return 0;
    }
    let added = 0;
    for (const part of fresh) {
      const cities = normalizeCities(part.cities);
      const places = normalizePlaces(part.places, cities);
      const placePins = withListPins([], part.pins, cities);
      const placeCuisines = normalizePlaceCuisines(
        args.placeCuisines,
        places,
        cities,
      );
      const partId = await ctx.db.insert("items", {
        userId: item.userId,
        type: "link",
        status: "ready",
        url,
        title: part.title,
        ...(item.description !== undefined
          ? { description: item.description }
          : {}),
        tags: item.tags,
        content: part.content,
        ...(item.siteName !== undefined ? { siteName: item.siteName } : {}),
        ...(item.author !== undefined ? { author: item.author } : {}),
        intents: [],
        cities,
        places,
        ...(placeCuisines.length > 0 ? { placeCuisines } : {}),
        placePins,
        searchText: buildSearchText({
          title: part.title,
          cities,
          places,
          placePins,
          description: item.description,
          tags: item.tags,
          siteName: item.siteName,
          content: part.content,
        }),
      });
      await syncSavePlace(ctx, partId);
      if (places.length > 0) {
        // Finds a pin for any place the list gave no point for; pinned places are skipped.
        await ctx.scheduler.runAfter(0, internal.placePins.locateItem, {
          itemId: partId,
        });
      }
      if (placePins.length > 0) {
        await ctx.scheduler.runAfter(0, internal.placePins.identifyPins, {
          itemId: partId,
        });
      }
      added++;
    }
    await requestCityPhotos(
      ctx,
      fresh.flatMap((part) => normalizeCities(part.cities)),
    );
    return added;
  },
});

export const deleteStorageIfUnreferenced = internalMutation({
  args: { storageId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const referenced = await ctx.db
      .query("items")
      .withIndex("by_storage", (q) => q.eq("storageId", args.storageId))
      .first();
    if (referenced === null) {
      await safeDeleteStorage(ctx, args.storageId);
    }
    return null;
  },
});

export const expireProductSearch = internalMutation({
  args: { itemId: v.id("items"), startedAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (
      item === null ||
      item.productsStatus !== "searching" ||
      item.productsSearchStartedAt !== args.startedAt
    ) {
      return null;
    }
    logEvent("warn", "find_product_links_expired", { item_id: args.itemId });
    await ctx.db.patch(args.itemId, { productsStatus: "failed" });
    return null;
  },
});

export const setProductsInternal = internalMutation({
  args: {
    itemId: v.id("items"),
    products: v.optional(v.array(productValidator)),
    productsStatus: productsStatusValidator,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (item === null) {
      return null;
    }
    await ctx.db.patch(args.itemId, {
      ...(args.products !== undefined ? { products: args.products } : {}),
      productsStatus: args.productsStatus,
    });
    return null;
  },
});

async function writeFailure(
  ctx: MutationCtx,
  item: Doc<"items">,
  patch: ItemPatch,
  reason: Infer<typeof failureReasonValidator>,
): Promise<void> {
  await clearSharePreview(ctx, item);
  await ctx.db.patch(item._id, patch);
  await syncSavePlaceOf(ctx, { ...item, ...patch });
  await settleFreeSave(ctx, item._id);
  if (patch.status === "ready") {
    await ctx.scheduler.runAfter(0, internal.placePins.locateItem, {
      itemId: item._id,
      keepPins: true,
    });
  }
  if (item.status === "failed") return;
  await scheduleProcessedTelemetry(ctx, item, {
    status: "failed",
    failureReason: reason,
  });
}

export const failItem = internalMutation({
  args: {
    itemId: v.id("items"),
    reason: failureReasonValidator,
    runId: v.optional(v.string()),
  },
  returns: runWriteOutcomeValidator,
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (item === null) {
      return "missing";
    }
    if (!ownsRun(item, args.runId)) {
      return "stale_run";
    }
    const patch = failurePatch(item, args.reason);
    if (patch === null) {
      return "settled";
    }
    await writeFailure(ctx, item, patch, args.reason);
    return "applied";
  },
});

const STALE_PROCESSING_PAGE_SIZE = 100;

export const failStaleProcessingItems = internalMutation({
  args: {},
  returns: v.object({ failed: v.number(), scanned: v.number() }),
  handler: async (ctx): Promise<{ failed: number; scanned: number }> => {
    const now = Date.now();
    const cutoff = now - PROCESSING_STALE_MS;
    const candidates = await ctx.db
      .query("items")
      .withIndex("by_status_and_processingStartedAt", (q) =>
        q.eq("status", "processing").lt("processingStartedAt", cutoff),
      )
      .take(STALE_PROCESSING_PAGE_SIZE);
    let failed = 0;
    for (const item of candidates) {
      const patch = failurePatch(item, "error");
      if (!isStaleProcessing(item, now) || patch === null) {
        continue;
      }
      await writeFailure(ctx, item, patch, "error");
      failed++;
    }
    if (candidates.length === STALE_PROCESSING_PAGE_SIZE && failed > 0) {
      await ctx.scheduler.runAfter(
        0,
        internal.items.failStaleProcessingItems,
        {},
      );
    }
    return { failed, scanned: candidates.length };
  },
});

function autoFiles(space: Doc<"spaces">, item: Doc<"items">): boolean {
  return (
    space.autoFile === true &&
    space.autoFileSince !== undefined &&
    item._creationTime >= space.autoFileSince
  );
}

export const setSpacesForItem = internalMutation({
  args: {
    itemId: v.id("items"),
    spaceIds: v.array(v.id("spaces")),
    runId: v.optional(v.string()),
  },
  returns: v.array(v.id("spaces")),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (
      item === null ||
      (args.runId !== undefined && !ownsRun(item, args.runId))
    ) {
      return [];
    }
    if (!(await aiAllowed(ctx, item.userId))) return [];
    const autoFiled: Id<"spaces">[] = [];
    const wanted = new Set(args.spaceIds);
    const existing = await ctx.db
      .query("spaceItems")
      .withIndex("by_item", (q) => q.eq("itemId", args.itemId))
      .collect();
    const touched = new Set<Id<"spaces">>();
    for (const join of existing) {
      touched.add(join.spaceId);
      if (effectiveStatus(join) === "suggested" && !wanted.has(join.spaceId)) {
        await deleteMembership(ctx, join);
      }
    }
    for (const spaceId of wanted) {
      if (touched.has(spaceId)) {
        continue;
      }
      const space = await ctx.db.get(spaceId);
      if (
        space !== null &&
        space.userId === item.userId &&
        space.dynamic === true
      ) {
        const status = autoFiles(space, item) ? "saved" : "suggested";
        await insertMembership(ctx, {
          userId: item.userId,
          spaceId,
          itemId: args.itemId,
          status,
          savedAt: item._creationTime,
        });
        if (status === "saved") autoFiled.push(spaceId);
      }
    }
    return autoFiled;
  },
});

export const suggestItemsForSpace = internalMutation({
  args: {
    spaceId: v.id("spaces"),
    itemIds: v.array(v.id("items")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const space = await ctx.db.get(args.spaceId);
    if (space === null || !(await aiAllowed(ctx, space.userId))) {
      return null;
    }
    const unique = [...new Set(args.itemIds)];
    for (const itemId of unique) {
      if ((await getMembership(ctx, itemId, args.spaceId)) !== null) {
        continue;
      }
      const item = await ctx.db.get(itemId);
      if (item !== null && item.userId === space.userId) {
        await insertMembership(ctx, {
          userId: space.userId,
          spaceId: args.spaceId,
          itemId,
          status: "suggested",
          savedAt: item._creationTime,
        });
      }
    }
    return null;
  },
});
