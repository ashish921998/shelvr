import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { isApplePlaceId } from "./model/applePlaceId";
import {
  addInto,
  countPage,
  countsValidatorOf,
  cursorArgs,
  OVER_BUDGET,
  overBudget,
  pageResult,
  pageSizeOf,
  paging,
  readinessOf,
  readinessValidator,
  scan,
  scanArgs,
  scanCounts,
  startScan,
  zeroOf,
} from "./model/countScan";
import { errorName, logEvent } from "./model/log";
import {
  auditLink,
  auditSave,
  LINK_COUNTERS,
} from "./model/savePlaceLinkAudit";
import {
  LINK_RETRY_MS,
  linksEnabled,
  MAX_LINK_ATTEMPTS,
  reconcileLinks,
  stillWaits,
} from "./model/savePlaceLinks";

const RECOVER_BATCH = 100;
const DEFAULT_MAX_PAGES = 2000;
const MAX_REPAIRS = 1000;

export const reconcile = internalMutation({
  args: { itemId: v.id("items") },
  returns: v.boolean(),
  handler: (ctx, { itemId }) => reconcileLinks(ctx, itemId),
});

export const recover = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (!linksEnabled()) return null;
    const now = Date.now();
    const jobs = await ctx.db
      .query("savePlaceLinkJobs")
      .withIndex("by_next_attempt_at", (q) =>
        q.gte("nextAttemptAt", 0).lte("nextAttemptAt", now),
      )
      .take(RECOVER_BATCH);
    for (const { _id, itemId, attempts } of jobs) {
      const made = attempts + 1;
      await ctx.db.patch(_id, {
        attempts: made,
        nextAttemptAt:
          made < MAX_LINK_ATTEMPTS
            ? now + LINK_RETRY_MS * 2 ** attempts
            : undefined,
      });
      await ctx.scheduler.runAfter(0, internal.savePlaceLinks.reconcile, {
        itemId,
      });
    }
    if (jobs.length > 0)
      logEvent("warn", "save_place_links_recovered", { count: jobs.length });
    if (jobs.length === RECOVER_BATCH)
      await ctx.scheduler.runAfter(0, internal.savePlaceLinks.recover, {});
    return null;
  },
});

const candidateCursor = v.object({
  cursor: v.union(v.string(), v.null()),
  listed: v.optional(v.string()),
  pageSize: v.optional(v.number()),
});

export const candidates = internalQuery({
  args: { after: v.optional(candidateCursor) },
  returns: v.object({
    appleIds: v.array(v.string()),
    next: v.optional(candidateCursor),
  }),
  handler: async (ctx, { after = { cursor: null } }) => {
    const pageSize = pageSizeOf(after.pageSize);
    const { page, isDone, continueCursor } = await ctx.db
      .query("savePlaceLinks")
      .withIndex("by_resolution_and_apple_id", (q) =>
        q.eq("resolution", "candidate").gt("appleId", ""),
      )
      .paginate(paging(after.cursor, pageSize));
    const appleIds: string[] = [];
    let { listed } = after;
    for (const { itemId, appleId } of page) {
      if (appleId === listed || !isApplePlaceId(appleId)) continue;
      if (await stillWaits(ctx, itemId, appleId)) {
        appleIds.push(appleId);
        listed = appleId;
      }
      if (pageSize > 1 && (await overBudget(ctx)))
        return {
          appleIds: [],
          next: { ...after, pageSize: Math.floor(pageSize / 2) },
        };
    }
    return isDone
      ? { appleIds }
      : {
          appleIds,
          next: {
            cursor: continueCursor,
            ...(listed === undefined ? {} : { listed }),
          },
        };
  },
});

export const auditSavesPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({
    counts: countsValidatorOf(LINK_COUNTERS.saves),
    repairs: v.array(v.id("items")),
  }),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("items")
      .paginate(paging(args.cursor, args.pageSize));
    const counts = zeroOf(LINK_COUNTERS.saves);
    const repairs: Id<"items">[] = [];
    for (const item of page) {
      if (await auditSave(ctx, item, counts)) repairs.push(item._id);
      if (await overBudget(ctx)) return OVER_BUDGET;
    }
    return { kind: "page" as const, counts, repairs, isDone, continueCursor };
  },
});

