import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { newerCoverages } from "./catalogImport";
import { isOutdated } from "./catalogRelease";
import {
  fitsSeveralCities,
  CITY_CONFIRM_KM,
  locationsClash,
  resolveCity,
} from "./cityResolution";
import { proposeGroups } from "./fieldProvenanceWrite";
import { LATITUDE_REACH } from "./matchDistance";
import { batchDigest, isCovered } from "./openDataset";
import type { OpenProvider } from "./openRelease";
import {
  hasApplePoint,
  inSameCity,
  kindsClash,
  MAX_CANDIDATES,
  namedWithin,
} from "./placeMatcher";
import { foldedSearchName } from "./placeName";
import type { MatchReviewReason, Provider } from "./placeRefFields";
import {
  activeRef,
  canonicalPlace,
  MAX_REFS_PER_PROVIDER,
  openReviews,
  ownership,
  type Ownership,
  recordReview,
  type RefMode,
  requireProviderRef,
  senderOf,
  setEditorsRef,
  validRef,
} from "./providerRefs";
import { distanceKm, SAME_PLACE_KM } from "./trip";
import { validPoint } from "./tripPlace";
import {
  isAppleTied,
  isVenueBlock,
  type VenueBlock,
  venueBlock,
  venueState,
  type VenueState,
} from "./venueChecks";

type Place = Doc<"places">;
type Review = Doc<"placeMatchReviews">;

const MAX_NAME = 200;
const SAME_PLACE_LATITUDE = (SAME_PLACE_KM / CITY_CONFIRM_KM) * LATITUDE_REACH;

const IDENTITY_REASONS: ReadonlySet<MatchReviewReason> = new Set([
  "ambiguous_match",
  "provider_conflict",
  "incomplete_candidates",
] as const);

export type SettlementBlock =
  | VenueBlock
  | "already_resolved"
  | "dismissed"
  | "possible_duplicate"
  | "unknown_city"
  | "value_conflict"
  | "insufficient_record"
  | "secondary_id"
  | "outdated"
  | "left_out_by_source"
  | "older_than_venue"
  | "broken_owner"
  | "shared_id"
  | "held_by_another_venue"
  | "id_already_held"
  | "too_many_namesakes"
  | "too_far"
  | "choose_id"
  | "too_many_references";

export const SETTLEMENT_ADVICE: Record<
  Exclude<SettlementBlock, VenueBlock>,
  string
> = {
  already_resolved: "This review is closed. There is nothing to settle",
  dismissed: "The record left the source, so its review was closed",
  possible_duplicate:
    "Several venues hold this id. Merge those venues instead of settling the review",
  unknown_city:
    "This is about a city, not a venue. Seed the city, then import the area again",
  value_conflict:
    "This is about one fact, not a venue. Set the fact as an editor instead",
  insufficient_record:
    "The review has no complete record with a release. Import the area again with tools/place-import.mjs. If the source gives this record no city, it cannot be settled",
  secondary_id:
    "This id came along with a record of another provider, so no venue can be created from it. Choose an existing venue",
  outdated:
    "A newer import covered this point and did not confirm the record. Import a complete newer release first",
  left_out_by_source:
    "The newest release still has this record, but the importer leaves it out. It may be closed or uncertain, so no venue is created from it",
  older_than_venue:
    "The venue has facts from a newer release than this record. Import that release over the record first",
  broken_owner:
    "The id or a candidate rests on a broken merge. Run tools/place-visibility.mjs audit",
  shared_id: "Several venues hold this id. Merge them first",
  held_by_another_venue:
    "Another venue already holds this id. An id is never taken from a venue: choose that venue, or merge the two",
  id_already_held:
    "A venue already holds this id, so the record is not a new venue. Choose that venue",
  too_many_namesakes:
    "Too many venues share this name to check them all, so nothing can be decided safely",
  too_far: "The venue and the record are more than 50 km apart",
  choose_id:
    "The venue has another id of this provider. Pass --id=keep to keep that one current, or --id=replace to use the record's",
  too_many_references:
    "The venue already holds 50 ids of this provider, so it cannot take another",
};

export type SettlementWarning =
  | "far_apart"
  | "other_name"
  | "other_city"
  | "several_cities"
  | "different_kind"
  | "suggested_elsewhere"
  | "another_nearby";

