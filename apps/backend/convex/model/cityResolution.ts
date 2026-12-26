import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { placeKey } from "./plan";
import { distanceKm, type LatLng } from "./trip";
import { validPoint } from "./tripPlace";

export const CITY_CONFIRM_KM = 50;
export const MAX_CITY_NAME_ROWS = 50;

export type CityEvidence = {
  name: string;
  countryCode?: string;
  region?: string;
  point?: LatLng;
};

export type CityCandidate = Pick<
  Doc<"cities">,
  "_id" | "region" | "regionCode" | "lat" | "lng"
>;

export const cityResolutionValidator = v.union(
  v.object({ cityId: v.id("cities") }),
  v.object({
    cityId: v.null(),
    reason: v.union(
      v.literal("no_name"),
      v.literal("invalid_country"),
      v.literal("invalid_point"),
      v.literal("too_many_names"),
      v.literal("no_candidates"),
      v.literal("unconfirmed"),
      v.literal("ambiguous"),
    ),
  }),
);

export type CityResolution = Infer<typeof cityResolutionValidator>;

type UnresolvedCity = Extract<CityResolution, { cityId: null }>["reason"];

const unresolved = (reason: UnresolvedCity): CityResolution => ({
  cityId: null,
  reason,
});

const COUNTRY_CODE = /^[A-Z]{2}$/;

const normalizeCountryCode = (code: string) => code.trim().toUpperCase();

const hasCountryCodeShape = (code: string) => COUNTRY_CODE.test(code);

function regionKeys(city: CityCandidate): string[] {
  const subdivision = city.regionCode?.split("-").slice(1).join("-");
  return [city.region, city.regionCode, subdivision]
    .filter((value): value is string => Boolean(value))
    .map(placeKey)
    .filter(Boolean);
}

function regionMatches(city: CityCandidate, region: string) {
  const key = placeKey(region);
  return key !== "" && regionKeys(city).includes(key);
}

function contradicts(city: CityCandidate, evidence: CityEvidence) {
  const { region, point } = evidence;
  if (point && distanceKm(point, city) > CITY_CONFIRM_KM) return true;
  return Boolean(
    region && regionKeys(city).length && !regionMatches(city, region),
  );
}

function confirms(city: CityCandidate, evidence: CityEvidence) {
  const { region, point, countryCode } = evidence;
  if (point) return distanceKm(point, city) <= CITY_CONFIRM_KM;
  return Boolean(countryCode && region && regionMatches(city, region));
}

function nearest(cities: CityCandidate[], point: LatLng): CityResolution {
  const ranked = cities
    .map((city) => ({ city, km: distanceKm(point, city) }))
    .sort((a, b) => a.km - b.km);
  if (ranked[1] && ranked[1].km === ranked[0].km)
    return unresolved("ambiguous");
  return { cityId: ranked[0].city._id };
}

function confirmedCities(
  cities: CityCandidate[],
  evidence: CityEvidence,
): CityCandidate[] {
  const region =
    evidence.region && placeKey(evidence.region) ? evidence.region : undefined;
  const known = { ...evidence, region };
  return cities.filter(
    (city) => !contradicts(city, known) && confirms(city, known),
  );
}

export function pickCity(
  candidates: CityCandidate[],
  evidence: CityEvidence,
): CityResolution {
  const distinct = [
    ...new Map(candidates.map((city) => [city._id, city])).values(),
  ];
  if (evidence.point && !validPoint(evidence.point.lat, evidence.point.lng))
    return unresolved("invalid_point");
  if (!distinct.length) return unresolved("no_candidates");
  const confirmed = confirmedCities(distinct, evidence);
  if (!confirmed.length) return unresolved("unconfirmed");
  if (confirmed.length === 1) return { cityId: confirmed[0]._id };
  return evidence.point
    ? nearest(confirmed, evidence.point)
    : unresolved("ambiguous");
}

export async function survivingCity(ctx: QueryCtx, cityId: Id<"cities">) {
  const city = await ctx.db.get(cityId);
  if (!city?.mergedInto) return city;
  const target = await ctx.db.get(city.mergedInto);
  return target && !target.mergedInto ? target : null;
}

export async function namedCities(
  ctx: QueryCtx,
  folded: string,
  countryCode: string | undefined,
) {
  const rows = await ctx.db
    .query("cityNames")
    .withIndex("by_folded_and_country_code", (q) =>
      countryCode === undefined
        ? q.eq("folded", folded)
        : q.eq("folded", folded).eq("countryCode", countryCode),
    )
    .take(MAX_CITY_NAME_ROWS + 1);
  if (rows.length > MAX_CITY_NAME_ROWS) return null;
  const ids = [...new Set(rows.map((row) => row.cityId))];
  const cities = await Promise.all(ids.map((id) => survivingCity(ctx, id)));
  return cities.filter(
    (city): city is Doc<"cities"> =>
      city !== null &&
      (countryCode === undefined || city.countryCode === countryCode),
  );
}

export async function resolveCity(
  ctx: QueryCtx,
  evidence: CityEvidence,
): Promise<CityResolution> {
  const folded = placeKey(evidence.name);
  if (!folded) return unresolved("no_name");
  const countryCode =
    evidence.countryCode === undefined
      ? undefined
      : normalizeCountryCode(evidence.countryCode);
  if (countryCode !== undefined && !hasCountryCodeShape(countryCode))
    return unresolved("invalid_country");
  const cities = await namedCities(ctx, folded, countryCode);
  if (cities === null) return unresolved("too_many_names");
  return pickCity(cities, { ...evidence, countryCode });
}

export async function fitsSeveralCities(
  ctx: QueryCtx,
  { name, point, ...evidence }: CityEvidence,
): Promise<boolean> {
  const countryCode =
    evidence.countryCode && normalizeCountryCode(evidence.countryCode);
  const cities = await namedCities(ctx, placeKey(name), countryCode);
  const known = { ...evidence, name, point, countryCode };
  return cities !== null && confirmedCities(cities, known).length > 1;
}

type Location = { cityId?: Id<"cities">; countryCode?: string };

export async function locationsClash(
  ctx: QueryCtx,
  ...locations: [Location, Location]
): Promise<boolean> {
  const [a, b] = await Promise.all(
    locations.map(async ({ cityId, countryCode }) => {
      const city =
        cityId === undefined ? null : await survivingCity(ctx, cityId);
      const country = city?.countryCode ?? countryCode;
      return {
        city: city?._id,
        country: country && normalizeCountryCode(country),
      };
    }),
  );
  const differ = (one?: string, other?: string) =>
    Boolean(one && other) && one !== other;
  return differ(a.city, b.city) || differ(a.country, b.country);
}
