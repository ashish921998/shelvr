"use node";

import { type Infer, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { type ActionCtx, internalAction } from "./_generated/server";
import { logEvent } from "./model/log";
import {
  localDate,
  planValidator,
  problemValidator,
  type targetValidator,
} from "./model/officialEnrichment";
import { type OfficialFacts, readOfficialFacts } from "./model/officialFacts";
import { readOfficialPage } from "./model/officialPage";

const args = { placeId: v.id("places") };

const previewValidator = v.union(
  planValidator.extend({
    url: v.string(),
    readAt: v.number(),
    unreadable: v.array(v.string()),
  }),
  problemValidator,
);
const resultValidator = v.union(
  v.object({ written: v.array(v.string()) }),
  problemValidator,
);

type VenueRead =
  | Infer<typeof problemValidator>
  | (OfficialFacts & {
      fetched: Infer<typeof targetValidator>;
      observedAt: number;
    });

async function readVenue(
  ctx: ActionCtx,
  placeId: Id<"places">,
): Promise<VenueRead> {
  const target: Infer<typeof targetValidator> | { problem: string } =
    await ctx.runQuery(internal.placeEnrichment.target, { placeId });
  if ("problem" in target) return target;
  const retryAfterMs: number | null = await ctx.runMutation(
    internal.placeEnrichment.reserveRead,
    { url: target.url },
  );
  if (retryAfterMs !== null) return { problem: "throttled", retryAfterMs };
  const observedAt = Date.now();
  const page = await readOfficialPage(target.url);
  if ("problem" in page) return page;
  const read = readOfficialFacts(page.blocks, target.venue, {
    pageUrl: target.url,
    today: localDate(observedAt, target.timezone),
  });
  return "problem" in read ? read : { fetched: target, observedAt, ...read };
}

function report<T extends object>(event: string, result: T): T {
  logEvent("info", event, {
    outcome: "problem" in result ? String(result.problem) : "done",
  });
  return result;
}

export const preview = internalAction({
  args,
  returns: previewValidator,
  handler: async (
    ctx,
    { placeId },
  ): Promise<Infer<typeof previewValidator>> => {
    const event = "place_enrichment_previewed";
    const read = await readVenue(ctx, placeId);
    if ("problem" in read) return report(event, read);
    const { fetched, observedAt, facts, unreadable, types } = read;
    const plan: Infer<typeof planValidator> | { problem: string } =
      await ctx.runQuery(internal.placeEnrichment.plan, {
        placeId,
        previewedAt: observedAt,
        observedAt,
        facts,
        fetched,
        types,
      });
    return report(
      event,
      "problem" in plan
        ? plan
        : { ...plan, url: fetched.url, readAt: observedAt, unreadable },
    );
  },
});

export const apply = internalAction({
  args: { ...args, confirmation: v.string() },
  returns: resultValidator,
  handler: async (
    ctx,
    { placeId, confirmation },
  ): Promise<Infer<typeof resultValidator>> => {
    const event = "place_enrichment_applied";
    const opened: { previewedAt: number } | { problem: string } =
      await ctx.runQuery(internal.placeEnrichment.checkConfirmation, {
        confirmation,
        now: Date.now(),
      });
    if ("problem" in opened) return report(event, opened);
    const read = await readVenue(ctx, placeId);
    if ("problem" in read) return report(event, read);
    const { fetched, observedAt, facts } = read;
    return report(
      event,
      await ctx.runMutation(internal.placeEnrichment.write, {
        placeId,
        confirmation,
        observedAt,
        facts,
        fetched,
      }),
    );
  },
});
