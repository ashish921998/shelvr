import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { MatchReviewReason, Provider } from "./placeRefFields";

type Place = Doc<"places">;
type Ref = Doc<"placeProviderRefs">;
const MIRRORS = {
  apple: { field: "appleId", index: "by_apple_id" },
  overture: { field: "overtureId", index: "by_overture_id" },
} as const satisfies Partial<
  Record<Provider, { field: keyof Place; index: string }>
>;

export type MirroredProvider = keyof typeof MIRRORS;

export const MIRRORED_PROVIDERS = Object.keys(MIRRORS) as MirroredProvider[];

export const isMirrored = (provider: Provider): provider is MirroredProvider =>
  provider in MIRRORS;

export const MAX_REVIEW_PLACES = 5;
export const MAX_MIRROR_HOLDERS = 25;
export const MAX_REFS_PER_PROVIDER = 50;
const MAX_REF_LENGTH = 200;
const MAX_OPEN_REVIEWS = 40;
const MAX_SHARED_REVIEWS = 20;

export type Canonical =
  | { kind: "place"; place: Place }
  | { kind: "missing" }
  | { kind: "broken_merge"; row: Place };

export async function canonicalPlace(
  ctx: QueryCtx,
  id: Id<"places">,
): Promise<Canonical> {
  const row = await ctx.db.get(id);
  if (row === null) return { kind: "missing" };
  if (row.mergedInto === undefined) return { kind: "place", place: row };
  if (row.mergedInto === row._id) return { kind: "broken_merge", row };
  const target = await ctx.db.get(row.mergedInto);
  return target === null || target.mergedInto !== undefined
    ? { kind: "broken_merge", row }
    : { kind: "place", place: target };
}

export function mirrorOf(place: Place, provider: Provider): string | undefined {
  return isMirrored(provider) ? place[MIRRORS[provider].field] : undefined;
}

export async function mirrorHolders(
  ctx: QueryCtx,
  provider: Provider,
  ref: string,
): Promise<Place[]> {
  if (!isMirrored(provider)) return [];
  const { field, index } = MIRRORS[provider];
  return await ctx.db
    .query("places")
    .withIndex(index, (q) => q.eq(field, ref))
    .take(MAX_MIRROR_HOLDERS + 1);
}

export async function refRows(
  ctx: QueryCtx,
  provider: Provider,
  ref: string,
): Promise<Ref[]> {
  return await ctx.db
    .query("placeProviderRefs")
    .withIndex("by_provider_and_ref", (q) =>
      q.eq("provider", provider).eq("ref", ref),
    )
    .take(2);
}

type Held = { holders: Place[]; row: Ref | undefined };

export type Ownership = Held &
  (
    | { kind: "free" }
    | { kind: "owned"; place: Place }
    | { kind: "shared" | "broken"; places: Place[] }
  );

export type Claim = {
  claimant?: Place;
  alias?: { from: Id<"places">; to: Place };
};

export async function ownership(
  ctx: QueryCtx,
  provider: Provider,
  ref: string,
  { claimant, alias }: Claim = {},
): Promise<Ownership> {
  const refs = await refRows(ctx, provider, ref);
  const found = await mirrorHolders(ctx, provider, ref);
  const places = new Map<Id<"places">, Place>(
    claimant === undefined ? [] : [[claimant._id, claimant]],
  );
  let broken = refs.length > 1;
  for (const raw of [
    ...refs.map((row) => row.placeId),
    ...found.map((row) => row._id),
  ]) {
    const canonical = await canonicalPlace(ctx, raw);
    if (canonical.kind !== "place") broken = true;
    else if (canonical.place._id === alias?.from)
      places.set(alias.to._id, alias.to);
    else places.set(canonical.place._id, canonical.place);
  }
  const held = {
    holders: found.slice(0, MAX_MIRROR_HOLDERS),
    row: refs.at(0),
  };
  const owners = [...places.values()];
  if (broken) return { kind: "broken", places: owners, ...held };
  if (owners.length > 1 || found.length > MAX_MIRROR_HOLDERS)
    return { kind: "shared", places: owners, ...held };
  const [place] = owners;
  return place === undefined
    ? { kind: "free", ...held }
    : { kind: "owned", place, ...held };
}