export type Settlement = {
  reviewId: Id<"placeMatchReviews">;
  choice: "existing" | "new";
  placeId?: Id<"places">;
  id?: "keep" | "replace";
};

export type StoredRecord = {
  provider: Provider;
  ref: string;
  name: string;
  city: string;
  countryCode?: string;
  region?: string;
  kind?: Review["kind"];
  lat: number;
  lng: number;
  searchName: string;
  source: OpenProvider;
  observedAt: number;
  seenAt: number;
};

export type Namesake = { place: Place; km?: number };

export type ReviewContext = {
  review: Review;
  record: StoredRecord | null;
  siblings: Review[];
  candidates: Place[];
  near: Namesake[];
  own: Ownership | null;
  blocks: SettlementBlock[];
};

export function recordOf(review: Review): StoredRecord | null {
  const { provider, ref, name, city, lat, lng } = review;
  const { proposedSource: source, proposedObservedAt: observedAt } = review;
  const complete =
    provider !== undefined &&
    ref !== undefined &&
    name !== undefined &&
    city !== undefined &&
    lat !== undefined &&
    lng !== undefined &&
    observedAt !== undefined;
  if (senderOf(review) === undefined) return null;
  if (!complete || (source !== "overture" && source !== "foursquare"))
    return null;
  const fits = (text: string) =>
    text.length > 0 && text.length <= MAX_NAME && text === text.trim();
  if (
    (provider !== "overture" && provider !== "foursquare") ||
    !validRef(ref) ||
    !fits(name) ||
    !fits(city) ||
    !validPoint(lat, lng)
  )
    return null;
  return {
    provider,
    ref,
    name,
    city,
    countryCode: review.countryCode,
    region: review.region,
    kind: review.kind,
    lat,
    lng,
    searchName: foldedSearchName(name),
    source,
    observedAt,
    seenAt: Math.max(observedAt, review.lastSeenAt ?? 0),
  };
}

function closedOrUnrelated(review: Review): SettlementBlock | null {
  if (review.status === "resolved") return "already_resolved";
  if (review.status === "dismissed") return "dismissed";
  switch (review.reason) {
    case "possible_duplicate":
    case "unknown_city":
    case "value_conflict":
      return review.reason;
    default:
      return null;
  }
}

const cityEvidence = ({
  city,
  countryCode,
  region,
  lat,
  lng,
}: StoredRecord) => ({
  name: city,
  countryCode,
  region,
  point: { lat, lng },
});

const cityOf = async (
  ctx: QueryCtx,
  record: StoredRecord,
): Promise<Id<"cities"> | undefined> =>
  (await resolveCity(ctx, cityEvidence(record))).cityId ?? undefined;

async function namesakesNear(
  ctx: QueryCtx,
  record: StoredRecord,
): Promise<{ near: Namesake[]; blocks: SettlementBlock[] }> {
  const { searchName } = record;
  const inBand = await namedWithin(ctx, record, SAME_PLACE_LATITUDE);
  const withAppleId = await ctx.db
    .query("places")
    .withIndex("by_search_name_and_apple_id", (q) =>
      q.eq("searchName", searchName).gt("appleId", undefined),
    )
    .take(MAX_CANDIDATES);
  const blocks = new Set<SettlementBlock>();
  if (Math.max(inBand.length, withAppleId.length) === MAX_CANDIDATES)
    blocks.add("too_many_namesakes");
  const where = { locality: record.city, cityId: await cityOf(ctx, record) };
  const near = new Map<Id<"places">, Namesake>();
  const rows = new Map(
    [...inBand, ...withAppleId].map((row) => [row._id, row]),
  );
  for (const row of rows.values()) {
    if (await hasApplePoint(ctx, row)) {
      if (!(await inSameCity(ctx, row, where))) continue;
      near.set(row._id, { place: row });
      blocks.add("apple_pending");
      continue;
    }
    const km = distanceKm(row, record);
    if (km > SAME_PLACE_KM) continue;
    const survivor = await canonicalPlace(ctx, row._id);
    if (survivor.kind !== "place") {
      blocks.add("broken_owner");
      continue;
    }
    const { place } = survivor;
    const tied = await isAppleTied(ctx, place);
    if (tied) blocks.add("apple_pending");
    const known = near.get(place._id)?.km ?? Infinity;
    near.set(place._id, tied ? { place } : { place, km: Math.min(km, known) });
  }
  return {
    near: [...near.values()].sort(
      (a, b) => (a.km ?? Infinity) - (b.km ?? Infinity),
    ),
    blocks: [...blocks],
  };
}

