import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { zeroOf } from "./counterReadiness";
import type { Provider } from "./placeRefFields";
import {
  applyRefPlan,
  mirrorOf,
  openReview,
  ownersReview,
  planProviderRef,
  recordReview,
  type RefPlan,
  type ReviewDraft,
  refOwners,
  validRef,
} from "./providerRefs";

const MIRRORED: readonly Provider[] = ["apple", "overture"];

export const BACKFILL_COUNTERS = {
  rows: "info",
  rowsWithIds: "info",
  ids: "info",
  laterHolders: "info",
  refsActive: "info",
  refsRetired: "info",
  refsExisting: "info",
  reviewsNew: "info",
  reviewsExisting: "info",
  brokenOwners: "investigate",
  invalidIds: "investigate",
  conflicts: "investigate",
} as const;

export type BackfillCounts = Record<keyof typeof BACKFILL_COUNTERS, number>;

type Decision =
  | { kind: "count"; counter: keyof BackfillCounts }
  | { kind: "review"; draft: ReviewDraft }
  | { kind: "ref"; plan: RefPlan; counter: keyof BackfillCounts };

async function decide(
  ctx: QueryCtx,
  row: Doc<"places">,
  provider: Provider,
  ref: string,
): Promise<Decision> {
  const owners = await refOwners(ctx, provider, ref);
  if (owners.holders.at(0)?._id !== row._id)
    return { kind: "count", counter: "laterHolders" };
  if (!validRef(ref)) return { kind: "count", counter: "invalidIds" };
  if (owners.broken) return { kind: "count", counter: "brokenOwners" };
  if (owners.places.length > 1 || owners.truncated) {
    const open = await openReview(ctx, provider, ref, "possible_duplicate");
    return open
      ? { kind: "count", counter: "reviewsExisting" }
      : { kind: "review", draft: ownersReview(provider, ref, owners) };
  }
  if (owners.refs.length) return { kind: "count", counter: "refsExisting" };
  const place = owners.places[0];
  const mode = mirrorOf(place, provider) === ref ? "attach" : "retire";
  const plan = await planProviderRef(ctx, {
    place,
    provider,
    ref,
    mode,
    matchedBy: "import",
  });
  return {
    kind: "ref",
    plan,
    counter:
      plan.kind === "conflict"
        ? "conflicts"
        : mode === "attach"
          ? "refsActive"
          : "refsRetired",
  };
}

export async function backfillRow(
  ctx: QueryCtx,
  row: Doc<"places">,
  counts: BackfillCounts,
  apply?: MutationCtx,
): Promise<void> {
  counts.rows++;
  const ids = MIRRORED.flatMap((provider) => {
    const ref = mirrorOf(row, provider);
    return ref === undefined ? [] : [{ provider, ref }];
  });
  if (ids.length) counts.rowsWithIds++;
  for (const { provider, ref } of ids) {
    counts.ids++;
    const decision = await decide(ctx, row, provider, ref);
    if (decision.kind === "count") {
      counts[decision.counter]++;
    } else if (decision.kind === "review") {
      counts.reviewsNew++;
      if (apply) await recordReview(apply, decision.draft);
    } else {
      counts[decision.counter]++;
      if (apply) await applyRefPlan(apply, decision.plan);
    }
  }
}

export const zeroBackfill = (): BackfillCounts => zeroOf(BACKFILL_COUNTERS);
