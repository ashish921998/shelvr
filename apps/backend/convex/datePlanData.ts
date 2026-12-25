import { userRemovals, removalValidator } from "./model/placeRemovals";
import { v } from "convex/values";
import { catalogDateStops } from "./model/dateCatalog";
import {
  catalogCityNamed,
  dateCatalogOpen,
  newToPerson,
  orNoCatalog,
  readCatalogCity,
  sameCity,
} from "./model/plannerCatalog";
import { internalMutation } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  DATE_KINDS,
  dateKindValidator,
  type DateKind,
  dateStartValidator,
} from "./model/datePlan";
import type { DateCandidate } from "./model/dateRank";
import { saveWhy } from "./model/tripSuggest";
import { unvisitedSavedPlaces } from "./tripPlanner";
import { aiAllowed } from "./aiConsent";
import { readyCitySaves } from "./items";
import { authedQuery, requireUserId } from "./model/auth";
import {
  unscopedVisitNames,
  userVisits,
  namedVisitMarkValidator,
} from "./model/placeVisits";
import { listPlanClaimValidator } from "./model/sharedLists";
import { dateSlotOf, namesOneVenue, rankEvenings } from "./model/dateRank";
import { MAX_PLAN_ITEMS, planSourceValidator } from "./model/plan";
import { rateLimiter } from "./model/rateLimiter";
import {
  dropStrays,
  MAX_CITY_CHARS,
  pinsForCity,
  tidyCity,
  uniquePlacePins,
} from "./model/trip";
import { claimListPlan } from "./sharedLists";
import { requireProEntitlement } from "./subscriptions";
import { toPlanSource } from "./tripData";
import { savedPinValidator } from "./tripPlannerData";
import { clipText } from "./model/clipText";

const TAGS_PER_SAVE = 8;

async function readSavedDate(ctx: QueryCtx, userId: Id<"users">, city: string) {
  const removed = await userRemovals(ctx, userId);
  const items = await readyCitySaves(
    ctx,
    userId,
    city,
    MAX_PLAN_ITEMS,
    removed,
  );
  const sources = items.map((item) => toPlanSource(item, city));
  const visits = await userVisits(ctx, userId, items);
  return {
    from: "saves" as const,
    city,
    sources,
    removed,
    been: unscopedVisitNames(visits),
    visitMarks: visits,
    pins: items.flatMap((item) =>
      pinsForCity(item, city).map((pin) => ({
        itemId: item._id,
        name: pin.name,
        lat: pin.lat,
        lng: pin.lng,
        ...(pin.appleId !== undefined ? { appleId: pin.appleId } : {}),
        ...(pin.category !== undefined ? { category: pin.category } : {}),
      })),
    ),
    saves: items.map((item) => ({
      itemId: item._id,
      tags: item.tags.slice(0, TAGS_PER_SAVE),
      ownTags: namesOneVenue(item),
      savedAt: item._creationTime,
    })),
    aiAllowed: await aiAllowed(ctx, userId),
  };
}

export function savedCandidates(
  claim: Awaited<ReturnType<typeof readSavedDate>>,
): DateCandidate[] {
  const candidates = unvisitedSavedPlaces(claim);
  const pinned = dropStrays(candidates.map(({ pin }) => pin));
  const sources = new Map(
    claim.sources.map((source) => [source.itemId, source]),
  );
  const saves = new Map(claim.saves.map((save) => [save.itemId, save]));
  return candidates.flatMap(({ place }, i) => {
    const pin = pinned[i];
    const source = sources.get(place.itemId);
    const save = saves.get(place.itemId);
    if (!pin || !source || !save) return [];
    const why = saveWhy(place, source);
    return [
      {
        itemId: place.itemId,
        name: place.name,
        ...(place.area ? { area: place.area } : {}),
        ...(why ? { why } : {}),
        lat: pin.lat,
        lng: pin.lng,
        ...(pin.appleId !== undefined ? { appleId: pin.appleId } : {}),
        ...(pin.category !== undefined ? { category: pin.category } : {}),
        tags: save.tags,
        ownTags: save.ownTags,
        savedAt: save.savedAt,
      },
    ];
  });
}

