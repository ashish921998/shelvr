import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { CountsOf, Severity } from "./countScan";
import { DETAIL_FIELD_KEYS } from "./fieldProvenance";
import { OPEN_STATES } from "./importRun";
import { validCoverage } from "./openDataset";

const MAX_CHANGES = 200;

const VENUE_COUNTERS = {
  catalogVenues: "info",
  liveVenues: "info",
  hiddenVenues: "info",
  catalogVenuesWithoutRef: "investigate",
  catalogVenuesPicked: "investigate",
  catalogVenuesWithoutRun: "info",
  venuesHiddenByOperation: "info",
  missingImportRuns: "blocks",
  brokenHides: "blocks",
} as const satisfies Record<string, Severity>;

const FACT_COUNTERS = {
  facts: "info",
  orphanFacts: "blocks",
  duplicateFacts: "blocks",
  factsOnMergedPlaces: "investigate",
} as const satisfies Record<string, Severity>;

const DETAIL_COUNTERS = {
  details: "info",
  orphanDetails: "blocks",
  emptyDetails: "blocks",
  duplicateDetails: "blocks",
  detailsOnMergedPlaces: "investigate",
} as const satisfies Record<string, Severity>;

const RUN_COUNTERS = {
  runs: "info",
  openRuns: "info",
  invalidCheckpoints: "blocks",
  secondOpenRuns: "blocks",
} as const satisfies Record<string, Severity>;

export const IMPORT_AUDIT_COUNTERS = {
  venues: VENUE_COUNTERS,
  facts: FACT_COUNTERS,
  details: DETAIL_COUNTERS,
  runs: RUN_COUNTERS,
} as const;

const STATUS_COUNTER = {
  catalog: "catalogVenues",
  live: "liveVenues",
  hidden: "hiddenVenues",
} as const;

async function hideIsRecorded(
  ctx: QueryCtx,
  { _id: placeId, status, mergedInto, hiddenBy }: Doc<"places">,
): Promise<boolean> {
  if (hiddenBy === undefined || status !== "hidden" || mergedInto !== undefined)
    return false;
  const last = await ctx.db
    .query("placeVisibilityChanges")
    .withIndex("by_place_id", (q) => q.eq("placeId", placeId))
    .order("desc")
    .take(MAX_CHANGES);
  const change = last.find(
    ({ outcome }) => outcome === "hidden" || outcome === "restored",
  );
  return change?.outcome === "hidden" && change.operationId === hiddenBy;
}

export async function auditVenue(
  ctx: QueryCtx,
  row: Doc<"places">,
  counts: CountsOf<typeof VENUE_COUNTERS>,
): Promise<void> {
  counts[STATUS_COUNTER[row.status]]++;
  if (row.importRunId !== undefined) {
    if ((await ctx.db.get(row.importRunId)) === null)
      counts.missingImportRuns++;
  } else if (row.status === "catalog") counts.catalogVenuesWithoutRun++;
  if (row.hiddenBy !== undefined) {
    counts.venuesHiddenByOperation++;
    if (!(await hideIsRecorded(ctx, row))) counts.brokenHides++;
  } else if (row.status !== "catalog") return;
  if (row.pickedAt !== undefined) counts.catalogVenuesPicked++;
  const ref = await ctx.db
    .query("placeProviderRefs")
    .withIndex("by_place_and_provider", (q) => q.eq("placeId", row._id))
    .first();
  if (ref === null) counts.catalogVenuesWithoutRef++;
}

export async function auditFact(
  ctx: QueryCtx,
  row: Doc<"placeFieldSources">,
  counts: CountsOf<typeof FACT_COUNTERS>,
): Promise<void> {
  counts.facts++;
  const place = await ctx.db.get(row.placeId);
  if (place === null) counts.orphanFacts++;
  else if (place.mergedInto !== undefined) counts.factsOnMergedPlaces++;
  const [first] = await ctx.db
    .query("placeFieldSources")
    .withIndex("by_place_and_field", (q) =>
      q.eq("placeId", row.placeId).eq("field", row.field),
    )
    .take(1);
  if (first?._id !== row._id) counts.duplicateFacts++;
}

export async function auditDetails(
  ctx: QueryCtx,
  row: Doc<"placeDetails">,
  counts: CountsOf<typeof DETAIL_COUNTERS>,
): Promise<void> {
  counts.details++;
  const place = await ctx.db.get(row.placeId);
  if (place === null) counts.orphanDetails++;
  else if (place.mergedInto !== undefined) counts.detailsOnMergedPlaces++;
  const held: Record<string, unknown> = row;
  if (DETAIL_FIELD_KEYS.every((key) => held[key] === undefined))
    counts.emptyDetails++;
  const [first] = await ctx.db
    .query("placeDetails")
    .withIndex("by_place", (q) => q.eq("placeId", row.placeId))
    .take(1);
  if (first?._id !== row._id) counts.duplicateDetails++;
}

const FINISHED = new Set(["completed", "cancelled"]);

function validCheckpoint(run: Doc<"placeImportRuns">): boolean {
  const { state, batches, records, nextBatch, nextRecord, counts } = run;
  const cleaning = state === "finalizing" || state === "completed";
  const read = counts.records?.total ?? NaN;
  return (
    validCoverage(run.coverage) &&
    nextBatch <= batches &&
    read <= records &&
    (nextBatch < batches || (nextRecord === 0 && read === records)) &&
    (!cleaning || nextBatch === batches) &&
    (cleaning || run.dismissedReviews === 0) &&
    FINISHED.has(state) === (run.finishedAt !== undefined) &&
    (state !== "failed" || run.failure !== undefined)
  );
}

export async function auditRun(
  ctx: QueryCtx,
  run: Doc<"placeImportRuns">,
  counts: CountsOf<typeof RUN_COUNTERS>,
): Promise<void> {
  counts.runs++;
  if (!validCheckpoint(run)) counts.invalidCheckpoints++;
  if (FINISHED.has(run.state)) return;
  counts.openRuns++;
  const open: Doc<"placeImportRuns">[] = [];
  for (const state of OPEN_STATES)
    open.push(
      ...(await ctx.db
        .query("placeImportRuns")
        .withIndex("by_provider_and_state_and_observed_at", (q) =>
          q.eq("provider", run.provider).eq("state", state),
        )
        .take(2)),
    );
  if (open.length > 1) counts.secondOpenRuns++;
}
