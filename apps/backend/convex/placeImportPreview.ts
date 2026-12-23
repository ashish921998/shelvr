import { v } from "convex/values";
import { internalQuery } from "./_generated/server";
import { countsValidatorOf } from "./model/countScan";
import { previewPlaces } from "./model/importPreview";
import { openProviderValidator } from "./model/openDataset";
import { MAX_IMPORT_BATCH, openPlaceValidator } from "./model/openPlaces";
import { releaseTime } from "./model/openRelease";
import { PREVIEW_COUNTERS } from "./model/previewCounts";

const shadowRowsValidator = v.array(
  v.object({
    table: v.string(),
    row: v.any(),
    otherNames: v.optional(v.array(v.string())),
  }),
);

export const previewBatch = internalQuery({
  args: {
    provider: openProviderValidator,
    release: v.string(),
    places: v.array(openPlaceValidator),
    now: v.number(),
    carried: v.optional(shadowRowsValidator),
  },
  returns: v.object({
    records: countsValidatorOf(PREVIEW_COUNTERS.records),
    venues: countsValidatorOf(PREVIEW_COUNTERS.venues),
    matching: countsValidatorOf(PREVIEW_COUNTERS.matching),
    changes: countsValidatorOf(PREVIEW_COUNTERS.changes),
    fields: countsValidatorOf(PREVIEW_COUNTERS.fields),
    cost: countsValidatorOf(PREVIEW_COUNTERS.cost),
    next: v.number(),
    changed: shadowRowsValidator,
  }),
  handler: async (ctx, { provider, release, places, now, carried = [] }) => {
    if (places.length > MAX_IMPORT_BATCH)
      throw new Error("Preview batch is too large");
    const observedAt = releaseTime(provider, release, now);
    const { counts, next, changed } = await previewPlaces(
      ctx,
      { provider, observedAt },
      places,
      { now, carried },
    );
    return { ...counts, next, changed };
  },
});
