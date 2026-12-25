import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { env, type QueryCtx } from "../_generated/server";
import { CITY_CONFIRM_KM } from "./cityResolution";
import type { DateAsk } from "./datePlan";
import { errorName, logEvent } from "./log";
import { placeDetailValidators } from "./placeDetailsFields";
import { type Removal, isRemovedSuggestion } from "./placeRemovals";
import { type VisitMark, visitAtPin } from "./placeVisits";
import type { Placed } from "./placeIdentity";
import { classify, type PlaceCategory } from "./placeVocab";
import { placeKey, splitSavedPlace } from "./plan";
import { distanceKm, type LatLng, middleOf } from "./trip";
import { tidyPlace, validPoint } from "./tripPlace";
import { plannerCatalogSource } from "./plannerCatalogSource";

export type EditorialCandidate = {
  place: Doc<"places">;
  details: Doc<"placeDetails"> | null;
  vibes: string[];
  occasions: string[];
  groups: string[];
  dayparts: string[];
  isPick: boolean;
};

export type CatalogRankRequest = {
  mode: "date" | "trip";
  cityId: Id<"cities">;
  dateKind?: DateAsk;
  interests?: readonly string[];
  startAtMs?: number;
  timezone?: string;
  maxPriceLevel?: number;
  excludedPlaceIds?: readonly Id<"places">[];
  limit: number;
};

export type RankedCatalogCandidate = EditorialCandidate & { score: number };

export type PlannerCatalogSource = {
  resolvePlannerCity: (
    ctx: QueryCtx,
    city: string,
  ) => Promise<Id<"cities"> | null>;
  readEditorialCandidates: (
    ctx: QueryCtx,
    cityId: Id<"cities">,
    limit: number,
  ) => Promise<EditorialCandidate[]>;
  rankCatalogCandidates: (
    candidates: readonly EditorialCandidate[],
    request: CatalogRankRequest,
  ) => RankedCatalogCandidate[];
};

export const MAX_CATALOG_CANDIDATES = 300;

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
  tags: v.array(v.string()),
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

const KIND_TAG: Partial<Record<NonNullable<Doc<"places">["kind"]>, string>> = {
  food: "food",
  coffee: "coffee",
  dessert: "dessert",
  drinks: "bar",
};

function categoryOf(place: Doc<"places">): string | null {
  if (place.category !== undefined) return place.category;
  const type = place.type ?? place.sourceType;
  if (type !== undefined) {
    const known = classify([type]);
    const named = TYPE_CATEGORY[type] ?? (known && CATEGORY[known.category]);
    if (named) return named;
  }
  return place.kind === undefined ? null : (KIND_CATEGORY[place.kind] ?? null);
}

export function usablePlace(
  place: Doc<"places">,
  cityId: Id<"cities">,
): boolean {
  return (
    place.cityId === cityId &&
    place.status !== "hidden" &&
    place.mergedInto === undefined &&
    place.kind !== "stay" &&
    (place.operatingStatus ?? "open") === "open" &&
    validPoint(place.lat, place.lng) &&
    placeKey(place.name) !== ""
  );
}

export function catalogPlace({
  place,
  details,
}: EditorialCandidate): CatalogPlace | null {
  const category = categoryOf(place);
  if (category === null) return null;
  const tag = place.kind === undefined ? undefined : KIND_TAG[place.kind];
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
    tags: tag === undefined ? [] : [tag],
    ...(details?.hours !== undefined ? { hours: details.hours } : {}),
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
    MAX_CATALOG_CANDIDATES,
  );
  return {
    city,
    candidates: candidates
      .slice(0, MAX_CATALOG_CANDIDATES)
      .filter(({ place }) => usablePlace(place, city._id)),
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
  return (place) =>
    !known.has(placeKey(place.name)) &&
    !visited(place) &&
    !isRemovedSuggestion(claim.removed, place);
}
