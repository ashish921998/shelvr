import { type Infer, v } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import {
  matchedByValidator,
  PROVIDERS,
  provenanceSourceValidator,
  providerValidator,
  refStateValidator,
} from "./placeRefFields";
import type { Doc } from "../_generated/dataModel";
import { canonicalPlace, refsOf } from "./providerRefs";
import { isAppleTied, type VenueState } from "./venueChecks";

export const candidateValidator = v.object({
  placeId: v.id("places"),
  name: v.string(),
  city: v.string(),
  status: v.string(),
  kind: v.optional(v.string()),
  mergedInto: v.optional(v.id("places")),
  apple: v.boolean(),
  km: v.optional(v.number()),
  ids: v.array(
    v.object({
      provider: providerValidator,
      ref: v.string(),
      state: refStateValidator,
    }),
  ),
});

export async function candidateView(
  ctx: QueryCtx,
  place: Doc<"places">,
  km?: number,
): Promise<Infer<typeof candidateValidator>> {
  const ids = [];
  for (const provider of PROVIDERS)
    for (const { ref, state } of await refsOf(ctx, place._id, provider))
      ids.push({ provider, ref, state });
  const survivor = await canonicalPlace(ctx, place._id);
  const target = survivor.kind === "place" ? survivor.place : place;
  const apple =
    (await isAppleTied(ctx, place)) || (await isAppleTied(ctx, target));
  return {
    placeId: place._id,
    name: place.name,
    city: place.city,
    status: place.status,
    ...(place.kind === undefined ? {} : { kind: place.kind }),
    ...(place.mergedInto === undefined ? {} : { mergedInto: place.mergedInto }),
    apple,
    ...(km === undefined || apple ? {} : { km: Math.round(km * 1000) / 1000 }),
    ids,
  };
}

export const venueViewValidator = v.object({
  placeId: v.id("places"),
  name: v.string(),
  aliases: v.array(v.string()),
  city: v.string(),
  lat: v.number(),
  lng: v.number(),
  status: v.string(),
  kind: v.optional(v.string()),
  type: v.optional(v.string()),
  importRunId: v.optional(v.id("placeImportRuns")),
  addedAt: v.number(),
  ids: v.array(
    v.object({
      provider: providerValidator,
      ref: v.string(),
      state: refStateValidator,
      matchedBy: matchedByValidator,
      newestRelease: v.optional(v.number()),
    }),
  ),
  facts: v.array(
    v.object({
      field: v.string(),
      source: provenanceSourceValidator,
      observedAt: v.number(),
      expiresAt: v.optional(v.number()),
      locked: v.optional(v.literal(true)),
    }),
  ),
  redirects: v.array(v.id("places")),
});

const present = <T extends object>(fields: T): T =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as T;

export const venueView = ({
  place,
  refs,
  facts,
  redirects,
}: VenueState): Infer<typeof venueViewValidator> =>
  present({
    placeId: place._id,
    name: place.name,
    aliases: place.aliases ?? [],
    city: place.city,
    lat: place.lat,
    lng: place.lng,
    status: place.status,
    kind: place.kind,
    type: place.type,
    importRunId: place.importRunId,
    addedAt: place.addedAt,
    ids: refs.map(({ provider, ref, state, matchedBy, newestRelease }) =>
      present({ provider, ref, state, matchedBy, newestRelease }),
    ),
    facts: facts.map(({ field, source, observedAt, expiresAt, locked }) =>
      present({ field, source, observedAt, expiresAt, locked }),
    ),
    redirects: redirects.map(({ _id }) => _id),
  });
