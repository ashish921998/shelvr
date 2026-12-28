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
  countPage,
  countsValidatorOf,
  cursorArgs,
  OVER_BUDGET,
  overBudget,
  pageResult,
  pageSizeOf,
  paging,
  readinessValidator,
  scan,
  scanArgs,
  scanCounts,
  startScan,
} from "./model/countScan";
import {
  bump,
  COUNTERS,
  evaluateReadiness,
} from "./model/venuePreviewCounters";
import {
  catalogLookup,
  ownerLiveness,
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
  await noteProjection(
    tally.counts,
    item,
    live,
    await projectionRows(ctx, item._id),
  );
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
    counts: countsValidatorOf(COUNTERS.saves),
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
  returns: pageResult({ counts: countsValidatorOf(COUNTERS.users) }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) => ctx.db.query("users").paginate(options),
      args,
      COUNTERS.users,
      (user, counts) => {
        bump(counts, "users");
        if (user.deleting === true) bump(counts, "deletingUsers");
      },
    ),
});

export const previewProjectionPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: countsValidatorOf(COUNTERS.projection) }),
  handler: (ctx, args) => {
    const live = ownerLiveness(ctx);
    return countPage(
      ctx,
      (options) => ctx.db.query("savePlaces").paginate(options),
      args,
      COUNTERS.projection,
      async (row, counts) =>
        noteProjectionRow(counts, row, await ctx.db.get(row.itemId), live),
    );
  },
});

const reportValidator = v.object({
  scanComplete: v.boolean(),
  pages: v.number(),
  readiness: readinessValidator,
  users: countsValidatorOf(COUNTERS.users),
  saves: countsValidatorOf(COUNTERS.saves),
  projection: countsValidatorOf(COUNTERS.projection),
  providerIds: providerIdsValidator,
  largestSave: v.object({ names: v.number(), pins: v.number() }),
  cities: v.array(cityValidator),
  smallCities: smallCitiesValidator,
});

export type PreviewReport = typeof reportValidator.type;

export const preview = internalAction({
  args: scanArgs,
  returns: reportValidator,
  handler: async (ctx, args): Promise<PreviewReport> => {
    const pageSize = pageSizeOf(args.pageSize);
    const state = startScan(args.maxPages ?? DEFAULT_MAX_PAGES);
    const { saveVenuePreview } = internal;
    const users = await scanCounts(
      state,
      pageSize,
      COUNTERS.users,
      (cursor, size) =>
        ctx.runQuery(saveVenuePreview.previewUsersPage, {
          cursor,
          pageSize: size,
        }),
    );
    const saves = newSavesTally();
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
    const projection = await scanCounts(
      state,
      pageSize,
      COUNTERS.projection,
      (cursor, size) =>
        ctx.runQuery(saveVenuePreview.previewProjectionPage, {
          cursor,
          pageSize: size,
        }),
    );
    users.usersWithSaves = saves.owners.size;
    users.usersWithEligibleSaves = saves.eligibleOwners.size;
    const scanComplete = state.complete && saves.counts.removalsTruncated === 0;
    const counts = { users, saves: saves.counts, projection };
    const readiness = evaluateReadiness({ scanComplete, ...counts });
    logEvent("info", "save_venue_preview", {
      scanComplete,
      scanStopped: state.stopped,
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
