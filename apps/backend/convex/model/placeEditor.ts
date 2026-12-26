import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { isApplePlaceId } from "./applePlaceId";
import {
  approvedIn,
  detailsOf,
  isHidden,
  MAX_EDITORIAL_CANDIDATES,
  placeProblems,
  type PlanningProblem,
  planningProblems,
  selectionOf,
  type PlanningWords,
  WORD_LISTS,
  wordProblems,
  wordsOf,
} from "./editorialCandidates";
import { proposeGroups, provenanceRow } from "./fieldProvenanceWrite";
import { FIELD_GROUPS } from "./fieldProvenance";
import { cuisineValidator, placeKindValidator } from "./itemFields";
import { batchDigest } from "./openDataset";
import { placeDetailValidators } from "./placeDetailsFields";
import { foldedSearchName } from "./placeName";
import { provenanceSourceValidator } from "./placeRefFields";
import { RECOMMENDATION_WORDS } from "./placeVocab";
import {
  type FactProblem,
  type Known,
  readFacts,
  readSource,
  type VenueFacts,
} from "./venueEdits";
import { ownership, planProviderRef, setEditorsRef } from "./providerRefs";
import { distanceKm } from "./trip";
import { type Twin, venueTwins } from "./venueTwins";

type Place = Doc<"places">;
type Selection = Doc<"placeSelections">;

const MAX_FACTS = 50;

export const wordsValidator = v.object({
  vibes: v.array(v.string()),
  occasions: v.array(v.string()),
  groups: v.array(v.string()),
  dayparts: v.array(v.string()),
});

export const visibilityValidator = v.union(
  v.literal("discover"),
  v.literal("search"),
  v.literal("hidden"),
  v.literal("merged"),
);

export const summaryValidator = v.object({
  placeId: v.id("places"),
  name: v.string(),
  city: v.string(),
  address: v.optional(v.string()),
  kind: v.optional(v.string()),
  visibility: visibilityValidator,
  approved: v.boolean(),
  isPick: v.boolean(),
  problems: v.array(v.string()),
});

export type VenueSummary = Infer<typeof summaryValidator>;

export const twinValidator = summaryValidator.extend({
  meters: v.number(),
  sameName: v.boolean(),
  sameSpot: v.boolean(),
});

export const venueValidator = v.object({
  placeId: v.id("places"),
  revision: v.string(),
  visibility: visibilityValidator,
  mergedInto: v.optional(v.id("places")),
  addedByHand: v.boolean(),
  appleId: v.optional(v.string()),
  appleFacts: v.boolean(),
  name: v.string(),
  aliases: v.array(v.string()),
  lat: v.number(),
  lng: v.number(),
  city: v.string(),
  cityId: v.optional(v.id("cities")),
  cityName: v.optional(v.string()),
  timezone: v.optional(v.string()),
  address: v.optional(v.string()),
  neighborhood: v.optional(v.string()),
  postalCode: v.optional(v.string()),
  kind: v.optional(placeKindValidator),
  type: v.optional(v.string()),
  cuisine: v.optional(cuisineValidator),
  operatingStatus: v.optional(v.string()),
  priceLevel: v.optional(v.number()),
  hours: v.optional(placeDetailValidators.hours),
  website: v.optional(placeDetailValidators.website),
  costPerPerson: v.optional(placeDetailValidators.costPerPerson),
  visitMinutes: v.optional(placeDetailValidators.visitMinutes),
  sources: v.array(
    v.object({
      field: v.string(),
      source: provenanceSourceValidator,
      locked: v.boolean(),
      observedAt: v.number(),
      sourceUrl: v.optional(v.string()),
    }),
  ),
  words: wordsValidator,
  approved: v.boolean(),
  isPick: v.boolean(),
  problems: v.array(v.string()),
  twins: v.array(twinValidator),
});

type Venue = Infer<typeof venueValidator>;

export type EditorProblem =
  | PlanningProblem
  | FactProblem
  | "apple_facts"
  | "moved_city"
  | "approved_twin"
  | "city_full"
  | "unknown_word"
  | "duplicate"
  | "invalid_apple_id"
  | "apple_id_taken"
  | "unverified_facts"
  | "too_many_namesakes"
  | "not_added_by_hand"
  | "still_selected";

export const outcomeValidator = v.union(
  v.object({ kind: v.literal("saved"), venue: venueValidator }),
  v.object({ kind: v.literal("stale") }),
  v.object({ kind: v.literal("refused"), problems: v.array(v.string()) }),
);