export function reviewOf(
  provider: Provider,
  ref: string,
  own: Exclude<Ownership, { kind: "free" }>,
  record?: ImportRecord,
): ReviewDraft {
  return {
    reason: own.kind === "shared" ? "possible_duplicate" : "provider_conflict",
    provider,
    ref,
    placeIds: (own.kind === "owned" ? [own.place] : own.places).map(
      (place) => place._id,
    ),
    record,
  };
}

export type MirrorVerdict =
  | { kind: "laterHolder" | "invalid" | "broken" }
  | { kind: "shared"; owners: number; review: ReviewDraft; reviewed: boolean }
  | { kind: "unique"; place: Place; row: Ref | undefined };

export async function mirrorVerdict(
  ctx: QueryCtx,
  holder: Place,
  provider: Provider,
  ref: string,
): Promise<MirrorVerdict> {
  const own = await ownership(ctx, provider, ref);
  if (own.kind === "free" || own.holders.at(0)?._id !== holder._id)
    return { kind: "laterHolder" };
  if (!validRef(ref)) return { kind: "invalid" };
  if (own.kind === "broken") return { kind: "broken" };
  if (own.kind === "owned")
    return { kind: "unique", place: own.place, row: own.row };
  const review = reviewOf(provider, ref, own);
  const open = await openReview(ctx, provider, ref, review.reason, "any");
  return {
    kind: "shared",
    owners: own.places.length,
    review,
    reviewed: open !== null,
  };
}

export async function refsOf(
  ctx: QueryCtx,
  placeId: Id<"places">,
  provider: Provider,
): Promise<Ref[]> {
  return await ctx.db
    .query("placeProviderRefs")
    .withIndex("by_place_and_provider", (q) =>
      q.eq("placeId", placeId).eq("provider", provider),
    )
    .take(MAX_REFS_PER_PROVIDER + 1);
}

export async function placeRefs(
  ctx: QueryCtx,
  placeId: Id<"places">,
  provider: Provider,
): Promise<Ref[]> {
  const rows = await refsOf(ctx, placeId, provider);
  if (rows.length > MAX_REFS_PER_PROVIDER)
    throw new Error("Too many provider references on one place");
  return rows;
}

export function activeRef(place: Place, refs: Ref[], provider: Provider) {
  const active = refs
    .filter((row) => row.state === "active")
    .map((row) => row.ref);
  if (active.length) return active;
  const mirror = mirrorOf(place, provider);
  const retired = refs.some((row) => row.ref === mirror);
  return mirror === undefined || retired ? [] : [mirror];
}

async function isCurrent(
  ctx: QueryCtx,
  place: Place,
  provider: Provider,
  ref: string,
) {
  const refs = await placeRefs(ctx, place._id, provider);
  return activeRef(place, refs, provider).includes(ref);
}

export type IdMatch =
  | { kind: "free" }
  | { kind: "current" | "retired"; place: Place; byEditor: boolean }
  | { kind: "conflict"; review: ReviewDraft };

export async function matchId(
  ctx: QueryCtx,
  provider: Provider,
  ref: string,
  record?: ImportRecord,
): Promise<IdMatch> {
  const own = await ownership(ctx, provider, ref);
  if (own.kind === "free") return { kind: "free" };
  if (own.kind !== "owned")
    return { kind: "conflict", review: reviewOf(provider, ref, own, record) };
  const current = await isCurrent(ctx, own.place, provider, ref);
  return {
    kind: current ? "current" : "retired",
    place: own.place,
    byEditor: own.row?.matchedBy === "editor",
  };
}

export function matchedPlaces(match: IdMatch): Id<"places">[] {
  if (match.kind === "free") return [];
  return match.kind === "conflict" ? match.review.placeIds : [match.place._id];
}

export type ImportId = { provider: Provider; ref: string };

export type ImportTarget =
  | { kind: "insert" }
  | { kind: "write" | "lookup"; place: Place }
  | { kind: "pair"; places: [Place, Place] }
  | { kind: "conflict"; reviews: ReviewDraft[] };

export type Match = ImportId & IdMatch;

export async function matchIds(
  ctx: QueryCtx,
  ids: ImportId[],
  record?: ImportRecord,
): Promise<Match[]> {
  const matches: Match[] = [];
  for (const id of ids)
    matches.push({
      ...id,
      ...(await matchId(ctx, id.provider, id.ref, record)),
    });
  return matches;
}

