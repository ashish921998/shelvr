import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { type CountsOf, family, type Severity } from "./countScan";
import {
  PROVIDERS,
  type MatchReviewReason,
  type Provider,
} from "./placeRefFields";
import {
  canonicalPlace,
  MAX_REFS_PER_PROVIDER,
  isMirrored,
  MIRRORED_PROVIDERS,
  type MirroredProvider,
  mirrorHolders,
  mirrorOf,
  openReview,
  mirrorVerdict,
  refRows,
  refsOf,
  senderOf,
} from "./providerRefs";

const REASONS: Record<MatchReviewReason, Severity> = {
  ambiguous_match: "info",
  provider_conflict: "info",
  possible_duplicate: "info",
  value_conflict: "info",
  incomplete_candidates: "info",
  unknown_city: "info",
};

const PLACE_COUNTERS = {
  places: "info",
  mergedPlaces: "info",
  selfMerges: "blocks",
  missingMergeTargets: "blocks",
  mergeChains: "blocks",
  circularMerges: "blocks",
  visibleMergedPlaces: "investigate",
  mirrorsOnMergedPlaces: "investigate",
  invalidCityIds: "investigate",
  mergedCityIds: "info",
  appleIds: "info",
  overtureIds: "info",
  uniqueIdsWithoutRef: "blocks",
  invalidIds: "investigate",
  sharedIds: "info",
  sharedIdOwners: "info",
  sharedIdsWithoutReview: "blocks",
  brokenIdOwners: "blocks",
  retiredMirrors: "info",
  appleMirrorMismatches: "blocks",
  overtureMirrorMismatches: "blocks",
  multipleActiveRefs: "blocks",
  refOverflow: "blocks",
} as const satisfies Record<string, Severity>;

const REF_COUNTERS = {
  refs: "info",
  activeRefs: "info",
  retiredRefs: "info",
  orphanRefs: "blocks",
  refsOnBrokenMerges: "blocks",
  refsOnMergedPlaces: "investigate",
  duplicateRefRows: "blocks",
  activeRefConflicts: "blocks",
  retiredRefConflicts: "blocks",
  reviewedRefConflicts: "investigate",
} as const satisfies Record<string, Severity>;

const REVIEW_COUNTERS = {
  openReviews: "info",
  ...family("open_", REASONS),
  duplicateOpenReviews: "investigate",
} as const satisfies Record<string, Severity>;

export const AUDIT_COUNTERS = {
  places: PLACE_COUNTERS,
  refs: REF_COUNTERS,
  reviews: REVIEW_COUNTERS,
} as const;

type PlaceCounts = CountsOf<typeof PLACE_COUNTERS>;

const MIRROR_COUNTERS = {
  apple: { ids: "appleIds", mismatches: "appleMirrorMismatches" },
  overture: { ids: "overtureIds", mismatches: "overtureMirrorMismatches" },
} as const satisfies Record<
  MirroredProvider,
  Record<"ids" | "mismatches", keyof PlaceCounts>
>;
type RefCounts = CountsOf<typeof REF_COUNTERS>;
type ReviewCounts = CountsOf<typeof REVIEW_COUNTERS>;

async function auditMerge(
  ctx: QueryCtx,
  row: Doc<"places">,
  counts: PlaceCounts,
) {
  if (row.mergedInto === undefined) return;
  counts.mergedPlaces++;
  if (row.status !== "hidden") counts.visibleMergedPlaces++;
  if (row.mergedInto === row._id) return void counts.selfMerges++;
  const target = await ctx.db.get(row.mergedInto);
  if (target === null) counts.missingMergeTargets++;
  else if (target.mergedInto === row._id) counts.circularMerges++;
  else if (target.mergedInto !== undefined) counts.mergeChains++;
}

async function auditCity(
  ctx: QueryCtx,
  row: Doc<"places">,
  counts: PlaceCounts,
) {
  if (row.cityId === undefined) return;
  const city = await ctx.db.get(row.cityId);
  if (city === null) counts.invalidCityIds++;
  else if (city.mergedInto !== undefined) counts.mergedCityIds++;
}