export const listDateStarts = authedQuery({
  args: { city: v.string() },
  returns: v.array(dateStartValidator),
  handler: async (ctx, { city }) => {
    const claim = await readSavedDate(
      ctx,
      ctx.userId,
      clipText(tidyCity(city), MAX_CITY_CHARS),
    );
    return uniquePlacePins(
      savedCandidates(claim).map(({ name, lat, lng, appleId }) => ({
        name,
        lat,
        lng,
        appleId,
      })),
    ).sort((a, b) => a.name.localeCompare(b.name));
  },
});

async function catalogKinds(
  ctx: QueryCtx,
  claim: Awaited<ReturnType<typeof readSavedDate>>,
  kinds: readonly DateKind[],
): Promise<DateKind[]> {
  if (kinds.length === 0 || !dateCatalogOpen()) return [];
  const catalog = await orNoCatalog(() => readCatalogCity(ctx, claim.city));
  if (catalog === null || !sameCity(catalog.city, claim.pins)) return [];
  const isNew = newToPerson(claim);
  return kinds.filter(
    (kind) =>
      rankEvenings(
        catalogDateStops(catalog, kind, undefined).filter(({ stop }) =>
          isNew(stop),
        ),
      ).evenings.length > 0,
  );
}

export const curatedCity = authedQuery({
  args: { name: v.string() },
  returns: v.object({
    open: v.boolean(),
    city: v.union(v.null(), v.string()),
  }),
  handler: async (ctx, args) => {
    if (!dateCatalogOpen()) return { open: false, city: null };
    const name = clipText(tidyCity(args.name), MAX_CITY_CHARS);
    const city =
      name === "" ? null : await orNoCatalog(() => catalogCityNamed(ctx, name));
    return { open: true, city: city?.name ?? null };
  },
});

export const listDateKinds = authedQuery({
  args: { city: v.string(), curated: v.optional(v.boolean()) },
  returns: v.array(dateKindValidator),
  handler: async (ctx, { city, curated }) => {
    const claim = await readSavedDate(
      ctx,
      ctx.userId,
      clipText(tidyCity(city), MAX_CITY_CHARS),
    );
    const candidates = savedCandidates(claim);
    const saved = DATE_KINDS.filter((kind) =>
      candidates.some(
        (place) =>
          dateSlotOf(kind, place.category, place.tags, place.ownTags) !== null,
      ),
    );
    if (curated !== true) return saved;
    const added = await catalogKinds(
      ctx,
      claim,
      DATE_KINDS.filter((kind) => !saved.includes(kind)),
    );
    return DATE_KINDS.filter(
      (kind) => saved.includes(kind) || added.includes(kind),
    );
  },
});

/**
 * Checks the caller may plan a date, spends one plan from the rate limit before anything is
 * looked up, and reads the city's ready saves with their pins, tags and age.
 */
export const claimDatePlanInternal = internalMutation({
  args: { city: v.string(), listId: v.optional(v.id("sharedLists")) },
  returns: v.union(
    v.object({
      from: v.literal("saves"),
      city: v.string(),
      sources: v.array(planSourceValidator),
      been: v.array(v.string()),
      visitMarks: v.array(namedVisitMarkValidator),
      removed: v.array(removalValidator),
      pins: v.array(savedPinValidator),
      saves: v.array(
        v.object({
          itemId: v.id("items"),
          tags: v.array(v.string()),
          ownTags: v.boolean(),
          savedAt: v.number(),
        }),
      ),
      aiAllowed: v.boolean(),
    }),
    v.object({
      from: v.literal("list"),
      city: v.string(),
      ...listPlanClaimValidator.fields,
    }),
  ),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const city = clipText(tidyCity(args.city), MAX_CITY_CHARS);
    if (city === "") throw new Error("City required");
    if (args.listId !== undefined) {
      return {
        from: "list" as const,
        city,
        ...(await claimListPlan(ctx, args.listId, userId, city, {
          bucket: "makePlan",
          needsPlaces: false,
        })),
      };
    }
    await requireProEntitlement(ctx, userId);
    await rateLimiter.limit(ctx, "makePlan", { key: userId, throws: true });
    return await readSavedDate(ctx, userId, city);
  },
});