export function importTarget(
  matches: Match[],
  record?: ImportRecord,
): ImportTarget {
  const reviews = matches.flatMap((match) =>
    match.kind === "conflict" ? [match.review] : [],
  );
  if (reviews.length) return { kind: "conflict", reviews };
  const held = matches.filter(
    (match) => match.kind !== "free" && match.kind !== "conflict",
  );
  const venues = new Map(held.map((match) => [match.place._id, match.place]));
  const [first, second] = [...venues.values()];
  if (first === undefined) return { kind: "insert" };
  const stale = held.find((match) => match.kind === "retired");
  const refuse = (match: ImportId): ImportTarget => ({
    kind: "conflict",
    reviews: [
      {
        reason: "provider_conflict",
        provider: match.provider,
        ref: match.ref,
        placeIds: [...venues.keys()],
        record,
      },
    ],
  });
  if (second !== undefined)
    return stale ? refuse(stale) : { kind: "pair", places: [first, second] };
  if (held.some((match) => match.kind === "current"))
    return { kind: "write", place: first };
  return stale && held.length < matches.length
    ? refuse(stale)
    : { kind: "lookup", place: first };
}

export type ImportRecord = Pick<
  Doc<"placeMatchReviews">,
  | "name"
  | "city"
  | "countryCode"
  | "region"
  | "kind"
  | "searchName"
  | "lat"
  | "lng"
  | "proposedSource"
  | "proposedRef"
  | "proposedObservedAt"
>;

export const senderOf = ({
  provider,
  ref,
  proposedSource,
  proposedRef,
}: Pick<
  Doc<"placeMatchReviews">,
  "provider" | "ref" | "proposedSource" | "proposedRef"
>): string | undefined =>
  proposedRef ?? (provider === proposedSource ? ref : undefined);

export const wholeRecord = (record?: ImportRecord): Partial<ImportRecord> =>
  record === undefined
    ? {}
    : {
        city: undefined,
        countryCode: undefined,
        region: undefined,
        kind: undefined,
        ...record,
      };

export type ReviewDraft = {
  reason: MatchReviewReason;
  provider: Provider;
  ref: string;
  placeIds: Id<"places">[];
  record?: ImportRecord;
};

const openReviewsOf = (ctx: QueryCtx, provider: Provider, ref: string) =>
  ctx.db
    .query("placeMatchReviews")
    .withIndex("by_provider_and_ref_and_status", (q) =>
      q.eq("provider", provider).eq("ref", ref).eq("status", "open"),
    );

export const openReviews = (ctx: QueryCtx, provider: Provider, ref: string) =>
  openReviewsOf(ctx, provider, ref).take(MAX_OPEN_REVIEWS);

type ReviewSource = Doc<"placeMatchReviews">["proposedSource"];

export async function openReview(
  ctx: QueryCtx,
  provider: Provider,
  ref: string,
  reason: MatchReviewReason,
  source: ReviewSource | "any",
): Promise<Doc<"placeMatchReviews"> | null> {
  for await (const row of openReviewsOf(ctx, provider, ref))
    if (
      row.reason === reason &&
      (source === "any" || row.proposedSource === source)
    )
      return row;
  return null;
}

async function reviewToUpdate(
  ctx: QueryCtx,
  { provider, ref, reason, record }: ReviewDraft,
) {
  const sender = senderOf({ provider, ref, ...record });
  const open = await openReviews(ctx, provider, ref);
  const same = open.filter(
    (row) =>
      row.reason === reason && row.proposedSource === record?.proposedSource,
  );
  const own = same.find((row) => senderOf(row) === sender);
  if (own) return { review: own, isOwn: true };
  const unnamed = same.find((row) => senderOf(row) === undefined);
  if (unnamed) return { review: unnamed, isOwn: true };
  return {
    review: open.length < MAX_SHARED_REVIEWS ? undefined : same[0],
    isOwn: false,
  };
}

