import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { liveOwner } from "./auth";
import { CITY_CONFIRM_KM, locationsClash } from "./cityResolution";
import { paging } from "./countScan";
import {
  carryFieldHistory,
  carryValueConflicts,
  openConflictsOf,
} from "./fieldProvenanceWrite";
import { batchDigest } from "./openDataset";
import { kindsClash } from "./placeMatcher";
import type { MovedId, ProviderId } from "./placeMergeFields";
import { PROVIDERS } from "./placeRefFields";
import {
  activeRef,
  canonicalPlace,
  MAX_REFS_PER_PROVIDER,
  MIRRORED_PROVIDERS,
  mirrorOf,
  openReviews,
  ownership,
  type Ownership,
  recordReview,
  setEditorsRef,
} from "./providerRefs";
import { distanceKm, SAME_PLACE_KM } from "./trip";
import {
  MAX_HISTORY,
  MAX_REDIRECTS,
  type VenueBlock,
  venueBlock,
  venueState,
  type VenueState,
} from "./venueChecks";

type Place = Doc<"places">;
type Merge = Doc<"placeMerges">;
type Held = Omit<MovedId, "now">;

const LINK_PAGE = 50;
const REVIEW_PAGE = 100;

export type PairBlock =
  | "same_venue"
  | "too_far"
  | "broken_owner"
  | "id_claimed_elsewhere"
  | "too_many_references"
  | "too_many_redirects"
  | "too_much_history"
  | "choose_ids";

export const PAIR_ADVICE: Record<PairBlock, string> = {
  same_venue: "A venue cannot be merged into itself",
  too_far: "The venues are more than 50 km apart",
  broken_owner:
    "An id of these venues rests on a broken merge or has two references. Run tools/place-visibility.mjs audit",
  id_claimed_elsewhere:
    "A third venue also holds an id that this merge would move or retire. Settle that first, or keep the other id",
  too_many_references: "The venue would hold more than 50 ids of one provider",
  too_many_redirects:
    "More than 50 venues would point to the one that stays, and later checks could not read them all",
  too_much_history:
    "The venue that stays would hold more field history than later checks can read",
  choose_ids:
    "Both venues have a current id of one provider. Pass --keep=<provider>:<id> for each one in collisions",
};

export type MergeWarning = "far_apart" | "different_kind" | "different_city";
export type Collision = {
  provider: ProviderId["provider"];
  survivor: string;
  loser: string;
};
export type MergeBlock = {
  venue: "survivor" | "loser" | "pair";
  reason: VenueBlock | PairBlock;
};
export type MergeTarget = {
  survivorId: Id<"places">;
  loserId: Id<"places">;
  keep: ProviderId[];
};

export type MergePlan = {
  survivor: VenueState | null;
  loser: VenueState | null;
  blocks: MergeBlock[];
  warnings: MergeWarning[];
  collisions: Collision[];
  moved: MovedId[];
  replaced: ProviderId[];
  confirmation: string;
};

const keyOf = ({ provider, ref }: ProviderId) => `${provider} ${ref}`;

export const sortedIds = (ids: readonly ProviderId[]) =>
  ids
    .map(({ provider, ref }) => ({ provider, ref }))
    .sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1));

async function heldBy(
  ctx: QueryCtx,
  { place, refs }: Pick<VenueState, "place" | "refs">,
): Promise<Held[]> {
  const held: Held[] = refs.map((row) => ({
    provider: row.provider,
    ref: row.ref,
    from: place._id,
    was: row.state,
    matchedBy: row.matchedBy,
    matchedAt: row.matchedAt,
  }));
  for (const provider of MIRRORED_PROVIDERS) {
    const ref = mirrorOf(place, provider);
    if (
      ref !== undefined &&
      !held.some((row) => row.provider === provider && row.ref === ref)
    )
      held.push({ provider, ref, from: place._id, was: "mirror" });
  }
  return held;
}

async function idsToMove(ctx: QueryCtx, loser: VenueState): Promise<Held[]> {
  const ids = new Map<string, Held>();
  for (const venue of [
    loser,
    ...(await Promise.all(
      loser.redirects.map(async (place) => await venueState(ctx, place)),
    )),
  ])
    for (const id of await heldBy(ctx, venue)) {
      const known = ids.get(keyOf(id));
      if (known === undefined || known.was === "mirror") ids.set(keyOf(id), id);
    }
  return [...ids.values()];
}