async function auditSharedId(
  ctx: QueryCtx,
  row: Doc<"places">,
  provider: Provider,
  ref: string,
  counts: PlaceCounts,
) {
  const verdict = await mirrorVerdict(ctx, row, provider, ref);
  if (verdict.kind === "invalid") counts.invalidIds++;
  else if (verdict.kind === "broken") counts.brokenIdOwners++;
  else if (verdict.kind === "shared") {
    counts.sharedIds++;
    counts.sharedIdOwners += verdict.owners;
    if (!verdict.reviewed) counts.sharedIdsWithoutReview++;
  } else if (verdict.kind === "unique" && verdict.row === undefined)
    counts.uniqueIdsWithoutRef++;
}

async function auditActiveRefs(
  ctx: QueryCtx,
  row: Doc<"places">,
  provider: Provider,
  counts: PlaceCounts,
) {
  const refs = await refsOf(ctx, row._id, provider);
  if (refs.length > MAX_REFS_PER_PROVIDER) counts.refOverflow++;
  const active = refs.filter((ref) => ref.state === "active");
  if (active.length > 1) counts.multipleActiveRefs++;
  if (!isMirrored(provider)) return;
  const mirror = mirrorOf(row, provider);
  if (active.length === 0 && refs.some((ref) => ref.ref === mirror))
    counts.retiredMirrors++;
  if (active.length === 1 && mirror !== active[0].ref)
    counts[MIRROR_COUNTERS[provider].mismatches]++;
}

export async function auditPlace(
  ctx: QueryCtx,
  row: Doc<"places">,
  counts: PlaceCounts,
): Promise<void> {
  counts.places++;
  await auditMerge(ctx, row, counts);
  await auditCity(ctx, row, counts);
  for (const provider of MIRRORED_PROVIDERS) {
    const ref = mirrorOf(row, provider);
    if (ref === undefined) continue;
    counts[MIRROR_COUNTERS[provider].ids]++;
    if (row.mergedInto !== undefined) counts.mirrorsOnMergedPlaces++;
    await auditSharedId(ctx, row, provider, ref, counts);
  }
  if (row.mergedInto !== undefined) return;
  for (const provider of PROVIDERS)
    await auditActiveRefs(ctx, row, provider, counts);
}

export async function auditRef(
  ctx: QueryCtx,
  row: Doc<"placeProviderRefs">,
  counts: RefCounts,
): Promise<void> {
  counts.refs++;
  counts[row.state === "active" ? "activeRefs" : "retiredRefs"]++;
  const [first, second] = await refRows(ctx, row.provider, row.ref);
  if (second !== undefined && first._id === row._id) counts.duplicateRefRows++;
  const owner = await canonicalPlace(ctx, row.placeId);
  if (owner.kind === "missing") return void counts.orphanRefs++;
  if (owner.kind === "broken_merge") return void counts.refsOnBrokenMerges++;
  if (owner.place._id !== row.placeId) counts.refsOnMergedPlaces++;
  for (const holder of await mirrorHolders(ctx, row.provider, row.ref)) {
    const held = await canonicalPlace(ctx, holder._id);
    if (held.kind === "place" && held.place._id === owner.place._id) continue;
    const reviewed =
      (await openReview(
        ctx,
        row.provider,
        row.ref,
        "possible_duplicate",
        "any",
      )) ??
      (await openReview(
        ctx,
        row.provider,
        row.ref,
        "provider_conflict",
        "any",
      ));
    counts[
      reviewed
        ? "reviewedRefConflicts"
        : row.state === "active"
          ? "activeRefConflicts"
          : "retiredRefConflicts"
    ]++;
    return;
  }
}

export async function auditReview(
  ctx: QueryCtx,
  row: Doc<"placeMatchReviews">,
  counts: ReviewCounts,
): Promise<void> {
  counts.openReviews++;
  counts[`open_${row.reason}`]++;
  const { provider, ref } = row;
  if (provider === undefined || ref === undefined) return;
  const twins = await ctx.db
    .query("placeMatchReviews")
    .withIndex("by_provider_and_ref_and_status", (q) =>
      q.eq("provider", provider).eq("ref", ref).eq("status", "open"),
    )
    .take(20);
  const same = twins.filter(
    (twin) =>
      twin.reason === row.reason &&
      twin.proposedSource === row.proposedSource &&
      senderOf(twin) === senderOf(row),
  );
  if (same.length > 1 && same[0]._id === row._id) counts.duplicateOpenReviews++;
}
