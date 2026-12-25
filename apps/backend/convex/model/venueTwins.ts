import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { CITY_CONFIRM_KM } from "./cityResolution";
import { isHidden } from "./editorialCandidates";
import { LATITUDE_REACH, MATCH_KM } from "./matchDistance";
import { kindsClash } from "./placeMatcher";
import { foldedSearchName } from "./placeName";
import { canonicalPlace } from "./providerRefs";
import { distanceKm, SAME_PLACE_KM } from "./trip";

type Place = Doc<"places">;

const MAX_NAMESAKES = 100;
const MAX_SIMILAR = 50;
const MAX_TWINS = 20;

export type Spot = Pick<Place, "name" | "lat" | "lng" | "kind" | "cityId">;

export type Twin = {
  place: Place;
  km: number;
  sameName: boolean;
  sameSpot: boolean;
};

export type Twins = { twins: Twin[]; complete: boolean };

const namesakes = (
  ctx: QueryCtx,
  searchName: string,
  lat: number,
  reach: number,
) =>
  ctx.db
    .query("places")
    .withIndex("by_search_name_and_lat", (q) =>
      q
        .eq("searchName", searchName)
        .gte("lat", lat - reach)
        .lte("lat", lat + reach),
    )
    .take(MAX_NAMESAKES);

function sameSpot(spot: Spot, row: Place, km: number): boolean {
  if (isHidden(row)) return km <= SAME_PLACE_KM;
  return km <= MATCH_KM && !kindsClash(row.kind, spot.kind);
}

export async function venueTwins(
  ctx: QueryCtx,
  spot: Spot,
  self?: Id<"places">,
): Promise<Twins> {
  const searchName = foldedSearchName(spot.name);
  const near = await namesakes(
    ctx,
    searchName,
    spot.lat,
    (LATITUDE_REACH * SAME_PLACE_KM) / CITY_CONFIRM_KM,
  );
  const named = await namesakes(ctx, searchName, spot.lat, LATITUDE_REACH);
  const similar = await ctx.db
    .query("places")
    .withSearchIndex("search_folded_name", (q) =>
      q.search("searchName", searchName),
    )
    .take(MAX_SIMILAR);
  const { cityId } = spot;
  const inCity =
    cityId === undefined
      ? []
      : await ctx.db
          .query("places")
          .withSearchIndex("search_folded_name_by_city", (q) =>
            q.search("searchName", searchName).eq("cityId", cityId),
          )
          .take(MAX_SIMILAR);
  const rows = new Map(
    [...near, ...named, ...inCity, ...similar].map((row) => [row._id, row]),
  );
  const found = new Map<Id<"places">, Twin>();
  for (const row of rows.values()) {
    const sameName = foldedSearchName(row.name) === searchName;
    const km = distanceKm(row, spot);
    if (km > (sameName ? CITY_CONFIRM_KM : SAME_PLACE_KM)) continue;
    const owner = await canonicalPlace(ctx, row._id);
    const place = owner.kind === "place" ? owner.place : row;
    if (place._id === self) continue;
    const known = found.get(place._id);
    const twin = {
      place,
      km: Math.min(km, known?.km ?? Infinity),
      sameName: sameName || known?.sameName === true,
    };
    found.set(place._id, {
      ...twin,
      sameSpot: twin.sameName && sameSpot(spot, place, twin.km),
    });
  }
  return {
    twins: [...found.values()]
      .sort(
        (a, b) =>
          Number(b.sameSpot) - Number(a.sameSpot) ||
          a.km - b.km ||
          (a.place._id < b.place._id ? -1 : 1),
      )
      .slice(0, MAX_TWINS),
    complete: near.length < MAX_NAMESAKES,
  };
}
