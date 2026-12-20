import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalQuery } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { liveOwner } from "./model/auth";
import { logEvent } from "./model/log";
import type { Removal } from "./model/placeRemovals";
import { savePlaceMatches } from "./model/savePlaces";
import {
  auditSources,
  type CatalogRow,
  conflictingAppleIds,
  type Occurrence,
  type Resolution,
  resolveOccurrence,
  saveCities,
  saveOccurrences,
  unpairedNamesWithPin,
} from "./model/saveVenues";
import { placeKey } from "./model/plan";

const DEFAULT_PAGE = 25;
const MAX_PAGE = 100;
const PAGE_BYTES = 4 * 1024 * 1024;
const MAX_REMOVALS = 200;
const DEFAULT_MAX_PAGES = 2000;
const READ_BUDGET = 8 * 1024 * 1024;
const MIN_CITY_SAVES = 5;

const countsValidator = v.record(v.string(), v.number());
const cursorArgs = {
  cursor: v.union(v.string(), v.null()),
  pageSize: v.optional(v.number()),
};

type Counts = Record<string, number>;

function bump(counts: Counts, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

function pageSizeOf(pageSize: number | undefined): number {
  const size = pageSize ?? DEFAULT_PAGE;
  if (!Number.isInteger(size) || size < 1 || size > MAX_PAGE)
    throw new Error("pageSize must be an integer from 1 to 100");
  return size;
}

type Budget = { bytes: number };

const encoder = new TextEncoder();

function spend(budget: Budget, docs: readonly unknown[]): void {
  for (const doc of docs)
    if (doc !== null)
      budget.bytes += encoder.encode(JSON.stringify(doc)).length;
}

async function ownerIsLive(
  ctx: QueryCtx,
  budget: Budget,
  userId: string,
): Promise<boolean> {
  const id = ctx.db.normalizeId("users", userId);
  const user = id === null ? null : await ctx.db.get(id);
  spend(budget, [user, user]);
  return (await liveOwner(ctx, userId)) !== null;
}

function paging(cursor: string | null, pageSize: number | undefined) {
  return {
    numItems: pageSizeOf(pageSize),
    cursor,
    maximumBytesRead: PAGE_BYTES,
  };
}

const appleIdValidator = v.object({
  appleId: v.string(),
  references: v.number(),
  saves: v.number(),
  matched: v.boolean(),
});

const cityValidator = v.object({
  city: v.string(),
  saves: v.number(),
  occurrences: v.number(),
  matched: v.number(),
});

type AppleIdTally = typeof appleIdValidator.type;
type CityTally = typeof cityValidator.type;

async function saveRemovals(
  ctx: QueryCtx,
  budget: Budget,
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
    spend(budget, [row]);
    if (rows.length > MAX_REMOVALS || budget.bytes > READ_BUDGET) break;
  }
  return {
    removals: rows
      .slice(0, MAX_REMOVALS)
      .map(({ _id: _id, userId: _userId, ...row }) => row),
    truncated: rows.length > MAX_REMOVALS,
  };
}

async function catalogRows(
  ctx: QueryCtx,
  budget: Budget,
  appleId: string,
): Promise<CatalogRow[]> {
  const rows = await ctx.db
    .query("places")
    .withIndex("by_apple_id", (q) => q.eq("appleId", appleId))
    .take(2);
  spend(budget, rows);
  return rows.map(({ _id, status, city, lat, lng }) => ({
    _id,
    status,
    city,
    lat,
    lng,
  }));
}

function countResolution(counts: Counts, resolution: Resolution): void {
  switch (resolution.status) {
    case "matched":
      bump(counts, "matched");
      bump(counts, `matched_${resolution.placeStatus}`);
      return;
    case "candidate":
      bump(counts, "candidates");
      return;
    case "ambiguous":
      bump(counts, "ambiguous");
      bump(counts, `ambiguous_${resolution.reason}`);
      return;
    case "missing_id":
      bump(counts, "missingProviderId");
      return;
    case "name_only":
      bump(counts, "nameOnly");
      return;
    case "excluded":
      bump(counts, "excluded");
      bump(counts, `excluded_${resolution.reason}`);
      return;
  }
}

function countSources(counts: Counts, item: Doc<"items">): void {
  const pins = item.placePins ?? [];
  const names = item.places ?? [];
  bump(counts, "placeNames", names.length);
  bump(counts, "pins", pins.length);
  bump(counts, "pinsWithAppleId", pins.filter((pin) => pin.appleId).length);
  bump(counts, "pinsWithoutAppleId", pins.filter((pin) => !pin.appleId).length);
  bump(
    counts,
    "openMapsIntents",
    (item.intents ?? []).filter((intent) => intent.kind === "open_maps").length,
  );
  if (names.length > 0 && pins.length === 0)
    bump(counts, "savesWithNamesNoPins");
  if (saveCities(item).length > 1) bump(counts, "multiCitySaves");
}