async function namedCandidates(
  ctx: QueryCtx,
  reviews: readonly Review[],
): Promise<{ candidates: Place[]; blocks: SettlementBlock[] }> {
  const candidates = new Map<Id<"places">, Place>();
  const blocks = new Set<SettlementBlock>();
  for (const id of new Set(reviews.flatMap(({ placeIds }) => placeIds))) {
    const named = await canonicalPlace(ctx, id);
    if (named.kind === "broken_merge") blocks.add("broken_owner");
    if (named.kind !== "place") continue;
    candidates.set(named.place._id, named.place);
    if (await isAppleTied(ctx, named.place)) blocks.add("apple_pending");
  }
  return { candidates: [...candidates.values()], blocks: [...blocks] };
}

export async function reviewContext(
  ctx: QueryCtx,
  review: Review,
): Promise<ReviewContext> {
  const record = recordOf(review);
  const closed = closedOrUnrelated(review);
  const found: ReviewContext = {
    review,
    record,
    siblings: [],
    candidates: [],
    near: [],
    own: null,
    blocks: closed === null ? [] : [closed],
  };
  const siblings =
    closed !== null || record === null
      ? [review]
      : (await openReviews(ctx, record.provider, record.ref)).filter(
          (row) =>
            IDENTITY_REASONS.has(row.reason) &&
            row.proposedSource === record.source,
        );
  const named = await namedCandidates(ctx, siblings);
  found.siblings = siblings;
  found.candidates = named.candidates;
  if (closed !== null) return found;
  if (record === null)
    return { ...found, blocks: [...named.blocks, "insufficient_record"] };
  const { near, blocks } = await namesakesNear(ctx, record);
  const own = await ownership(ctx, record.provider, record.ref);
  const newer = await newerCoverages(ctx, {
    provider: record.source,
    observedAt: record.seenAt,
  });
  return {
    ...found,
    near,
    own,
    blocks: [
      ...new Set<SettlementBlock>([
        ...named.blocks,
        ...blocks,
        ...(isCovered(record, newer) ? (["outdated"] as const) : []),
        ...(own.kind === "broken" ? (["broken_owner"] as const) : []),
        ...(own.kind === "shared" ? (["shared_id"] as const) : []),
      ]),
    ],
  };
}

type Plan = {
  context: ReviewContext;
  target: VenueState | null;
  mode: RefMode;
  replaced: string[];
  blocks: SettlementBlock[];
  warnings: SettlementWarning[];
  confirmation: string;
};

async function newVenueBlocks(
  ctx: QueryCtx,
  { record, own, near }: ReviewContext,
): Promise<SettlementBlock[]> {
  if (record === null) return [];
  const older = await isOutdated(
    ctx,
    near.map(({ place }) => place._id),
    record.source,
    record.observedAt,
  );
  return [
    ...(older ? (["older_than_venue"] as const) : []),
    ...(record.provider === record.source ? [] : (["secondary_id"] as const)),
    ...(record.seenAt > record.observedAt
      ? (["left_out_by_source"] as const)
      : []),
    ...(own?.kind === "owned" ? (["id_already_held"] as const) : []),
  ];
}

async function targetBlocks(
  ctx: QueryCtx,
  { record, own }: ReviewContext,
  target: VenueState,
): Promise<SettlementBlock[]> {
  const blocks: SettlementBlock[] = [];
  const blocked = await venueBlock(ctx, target, "target");
  if (blocked !== null) return [blocked];
  if (record === null) return [];
  const { place } = target;
  if (own?.kind === "owned" && own.place._id !== place._id)
    blocks.push("held_by_another_venue");
  if (distanceKm(place, record) > CITY_CONFIRM_KM) blocks.push("too_far");
  if (await isOutdated(ctx, [place._id], record.source, record.seenAt))
    blocks.push("older_than_venue");
  return blocks;
}

