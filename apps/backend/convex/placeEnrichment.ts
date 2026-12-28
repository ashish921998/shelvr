import { paginationOptsValidator } from "convex/server";
import { type Infer, v } from "convex/values";

import { internalMutation, internalQuery } from "./_generated/server";
import {
  surveyArgs,
  surveyCity,
  surveyValidator,
} from "./model/enrichmentCandidates";
import { proposeGroups } from "./model/fieldProvenanceWrite";
import { logEvent } from "./model/log";
import {
  canRead,
  isWritable,
  openPreview,
  planCategory,
  planValidator,
  planWrite,
  problemValidator,
  readTarget,
  siteKey,
  targetOf,
  targetValidator,
} from "./model/officialEnrichment";
import { requireNoMerge } from "./model/openMerge";
import { rateLimiter } from "./model/rateLimiter";
import { stableJson } from "./model/stableJson";

const MAX_READING_AGE_MS = 5 * 60 * 1000;

const observed = {
  observedAt: v.number(),
  facts: v.any(),
  fetched: v.optional(targetValidator),
};

const isSameTarget = (
  fetched: Infer<typeof targetValidator> | undefined,
  current: Infer<typeof targetValidator>,
) => fetched === undefined || stableJson(fetched) === stableJson(current);

export const target = internalQuery({
  args: { placeId: v.id("places") },
  returns: v.union(targetValidator, problemValidator),
  handler: async (ctx, { placeId }) => {
    if (!canRead()) return { problem: "disabled" };
    const found = await readTarget(ctx, placeId);
    return "problem" in found ? found : targetOf(found);
  },
});

export const candidates = internalQuery({
  args: { ...surveyArgs, paginationOpts: paginationOptsValidator },
  returns: v.union(surveyValidator, problemValidator),
  handler: async (ctx, { paginationOpts, ...request }) =>
    canRead()
      ? await surveyCity(ctx, request, paginationOpts)
      : { problem: "disabled" },
});

export const checkConfirmation = internalQuery({
  args: { confirmation: v.string(), now: v.number() },
  returns: v.union(v.object({ previewedAt: v.number() }), problemValidator),
  handler: async (_ctx, { confirmation, now }) =>
    openPreview(confirmation, now),
});

export const reserveRead = internalMutation({
  args: { url: v.string() },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, { url }) => {
    const key = siteKey(url);
    const site = await rateLimiter.check(ctx, "officialSite", { key });
    const all = await rateLimiter.check(ctx, "officialSiteGlobal");
    if (!site.ok || !all.ok)
      return Math.max(site.retryAfter ?? 0, all.retryAfter ?? 0);
    await rateLimiter.limit(ctx, "officialSite", { key });
    await rateLimiter.limit(ctx, "officialSiteGlobal");
    return null;
  },
});

export const plan = internalQuery({
  args: {
    placeId: v.id("places"),
    previewedAt: v.number(),
    types: v.optional(v.array(v.string())),
    ...observed,
  },
  returns: v.union(planValidator, problemValidator),
  handler: async (ctx, { placeId, fetched, types = [], ...request }) => {
    if (!canRead()) return { problem: "disabled" };
    const found = await readTarget(ctx, placeId);
    if ("problem" in found) return found;
    if (!isSameTarget(fetched, targetOf(found)))
      return { problem: "changed_during_read" };
    return {
      ...(await planWrite(ctx, found, request)),
      ...(await planCategory(ctx, found, types)),
    };
  },
});

export const write = internalMutation({
  args: { placeId: v.id("places"), confirmation: v.string(), ...observed },
  returns: v.union(
    v.object({ written: v.array(v.string()) }),
    problemValidator,
  ),
  handler: async (
    ctx,
    { placeId, confirmation, observedAt, facts, fetched },
  ) => {
    const now = Date.now();
    const preview = openPreview(confirmation, now);
    if ("problem" in preview) return preview;
    const { previewedAt } = preview;
    if (
      !(observedAt > previewedAt && observedAt <= now) ||
      now - observedAt > MAX_READING_AGE_MS
    )
      return { problem: "stale_reading" };
    await requireNoMerge(ctx);
    const found = await readTarget(ctx, placeId);
    if ("problem" in found) return found;
    if (!isSameTarget(fetched, targetOf(found)))
      return { problem: "changed_during_read" };
    const planned = await planWrite(ctx, found, {
      observedAt,
      facts,
      previewedAt,
    });
    if (planned.confirmation !== confirmation)
      return { problem: "changed_since_preview" };
    const groups = planned.groups.filter(isWritable);
    const outcomes = await proposeGroups(ctx, found.place, {
      source: "official",
      sourceUrl: found.url,
      observedAt,
      groups: groups.map(({ field, proposed }) => ({
        field,
        values: proposed,
      })),
    });
    if (outcomes.some((outcome) => outcome !== "apply"))
      throw new Error("The write did not match its plan");
    logEvent("info", "place_enrichment_written", {
      placeId,
      groups: groups.length,
    });
    return { written: groups.map(({ field }) => field) };
  },
});