export type Outcome = Infer<typeof outcomeValidator>;

const refused = (...problems: EditorProblem[]): Outcome => ({
  kind: "refused",
  problems,
});

const STALE: Outcome = { kind: "stale" };

function visibilityOf(place: Place): Infer<typeof visibilityValidator> {
  if (place.mergedInto !== undefined) return "merged";
  if (isHidden(place)) return "hidden";
  return place.status === "live" ? "discover" : "search";
}

const cityOf = async (
  ctx: QueryCtx,
  cityId: Id<"cities"> | undefined,
): Promise<Doc<"cities"> | null> => {
  const city = cityId === undefined ? null : await ctx.db.get(cityId);
  return city?.mergedInto === undefined ? city : null;
};

const NO_WORDS: PlanningWords = {
  vibes: [],
  occasions: [],
  groups: [],
  dayparts: [],
};

async function holdsAppleFacts(ctx: QueryCtx, place: Place): Promise<boolean> {
  if (place.appleId === undefined) return false;
  for (const field of ["identity", "point"])
    if ((await provenanceRow(ctx, place._id, field)) === null) return true;
  return false;
}

async function approvalProblems(
  ctx: QueryCtx,
  place: Place,
  words: PlanningWords,
): Promise<EditorProblem[]> {
  const problems: EditorProblem[] = planningProblems(
    place,
    await cityOf(ctx, place.cityId),
    words,
  );
  if (await holdsAppleFacts(ctx, place)) problems.push("apple_facts");
  return problems;
}

const movedCity = (place: Place, selection: Selection) =>
  selection.approved && selection.cityId !== place.cityId;

export async function summaryOf(
  ctx: QueryCtx,
  place: Place,
): Promise<VenueSummary> {
  const selection = await selectionOf(ctx, place._id);
  const problems: EditorProblem[] =
    selection === null
      ? []
      : planningProblems(place, await cityOf(ctx, place.cityId), selection);
  if (selection !== null && movedCity(place, selection))
    problems.push("moved_city");
  return {
    placeId: place._id,
    name: place.name,
    city: place.city,
    ...(place.address === undefined ? {} : { address: place.address }),
    ...(place.kind === undefined ? {} : { kind: place.kind }),
    visibility: visibilityOf(place),
    approved: selection?.approved ?? false,
    isPick: selection?.pickedAt !== undefined,
    problems,
  };
}

const MAX_SHOWN_TWINS = 20;

export const twinsOf = (ctx: QueryCtx, twins: readonly Twin[]) =>
  Promise.all(
    twins
      .slice(0, MAX_SHOWN_TWINS)
      .map(async ({ place, km, sameName, sameSpot }) => ({
        ...(await summaryOf(ctx, place)),
        meters: Math.round(km * 1000),
        sameName,
        sameSpot,
      })),
  );

const sourcesOf = async (ctx: QueryCtx, placeId: Id<"places">) =>
  (
    await ctx.db
      .query("placeFieldSources")
      .withIndex("by_place_and_field", (q) => q.eq("placeId", placeId))
      .take(MAX_FACTS)
  ).filter(({ field }) => (FIELD_GROUPS as readonly string[]).includes(field));

async function revisionOf(ctx: QueryCtx, place: Place): Promise<string> {
  return await batchDigest([
    place,
    await detailsOf(ctx, place._id),
    await selectionOf(ctx, place._id),
    await sourcesOf(ctx, place._id),
  ]);
}

export async function venueOf(ctx: QueryCtx, place: Place): Promise<Venue> {
  const details = await detailsOf(ctx, place._id);
  const selection = await selectionOf(ctx, place._id);
  const city = await cityOf(ctx, place.cityId);
  const { twins } = await venueTwins(ctx, place, place._id);
  const words = selection === null ? NO_WORDS : wordsOf(selection);
  const problems = await approvalProblems(ctx, place, words);
  if (selection !== null && movedCity(place, selection))
    problems.push("moved_city");
  return {
    placeId: place._id,
    revision: await revisionOf(ctx, place),
    visibility: visibilityOf(place),
    mergedInto: place.mergedInto,
    addedByHand: await addedByHand(ctx, place),
    appleId: place.appleId,
    appleFacts: await holdsAppleFacts(ctx, place),
    name: place.name,
    aliases: place.aliases ?? [],
    lat: place.lat,
    lng: place.lng,
    city: place.city,
    cityId: city?._id,
    cityName: city?.name,
    timezone: place.timezone ?? city?.timezone,
    address: place.address,
    neighborhood: place.neighborhood,
    postalCode: place.postalCode,
    kind: place.kind,
    type: place.type,
    cuisine: place.cuisine,
    operatingStatus: place.operatingStatus,
    priceLevel: place.priceLevel,
    hours: details?.hours,
    website: details?.website,
    costPerPerson: details?.costPerPerson,
    visitMinutes: details?.visitMinutes,
    sources: (await sourcesOf(ctx, place._id)).map(
      ({ field, source, locked, observedAt, sourceUrl }) => ({
        field,
        source,
        locked: locked === true,
        observedAt,
        ...(sourceUrl === undefined ? {} : { sourceUrl }),
      }),
    ),
    words,
    approved: selection?.approved ?? false,
    isPick: selection?.pickedAt !== undefined,
    problems,
    twins: await twinsOf(ctx, twins),
  };
}

