import { getDocumentSize } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import { isOutdated, refToStamp } from "./catalogRelease";
import { previewGroups } from "./fieldProvenanceWrite";
import {
  createBlock,
  type OpenPlace,
  openPlaceGroups,
  placeProblem,
} from "./openPlaces";
import type { OpenProvider } from "./openRelease";
import { type PreviewCounts, zeroPreview } from "./previewCounts";
import { type IdMatch, matchId } from "./providerRefs";

const ROW_BYTES = 150;

const FIELD_COUNTER: Record<string, keyof PreviewCounts["fields"]> = {
  unchanged: "unchanged",
  conflict: "conflict",
  refuse_pending_conflict: "conflict",
  refuse_locked: "locked",
  refuse_weaker_source: "weakerSource",
  refuse_stale_observation: "stale",
};

type Source = { provider: OpenProvider; observedAt: number };

export async function previewPlaces(
  ctx: QueryCtx,
  source: Source,
  places: readonly OpenPlace[],
): Promise<PreviewCounts> {
  const counts = zeroPreview();
  const seen = new Set<string>();
  for (const place of places) {
    counts.records.total++;
    if (seen.has(place.ref)) counts.records.duplicate++;
    else if (placeProblem(place) !== null) counts.records.invalid++;
    else await previewPlace(ctx, source, place, counts);
    seen.add(place.ref);
  }
  const { documentsRead, bytesRead } = await ctx.meta.getTransactionMetrics();
  counts.cost.documentsRead = documentsRead.used;
  counts.cost.bytesRead = bytesRead.used;
  return counts;
}

async function previewPlace(
  ctx: QueryCtx,
  { provider, observedAt }: Source,
  place: OpenPlace,
  counts: PreviewCounts,
): Promise<void> {
  const match = await matchId(ctx, provider, place.ref);
  const other: IdMatch =
    provider === "overture" && place.foursquareRef !== undefined
      ? await matchId(ctx, "foursquare", place.foursquareRef)
      : { kind: "free" };
  const venues = [match, other].flatMap((found) =>
    found.kind === "free"
      ? []
      : found.kind === "conflict"
        ? found.review.placeIds
        : [found.place._id],
  );
  if (await isOutdated(ctx, venues, provider, observedAt)) {
    counts.venues.outdated++;
    return;
  }
  if (disagree(match, other)) {
    counts.venues.conflict++;
    return;
  }
  if (match.kind === "retired") {
    counts.venues.retiredRef++;
    return;
  }
  if (match.kind !== "current") {
    previewNew(provider, place, other, counts);
    return;
  }
  counts.venues.existing++;
  if (await refToStamp(ctx, provider, place.ref, observedAt))
    counts.cost.projectedWrites++;
  const outcomes = await previewGroups(ctx, match.place, {
    source: provider,
    observedAt,
    ref: place.ref,
    release: true,
    groups: openPlaceGroups(place),
  });
  for (const { outcome, changesVenue } of outcomes) {
    const counter =
      outcome === "apply"
        ? changesVenue
          ? "changed"
          : "refreshed"
        : (FIELD_COUNTER[outcome] ?? "refused");
    counts.fields[counter]++;
    if (outcome === "apply" || outcome === "conflict")
      counts.cost.projectedWrites++;
    if (changesVenue) counts.cost.projectedWrites++;
  }
}

function disagree(match: IdMatch, other: IdMatch): boolean {
  if (match.kind === "conflict" || other.kind === "conflict") return true;
  return (
    match.kind !== "free" &&
    other.kind !== "free" &&
    match.place._id !== other.place._id
  );
}

function previewNew(
  provider: OpenProvider,
  place: OpenPlace,
  other: IdMatch,
  counts: PreviewCounts,
): void {
  if (other.kind !== "free") {
    counts.venues.otherIdMatch++;
    return;
  }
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