export async function recordReview(
  ctx: MutationCtx,
  draft: ReviewDraft,
): Promise<{ reviewId: Id<"placeMatchReviews">; opened: boolean }> {
  const { review: open, isOwn } = await reviewToUpdate(ctx, draft);
  const placeIds = [
    ...new Set([...draft.placeIds, ...(open?.placeIds ?? [])]),
  ].slice(0, MAX_REVIEW_PLACES);
  if (open) {
    const sent = draft.record?.proposedObservedAt ?? -Infinity;
    const held = open.proposedObservedAt ?? -Infinity;
    const names = draft.record?.proposedRef !== undefined;
    const isCurrent = names && sent >= held;
    const record = isCurrent && isOwn ? wholeRecord(draft.record) : {};
    const changed = Object.entries(record).filter(
      ([field, value]) => open[field as keyof ImportRecord] !== value,
    );
    const fields = {
      ...Object.fromEntries(changed),
      ...(placeIds.some((id, i) => id !== open.placeIds[i])
        ? { placeIds }
        : {}),
    };
    if (Object.keys(fields).length > 0) await ctx.db.patch(open._id, fields);
    return { reviewId: open._id, opened: false };
  }
  const reviewId = await ctx.db.insert("placeMatchReviews", {
    reason: draft.reason,
    placeIds,
    provider: draft.provider,
    ref: draft.ref,
    ...draft.record,
    status: "open",
    createdAt: Date.now(),
  });
  return { reviewId, opened: true };
}

export type RefMode = "attach" | "replace" | "retire";

export type RefRequest = {
  placeId: Id<"places">;
  provider: Provider;
  ref: string;
  mode: RefMode;
  matchedBy: Ref["matchedBy"];
  release?: number;
  record?: ImportRecord;
};

type Write =
  | { kind: "insert"; ref: string; state: Ref["state"]; newestRelease?: number }
  | { kind: "patch"; id: Id<"placeProviderRefs">; fields: Partial<Ref> };

export type RefPlan =
  | { kind: "conflict"; review: ReviewDraft }
  | {
      kind: "apply";
      request: RefRequest;
      state: Ref["state"];
      existing: Ref | undefined;
      writes: Write[];
      mirror: string | undefined;
      strays: Id<"places">[];
    };

export function validRef(ref: string) {
  return ref.length > 0 && ref.length <= MAX_REF_LENGTH && ref === ref.trim();
}

function targetState(
  request: RefRequest,
  existing: Ref | undefined,
  active: string[],
): Ref["state"] | "conflict" {
  if (request.mode === "retire") return "retired";
  if (request.mode === "replace") return "active";
  const others = active.filter((ref) => ref !== request.ref);
  if (existing === undefined) return others.length ? "conflict" : "active";
  const moved = existing.placeId !== request.placeId;
  return moved && existing.state === "active" && others.length
    ? "retired"
    : existing.state;
}

function conflict(review: ReviewDraft): RefPlan {
  return { kind: "conflict", review };
}

async function impliedRetirement(
  ctx: QueryCtx,
  request: RefRequest,
  implied: string,
): Promise<Write | ReviewDraft> {
  const own = await ownership(ctx, request.provider, implied);
  return own.kind === "free" ||
    (own.kind === "owned" && own.place._id === request.placeId)
    ? { kind: "insert", ref: implied, state: "retired" }
    : reviewOf(request.provider, implied, own);
}

export async function planProviderRef(
  ctx: QueryCtx,
  request: RefRequest,
): Promise<RefPlan> {
  const { placeId, provider, ref } = request;
  if (!validRef(ref)) throw new Error("Invalid provider reference");
  const self = await canonicalPlace(ctx, placeId);
  if (self.kind !== "place" || self.place._id !== placeId)
    throw new Error("Provider references belong to a surviving place");
  const place = self.place;
  const own = await ownership(ctx, provider, ref, { claimant: place });
  if (own.kind === "shared" || own.kind === "broken")
    return conflict(reviewOf(provider, ref, own, request.record));
  const existing = own.row;
  const refs = await placeRefs(ctx, place._id, provider);
  const active = activeRef(place, refs, provider);
  const state = targetState(request, existing, active);
  if (state === "conflict")
    return conflict({
      reason: "provider_conflict",
      provider,
      ref,
      placeIds: [place._id],
      record: request.record,
    });

  const writes: Write[] = [];
  const newer =
    request.release !== undefined &&
    newestRelease(existing ? [existing] : []) < request.release;
  const stamp = newer ? { newestRelease: request.release } : {};
  if (existing === undefined)
    writes.push({ kind: "insert", ref, state, ...stamp });
  else if (newer || existing.state !== state || existing.placeId !== place._id)
    writes.push({
      kind: "patch",
      id: existing._id,
      fields: { state, placeId: place._id, ...stamp },
    });
  if (state === "active") {
    for (const row of refs)
      if (row.state === "active" && row.ref !== ref)
        writes.push({
          kind: "patch",
          id: row._id,
          fields: { state: "retired" },
        });
    const implied = active.find(
      (value) => value !== ref && !refs.some((row) => row.ref === value),
    );
    if (implied !== undefined) {
      const write = await impliedRetirement(ctx, request, implied);
      if (!("kind" in write)) return conflict(write);
      writes.push(write);
    }
  }
  const gained =
    writes.filter((write) => write.kind === "insert").length +
    (existing !== undefined && existing.placeId !== place._id ? 1 : 0);
  if (refs.length + gained > MAX_REFS_PER_PROVIDER)
    return conflict({
      reason: "provider_conflict",
      provider,
      ref,
      placeIds: [place._id],
      record: request.record,
    });
  return {
    kind: "apply",
    request,
    state,
    existing,
    writes,
    mirror:
      isMirrored(provider) &&
      state === "active" &&
      mirrorOf(place, provider) !== ref
        ? ref
        : undefined,
    strays: own.holders
      .filter((holder) => holder._id !== place._id)
      .map((holder) => holder._id),
  };
}

