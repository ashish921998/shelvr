import type { PaginationOptions } from "convex/server";
import { type Infer, v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  approvedIn,
  detailsOf,
  isHidden,
  selectionOf,
} from "./editorialCandidates";
import { fieldsFor, type FieldGroup } from "./fieldProvenance";
import { openValueConflicts, provenanceRow } from "./fieldProvenanceWrite";
import { known, readTarget, storedValues } from "./officialEnrichment";

const MAX_PAGE = 25;
const GROUPS = {
  hours: ["hours"],
  all: ["hours", "booking", "price", "attributes"],
} as const satisfies Record<string, readonly FieldGroup[]>;

export const surveyArgs = {
  cityId: v.id("cities"),
  list: v.union(v.literal("approved"), v.literal("city")),
  facts: v.union(v.literal("hours"), v.literal("all")),
  now: v.number(),
  staleBefore: v.number(),
};

const groupStateValidator = v.object({
  field: v.string(),
  state: v.union(
    v.literal("missing"),
    v.literal("undated"),
    v.literal("stale"),
    v.literal("locked"),
    v.literal("conflict"),
  ),
  observedAt: v.optional(v.number()),
});

const candidateValidator = v.object({
  placeId: v.id("places"),
  name: v.string(),
  approved: v.boolean(),
  website: v.optional(v.string()),
  problem: v.optional(v.string()),
  groups: v.array(groupStateValidator),
});

export const surveyValidator = v.object({
  city: v.string(),
  venues: v.array(candidateValidator),
  skipped: v.record(v.string(), v.number()),
  isDone: v.boolean(),
  continueCursor: v.string(),
});

type Survey = Infer<typeof surveyValidator>;
type Candidate = Infer<typeof candidateValidator>;
type GroupState = Infer<typeof groupStateValidator>;
type Request = {
  cityId: Id<"cities">;
  list: "approved" | "city";
  facts: keyof typeof GROUPS;
  now: number;
  staleBefore: number;
};

export async function surveyCity(
  ctx: QueryCtx,
  request: Request,
  paginationOpts: PaginationOptions,
): Promise<Survey | { problem: string }> {
  if (paginationOpts.numItems > MAX_PAGE)
    throw new Error(`Ask for at most ${MAX_PAGE} venues at a time`);
  const { cityId } = request;
  const city = await ctx.db.get(cityId);
  if (city === null || city.mergedInto !== undefined)
    return { problem: "no_city" };
  const { places, isDone, continueCursor } = await (
    request.list === "approved" ? approvedPage : cityPage
  )(ctx, cityId, paginationOpts);
  const venues: Candidate[] = [];
  const skipped: Survey["skipped"] = {};
  for (const place of places) {
    const reason = outOfScope(place, cityId);
    if (reason !== undefined) {
      skipped[reason] = (skipped[reason] ?? 0) + 1;
      continue;
    }
    const groups = await groupStates(ctx, place, request);
    if (groups.length === 0) skipped.current = (skipped.current ?? 0) + 1;
    else venues.push(await candidateOf(ctx, place, cityId, groups));
  }
  return { city: city.name, venues, skipped, isDone, continueCursor };
}

async function approvedPage(
  ctx: QueryCtx,
  cityId: Id<"cities">,
  paginationOpts: PaginationOptions,
) {
  const { page, isDone, continueCursor } = await approvedIn(
    ctx,
    cityId,
  ).paginate(paginationOpts);
  const found = await Promise.all(
    page.map(({ placeId }) => ctx.db.get(placeId)),
  );
  return {
    places: found.filter((place) => place !== null),
    isDone,
    continueCursor,
  };
}

async function cityPage(
  ctx: QueryCtx,
  cityId: Id<"cities">,
  paginationOpts: PaginationOptions,
) {
  const { page, isDone, continueCursor } = await ctx.db
    .query("places")
    .withIndex("by_city_id_and_type", (q) => q.eq("cityId", cityId))
    .paginate(paginationOpts);
  return { places: page, isDone, continueCursor };
}

function outOfScope(
  place: Doc<"places">,
  cityId: Id<"cities">,
): string | undefined {
  if (place.mergedInto !== undefined) return "merged";
  if (isHidden(place)) return "hidden";
  if (place.cityId !== cityId) return "moved_city";
  return (place.operatingStatus ?? "open") === "open"
    ? undefined
    : "not_operating";
}

async function candidateOf(
  ctx: QueryCtx,
  { _id: placeId, name }: Doc<"places">,
  cityId: Id<"cities">,
  groups: GroupState[],
): Promise<Candidate> {
  const selection = await selectionOf(ctx, placeId);
  const website = (await detailsOf(ctx, placeId))?.website;
  const target = await readTarget(ctx, placeId);
  return {
    placeId,
    name,
    approved: selection?.approved === true && selection.cityId === cityId,
    ...(website === undefined ? {} : { website }),
    ...("problem" in target ? { problem: target.problem } : {}),
    groups,
  };
}

async function groupStates(
  ctx: QueryCtx,
  place: Doc<"places">,
  { facts, now, staleBefore }: Request,
): Promise<GroupState[]> {
  const stored = storedValues(place, await detailsOf(ctx, place._id));
  const states: GroupState[] = [];
  for (const field of GROUPS[facts]) {
    const row = await provenanceRow(ctx, place._id, field);
    const isBlank =
      Object.keys(known(stored, fieldsFor(field) ?? [])).length === 0;
    const isDue = (at: number | undefined) => at !== undefined && at <= now;
    const isOld =
      row !== null &&
      (row.observedAt < staleBefore ||
        isDue(row.refreshAt) ||
        isDue(row.expiresAt));
    const age = isBlank
      ? "missing"
      : row === null
        ? "undated"
        : isOld
          ? "stale"
          : undefined;
    const isDisputed =
      (await openValueConflicts(ctx, place._id, field)).length > 0;
    const state = isDisputed
      ? "conflict"
      : age !== undefined && row?.locked
        ? "locked"
        : age;
    if (state !== undefined)
      states.push({
        field,
        state,
        ...(row === null ? {} : { observedAt: row.observedAt }),
      });
  }
  return states;
}
