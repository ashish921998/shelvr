import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { zeroOf } from "./countScan";
import type { Provider } from "./placeRefFields";
import {
  MIRRORED_PROVIDERS,
  mirrorOf,
  mirrorVerdict,
  planProviderRef,
  type RefPlan,
} from "./providerRefs";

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

async function decide(
  ctx: QueryCtx,
  row: Doc<"places">,
  provider: Provider,
  ref: string,
): Promise<{ counter: keyof BackfillCounts; plan?: RefPlan }> {
  const verdict = await mirrorVerdict(ctx, row, provider, ref);
  switch (verdict.kind) {
    case "laterHolder":
      return { counter: "laterHolders" };
    case "invalid":
      return { counter: "invalidIds" };
    case "broken":
      return { counter: "brokenOwners" };
    case "shared":
      return verdict.reviewed
        ? { counter: "reviewsExisting" }
        : {
            counter: "reviewsNew",
            plan: { kind: "conflict", review: verdict.review },
          };
    case "unique": {
      if (verdict.row) return { counter: "refsExisting" };
      const { place } = verdict;
      const mode = mirrorOf(place, provider) === ref ? "attach" : "retire";
      const plan = await planProviderRef(ctx, {
        placeId: place._id,
        provider,
        ref,
        mode,
        matchedBy: "import",
      });
      const counter =
        plan.kind === "conflict"
          ? "conflicts"
          : mode === "attach"
            ? "refsActive"
            : "refsRetired";
      return { counter, plan };
    }
  }
}

export async function backfillRow(
  ctx: QueryCtx,
  row: Doc<"places">,
  counts: BackfillCounts,
): Promise<RefPlan[]> {
  counts.rows++;
  const ids = MIRRORED_PROVIDERS.flatMap((provider) => {
    const ref = mirrorOf(row, provider);
    return ref === undefined ? [] : [{ provider, ref }];
  });
  if (ids.length) counts.rowsWithIds++;
  const plans: RefPlan[] = [];
  for (const { provider, ref } of ids) {
    counts.ids++;
    const { counter, plan } = await decide(ctx, row, provider, ref);
    counts[counter]++;
    if (plan) plans.push(plan);
  }
  return plans;
}

export const zeroBackfill = (): BackfillCounts => zeroOf(BACKFILL_COUNTERS);