async function saved(ctx: QueryCtx, placeId: Id<"places">): Promise<Outcome> {
  const place = await ctx.db.get(placeId);
  if (place === null) throw new Error("Place not found");
  return { kind: "saved", venue: await venueOf(ctx, place) };
}

async function applyFacts(
  ctx: MutationCtx,
  place: Place,
  sourceUrl: string,
  groups: Parameters<typeof proposeGroups>[2]["groups"],
): Promise<void> {
  const outcomes = await proposeGroups(ctx, place, {
    source: "editor",
    observedAt: Date.now(),
    sourceUrl,
    groups,
  });
  const lost = outcomes.find(
    (outcome) => outcome !== "apply" && outcome !== "unchanged",
  );
  if (lost !== undefined) throw new Error(`The edit was not saved: ${lost}`);
}

async function duplicateProblem(
  ctx: QueryCtx,
  place: Place,
  { identity, point, type }: VenueFacts,
): Promise<EditorProblem | null> {
  if (identity === undefined && point === undefined && type === undefined)
    return null;
  const before = await venueTwins(ctx, place, place._id);
  const after = await venueTwins(
    ctx,
    { ...place, ...identity, ...point, kind: type?.kind ?? place.kind },
    place._id,
  );
  if (!after.complete) return "too_many_namesakes";
  const known = before.twins
    .filter(({ sameSpot }) => sameSpot)
    .map((twin) => twin.place._id);
  return after.twins.some(
    (twin) => twin.sameSpot && !known.includes(twin.place._id),
  )
    ? "duplicate"
    : null;
}

export type EditRequest = { placeId: Id<"places">; revision: string };

async function current(
  ctx: QueryCtx,
  { placeId, revision }: EditRequest,
): Promise<Place | null> {
  const place = await ctx.db.get(placeId);
  return place !== null && (await revisionOf(ctx, place)) === revision
    ? place
    : null;
}

export async function saveVenueFacts(
  ctx: MutationCtx,
  request: EditRequest & { sourceUrl: string; facts: VenueFacts },
): Promise<Outcome> {
  const { facts } = request;
  const place = await current(ctx, request);
  if (place === null) return STALE;
  if (place.mergedInto !== undefined) return refused("merged");
  if (isHidden(place)) return refused("hidden");
  const source = readSource(request.sourceUrl);
  const known: Known = {
    place,
    city: await cityOf(ctx, facts.address?.cityId ?? place.cityId),
    applePoint:
      place.appleId !== undefined &&
      (await provenanceRow(ctx, place._id, "point")) === null,
  };
  const { groups, problems } = await readFacts(ctx, facts, known);
  if (typeof source !== "string") return refused(...source, ...problems);
  if (problems.length > 0) return refused(...problems);
  const duplicate = await duplicateProblem(ctx, place, facts);
  if (duplicate !== null) return refused(duplicate);
  await applyFacts(ctx, place, source, groups);
  return await saved(ctx, place._id);
}

function readWords(sent: PlanningWords): PlanningWords | null {
  const words = { ...NO_WORDS };
  for (const list of WORD_LISTS) {
    const allowed: readonly string[] = RECOMMENDATION_WORDS[list];
    if (!sent[list].every((word) => allowed.includes(word))) return null;
    words[list] = [...new Set(sent[list])].sort();
  }
  return words;
}

async function approvedTwinProblem(
  ctx: QueryCtx,
  place: Place,
): Promise<EditorProblem | null> {
  const { twins, complete } = await venueTwins(ctx, place, place._id);
  for (const twin of twins)
    if (
      twin.sameSpot &&
      (await selectionOf(ctx, twin.place._id))?.approved === true
    )
      return "approved_twin";
  return complete ? null : "too_many_namesakes";
}

