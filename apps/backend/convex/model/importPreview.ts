import { getDocumentSize } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { type Release, releaseTarget } from "./catalogRelease";
import { previewGroups } from "./fieldProvenanceWrite";
import {
  createBlock,
  type OpenPlace,
  openPlaceGroups,
  placeProblem,
} from "./openPlaces";
import type { OpenProvider } from "./openRelease";
import { type PreviewCounts, zeroPreview } from "./previewCounts";
import {
  type ImportId,
  type Match,
  matchIds,
  planProviderRef,
  refToStamp,
} from "./providerRefs";

const ROW_BYTES = 150;

const FIELD_COUNTER: Record<string, keyof PreviewCounts["fields"]> = {
  unchanged: "unchanged",
  conflict: "conflict",
  refuse_pending_conflict: "conflict",
  refuse_locked: "locked",
  refuse_weaker_source: "weakerSource",
  refuse_stale_observation: "stale",
};

export async function previewPlaces(
  ctx: QueryCtx,
  release: Release,
  places: readonly OpenPlace[],
): Promise<PreviewCounts> {
  const counts = zeroPreview();
  const seen = new Set<string>();
  for (const place of places) {
    counts.records.total++;
    if (seen.has(place.ref)) counts.records.duplicate++;
    else if (placeProblem(place) !== null) counts.records.invalid++;
    else await previewPlace(ctx, release, place, counts);
    seen.add(place.ref);
  }
  const { documentsRead, bytesRead } = await ctx.meta.getTransactionMetrics();
  counts.cost.documentsRead = documentsRead.used;
  counts.cost.bytesRead = bytesRead.used;
  return counts;
}

async function previewPlace(
  ctx: QueryCtx,
  release: Release,
  place: OpenPlace,
  counts: PreviewCounts,
): Promise<void> {
  const { provider } = release;
  const ids: ImportId[] = [{ provider, ref: place.ref }];
  if (provider === "overture" && place.foursquareRef !== undefined)
    ids.push({ provider: "foursquare", ref: place.foursquareRef });
  const matches = await matchIds(ctx, ids);
  const target = await releaseTarget(ctx, matches, release);
  const own = matches[0]?.kind;
  if (target.kind === "outdated") counts.venues.outdated++;
  else if (target.kind === "insert") previewNew(provider, place, counts);
  else if (
    target.kind === "conflict" ||
    target.kind === "pair" ||
    (await attachRefused(ctx, target.place._id, matches))
  )
    counts.venues.conflict++;
  else if (own === "free") counts.venues.otherIdMatch++;
  else if (own === "retired") counts.venues.retiredRef++;
  else await previewHeld(ctx, release, target.place, place, counts);
}

async function attachRefused(
  ctx: QueryCtx,
  placeId: Id<"places">,
  matches: Match[],
): Promise<boolean> {
  for (const match of matches) {
    if (match.kind !== "free") continue;
    const plan = await planProviderRef(ctx, {
      provider: match.provider,
      ref: match.ref,
      placeId,
      mode: "attach",
      matchedBy: "import",
    });
    if (plan.kind === "conflict") return true;
  }
  return false;
}

async function previewHeld(
  ctx: QueryCtx,
  { provider, observedAt }: Release,
  venue: Doc<"places">,
  place: OpenPlace,
  counts: PreviewCounts,
): Promise<void> {
  counts.venues.existing++;
  if (await refToStamp(ctx, provider, place.ref, observedAt))
    counts.cost.projectedWrites++;
  const outcomes = await previewGroups(ctx, venue, {
    source: provider,
    observedAt,
    ref: place.ref,
    groups: openPlaceGroups(place),
  });
  for (const { outcome, changesVenue } of outcomes) {
    counts.fields[fieldCounter(outcome, changesVenue)]++;
    if (outcome === "apply" || outcome === "conflict")
      counts.cost.projectedWrites++;
    if (changesVenue) counts.cost.projectedWrites++;
  }
}

function fieldCounter(
  outcome: string,
  changesVenue: boolean,
): keyof PreviewCounts["fields"] {
  if (outcome !== "apply") return FIELD_COUNTER[outcome] ?? "refused";
  return changesVenue ? "changed" : "refreshed";
}

function previewNew(
  provider: OpenProvider,
  place: OpenPlace,
  counts: PreviewCounts,
): void {
  const block = createBlock(provider, place);
  if (block !== null) {
    counts.venues[block]++;
    return;
  }
  counts.venues.needsMatching++;
  const groups = openPlaceGroups(place);
  const refs = place.foursquareRef === undefined ? 1 : 2;
  const rows = 1 + refs + groups.length;
  counts.cost.projectedWrites += rows + 1;
  counts.cost.newVenueBytes += 2 * getDocumentSize(place) + rows * ROW_BYTES;
}
