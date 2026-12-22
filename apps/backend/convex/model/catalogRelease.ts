import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { Provider } from "./placeRefFields";
import {
  MAX_REFS_PER_PROVIDER,
  newestRelease,
  placeRefs,
} from "./providerRefs";

const DAY = 24 * 60 * 60 * 1000;
const PATCHES_PER_DAY = 1000;
const RETENTION = 60 * DAY;
const MAX_FIELDS = 200;

export const isReleaseTime = (time: number): boolean =>
  time % DAY < PATCHES_PER_DAY;

async function recordedTimes(
  ctx: QueryCtx,
  placeId: Id<"places">,
): Promise<{ source: string; observedAt: number }[]> {
  const facts = await ctx.db
    .query("placeFieldSources")
    .withIndex("by_place_and_field", (q) => q.eq("placeId", placeId))
    .take(MAX_FIELDS);
  const replaced = await ctx.db
    .query("placeFieldExpirations")
    .withIndex("by_place_and_field_and_source", (q) => q.eq("placeId", placeId))
    .take(MAX_FIELDS);
  return [...facts, ...replaced];
}

async function releaseFloor(
  ctx: QueryCtx,
  placeId: Id<"places">,
  provider: Provider,
): Promise<number> {
  const refs = await placeRefs(ctx, placeId, provider);
  const newest = newestRelease(refs);
  if (refs.length && refs.every((row) => row.newestRelease !== undefined))
    return newest;
  const merged = await ctx.db
    .query("places")
    .withIndex("by_merged_into", (q) => q.eq("mergedInto", placeId))
    .take(MAX_REFS_PER_PROVIDER);
  const times = [newest];
  for (const row of refs)
    if (row.newestRelease === undefined && row.matchedBy === "import")
      times.push(row.matchedAt - RETENTION);
  for (const id of [placeId, ...merged.map((row) => row._id)])
    for (const { source, observedAt } of await recordedTimes(ctx, id))
      if (source === provider)
        times.push(
          isReleaseTime(observedAt) ? observedAt : observedAt - RETENTION,
        );
  return Math.max(...times);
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
