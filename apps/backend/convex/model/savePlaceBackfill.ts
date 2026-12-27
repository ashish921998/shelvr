import type { Doc } from "../_generated/dataModel";
import { env, type QueryCtx } from "../_generated/server";
import { liveOwner } from "./auth";
import {
  type CountsOf,
  family,
  OVER_BUDGET,
  overBudget,
  paging,
  readinessOf,
  type Severity,
  zeroOf,
} from "./countScan";
import { EVIDENCE, venueEvidence, venuesEnabled } from "./restrictedVenues";
import { linkDifference, RESOLUTIONS } from "./savePlaceLinkAudit";
import { type LinkPlan, linksEnabled, planLinks } from "./savePlaceLinks";
import { auditSources } from "./saveVenues";
import {
  AMBIGUITY,
  EXCLUSIONS,
  SAVE_PROJECTION_COUNTERS,
} from "./venuePreviewCounters";
import { projectionRows } from "./venuePreviewReads";
import { noteProjection } from "./venuePreviewTally";

const MAX_BATCH_WRITES = 1000;

export const BACKFILL_COUNTERS = {
  saves: {
    saves: "info",
    eligibleSaves: "info",
    savesNotReady: "info",
    savesOfDeletingAccounts: "info",
    savesWithoutPlaces: "info",
    occurrences: "info",
    ...family("links_", RESOLUTIONS),
    ...family("ambiguous_", { ...AMBIGUITY, catalog_broken: "investigate" }),
    ...family("excluded_", EXCLUSIONS),
    ...family("candidates_", EVIDENCE),
    inserts: "info",
    updates: "info",
    removes: "info",
    newVenues: "info",
    unlinkedSaves: "info",
    pendingSaves: "info",
    catalogChangedSaves: "info",
    olderMappingSaves: "info",
    staleSaves: "blocks",
    unrepresentedSources: "blocks",
    sourcesClaimedTwice: "blocks",
    ...SAVE_PROJECTION_COUNTERS,
  },
} as const satisfies Record<string, Record<string, Severity>>;

export type BackfillCounts = CountsOf<typeof BACKFILL_COUNTERS.saves>;

export const zeroBackfillCounts = () => zeroOf(BACKFILL_COUNTERS.saves);

export const backfillEnabled = () =>
  linksEnabled() &&
  venuesEnabled() &&
  env.SAVE_PLACE_BACKFILL_ENABLED === "true";

export async function openBackfill(
  ctx: QueryCtx,
): Promise<Doc<"savePlaceLinkRuns"> | null> {
  for (const state of ["running", "paused"] as const) {
    const run = await ctx.db
      .query("savePlaceLinkRuns")
      .withIndex("by_state", (q) => q.eq("state", state))
      .first();
    if (run !== null) return run;
  }
  return null;
}

export const backfillReadiness = (
  scanComplete: boolean,
  saves: BackfillCounts,
) => readinessOf(BACKFILL_COUNTERS, { scanComplete, saves });

export const writesOf = ({
  inserts = 0,
  updates = 0,
  removes = 0,
}: Partial<Record<string, number>>) => inserts + updates + removes;

function countOccurrences(
  item: Doc<"items">,
  { wanted, evidence }: LinkPlan,
  counts: BackfillCounts,
): void {
  if (wanted.length === 0) counts.savesWithoutPlaces++;
  counts.occurrences += wanted.length;
  for (const link of wanted) {
    const { resolution, reason } = link;
    counts[`links_${resolution}`]++;
    if (resolution === "candidate" && evidence !== null)
      counts[`candidates_${venueEvidence(evidence, link)}`]++;
    if (reason !== undefined)
      counts[`${resolution}_${reason}` as keyof BackfillCounts]++;
  }
  const sources = auditSources(item, wanted);
  counts.unrepresentedSources += sources.unclaimed;
  counts.sourcesClaimedTwice += sources.claimedTwice;
}

async function countSave(
  ctx: QueryCtx,
  item: Doc<"items">,
  plan: LinkPlan,
  counts: BackfillCounts,
): Promise<void> {
  counts.saves++;
  counts.inserts += plan.changes.inserts.length;
  counts.updates += plan.changes.updates.length;
  counts.removes += plan.changes.removes.length;
  const live = (await liveOwner(ctx, item.userId)) !== null;
  const projection = await projectionRows(ctx, item._id);
  await noteProjection(counts, item, live, projection);
  if (!live) {
    counts.savesOfDeletingAccounts++;
    return;
  }
  const difference = linkDifference(plan);
  if (difference !== null) counts[difference]++;
  if (item.status !== "ready") {
    counts.savesNotReady++;
    return;
  }
  counts.eligibleSaves++;
  countOccurrences(item, plan, counts);
}

export type BackfillPage = {
  kind: "page";
  plans: LinkPlan[];
  newVenues: string[];
  counts: BackfillCounts;
  isDone: boolean;
  continueCursor: string;
};

export async function planPage(
  ctx: QueryCtx,
  {
    cursor,
    pageSize,
    until = Number.MAX_VALUE,
  }: { cursor: string | null; pageSize: number; until?: number },
): Promise<BackfillPage | typeof OVER_BUDGET> {
  const { page, isDone, continueCursor } = await ctx.db
    .query("items")
    .withIndex("by_creation_time", (q) => q.lte("_creationTime", until))
    .paginate(paging(cursor, pageSize));
  const counts = zeroBackfillCounts();
  const plans: LinkPlan[] = [];
  const newVenues = new Set<string>();
  for (const item of page) {
    const plan = await planLinks(ctx, item._id, item, true);
    for (const ref of plan.newVenues) newVenues.add(ref);
    await countSave(ctx, item, plan, counts);
    plans.push(plan);
    counts.newVenues = newVenues.size;
    const tooMuch =
      writesOf(counts) + newVenues.size > MAX_BATCH_WRITES ||
      (await overBudget(ctx));
    if (tooMuch && pageSize > 1) return OVER_BUDGET;
  }
  return {
    kind: "page",
    plans,
    newVenues: [...newVenues],
    counts,
    isDone,
    continueCursor,
  };
}
