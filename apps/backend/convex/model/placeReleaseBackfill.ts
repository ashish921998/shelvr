import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { openValueConflicts } from "./fieldProvenanceWrite";
import { MAX_REFS_PER_PROVIDER, placeRefs } from "./providerRefs";

const DAY = 24 * 60 * 60 * 1000;
const PATCHES_PER_DAY = 1000;
const RETENTION = 60 * DAY;
const MAX_FIELDS = 200;

const isReleaseTime = (time: number) => time % DAY < PATCHES_PER_DAY;

const oldestRelease = (importedAt: number) =>
  Math.ceil((importedAt - RETENTION) / DAY) * DAY;

const beforeOldestRelease = (importedAt: number) =>
  Math.floor((importedAt - RETENTION) / DAY) * DAY;

export async function backfillReleaseTimes(
  ctx: MutationCtx,
  placeId: Id<"places">,
  counts: { references: number; facts: number; proposals: number },
): Promise<void> {
  const merged = await ctx.db
    .query("places")
    .withIndex("by_merged_into", (q) => q.eq("mergedInto", placeId))
    .take(MAX_REFS_PER_PROVIDER);
  const times: number[] = [];
  for (const id of [placeId, ...merged.map((row) => row._id)]) {
    const facts = await ctx.db
      .query("placeFieldSources")
      .withIndex("by_place_and_field", (q) => q.eq("placeId", id))
      .take(MAX_FIELDS);
    const replaced = await ctx.db
      .query("placeFieldExpirations")
      .withIndex("by_place_and_field_and_source", (q) => q.eq("placeId", id))
      .take(MAX_FIELDS);
    for (const { _id, source, observedAt } of [...facts, ...replaced]) {
      if (source !== "overture") continue;
      if (isReleaseTime(observedAt)) {
        times.push(observedAt);
        continue;
      }
      times.push(oldestRelease(observedAt));
      await ctx.db.patch(_id, { observedAt: beforeOldestRelease(observedAt) });
      counts.facts++;
    }
    for (const { field } of facts)
      for (const row of await openValueConflicts(ctx, id, field)) {
        const proposedAt = row.proposedObservedAt;
        if (
          row.proposedSource !== "overture" ||
          proposedAt === undefined ||
          isReleaseTime(proposedAt)
        )
          continue;
        await ctx.db.patch(row._id, {
          proposedObservedAt: beforeOldestRelease(proposedAt),
        });
        counts.proposals++;
      }
  }
  for (const ref of await placeRefs(ctx, placeId, "overture")) {
    if (ref.newestRelease !== undefined) continue;
    const known =
      ref.matchedBy === "import"
        ? [...times, oldestRelease(ref.matchedAt)]
        : times;
    if (known.length === 0) continue;
    await ctx.db.patch(ref._id, { newestRelease: Math.max(...known) });
    counts.references++;
  }
}