function ownerBlock(
  own: Ownership,
  survivorId: Id<"places">,
): PairBlock | "shared" | null {
  if (own.kind === "broken" || own.kind === "free") return "broken_owner";
  if (own.kind === "owned")
    return own.place._id === survivorId ? null : "broken_owner";
  return own.row === undefined ? "shared" : "id_claimed_elsewhere";
}

type IdPlan = Pick<MergePlan, "moved" | "replaced" | "collisions"> & {
  blocks: PairBlock[];
};

async function planIds(
  ctx: QueryCtx,
  survivor: VenueState,
  loser: VenueState,
  keep: readonly ProviderId[],
): Promise<IdPlan> {
  const alias = { from: loser.place._id, to: survivor.place };
  const blocks = new Set<PairBlock>();
  const shared = new Set<string>();
  const ids = await idsToMove(ctx, loser);
  for (const id of ids) {
    const own = await ownership(ctx, id.provider, id.ref, { alias });
    const blocked = ownerBlock(own, survivor.place._id);
    if (blocked === "shared") shared.add(keyOf(id));
    else if (blocked !== null) blocks.add(blocked);
  }
  const collisions: Collision[] = [];
  const replaced: ProviderId[] = [];
  const final = new Map<string, string>();
  for (const provider of PROVIDERS) {
    const activeOn = ({ place, refs }: VenueState) =>
      activeRef(
        place,
        refs.filter((row) => row.provider === provider),
        provider,
      ).filter((ref) => !shared.has(keyOf({ provider, ref })));
    const ours = activeOn(survivor);
    const theirs = activeOn(loser);
    if (Math.max(ours.length, theirs.length) > 1) blocks.add("broken_owner");
    const [mine] = ours;
    const [other] = theirs;
    let current = mine ?? other;
    if (mine !== undefined && other !== undefined && mine !== other) {
      collisions.push({ provider, survivor: mine, loser: other });
      const chosen = keep.filter((id) => id.provider === provider);
      const [pick] = chosen;
      if (chosen.length !== 1 || (pick.ref !== mine && pick.ref !== other))
        blocks.add("choose_ids");
      else if (pick.ref === other) {
        current = other;
        replaced.push({ provider, ref: mine });
        const own = await ownership(ctx, provider, mine);
        if (own.kind !== "owned" || own.place._id !== survivor.place._id)
          blocks.add("id_claimed_elsewhere");
      }
    }
    if (current !== undefined) final.set(provider, current);
    const mirror = mirrorOf(survivor.place, provider);
    const held = new Set(
      [
        ...survivor.refs.filter((row) => row.provider === provider),
        ...ids.filter((row) => row.provider === provider),
        ...(mirror === undefined ? [] : [{ ref: mirror }]),
      ].map(({ ref }) => ref),
    );
    if (held.size > MAX_REFS_PER_PROVIDER) blocks.add("too_many_references");
  }
  if (
    keep.some(
      ({ provider }) => !collisions.some((row) => row.provider === provider),
    )
  )
    throw new Error("--keep names a provider whose ids do not collide");
  return {
    blocks: [...blocks],
    collisions,
    replaced,
    moved: ids.map((id) => ({
      ...id,
      now: shared.has(keyOf(id))
        ? "shared"
        : final.get(id.provider) === id.ref
          ? "active"
          : "retired",
    })),
  };
}

async function pairWarnings(
  ctx: QueryCtx,
  survivor: Place,
  loser: Place,
): Promise<MergeWarning[]> {
  return [
    ...(distanceKm(survivor, loser) > SAME_PLACE_KM
      ? (["far_apart"] as const)
      : []),
    ...(kindsClash(survivor.kind, loser.kind)
      ? (["different_kind"] as const)
      : []),
    ...((await locationsClash(ctx, survivor, loser))
      ? (["different_city"] as const)
      : []),
  ];
}

function sizeBlocks(
  survivor: VenueState,
  loser: VenueState,
  conflicts: readonly Doc<"placeMatchReviews">[],
): PairBlock[] {
  const redirects = survivor.redirects.length + loser.redirects.length + 1;
  const history = new Set(
    [
      ...survivor.history,
      ...loser.history,
      ...loser.facts.filter((row) => row.expiresAt !== undefined),
      ...conflicts.map((row) => ({
        field: row.field,
        source: row.proposedSource,
      })),
    ].map(({ field, source }) => `${field} ${source}`),
  );
  return [
    ...(redirects > MAX_REDIRECTS ? (["too_many_redirects"] as const) : []),
    ...(history.size > MAX_HISTORY ? (["too_much_history"] as const) : []),
  ];
}

