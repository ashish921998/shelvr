import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { OpenProvider } from "./openRelease";
import type { Provider } from "./placeRefFields";
import {
  applyRefPlan,
  type ImportId,
  type ImportRecord,
  importTarget,
  type ImportTarget,
  type Match,
  matchedPlaces,
  newestRelease,
  placeRefs,
  planProviderRef,
  recordReview,
  type RefPlan,
  type RefRequest,
} from "./providerRefs";

export type Release = { provider: OpenProvider; observedAt: number };

export async function isOutdated(
  ctx: QueryCtx,
  placeIds: Iterable<Id<"places">>,
  provider: Provider,
  observedAt: number,
): Promise<boolean> {
  for (const placeId of new Set(placeIds))
    if (observedAt < newestRelease(await placeRefs(ctx, placeId, provider)))
      return true;
  return false;
}

export async function releaseTarget(
  ctx: QueryCtx,
  matches: Match[],
  { provider, observedAt }: Release,
  record?: ImportRecord,
): Promise<{ kind: "outdated" } | ImportTarget> {
  const venues = matches.flatMap(matchedPlaces);
  return (await isOutdated(ctx, venues, provider, observedAt))
    ? { kind: "outdated" }
    : importTarget(matches, record);
}

export async function attachImportIds(
  ctx: MutationCtx,
  placeId: Id<"places">,
  ids: readonly ImportId[],
  { provider, observedAt }: Release,
  { matchedBy, record }: Pick<RefRequest, "matchedBy" | "record">,
): Promise<{ refused: boolean; attached: number; openedReviews: number }> {
  const plans: RefPlan[] = [];
  for (const id of ids)
    plans.push(
      await planProviderRef(ctx, {
        ...id,
        placeId,
        mode: "attach",
        matchedBy,
        release: id.provider === provider ? observedAt : undefined,
        record,
      }),
    );
  const refused = plans.find((plan) => plan.kind === "conflict");
  if (refused) {
    const { opened } = await recordReview(ctx, refused.review);
    return { refused: true, attached: 0, openedReviews: opened ? 1 : 0 };
  }
  for (const plan of plans) await applyRefPlan(ctx, plan);
  const added = plans.filter(
    (plan) => plan.kind === "apply" && plan.existing === undefined,
  );
  return { refused: false, attached: added.length, openedReviews: 0 };
}
