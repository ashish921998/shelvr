import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { isOutdated, type Release } from "./model/catalogRelease";
import {
  CITY_CONFIRM_KM,
  locationsClash,
  MAX_CITY_NAME_ROWS,
} from "./model/cityResolution";
import { provenanceRow } from "./model/fieldProvenanceWrite";
import { LATITUDE_REACH, MATCH_KM } from "./model/matchDistance";
import { placeKey } from "./model/plan";
import type { MatchReviewReason } from "./model/placeRefFields";
import {
  activeRef,
  canonicalPlace,
  type ImportId,
  MAX_REVIEW_PLACES,
  placeRefs,
} from "./model/providerRefs";
import { distanceKm, SAME_PLACE_KM } from "./model/trip";

type Place = Doc<"places">;

const MAX_CANDIDATES = 100;
const MAX_SEARCH_TERMS = 16;

const EAT_AND_DRINK = new Set(["food", "drinks", "coffee", "dessert"]);

export type MatchRecord = {
  ids: ImportId[];
  searchName: string;
  lat: number;
  lng: number;
  kind?: string;
  locality?: string;
  cityId?: Id<"cities">;
  countryCode?: string;
};

export type MatchDecision =
  | { kind: "match"; place: Place }
  | { kind: "new" | "outdated" }
  | {
      kind: "review";
      reason: Extract<
        MatchReviewReason,
        "ambiguous_match" | "provider_conflict" | "incomplete_candidates"
      >;
      placeIds: Id<"places">[];
    };

type Found = { place: Place; km: number };

const family = (kind: string) => (EAT_AND_DRINK.has(kind) ? "eat" : kind);

export const kindsClash = (a: string | undefined, b: string | undefined) =>
  a !== undefined && b !== undefined && family(a) !== family(b);

export async function hasApplePoint(
  ctx: QueryCtx,
  place: Place,
): Promise<boolean> {
  return (
    place.appleId !== undefined &&
    (await provenanceRow(ctx, place._id, "point")) === null
  );
}

async function searchByName(
  ctx: QueryCtx,
  { searchName, cityId }: MatchRecord,
): Promise<Place[]> {
  const text = searchName.split(" ").slice(0, MAX_SEARCH_TERMS).join(" ");
  const search = (city?: { id: Id<"cities"> | undefined }) =>
    ctx.db
      .query("places")
      .withSearchIndex("search_folded_name_by_city", (q) => {
        const named = q.search("searchName", text);
        return city ? named.eq("cityId", city.id) : named;
      })
      .take(MAX_CANDIDATES);
  const pages =
    cityId === undefined
      ? [await search()]
      : [await search({ id: cityId }), await search({ id: undefined })];
  return pages.flat();
}

async function namesakes(
  ctx: QueryCtx,
  record: MatchRecord,
): Promise<{ rows: Place[]; complete: boolean }> {
  const { searchName, lat } = record;
  const searched = await searchByName(ctx, record);
  const exact = await ctx.db
    .query("places")
    .withIndex("by_search_name_and_lat", (q) =>
      q
        .eq("searchName", searchName)
        .gte("lat", lat - LATITUDE_REACH)
        .lte("lat", lat + LATITUDE_REACH),
    )
    .take(MAX_CANDIDATES);
  const withAppleId = await ctx.db
    .query("places")
    .withIndex("by_search_name_and_apple_id", (q) =>
      q.eq("searchName", searchName).gt("appleId", undefined),
    )
    .take(MAX_CANDIDATES);
  const rows = new Map(
    [...searched, ...exact, ...withAppleId]
      .filter((row) => row.searchName === searchName)
      .map((row) => [row._id, row]),
  );
  return {
    rows: [...rows.values()],
    complete:
      exact.length < MAX_CANDIDATES && withAppleId.length < MAX_CANDIDATES,
  };
}

async function inSameCity(
  ctx: QueryCtx,
  place: Place,
  { locality, cityId }: MatchRecord,
): Promise<boolean> {
  const folded = placeKey(place.city);
  if (locality !== undefined && folded === placeKey(locality)) return true;
  if (cityId === undefined) return false;
  if (place.cityId === cityId) return true;
  const names = await ctx.db
    .query("cityNames")
    .withIndex("by_folded_and_country_code", (q) => q.eq("folded", folded))
    .take(MAX_CITY_NAME_ROWS);
  return names.some((row) => row.cityId === cityId);
}