export async function planMerge(
  ctx: QueryCtx,
  { survivorId, loserId, keep }: MergeTarget,
): Promise<MergePlan> {
  const stateOf = async (id: Id<"places">) => {
    const place = await ctx.db.get(id);
    return place === null ? null : await venueState(ctx, place);
  };
  const survivor = await stateOf(survivorId);
  const loser = await stateOf(loserId);
  const blocks: MergeBlock[] = [];
  if (survivorId === loserId)
    blocks.push({ venue: "pair", reason: "same_venue" });
  for (const [venue, state] of [
    ["survivor", survivor],
    ["loser", loser],
  ] as const) {
    const reason =
      state === null ? "missing" : await venueBlock(ctx, state, venue);
    if (reason !== null) blocks.push({ venue, reason });
  }
  const plan: MergePlan = {
    survivor,
    loser,
    blocks,
    warnings: [],
    collisions: [],
    moved: [],
    replaced: [],
    confirmation: "",
  };
  if (blocks.length > 0 || survivor === null || loser === null) return plan;
  if (distanceKm(survivor.place, loser.place) > CITY_CONFIRM_KM)
    blocks.push({ venue: "pair", reason: "too_far" });
  const ids = await planIds(ctx, survivor, loser, keep);
  const conflicts = await openConflictsOf(ctx, loserId);
  blocks.push(
    ...[...ids.blocks, ...sizeBlocks(survivor, loser, conflicts)].map(
      (reason) => ({ venue: "pair" as const, reason }),
    ),
  );
  const open = [];
  for (const { provider, ref } of ids.moved)
    open.push(await openReviews(ctx, provider, ref));
  return {
    ...plan,
    ...ids,
    blocks,
    warnings: await pairWarnings(ctx, survivor.place, loser.place),
    confirmation: await batchDigest([
      "merge",
      survivorId,
      loserId,
      sortedIds(keep),
      survivor,
      loser,
      ids.moved,
      open,
      conflicts,
    ]),
  };
}

async function moveIds(
  ctx: MutationCtx,
  survivorId: Id<"places">,
  { moved, replaced }: Pick<MergePlan, "moved" | "replaced">,
): Promise<number> {
  let closed = 0;
  const now = Date.now();
  for (const { provider, ref, now: state } of moved) {
    if (state === "shared") {
      const own = await ownership(ctx, provider, ref);
      if (own.kind !== "shared") throw new Error("A shared id changed");
      await recordReview(ctx, {
        reason: "possible_duplicate",
        provider,
        ref,
        placeIds: own.places.map(({ _id }) => _id),
      });
      continue;
    }
    await setEditorsRef(
      ctx,
      {
        placeId: survivorId,
        provider,
        ref,
        mode: state === "active" ? "replace" : "retire",
      },
      state === "active"
        ? replaced.filter((id) => id.provider === provider).map((id) => id.ref)
        : [],
    );
    for (const review of await openReviews(ctx, provider, ref))
      if (review.reason === "possible_duplicate") {
        await ctx.db.patch(review._id, { status: "resolved", resolvedAt: now });
        closed++;
      }
  }
  return closed;
}

export async function applyMerge(
  ctx: MutationCtx,
  { survivorId, loserId, keep }: MergeTarget,
  { loser, moved, replaced, confirmation }: MergePlan,
  reason: string,
): Promise<Id<"placeMerges">> {
  if (loser === null) throw new Error("Place not found");
  const redirects = loser.redirects.map(({ _id }) => _id);
  await ctx.db.patch(loserId, { mergedInto: survivorId, status: "hidden" });
  for (const id of redirects)
    await ctx.db.patch(id, { mergedInto: survivorId });
  const reviewsClosed = await moveIds(ctx, survivorId, { moved, replaced });
  await carryFieldHistory(ctx, loserId, survivorId);
  const now = Date.now();
  return await ctx.db.insert("placeMerges", {
    survivorId,
    loserId,
    keep: sortedIds(keep),
    reason,
    confirmation,
    state: "reviews",
    moved: [...moved],
    replaced,
    redirects,
    linkSource: 0,
    results: { reviewsClosed },
    startedAt: now,
    updatedAt: now,
  });
}