export const auditLinksPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({
    counts: countsValidatorOf(LINK_COUNTERS.links),
    repairs: v.array(v.id("items")),
  }),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("savePlaceLinks")
      .paginate(paging(args.cursor, args.pageSize));
    const counts = zeroOf(LINK_COUNTERS.links);
    const repairs = new Set<Id<"items">>();
    for (const link of page) {
      const orphaned = await auditLink(ctx, link, counts);
      if (orphaned !== null) repairs.add(orphaned);
      if (await overBudget(ctx)) return OVER_BUDGET;
    }
    return {
      kind: "page" as const,
      counts,
      repairs: [...repairs],
      isDone,
      continueCursor,
    };
  },
});

export const auditJobsPage = internalQuery({
  args: cursorArgs,
  returns: pageResult({ counts: countsValidatorOf(LINK_COUNTERS.jobs) }),
  handler: (ctx, args) =>
    countPage(
      ctx,
      (options) => ctx.db.query("savePlaceLinkJobs").paginate(options),
      args,
      LINK_COUNTERS.jobs,
      ({ nextAttemptAt }, counts) => {
        counts[nextAttemptAt === undefined ? "failedJobs" : "waitingJobs"]++;
      },
    ),
});

const auditReportValidator = v.object({
  scanComplete: v.boolean(),
  pages: v.number(),
  readiness: readinessValidator,
  saves: countsValidatorOf(LINK_COUNTERS.saves),
  links: countsValidatorOf(LINK_COUNTERS.links),
  jobs: countsValidatorOf(LINK_COUNTERS.jobs),
  repairs: countsValidatorOf(LINK_COUNTERS.repairs),
});

type AuditReport = typeof auditReportValidator.type;

export const audit = internalAction({
  args: { ...scanArgs, readOnly: v.optional(v.boolean()) },
  returns: v.union(auditReportValidator, v.null()),
  handler: async (ctx, args): Promise<AuditReport | null> => {
    const { savePlaceLinks } = internal;
    const repairing = args.readOnly !== true;
    if (repairing && !linksEnabled()) return null;
    const pageSize = pageSizeOf(args.pageSize);
    const state = startScan(args.maxPages ?? DEFAULT_MAX_PAGES);
    const found = new Set<Id<"items">>();
    const saves = zeroOf(LINK_COUNTERS.saves);
    await scan(
      state,
      pageSize,
      (cursor, size) =>
        ctx.runQuery(savePlaceLinks.auditSavesPage, { cursor, pageSize: size }),
      (page) => {
        addInto(saves, page.counts);
        for (const id of page.repairs) found.add(id);
      },
    );
    const links = zeroOf(LINK_COUNTERS.links);
    await scan(
      state,
      pageSize,
      (cursor, size) =>
        ctx.runQuery(savePlaceLinks.auditLinksPage, { cursor, pageSize: size }),
      (page) => {
        addInto(links, page.counts);
        for (const id of page.repairs) found.add(id);
      },
    );
    const jobs = await scanCounts(
      state,
      pageSize,
      LINK_COUNTERS.jobs,
      (cursor, size) =>
        ctx.runQuery(savePlaceLinks.auditJobsPage, { cursor, pageSize: size }),
    );
    const repairs = zeroOf(LINK_COUNTERS.repairs);
    const chosen = repairing ? [...found].slice(0, MAX_REPAIRS) : [];
    for (const itemId of chosen) {
      try {
        const reconciled: boolean = await ctx.runMutation(
          savePlaceLinks.reconcile,
          { itemId },
        );
        repairs[reconciled ? "repairedSaves" : "unrepairedSaves"]++;
      } catch (error) {
        repairs.failedRepairs++;
        logEvent("error", "save_place_links_repair_failed", {
          error: errorName(error),
        });
      }
    }
    repairs.unrepairedSaves += found.size - chosen.length;
    const report = {
      scanComplete: state.complete,
      saves,
      links,
      jobs,
      repairs,
    };
    const readiness = readinessOf(LINK_COUNTERS, report);
    logEvent(readiness.ready ? "info" : "warn", "save_place_links_audit", {
      scanComplete: state.complete,
      ready: readiness.ready,
      ...saves,
      ...links,
      ...jobs,
      ...repairs,
    });
    return { ...report, pages: state.pages, readiness };
  },
});