async function projectionCheck(
  ctx: QueryCtx,
  budget: Budget,
  counts: Counts,
  item: Doc<"items">,
  eligible: boolean,
): Promise<void> {
  const rows = await ctx.db
    .query("savePlaces")
    .withIndex("by_item", (q) => q.eq("itemId", item._id))
    .take(2);
  spend(budget, rows);
  if (rows.length > 1) bump(counts, "projectionDuplicate");
  const [row] = rows;
  if (row === undefined) {
    if (eligible) bump(counts, "projectionMissing");
    return;
  }
  if (!eligible) bump(counts, "projectionUnexpected");
  else if (row.userId !== item.userId) bump(counts, "projectionOwnerMismatch");
  else if (!savePlaceMatches(row, item)) bump(counts, "projectionStale");
}

type Tallies = {
  counts: Counts;
  maxNames: number;
  maxPins: number;
  appleIds: Map<string, AppleIdTally>;
  cities: Map<string, CityTally>;
  owners: Set<string>;
  eligibleOwners: Set<string>;
};

function tallyOccurrences(
  tallies: Tallies,
  item: Doc<"items">,
  occurrences: Occurrence[],
  resolutions: Resolution[],
): void {
  const { counts } = tallies;
  const savedIds = new Set<string>();
  const savedCities = new Set<string>();
  occurrences.forEach((occurrence, index) => {
    const resolution = resolutions[index];
    bump(counts, "occurrences");
    if (occurrence.hidden) bump(counts, "hiddenOccurrences");
    if (occurrence.corrected) bump(counts, "correctedOccurrences");
    if (occurrence.city === undefined) bump(counts, "occurrencesWithoutCity");
    countResolution(counts, resolution);
    if (occurrence.appleId) {
      const tally = tallies.appleIds.get(occurrence.appleId) ?? {
        appleId: occurrence.appleId,
        references: 0,
        saves: 0,
        matched: false,
      };
      tally.references++;
      if (!savedIds.has(occurrence.appleId)) tally.saves++;
      savedIds.add(occurrence.appleId);
      if (resolution.status === "matched") tally.matched = true;
      tallies.appleIds.set(occurrence.appleId, tally);
    }
    const key = occurrence.city ? placeKey(occurrence.city) : "";
    if (key === "") return;
    const city = tallies.cities.get(key) ?? {
      city: key,
      saves: 0,
      occurrences: 0,
      matched: 0,
    };
    city.occurrences++;
    if (resolution.status === "matched") city.matched++;
    if (!savedCities.has(key)) city.saves++;
    savedCities.add(key);
    tallies.cities.set(key, city);
  });
  const audit = auditSources(item, occurrences);
  bump(counts, "unrepresentedSources", audit.unclaimed);
  bump(counts, "sourcesClaimedTwice", audit.claimedTwice);
  bump(counts, "unpairedNamesWithPin", unpairedNamesWithPin(item, occurrences));
}

async function previewSave(
  ctx: QueryCtx,
  budget: Budget,
  tallies: Tallies,
  item: Doc<"items">,
  owners: Map<string, boolean>,
  catalog: Map<string, CatalogRow[]>,
): Promise<void> {
  const { counts } = tallies;
  bump(counts, "saves");
  bump(counts, `status_${item.status}`);
  if (!owners.has(item.userId)) {
    owners.set(item.userId, await ownerIsLive(ctx, budget, item.userId));
  }
  const live = owners.get(item.userId) === true;
  if (item.status === "ready" && !live)
    bump(counts, "readySavesWithoutLiveOwner");
  const eligible = item.status === "ready" && live;
  if (live) tallies.owners.add(item.userId);
  if (eligible) tallies.eligibleOwners.add(item.userId);
  await projectionCheck(ctx, budget, counts, item, eligible);
  if (!eligible) return;
  bump(counts, "eligibleSaves");
  countSources(counts, item);
  tallies.maxNames = Math.max(tallies.maxNames, (item.places ?? []).length);
  tallies.maxPins = Math.max(tallies.maxPins, (item.placePins ?? []).length);
  const { removals, truncated } = await saveRemovals(ctx, budget, item);
  if (budget.bytes > READ_BUDGET) return;
  if (truncated) bump(counts, "removalsTruncated");
  const occurrences = saveOccurrences(item, removals);
  if (occurrences.length === 0) bump(counts, "savesWithoutPlaces");
  const conflicts = conflictingAppleIds(occurrences);
  const cities = saveCities(item);
  const resolutions: Resolution[] = [];
  for (const occurrence of occurrences) {
    const { appleId } = occurrence;
    if (budget.bytes > READ_BUDGET) return;
    if (appleId !== undefined && !catalog.has(appleId))
      catalog.set(appleId, await catalogRows(ctx, budget, appleId));
    resolutions.push(
      resolveOccurrence(occurrence, {
        cities,
        conflicts,
        catalog: appleId === undefined ? [] : (catalog.get(appleId) ?? []),
      }),
    );
  }
  tallyOccurrences(tallies, item, occurrences, resolutions);
}

