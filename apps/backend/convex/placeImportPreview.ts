import { v } from "convex/values";
import { internalQuery } from "./_generated/server";
import { countsValidatorOf } from "./model/countScan";
import { previewPlaces } from "./model/importPreview";
import { openPlaceValidator } from "./model/openPlaces";
import { releaseTime } from "./model/openRelease";
import { PREVIEW_COUNTERS } from "./model/previewCounts";

const MAX_BATCH = 100;

export const previewBatch = internalQuery({
  args: {
    provider: v.union(v.literal("overture"), v.literal("foursquare")),
    release: v.string(),
    places: v.array(openPlaceValidator),
    now: v.number(),
  },
  returns: v.object({
    records: countsValidatorOf(PREVIEW_COUNTERS.records),
    venues: countsValidatorOf(PREVIEW_COUNTERS.venues),
    fields: countsValidatorOf(PREVIEW_COUNTERS.fields),
    cost: countsValidatorOf(PREVIEW_COUNTERS.cost),
  }),
  handler: async (ctx, { provider, release, places, now }) => {
    if (places.length > MAX_BATCH)
      throw new Error("Preview batch is too large");
    const observedAt = releaseTime(provider, release, now);
    return await previewPlaces(ctx, { provider, observedAt }, places);
  },
});
