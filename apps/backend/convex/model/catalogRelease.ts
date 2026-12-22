import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { OpenProvider } from "./openRelease";
import type { Provider } from "./placeRefFields";
import {
  type ImportRecord,
  importTarget,
  type ImportTarget,
  type Match,
  matchedPlaces,
  newestRelease,
  placeRefs,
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