async function isCityFull(
  ctx: QueryCtx,
  cityId: Id<"cities">,
  placeId: Id<"places">,
): Promise<boolean> {
  const approved = await approvedIn(ctx, cityId).take(
    MAX_EDITORIAL_CANDIDATES + 1,
  );
  return (
    approved.filter((row) => row.placeId !== placeId).length >=
    MAX_EDITORIAL_CANDIDATES
  );
}

type PlanningChange = {
  words?: PlanningWords;
  approved?: boolean;
  pick?: boolean;
};

async function selectionProblems(
  ctx: QueryCtx,
  place: Place,
  words: PlanningWords,
  staysApproved: boolean,
  { approved, pick }: PlanningChange,
): Promise<EditorProblem[]> {
  const city = await cityOf(ctx, place.cityId);
  if (approved === true) {
    const problems = await approvalProblems(ctx, place, words);
    const twin = await approvedTwinProblem(ctx, place);
    if (twin !== null) problems.push(twin);
    if (city !== null && (await isCityFull(ctx, city._id, place._id)))
      problems.push("city_full");
    return problems;
  }
  return [
    ...(pick === true
      ? placeProblems(place, city)
      : city === null
        ? (["no_city"] as const)
        : []),
    ...(staysApproved ? wordProblems(words) : []),
  ];
}

export async function saveSelection(
  ctx: MutationCtx,
  { words: sent, approved, pick, ...request }: EditRequest & PlanningChange,
): Promise<Outcome> {
  const place = await current(ctx, request);
  if (place === null) return STALE;
  const existing = await selectionOf(ctx, place._id);
  const chosen = sent === undefined ? undefined : readWords(sent);
  if (chosen === null) return refused("unknown_word");
  const words = chosen ?? (existing === null ? NO_WORDS : wordsOf(existing));
  const isApproved = approved ?? existing?.approved ?? false;
  const isPick = pick ?? existing?.pickedAt !== undefined;
  const onlyRemoves =
    chosen === undefined && approved !== true && pick !== true;
  if (onlyRemoves && existing === null) return await saved(ctx, place._id);
  if (!onlyRemoves) {
    const problems = await selectionProblems(ctx, place, words, isApproved, {
      approved,
      pick,
    });
    if (problems.length > 0) return refused(...problems);
  }
  const now = Date.now();
  const keepsCity =
    existing !== null && (onlyRemoves || (isApproved && approved !== true));
  const cityId = keepsCity ? existing.cityId : place.cityId;
  if (cityId === undefined) return refused("no_city");
  const fields = {
    placeId: place._id,
    cityId,
    approved: isApproved,
    approvedAt: isApproved
      ? approved === true
        ? now
        : existing?.approvedAt
      : undefined,
    pickedAt: isPick ? (existing?.pickedAt ?? now) : undefined,
    ...words,
    updatedAt: now,
  };
  if (existing === null) await ctx.db.insert("placeSelections", fields);
  else await ctx.db.patch(existing._id, fields);
  return await saved(ctx, place._id);
}

export const venueDraftValidator = v.object({
  name: v.string(),
  lat: v.number(),
  lng: v.number(),
  cityId: v.id("cities"),
  address: v.union(v.string(), v.null()),
  neighborhood: v.union(v.string(), v.null()),
  postalCode: v.union(v.string(), v.null()),
  kind: placeKindValidator,
  type: v.union(v.string(), v.null()),
  cuisine: v.union(cuisineValidator, v.null()),
  sourceUrl: v.string(),
  appleId: v.optional(v.string()),
});

export type VenueDraft = Infer<typeof venueDraftValidator>;

async function appleIdOwners(
  ctx: QueryCtx,
  draft: VenueDraft,
  appleId: string,
): Promise<{ taken: boolean; twins: Twin[] }> {
  const own = await ownership(ctx, "apple", appleId);
  const places =
    own.kind === "free" ? [] : own.kind === "owned" ? [own.place] : own.places;
  return {
    taken: own.kind !== "free",
    twins: places.map((place) => ({
      place,
      km: distanceKm(place, draft),
      sameName: false,
      sameSpot: false,
    })),
  };
}

