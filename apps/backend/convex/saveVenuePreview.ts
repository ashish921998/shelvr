import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalQuery } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { logEvent } from "./model/log";
import {
  conflictingAppleIds,
  type Resolution,
  resolveOccurrence,
  saveCities,
  saveOccurrences,
} from "./model/saveVenues";
import {
  addCounts,
  bump,
  countsValidator,
  evaluateReadiness,
  readinessValidator,
  zeroCounts,
} from "./model/venuePreviewCounters";
import {
  catalogLookup,
  cursorArgs,
  OVER_BUDGET,
  overBudget,
  ownerLiveness,
  pageResult,
  pageSizeOf,
  paging,
  projectionRows,
  saveRemovals,
} from "./model/venuePreviewReads";
import {
  appleIdValidator,
  cityValidator,
  foldCoverage,
  mergeSavesPage,
  newSavesTally,
  noteOccurrences,
  noteProjection,
  noteProjectionRow,
  noteSave,
  providerIdsValidator,
  type SavesTally,
  savesPage,
  smallCitiesValidator,
} from "./model/venuePreviewTally";

const DEFAULT_MAX_PAGES = 2000;

async function previewSave(
  ctx: QueryCtx,
  tally: SavesTally,
  item: Doc<"items">,
  live: boolean,
  catalog: ReturnType<typeof catalogLookup>,
): Promise<void> {
  noteProjection(tally.counts, item, live, await projectionRows(ctx, item._id));
  if (!noteSave(tally, item, live)) return;
  const { removals, truncated } = await saveRemovals(ctx, item);
  if (truncated) bump(tally.counts, "removalsTruncated");
  const occurrences = saveOccurrences(item, removals);
  const conflicts = conflictingAppleIds(occurrences);
  const cities = saveCities(item);
  const resolutions: Resolution[] = [];
  for (const occurrence of occurrences) {
    if (await overBudget(ctx)) return;
    resolutions.push(
      resolveOccurrence(occurrence, {
        cities,
        conflicts,
        catalog:
          occurrence.appleId === undefined
            ? []
            : await catalog(occurrence.appleId),
      }),
    );
  }
  noteOccurrences(tally, item, occurrences, resolutions);
}

export const previewSavesPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({
    counts: countsValidator("saves"),
    maxNames: v.number(),
    maxPins: v.number(),
    appleIds: v.array(appleIdValidator),
    cities: v.array(cityValidator),
    owners: v.array(v.string()),
    eligibleOwners: v.array(v.string()),
  }),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("items")
      .paginate(paging(args.cursor, args.pageSize));
    const tally = newSavesTally();
    const live = ownerLiveness(ctx);
    const catalog = catalogLookup(ctx);
    for (const item of page) {
      await previewSave(ctx, tally, item, await live(item.userId), catalog);
      if (await overBudget(ctx)) return OVER_BUDGET;
    }
    return {
      kind: "page" as const,
      ...savesPage(tally),
      isDone,
      continueCursor,
    };
  },
});

export const previewUsersPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: countsValidator("users") }),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("users")
      .paginate(paging(args.cursor, args.pageSize));
    const counts = zeroCounts("users");
    for (const user of page) {
      bump(counts, "users");
      if (user.deleting === true) bump(counts, "deletingUsers");
    }
    return { kind: "page" as const, counts, isDone, continueCursor };
  },
});

export const previewProjectionPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: countsValidator("projection") }),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("savePlaces")
      .paginate(paging(args.cursor, args.pageSize));
    const counts = zeroCounts("projection");
    const live = ownerLiveness(ctx);
    for (const row of page) {
      const item = await ctx.db.get(row.itemId);
      const owned = item?.status === "ready" && item.userId === row.userId;
      noteProjectionRow(counts, row, item, !owned || (await live(row.userId)));
      if (await overBudget(ctx)) return OVER_BUDGET;
    }
    return { kind: "page" as const, counts, isDone, continueCursor };
  },
});

type Scan = { pages: number; maxPages: number; complete: boolean };

async function scan<P extends { isDone: boolean; continueCursor: string }>(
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

const reportValidator = v.object({
  scanComplete: v.boolean(),
  pages: v.number(),
  readiness: readinessValidator,
  users: countsValidator("users"),
  saves: countsValidator("saves"),
  projection: countsValidator("projection"),
  providerIds: providerIdsValidator,
  largestSave: v.object({ names: v.number(), pins: v.number() }),
  cities: v.array(cityValidator),
  smallCities: smallCitiesValidator,
});

export type PreviewReport = typeof reportValidator.type;

export const preview = internalAction({
  args: {
    pageSize: v.optional(v.number()),
    maxPages: v.optional(v.number()),
  },
  returns: reportValidator,
  handler: async (ctx, args): Promise<PreviewReport> => {
    const pageSize = pageSizeOf(args.pageSize);
    const state: Scan = {
      pages: 0,
      maxPages: args.maxPages ?? DEFAULT_MAX_PAGES,
      complete: true,
    };
    const users = zeroCounts("users");
    const saves = newSavesTally();
    const projection = zeroCounts("projection");
    const { saveVenuePreview } = internal;
    await scan(
      state,
      pageSize,
      (cursor, size) =>
        ctx.runQuery(saveVenuePreview.previewUsersPage, {
          cursor,
          pageSize: size,
        }),
      (page) => addCounts(users, page.counts),
    );
    await scan(
      state,
      pageSize,
      (cursor, size) =>
        ctx.runQuery(saveVenuePreview.previewSavesPage, {
          cursor,
          pageSize: size,
        }),
      (page) => mergeSavesPage(saves, page),
    );
    await scan(
      state,
      pageSize,
      (cursor, size) =>
        ctx.runQuery(saveVenuePreview.previewProjectionPage, {
          cursor,
          pageSize: size,
        }),
      (page) => addCounts(projection, page.counts),
    );
    users.usersWithSaves = saves.owners.size;
    users.usersWithEligibleSaves = saves.eligibleOwners.size;
    const scanComplete = state.complete && saves.counts.removalsTruncated === 0;
    const counts = { users, saves: saves.counts, projection };
    const readiness = evaluateReadiness({ scanComplete, ...counts });
    logEvent("info", "save_venue_preview", {
      scanComplete,
      ready: readiness.ready,
      pages: state.pages,
      saves: saves.counts.saves,
      occurrences: saves.counts.occurrences,
      matched: saves.counts.matched,
      unrepresented: saves.counts.unrepresentedSources,
    });
    return {
      scanComplete,
      pages: state.pages,
      readiness,
      ...counts,
      ...foldCoverage(saves),
    };
  },
});
