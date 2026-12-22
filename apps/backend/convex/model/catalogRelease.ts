import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Provider } from "./placeRefFields";
import { placeRefs, refRows } from "./providerRefs";

const DAY = 24 * 60 * 60 * 1000;
const PATCHES_PER_DAY = 1000;
const RETENTION = 60 * DAY;
const MAX_FIELDS = 200;

export const isReleaseTime = (time: number): boolean =>
  time % DAY < PATCHES_PER_DAY;

export function newestRelease(
  refs: readonly Doc<"placeProviderRefs">[],
): number {
  return Math.max(...refs.map((row) => row.newestRelease ?? -Infinity));
}

async function releaseFloor(
  ctx: QueryCtx,
  placeId: Id<"places">,
  provider: Provider,
): Promise<number> {
  const refs = await placeRefs(ctx, placeId, provider);
  const fields = await ctx.db
    .query("placeFieldSources")
    .withIndex("by_place_and_field", (q) => q.eq("placeId", placeId))
    .take(MAX_FIELDS);
  return Math.max(
    newestRelease(refs),
    ...fields
      .filter((row) => row.source === provider)
      .map(({ observedAt }) =>
        isReleaseTime(observedAt) ? observedAt : observedAt - RETENTION,
      ),
  );
}

export async function isOutdated(
  ctx: QueryCtx,
  placeIds: Iterable<Id<"places">>,
  provider: Provider,
  observedAt: number,
): Promise<boolean> {
  for (const placeId of new Set(placeIds))
    if (observedAt < (await releaseFloor(ctx, placeId, provider))) return true;
  return false;
}

export async function refToStamp(
  ctx: QueryCtx,
  provider: Provider,
  ref: string,
  observedAt: number,
): Promise<Doc<"placeProviderRefs"> | undefined> {
  const [row] = await refRows(ctx, provider, ref);
  return row && newestRelease([row]) < observedAt ? row : undefined;
}

export async function acceptRelease(
  ctx: MutationCtx,
  provider: Provider,
  ref: string,
  observedAt: number,
): Promise<void> {
  const row = await refToStamp(ctx, provider, ref, observedAt);
  if (row) await ctx.db.patch(row._id, { newestRelease: observedAt });
}
