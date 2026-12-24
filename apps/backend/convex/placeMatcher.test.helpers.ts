import type { WithoutSystemFields } from "convex/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Release } from "./model/catalogRelease";
import { LATITUDE_REACH } from "./model/matchDistance";
import {
  type MatchDecision,
  type MatchRecord,
  matchVenue,
} from "./model/placeMatcher";
import { matchVenue as previousMatchVenue } from "./placeMatcher.previous.test.helpers";

type Place = Doc<"places">;
type PlaceFields = WithoutSystemFields<Place>;

export const CAP = 100;
export const RUN: Release = { provider: "overture", observedAt: 1_000 };
export const HERE = { lat: 38.72, lng: -9.14 };
const KM_PER_DEGREE = 111.195;

export const northOf = (lat: number, km: number) => lat + km / KM_PER_DEGREE;

export const recordOf = (fields: Partial<MatchRecord> = {}): MatchRecord => ({
  ids: [{ provider: "overture", ref: "sent" }],
  searchName: "cafe",
  ...HERE,
  kind: "coffee",
  locality: "Lisboa",
  ...fields,
});

export const addVenue = (
  ctx: MutationCtx,
  fields: Partial<PlaceFields> = {},
): Promise<Id<"places">> =>
  ctx.db.insert("places", {
    name: "Cafe",
    searchName: "cafe",
    city: "Lisboa",
    ...HERE,
    kind: "coffee",
    status: "catalog",
    addedAt: 0,
    ...fields,
  });

export async function addVenues(
  ctx: MutationCtx,
  count: number,
  fields: (index: number) => Partial<PlaceFields>,
): Promise<Id<"places">[]> {
  const ids: Id<"places">[] = [];
  for (let i = 0; i < count; i++) ids.push(await addVenue(ctx, fields(i)));
  return ids;
}

export const addRef = (
  ctx: MutationCtx,
  placeId: Id<"places">,
  ref: string,
  fields: Partial<WithoutSystemFields<Doc<"placeProviderRefs">>> = {},
) =>
  ctx.db.insert("placeProviderRefs", {
    placeId,
    provider: "overture",
    ref,
    state: "active",
    matchedBy: "import",
    matchedAt: 1,
    ...fields,
  });

export const addPointSource = (ctx: MutationCtx, placeId: Id<"places">) =>
  ctx.db.insert("placeFieldSources", {
    placeId,
    field: "point",
    source: "overture",
    observedAt: 1,
  });

export async function addCity(
  ctx: MutationCtx,
  name: string,
  countryCode: string,
  names: string[],
): Promise<Id<"cities">> {
  const cityId = await ctx.db.insert("cities", {
    name,
    countryCode,
    ...HERE,
    timezone: "Europe/Lisbon",
    addedAt: 0,
  });
  for (const spelling of names)
    await ctx.db.insert("cityNames", {
      cityId,
      name: spelling,
      folded: spelling.toLowerCase(),
      countryCode,
    });
  return cityId;
}

export type Outcome = {
  kind: MatchDecision["kind"];
  venue?: Id<"places">;
  reason?: string;
  placeIds?: Id<"places">[];
};

const outcomeOf = (decision: MatchDecision): Outcome => {
  switch (decision.kind) {
    case "match":
      return { kind: "match", venue: decision.place._id };
    case "review":
      return decision;
    default:
      return { kind: decision.kind };
  }
};

export type Compared = {
  previous: Outcome;
  current: Outcome;
  crowded: { band: boolean; apple: boolean };
};

const isInBand = (place: Place, { lat }: MatchRecord) =>
  place.lat >= lat - LATITUDE_REACH && place.lat <= lat + LATITUDE_REACH;

export async function compareMatchers(
  ctx: QueryCtx,
  record: MatchRecord,
  run: Release = RUN,
): Promise<Compared> {
  const named = (await ctx.db.query("places").collect()).filter(
    ({ searchName }) => searchName === record.searchName,
  );
  return {
    previous: outcomeOf(await previousMatchVenue(ctx, record, run)),
    current: outcomeOf(await matchVenue(ctx, record, run)),
    crowded: {
      band: named.filter((place) => isInBand(place, record)).length >= CAP,
      apple: named.filter(({ appleId }) => appleId !== undefined).length >= CAP,
    },
  };
}

export const decisionOf = ({ kind, venue, reason }: Outcome) => ({
  kind,
  venue,
  reason,
});