function overBudget() {
  return {
    counts: {},
    maxNames: 0,
    maxPins: 0,
    appleIds: [],
    cities: [],
    owners: [],
    eligibleOwners: [],
    overBudget: true,
    isDone: false,
    continueCursor: "",
  };
}

export const previewSavesPage = internalQuery({
  args: cursorArgs,
  returns: v.object({
    counts: countsValidator,
    maxNames: v.number(),
    maxPins: v.number(),
    appleIds: v.array(appleIdValidator),
    cities: v.array(cityValidator),
    owners: v.array(v.string()),
    eligibleOwners: v.array(v.string()),
    overBudget: v.optional(v.boolean()),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("items")
      .paginate(paging(args.cursor, args.pageSize));
    const tallies: Tallies = {
      counts: {},
      maxNames: 0,
      maxPins: 0,
      appleIds: new Map(),
      cities: new Map(),
      owners: new Set(),
      eligibleOwners: new Set(),
    };
    const owners = new Map<string, boolean>();
    const catalog = new Map<string, CatalogRow[]>();
    const budget: Budget = { bytes: 0 };
    spend(budget, page);
    for (const item of page) {
      await previewSave(ctx, budget, tallies, item, owners, catalog);
      if (budget.bytes > READ_BUDGET) return overBudget();
    }
    return {
      counts: tallies.counts,
      maxNames: tallies.maxNames,
      maxPins: tallies.maxPins,
      appleIds: [...tallies.appleIds.values()],
      cities: [...tallies.cities.values()],
      owners: [...tallies.owners],
      eligibleOwners: [...tallies.eligibleOwners],
      isDone,
      continueCursor,
    };
  },
});

export const previewUsersPage = internalQuery({
  args: cursorArgs,
  returns: v.object({
    counts: countsValidator,
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("users")
      .paginate(paging(args.cursor, args.pageSize));
    const counts: Counts = {};
    for (const user of page) {
      bump(counts, "users");
      if (user.deleting === true) bump(counts, "deletingUsers");
    }
    return { counts, isDone, continueCursor };
  },
});

export const previewProjectionPage = internalQuery({
  args: cursorArgs,
  returns: v.object({
    counts: countsValidator,
    isDone: v.boolean(),
    overBudget: v.optional(v.boolean()),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("savePlaces")
      .paginate(paging(args.cursor, args.pageSize));
    const counts: Counts = {};
    const budget: Budget = { bytes: 0 };
    spend(budget, page);
    for (const row of page) {
      bump(counts, "projectionRows");
      const item = await ctx.db.get(row.itemId);
      spend(budget, [item]);
      if (item === null) bump(counts, "projectionOrphans");
      else if (item.status !== "ready") bump(counts, "projectionForNonReady");
      else if (item.userId !== row.userId)
        bump(counts, "projectionOwnerMismatch");
      else {
        if (!(await ownerIsLive(ctx, budget, row.userId)))
          bump(counts, "projectionWithoutLiveOwner");
      }
      if (budget.bytes > READ_BUDGET)
        return {
          counts: {},
          overBudget: true,
          isDone: false,
          continueCursor: "",
        };
    }
    return { counts, isDone, continueCursor };
  },
});

function addCounts(total: Counts, part: Counts): void {
  for (const [key, value] of Object.entries(part)) bump(total, key, value);
}

const reportValidator = v.object({
  complete: v.boolean(),
  pages: v.number(),
  users: countsValidator,
  saves: countsValidator,
  projection: countsValidator,
  providerIds: v.object({
    distinct: v.number(),
    matched: v.number(),
    unmatched: v.number(),
    referencedMoreThanOnce: v.number(),
    duplicateReferences: v.number(),
    inSeveralSaves: v.number(),
  }),
  largestSave: v.object({ names: v.number(), pins: v.number() }),
  cities: v.array(cityValidator),
  smallCities: v.object({
    count: v.number(),
    occurrences: v.number(),
    matched: v.number(),
  }),
});

export type PreviewReport = typeof reportValidator.type;

export function foldReport(
  appleIds: Iterable<AppleIdTally>,
  cities: Iterable<CityTally>,
): Pick<PreviewReport, "providerIds" | "cities" | "smallCities"> {
  const ids = [...appleIds];
  const all = [...cities];
  const shown = all
    .filter((city) => city.saves >= MIN_CITY_SAVES)
    .sort(
      (a, b) => b.occurrences - a.occurrences || (a.city < b.city ? -1 : 1),
    );
  const small = all.filter((city) => city.saves < MIN_CITY_SAVES);
  return {
    providerIds: {
      distinct: ids.length,
      matched: ids.filter((id) => id.matched).length,
      unmatched: ids.filter((id) => !id.matched).length,
      referencedMoreThanOnce: ids.filter((id) => id.references > 1).length,
      duplicateReferences: ids.reduce(
        (sum, id) => sum + Math.max(0, id.references - 1),
        0,
      ),
      inSeveralSaves: ids.filter((id) => id.saves > 1).length,
    },
    cities: shown,
    smallCities: {
      count: small.length,
      occurrences: small.reduce((sum, city) => sum + city.occurrences, 0),
      matched: small.reduce((sum, city) => sum + city.matched, 0),
    },
  };
}

function mergeById<
  T extends { references: number; saves: number; matched: boolean },
>(into: Map<string, T>, key: string, part: T): void {
  const seen = into.get(key);
  if (seen === undefined) into.set(key, { ...part });
  else {
    seen.references += part.references;
    seen.saves += part.saves;
    seen.matched ||= part.matched;
  }
}

export const preview = internalAction({
  args: {
    pageSize: v.optional(v.number()),
    maxPages: v.optional(v.number()),
  },
  returns: reportValidator,
  handler: async (ctx, args): Promise<PreviewReport> => {
    const maxPages = args.maxPages ?? DEFAULT_MAX_PAGES;
    let pages = 0;
    let complete = true;
    const users: Counts = {};
    const owners = new Set<string>();
    const eligibleOwners = new Set<string>();
    const saves: Counts = {};
    const projection: Counts = {};
    const appleIds = new Map<string, AppleIdTally>();
    const cities = new Map<string, CityTally>();
    let names = 0;
    let pins = 0;

    const run = async <
      P extends {
        isDone: boolean;
        continueCursor: string;
        overBudget?: boolean;
      },
    >(
      read: (cursor: string | null, pageSize: number) => Promise<P>,
      fold: (page: P) => void,
    ) => {
      let cursor: string | null = null;
      let size = pageSizeOf(args.pageSize);
      for (;;) {
        if (pages >= maxPages) {
          complete = false;
          return;
        }
        const page = await read(cursor, size);
        pages++;
        if (page.overBudget === true) {
          if (size === 1) {
            complete = false;
            return;
          }
          size = Math.ceil(size / 2);
          continue;
        }
        fold(page);
        if (page.isDone) return;
        cursor = page.continueCursor;
      }
    };

    await run(
      (cursor, pageSize) =>
        ctx.runQuery(internal.saveVenuePreview.previewUsersPage, {
          cursor,
          pageSize,
        }),
      (page) => addCounts(users, page.counts),
    );
    await run(
      (cursor, pageSize) =>
        ctx.runQuery(internal.saveVenuePreview.previewSavesPage, {
          cursor,
          pageSize,
        }),
      (page) => {
        addCounts(saves, page.counts);
        names = Math.max(names, page.maxNames);
        pins = Math.max(pins, page.maxPins);
        for (const id of page.appleIds) mergeById(appleIds, id.appleId, id);
        for (const id of page.owners) owners.add(id);
        for (const id of page.eligibleOwners) eligibleOwners.add(id);
        for (const city of page.cities) {
          const seen = cities.get(city.city);
          if (seen === undefined) cities.set(city.city, { ...city });
          else {
            seen.saves += city.saves;
            seen.occurrences += city.occurrences;
            seen.matched += city.matched;
          }
        }
      },
    );
    await run(
      (cursor, pageSize) =>
        ctx.runQuery(internal.saveVenuePreview.previewProjectionPage, {
          cursor,
          pageSize,
        }),
      (page) => addCounts(projection, page.counts),
    );
    if ((saves.removalsTruncated ?? 0) > 0) complete = false;
    if (owners.size > 0) users.usersWithSaves = owners.size;
    if (eligibleOwners.size > 0)
      users.usersWithEligibleSaves = eligibleOwners.size;

    const report: PreviewReport = {
      complete,
      pages,
      users,
      saves,
      projection,
      largestSave: { names, pins },
      ...foldReport(appleIds.values(), cities.values()),
    };
    logEvent("info", "save_venue_preview", {
      complete,
      pages,
      saves: saves.saves ?? 0,
      occurrences: saves.occurrences ?? 0,
      matched: saves.matched ?? 0,
      unrepresented: saves.unrepresentedSources ?? 0,
    });
    return report;
  },
});