export type RefOutcome =
  | { kind: "unchanged"; refId: Id<"placeProviderRefs"> }
  | { kind: "written"; refId: Id<"placeProviderRefs"> }
  | {
      kind: "conflict";
      reviewId: Id<"placeMatchReviews">;
    };

export async function applyRefPlan(
  ctx: MutationCtx,
  plan: RefPlan,
): Promise<RefOutcome> {
  if (plan.kind === "conflict") {
    const { reviewId } = await recordReview(ctx, plan.review);
    return { kind: "conflict", reviewId };
  }
  const { request, existing, writes, mirror, strays } = plan;
  const { placeId, provider, ref, matchedBy } = request;
  const matchedAt = Date.now();
  let refId = existing?._id;
  for (const write of writes) {
    if (write.kind === "patch") {
      await ctx.db.patch(write.id, write.fields);
      continue;
    }
    const id = await ctx.db.insert("placeProviderRefs", {
      placeId,
      provider,
      ref: write.ref,
      state: write.state,
      matchedBy,
      matchedAt,
      newestRelease: write.newestRelease,
    });
    if (write.ref === ref) refId = id;
  }
  if (isMirrored(provider)) {
    const { field } = MIRRORS[provider];
    if (mirror !== undefined) await ctx.db.patch(placeId, { [field]: mirror });
    for (const stray of strays)
      await ctx.db.patch(stray, { [field]: undefined });
  }
  if (refId === undefined)
    throw new Error("Provider reference was not written");
  const changed =
    writes.length > 0 || mirror !== undefined || strays.length > 0;
  return { kind: changed ? "written" : "unchanged", refId };
}

export async function setProviderRef(
  ctx: MutationCtx,
  request: RefRequest,
): Promise<RefOutcome> {
  return await applyRefPlan(ctx, await planProviderRef(ctx, request));
}

export async function setEditorsRef(
  ctx: MutationCtx,
  request: Omit<RefRequest, "matchedBy">,
  replaced: readonly string[] = [],
): Promise<void> {
  const matched = { matchedBy: "editor" as const, matchedAt: Date.now() };
  await requireProviderRef(ctx, { ...request, matchedBy: "editor" });
  for (const ref of [request.ref, ...replaced])
    for (const row of await refRows(ctx, request.provider, ref))
      await ctx.db.patch(row._id, matched);
}

export async function requireProviderRef(
  ctx: MutationCtx,
  request: RefRequest,
): Promise<Id<"placeProviderRefs">> {
  const outcome = await setProviderRef(ctx, request);
  if (outcome.kind === "conflict")
    throw new Error("Conflicting catalog place identifiers");
  return outcome.refId;
}

export function newestRelease(refs: readonly Ref[]): number {
  return Math.max(...refs.map((row) => row.newestRelease ?? -Infinity));
}

export async function refToStamp(
  ctx: QueryCtx,
  provider: Provider,
  ref: string,
  observedAt: number,
): Promise<Ref | undefined> {
  const [row] = await refRows(ctx, provider, ref);
  return row && newestRelease([row]) < observedAt ? row : undefined;
}