function idChoice(
  { record, own }: ReviewContext,
  { place, refs }: VenueState,
  id: Settlement["id"],
): { mode: RefMode; replaced: string[]; undecided: boolean } {
  if (record === null)
    return { mode: "attach", replaced: [], undecided: false };
  const mine = refs.filter(({ provider }) => provider === record.provider);
  const others = activeRef(place, mine, record.provider).filter(
    (ref) => ref !== record.ref,
  );
  if (others.length === 0 && own?.row?.state !== "retired")
    return { mode: "attach", replaced: [], undecided: false };
  if (id === undefined)
    return { mode: "attach", replaced: [], undecided: true };
  return id === "keep"
    ? { mode: "retire", replaced: [], undecided: false }
    : { mode: "replace", replaced: others, undecided: false };
}

function isFull(
  { record, own }: ReviewContext,
  { place, refs }: VenueState,
  replaced: readonly string[],
): boolean {
  if (record === null) return false;
  const held = new Set(
    refs
      .filter(({ provider }) => provider === record.provider)
      .map(({ ref }) => ref),
  );
  const isNew = own?.row?.placeId !== place._id;
  const implied = replaced.filter((ref) => !held.has(ref)).length;
  return held.size + (isNew ? 1 : 0) + implied > MAX_REFS_PER_PROVIDER;
}

async function warningsOf(
  ctx: QueryCtx,
  { record, near, candidates }: ReviewContext,
  target: VenueState | null,
): Promise<SettlementWarning[]> {
  if (record === null) return [];
  const several: SettlementWarning[] = (await fitsSeveralCities(
    ctx,
    cityEvidence(record),
  ))
    ? ["several_cities"]
    : [];
  if (target === null)
    return [
      ...several,
      ...(near.length > 0 ? (["another_nearby"] as const) : []),
      ...(candidates.some(({ _id }) => near.every((n) => n.place._id !== _id))
        ? (["suggested_elsewhere"] as const)
        : []),
    ];
  const { place } = target;
  const cityId = await cityOf(ctx, record);
  const { countryCode } = record;
  return [
    ...(distanceKm(place, record) > SAME_PLACE_KM
      ? (["far_apart"] as const)
      : []),
    ...(foldedSearchName(place.name) === record.searchName
      ? []
      : (["other_name"] as const)),
    ...(kindsClash(place.kind, record.kind)
      ? (["different_kind"] as const)
      : []),
    ...((await locationsClash(ctx, place, { cityId, countryCode }))
      ? (["other_city"] as const)
      : []),
    ...several,
    ...(near.some((row) => row.place._id !== place._id)
      ? (["another_nearby"] as const)
      : []),
  ];
}

export async function planSettlement(
  ctx: QueryCtx,
  settlement: Settlement,
): Promise<Plan> {
  const { reviewId, choice, placeId, id } = settlement;
  const wellFormed =
    choice === "existing"
      ? placeId !== undefined
      : placeId === undefined && id === undefined;
  if (!wellFormed)
    throw new Error("Name one existing venue, or say that the record is new");
  const review = await ctx.db.get(reviewId);
  if (review === null) throw new Error("Review not found");
  const context = await reviewContext(ctx, review);
  const place = placeId === undefined ? null : await ctx.db.get(placeId);
  const target = place === null ? null : await venueState(ctx, place);
  const { record } = context;
  const blocks = new Set(context.blocks);
  let mode: RefMode = "attach";
  let replaced: string[] = [];
  if (choice === "new")
    (await newVenueBlocks(ctx, context)).forEach((b) => blocks.add(b));
  else if (target === null) blocks.add("missing");
  else {
    (await targetBlocks(ctx, context, target)).forEach((b) => blocks.add(b));
    const chosen = idChoice(context, target, id);
    if (chosen.undecided) blocks.add("choose_id");
    ({ mode, replaced } = chosen);
    if (isFull(context, target, replaced)) blocks.add("too_many_references");
    if (record !== null)
      for (const ref of replaced) {
        const held = await ownership(ctx, record.provider, ref);
        if (held.kind !== "owned" || held.place._id !== target.place._id)
          blocks.add("shared_id");
      }
  }
  const { siblings, candidates, near, own } = context;
  const warnings = [...blocks].some(isVenueBlock)
    ? []
    : await warningsOf(ctx, context, target);
  return {
    context,
    target,
    mode,
    replaced,
    blocks: [...blocks],
    warnings,
    confirmation: await batchDigest([
      "settle",
      reviewId,
      choice,
      placeId ?? null,
      id ?? null,
      review,
      siblings,
      candidates,
      near.map((row) => row.place),
      target,
      own?.row ?? null,
      record === null ? null : ((await cityOf(ctx, record)) ?? null),
      warnings,
    ]),
  };
}