type Step = Pick<Merge, "state" | "linkSource" | "results"> & {
  cursor: string | undefined;
};

const plus = (
  results: Merge["results"],
  counts: Record<string, number>,
): Merge["results"] => {
  const total = { ...results };
  for (const [key, count] of Object.entries(counts))
    total[key] = (total[key] ?? 0) + count;
  return total;
};

async function sweepReviews(ctx: MutationCtx, merge: Merge): Promise<Step> {
  const { page, isDone, continueCursor } = await ctx.db
    .query("placeMatchReviews")
    .withIndex("by_status_and_created_at", (q) => q.eq("status", "open"))
    .paginate(paging(merge.cursor ?? null, REVIEW_PAGE));
  const gone = new Set<Id<"places">>([merge.loserId, ...merge.redirects]);
  const counts = {
    reviewsRead: page.length,
    reviewsMoved: 0,
    reviewsClosed: 0,
  };
  for (const review of page) {
    if (review.reason === "value_conflict") {
      if (review.placeId === undefined || !gone.has(review.placeId)) continue;
      await carryValueConflicts(ctx, [review], merge.survivorId);
      counts.reviewsClosed++;
      continue;
    }
    if (!review.placeIds.some((id) => gone.has(id))) continue;
    await ctx.db.patch(review._id, {
      placeIds: [
        ...new Set(
          review.placeIds.map((id) => (gone.has(id) ? merge.survivorId : id)),
        ),
      ],
    });
    counts.reviewsMoved++;
  }
  return {
    state: isDone ? "links" : "reviews",
    linkSource: 0,
    results: plus(merge.results, counts),
    cursor: isDone ? undefined : continueCursor,
  };
}

async function moveLinks(ctx: MutationCtx, merge: Merge): Promise<Step> {
  const sources = [merge.loserId, ...merge.redirects];
  const source = sources[merge.linkSource];
  const { page, isDone, continueCursor } = await ctx.db
    .query("savePlaceLinks")
    .withIndex("by_place_and_user", (q) => q.eq("placeId", source))
    .paginate(paging(merge.cursor ?? null, LINK_PAGE));
  const counts = { linksMoved: 0, linksOfDeletedAccounts: 0, linksToCheck: 0 };
  const live = new Map<Id<"users">, boolean>();
  for (const { _id, userId, matchedRef } of page) {
    const isLive = live.get(userId) ?? (await liveOwner(ctx, userId)) !== null;
    live.set(userId, isLive);
    if (!isLive) {
      counts.linksOfDeletedAccounts++;
      continue;
    }
    await ctx.db.patch(_id, { placeId: merge.survivorId });
    counts.linksMoved++;
    if (!(await namesVenue(ctx, matchedRef, merge.survivorId)))
      counts.linksToCheck++;
  }
  const last = merge.linkSource === sources.length - 1;
  return {
    state: isDone && last ? "completed" : "links",
    linkSource: isDone && !last ? merge.linkSource + 1 : merge.linkSource,
    results: plus(merge.results, counts),
    cursor: isDone ? undefined : continueCursor,
  };
}

async function namesVenue(
  ctx: QueryCtx,
  matchedRef: Doc<"savePlaceLinks">["matchedRef"],
  placeId: Id<"places">,
): Promise<boolean> {
  if (matchedRef === undefined) return false;
  const own = await ownership(ctx, matchedRef.provider, matchedRef.ref);
  return own.kind === "owned" && own.place._id === placeId;
}

export async function advanceMerge(
  ctx: MutationCtx,
  merge: Merge,
): Promise<Merge> {
  if (merge.state === "completed") return merge;
  const target = await canonicalPlace(ctx, merge.loserId);
  if (target.kind !== "place" || target.place._id !== merge.survivorId)
    throw new Error("The merged venue no longer points to its survivor");
  const step =
    merge.state === "reviews"
      ? await sweepReviews(ctx, merge)
      : await moveLinks(ctx, merge);
  const now = Date.now();
  const fields = {
    ...step,
    updatedAt: now,
    ...(step.state === "completed" ? { finishedAt: now } : {}),
  };
  await ctx.db.patch(merge._id, fields);
  return { ...merge, ...fields };
}