export async function checkDraft(ctx: QueryCtx, draft: VenueDraft) {
  const { name, lat, lng, kind, type, cuisine } = draft;
  const { cityId, address, neighborhood, postalCode, appleId } = draft;
  const city = await cityOf(ctx, cityId);
  const { groups, problems } = await readFacts(
    ctx,
    {
      identity: { name, aliases: [] },
      point: { lat, lng },
      address: { cityId, address, neighborhood, postalCode },
      type: { kind, type, cuisine },
    },
    { place: null, city, applePoint: false },
  );
  const source = readSource(draft.sourceUrl);
  const found: EditorProblem[] = [
    ...(typeof source === "string" ? [] : source),
    ...problems,
  ];
  if (appleId !== undefined && !isApplePlaceId(appleId))
    found.push("invalid_apple_id");
  if (found.length > 0 || city === null || typeof source !== "string")
    return { problems: found, twins: [] };
  const { twins, complete } = await venueTwins(ctx, draft);
  if (appleId !== undefined) {
    const owners = await appleIdOwners(ctx, draft, appleId);
    if (owners.taken) found.push("apple_id_taken");
    for (const owner of owners.twins)
      if (!twins.some(({ place }) => place._id === owner.place._id))
        twins.unshift(owner);
  }
  if (!complete) found.push("too_many_namesakes");
  if (twins.some(({ sameSpot }) => sameSpot)) found.push("duplicate");
  if (found.length > 0) return { problems: found, twins };
  return {
    problems: found,
    twins,
    city,
    source,
    groups,
    confirmation: await batchDigest([
      source,
      groups.map(({ field, values }) => [field, values ?? {}]),
      twins.map(({ place }) => place._id),
      appleId ?? null,
    ]),
  };
}

export async function addVenue(
  ctx: MutationCtx,
  draft: VenueDraft,
  confirmation: string,
): Promise<Outcome> {
  const checked = await checkDraft(ctx, draft);
  if (checked.confirmation === undefined) return refused(...checked.problems);
  if (checked.confirmation !== confirmation) return STALE;
  const { city, groups, source } = checked;
  const name = String(groups[0]?.values?.name);
  const now = Date.now();
  const placeId = await ctx.db.insert("places", {
    name,
    searchName: foldedSearchName(name),
    city: city.name,
    lat: draft.lat,
    lng: draft.lng,
    status: "catalog",
    verification: "editor",
    verifiedAt: now,
    addedAt: now,
  });
  const place = await ctx.db.get(placeId);
  if (place === null) throw new Error("Place not found");
  await applyFacts(ctx, place, source, groups);
  if (draft.appleId !== undefined)
    await setEditorsRef(ctx, {
      placeId,
      provider: "apple",
      ref: draft.appleId,
      mode: "attach",
    });
  return await saved(ctx, placeId);
}

export async function saveAppleId(
  ctx: MutationCtx,
  { appleId, ...request }: EditRequest & { appleId: string },
): Promise<Outcome> {
  const place = await current(ctx, request);
  if (place === null) return STALE;
  if (place.mergedInto !== undefined) return refused("merged");
  if (isHidden(place)) return refused("hidden");
  if (!isApplePlaceId(appleId)) return refused("invalid_apple_id");
  for (const field of ["identity", "point"])
    if ((await provenanceRow(ctx, place._id, field)) === null)
      return refused("unverified_facts");
  const reference = {
    placeId: place._id,
    provider: "apple" as const,
    ref: appleId,
    mode: "attach" as const,
  };
  const plan = await planProviderRef(ctx, {
    ...reference,
    matchedBy: "editor",
  });
  if (plan.kind === "conflict") return refused("apple_id_taken");
  await setEditorsRef(ctx, reference);
  return await saved(ctx, place._id);
}

async function addedByHand(ctx: QueryCtx, place: Place): Promise<boolean> {
  if (
    place.verification !== "editor" ||
    place.status !== "catalog" ||
    place.importRunId !== undefined ||
    place.mergedInto !== undefined ||
    place.hiddenBy !== undefined
  )
    return false;
  const ref = await ctx.db
    .query("placeProviderRefs")
    .withIndex("by_place_and_provider", (q) => q.eq("placeId", place._id))
    .first();
  return ref === null;
}

export async function withdrawVenue(
  ctx: MutationCtx,
  request: EditRequest,
): Promise<Outcome> {
  const place = await current(ctx, request);
  if (place === null) return STALE;
  if (!(await addedByHand(ctx, place))) return refused("not_added_by_hand");
  const selection = await selectionOf(ctx, place._id);
  if (selection?.approved || selection?.pickedAt !== undefined)
    return refused("still_selected");
  await ctx.db.patch(place._id, { status: "hidden" });
  return await saved(ctx, place._id);
}
