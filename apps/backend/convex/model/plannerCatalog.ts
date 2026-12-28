import { type Infer, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { env, type QueryCtx } from "../_generated/server";
import { CITY_CONFIRM_KM } from "./cityResolution";
import type { rankCatalogCandidates } from "./catalogRanking";
import {
  type EditorialCandidate,
  MAX_EDITORIAL_CANDIDATES,
  placeProblems,
  type readEditorialCandidates,
} from "./editorialCandidates";
import { sameVenue } from "./datePlan";
import { errorName, logEvent } from "./log";
import { placeDetailValidators } from "./placeDetailsFields";
import { type Removal, isRemovedSuggestion } from "./placeRemovals";
import { type VisitMark, visitAtPin } from "./placeVisits";
import type { Placed } from "./placeIdentity";
import { classify, type PlaceCategory } from "./placeVocab";
import { placeKey, splitSavedPlace } from "./plan";
import { distanceKm, type LatLng, middleOf } from "./trip";
import { tidyPlace } from "./tripPlace";
import { plannerCatalogSource } from "./plannerCatalogSource";
import type { resolvePlannerCity } from "./plannerCity";
import type { TripInterest } from "./tripPlan";
import { interestOfCategory } from "./tripSuggest";
import { venueInterest, venueKind } from "./venueRoles";
import { usableHours } from "./venueTiming";

export type PlannerCatalogSource = {
  resolvePlannerCity: typeof resolvePlannerCity;
  readEditorialCandidates: typeof readEditorialCandidates;
  rankCatalogCandidates: typeof rankCatalogCandidates;
};

export function dateCatalogOpen(): boolean {
  return env.DATE_CATALOG_ENABLED === "true" && plannerCatalogSource !== null;
}

export function tripCatalogOpen(): boolean {
  return env.TRIP_CATALOG_ENABLED === "true" && plannerCatalogSource !== null;
}

export const catalogPlaceValidator = v.object({
  name: v.string(),
  area: v.optional(v.string()),
  lat: v.number(),
  lng: v.number(),
  appleId: v.optional(v.string()),
  category: v.string(),
  hours: v.optional(placeDetailValidators.hours),
  visitMinutes: v.optional(placeDetailValidators.visitMinutes),
});
export type CatalogPlace = Infer<typeof catalogPlaceValidator>;

const CATEGORY: Record<PlaceCategory, string | null> = {
  restaurants: "Restaurant",
  cafes: "Cafe",
  bars: "Nightlife",
  bakeries: "Bakery",
  desserts: "Bakery",
  museums: "Museum",
  galleries: "Museum",
  attractions: null,
  landmarks: "Landmark",
  parks: "Park",
  beaches: "Beach",
  viewpoints: "Landmark",
  activities: null,
  shopping: "Store",
  markets: "Store",
  accommodation: null,
};

const TYPE_CATEGORY: Record<string, string> = {
  amusement_park: "AmusementPark",
  aquarium: "Aquarium",
  art_museum: "Museum",
  botanical_garden: "Park",
  brewery: "Brewery",
  castle: "Castle",
  distillery: "Distillery",
  fort: "Fortress",
  hiking_trail: "Hiking",
  history_museum: "Museum",
  movie_theater: "MovieTheater",
  national_park: "NationalPark",
  nightlife_venue: "Nightlife",
  dance_club: "Nightlife",
  performing_arts_venue: "Theater",
  planetarium: "Planetarium",
  science_museum: "Museum",
  winery: "Winery",
  zoo: "Zoo",
};

const KIND_CATEGORY: Partial<
  Record<NonNullable<Doc<"places">["kind"]>, string>
> = {
  food: "Restaurant",
  coffee: "Cafe",
  dessert: "Bakery",
  drinks: "Nightlife",
  shopping: "Store",
};

const INTEREST_CATEGORY: Partial<Record<TripInterest, string>> = {
  culture: "Museum",
  sights: "Landmark",
  outdoors: "Park",
};

function categoryOf(place: Doc<"places">): string | null {
  const kind = venueKind(place);
  const interest = venueInterest(place);
  const known = place.type === undefined ? null : classify([place.type]);
  const named = [
    place.category,
    place.type && TYPE_CATEGORY[place.type],
    known && CATEGORY[known.category],
    kind && KIND_CATEGORY[kind],
    interest && INTEREST_CATEGORY[interest],
  ].flatMap((category) => category || []);
  return (
    named.find((category) => interestOfCategory(category) === interest) ??
    named.at(0) ??
    null
  );
}

export function catalogPlace(
  candidate: EditorialCandidate,
  atMs?: number,
): CatalogPlace | null {
  const { place, details } = candidate;
  const category = categoryOf(place);
  if (category === null) return null;
  const hours = usableHours(candidate, atMs);
  return {
    ...tidyPlace({
      name: place.name,
      lat: place.lat,
      lng: place.lng,
      category,
      appleId: place.appleId,
      area: place.neighborhood,
    }),
    category,
    ...(hours !== null ? { hours } : {}),
    ...(details?.visitMinutes !== undefined
      ? { visitMinutes: details.visitMinutes }
      : {}),
  };
}

export type CatalogCity = {
  city: Doc<"cities">;
  candidates: EditorialCandidate[];
  rank: PlannerCatalogSource["rankCatalogCandidates"];
};

export async function catalogCityNamed(
  ctx: QueryCtx,
  name: string,
): Promise<Doc<"cities"> | null> {
  if (plannerCatalogSource === null) return null;
  const cityId = await plannerCatalogSource.resolvePlannerCity(ctx, name);
  const city = cityId === null ? null : await ctx.db.get(cityId);
  return city === null || city.mergedInto !== undefined ? null : city;
}

export async function readCatalogCity(
  ctx: QueryCtx,
  name: string,
): Promise<CatalogCity | null> {
  const source = plannerCatalogSource;
  const city = await catalogCityNamed(ctx, name);
  if (source === null || city === null) return null;
  const candidates = await source.readEditorialCandidates(
    ctx,
    city._id,
    MAX_EDITORIAL_CANDIDATES,
  );
  return {
    city,
    candidates: candidates
      .slice(0, MAX_EDITORIAL_CANDIDATES)
      .filter(({ place }) => placeProblems(place, city).length === 0),
    rank: source.rankCatalogCandidates,
  };
}

export async function orNoCatalog<T>(
  work: () => Promise<T | null>,
): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    logEvent("warn", "planner_catalog_failed", {
      error_name: errorName(error),
    });
    return null;
  }
}

export function sameCity(centre: LatLng, points: LatLng[]): boolean {
  const middle = middleOf(points);
  return middle === null || distanceKm(middle, centre) <= CITY_CONFIRM_KM;
}

export function newToPerson(claim: {
  been: readonly string[];
  visitMarks: readonly VisitMark[];
  removed: readonly Removal[];
  sources?: readonly { places: readonly string[] }[];
}): (place: Placed) => boolean {
  const known = new Set(
    [
      ...claim.been,
      ...(claim.sources ?? []).flatMap((source) =>
        source.places.map((place) => splitSavedPlace(place).name),
      ),
    ].map(placeKey),
  );
  const visited = visitAtPin(claim.visitMarks);
  const visits = claim.visitMarks.flatMap(({ key, name = key, spots = [] }) =>
    spots.map((spot) => ({ ...spot, name })),
  );
  return (place) =>
    !known.has(placeKey(place.name)) &&
    !visited(place) &&
    !visits.some((visit) => sameVenue(visit, place)) &&
    !isRemovedSuggestion(claim.removed, place);
}
