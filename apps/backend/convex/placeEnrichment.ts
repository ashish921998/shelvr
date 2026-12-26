import { v } from "convex/values";

import { internalMutation, internalQuery } from "./_generated/server";
import { proposeGroups } from "./model/fieldProvenanceWrite";
import { logEvent } from "./model/log";
import {
  canRead,
  isWritable,
  openPreview,
  planValidator,
  planWrite,
  problemValidator,
  readTarget,
  targetValidator,
} from "./model/officialEnrichment";
import { requireNoMerge } from "./model/openMerge";

const MAX_READING_AGE_MS = 5 * 60 * 1000;

const observed = { observedAt: v.number(), facts: v.any() };

export const target = internalQuery({
  args: { placeId: v.id("places") },
  returns: v.union(targetValidator, problemValidator),
  handler: async (ctx, { placeId }) => {
    if (!canRead()) return { problem: "disabled" };
    const found = await readTarget(ctx, placeId);
    if ("problem" in found) return found;
    const { url, timezone, venue } = found;
    return { url, venue, ...(timezone === undefined ? {} : { timezone }) };
  },
});

export const plan = internalQuery({
  args: { placeId: v.id("places"), previewedAt: v.number(), ...observed },
  returns: v.union(planValidator, problemValidator),
  handler: async (ctx, { placeId, ...request }) => {
    if (!canRead()) return { problem: "disabled" };
    const found = await readTarget(ctx, placeId);
    return "problem" in found ? found : await planWrite(ctx, found, request);
  },
});

export const write = internalMutation({
  args: { placeId: v.id("places"), confirmation: v.string(), ...observed },
  returns: v.union(
    v.object({ written: v.array(v.string()) }),
    problemValidator,
  ),
  handler: async (ctx, { placeId, confirmation, observedAt, facts }) => {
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