async function insertVenue(
  ctx: MutationCtx,
  record: StoredRecord,
): Promise<Id<"places">> {
  const { name, city, lat, lng, source, provider, ref, observedAt } = record;
  const { countryCode, region, kind } = record;
  const type = kind === undefined ? {} : { kind };
  const area = {
    ...(countryCode === undefined ? {} : { countryCode }),
    ...(region === undefined ? {} : { region }),
  };
  const cityId = await cityOf(ctx, record);
  const address = {
    city,
    ...area,
    ...(cityId === undefined ? {} : { cityId }),
  };
  const placeId = await ctx.db.insert("places", {
    name,
    searchName: record.searchName,
    lat,
    lng,
    ...address,
    ...type,
    ...(source === "overture" ? { source } : {}),
    status: "catalog",
    addedAt: Date.now(),
  });
  await requireProviderRef(ctx, {
    placeId,
    provider,
    ref,
    mode: "attach",
    matchedBy: "editor",
    release: observedAt,
  });
  const venue = await ctx.db.get(placeId);
  if (venue === null) throw new Error("Place not found");
  await proposeGroups(ctx, venue, {
    source,
    observedAt,
    ref,
    groups: [
      { field: "identity", values: { name } },
      { field: "point", values: { lat, lng } },
      { field: "address", values: address },
      ...(kind === undefined ? [] : [{ field: "type", values: type }]),
    ],
  });
  if (cityId === undefined)
    await recordReview(ctx, {
      reason: "unknown_city",
      provider,
      ref,
      placeIds: [placeId],
      record: {
        name,
        city,
        ...area,
        ...type,
        searchName: record.searchName,
        lat,
        lng,
        proposedSource: source,
        proposedObservedAt: observedAt,
      },
    });
  return placeId;
}

export async function applySettlement(
  ctx: MutationCtx,
  { reviewId, choice, id }: Settlement,
  { context, target, mode, replaced, confirmation }: Plan,
  reason: string,
): Promise<Doc<"placeReviewDecisions">> {
  const { record, siblings, candidates, near } = context;
  if (record === null) throw new Error("The review has no record");
  const { provider, ref, lat, lng, observedAt, source } = record;
  const now = Date.now();
  let placeId = target?.place._id;
  if (placeId === undefined) placeId = await insertVenue(ctx, record);
  else {
    await setEditorsRef(
      ctx,
      {
        placeId,
        provider,
        ref,
        mode,
        release: provider === source ? observedAt : undefined,
      },
      replaced,
    );
  }
  for (const { _id } of siblings)
    await ctx.db.patch(_id, { status: "resolved", resolvedAt: now });
  const held = await ownership(ctx, provider, ref);
  if (held.kind !== "owned" || held.place._id !== placeId || !held.row)
    throw new Error("The id did not reach the chosen venue");
  const decisionId = await ctx.db.insert("placeReviewDecisions", {
    reviewId,
    closedReviewIds: siblings.map(({ _id }) => _id),
    provider,
    ref,
    choice,
    ...(id === undefined ? {} : { id }),
    placeId,
    refState: held.row.state,
    replacedRefs: replaced,
    consideredIds: [
      ...new Set(
        [...candidates, ...near.map(({ place }) => place)].map(
          ({ _id }) => _id,
        ),
      ),
    ],
    lat,
    lng,
    observedAt,
    reason,
    confirmation,
    decidedAt: now,
  });
  const decision = await ctx.db.get(decisionId);
  if (decision === null) throw new Error("Decision not found");
  return decision;
}