async function holdsOtherId(
  ctx: QueryCtx,
  place: Place,
  ids: readonly ImportId[],
): Promise<boolean> {
  for (const { provider, ref } of ids) {
    const refs = await placeRefs(ctx, place._id, provider);
    if (activeRef(place, refs, provider).some((held) => held !== ref))
      return true;
  }
  return false;
}

async function candidates(
  ctx: QueryCtx,
  record: MatchRecord,
  rows: Place[],
): Promise<{ found: Found[]; undecidable: Id<"places">[] }> {
  const found = new Map<Id<"places">, Found>();
  const undecidable = new Set<Id<"places">>();
  for (const row of rows) {
    if (await hasApplePoint(ctx, row)) {
      if (await inSameCity(ctx, row, record)) undecidable.add(row._id);
      continue;
    }
    const km = distanceKm(row, record);
    if (km > CITY_CONFIRM_KM) continue;
    const survivor = await canonicalPlace(ctx, row._id);
    if (survivor.kind !== "place") {
      undecidable.add(row._id);
      continue;
    }
    const { place } = survivor;
    const known = found.get(place._id)?.km ?? Infinity;
    found.set(place._id, { place, km: Math.min(km, known) });
  }
  return {
    found: [...found.values()].sort(
      (a, b) => a.km - b.km || (a.place._id < b.place._id ? -1 : 1),
    ),
    undecidable: [...undecidable].sort(),
  };
}

function review(
  reason: Extract<MatchDecision, { kind: "review" }>["reason"],
  placeIds: Id<"places">[],
): MatchDecision {
  return {
    kind: "review",
    reason,
    placeIds: placeIds.slice(0, MAX_REVIEW_PLACES),
  };
}

function byDistance(rows: readonly Place[], record: MatchRecord): Place[] {
  const fromApple = (place: Place) => place.appleId !== undefined;
  return [
    ...rows
      .filter((place) => !fromApple(place))
      .map((place) => ({ place, km: distanceKm(place, record) }))
      .sort((a, b) => a.km - b.km)
      .map(({ place }) => place),
    ...rows.filter(fromApple),
  ];
}

const idsOf = (found: readonly Found[]) => found.map(({ place }) => place._id);

export async function matchVenue(
  ctx: QueryCtx,
  record: MatchRecord,
  { provider, observedAt }: Release,
): Promise<MatchDecision> {
  const { rows, complete } = await namesakes(ctx, record);
  if (!complete)
    return review(
      "incomplete_candidates",
      byDistance(rows, record).map((place) => place._id),
    );
  const { found, undecidable } = await candidates(ctx, record, rows);
  const near = found.filter(({ km }) => km <= MATCH_KM);
  const close = found.filter(({ km }) => km <= SAME_PLACE_KM);
  if (await isOutdated(ctx, idsOf(close), provider, observedAt))
    return { kind: "outdated" };
  if (undecidable.length > 0 || near.length > 1)
    return review("ambiguous_match", [...idsOf(near), ...undecidable]);
  const [only] = near;
  if (only !== undefined) {
    if (await holdsOtherId(ctx, only.place, record.ids))
      return review("provider_conflict", idsOf(near));
    return kindsClash(only.place.kind, record.kind) ||
      (await locationsClash(ctx, only.place, record))
      ? review("ambiguous_match", idsOf(near))
      : { kind: "match", place: only.place };
  }
  if (close.length > 0) return review("ambiguous_match", idsOf(close));
  const ownId = record.ids.filter((id) => id.provider === provider);
  const unlisted: Found[] = [];
  for (const branch of found) {
    if (unlisted.length === MAX_REVIEW_PLACES) break;
    if (!(await holdsOtherId(ctx, branch.place, ownId))) unlisted.push(branch);
  }
  return unlisted.length > 0
    ? review("ambiguous_match", idsOf(unlisted))
    : { kind: "new" };
}
