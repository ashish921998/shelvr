"use node";

import { visitAtPin, visitMatcher } from "./model/placeVisits";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { v, type Infer } from "convex/values";
import { action, env, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { newToPerson, orNoCatalog, sameCity } from "./model/plannerCatalog";
import {
  catalogSuggestion,
  type CatalogTripPlace,
  keepOpenStops,
  nearSaves,
} from "./model/tripCatalog";
import type { Id } from "./_generated/dataModel";
import {
  appleMapsAccessToken,
  appleMapsConfig,
  appleMapsLookup,
  appleMapsSearchCities,
  type AppleCity,
  appleMapsFind,
  appleMapsFindPlaces,
  appleMapsSearchPlaces,
  UNAVAILABLE,
  type ApplePoi,
} from "./model/appleMaps";
import { logEvent } from "./model/log";
import { validPoint } from "./model/tripPlace";
import { countryName, MAX_TRIP_COUNTRIES } from "./model/tripCountries";
import { isRemovedSuggestion, removalsSince } from "./model/placeRemovals";
import {
  placeKey,
  shuffled,
  splitSavedPlace,
  suggestSavedPlaces,
  type PlanPlace,
} from "./model/plan";
import {
  cityKey,
  distanceKm,
  dropStrays,
  lookupQuery,
  MAX_CITY_CHARS,
  middleOf,
  STOPS_PER_DAY,
  tripPaceValidator,
  tripPlaceCap,
  TRIP_PLAN_LEASE_MS,
  uniquePlacePins,
  type LatLng,
  type TripPace,
} from "./model/trip";
import {
  createTripPlanResultValidator,
  tripIncludeValidator,
  searchTripPlacesResultValidator,
  tripInterestValidator,
  type TripInterest,
  type TripPlace,
} from "./model/tripPlan";
import {
  alreadyTaken,
  balanceSuggestions,
  chainNames,
  dayRhythm,
  INTEREST_CATEGORIES,
  kindOf,
  rhythmNeeds,
  rhythmSuggestions,
  type StopKind,
  keepSuggestion,
  layoutTripPlan,
  mergeSavedNamesakes,
  nextBatch,
  DAY_TRIP_SUGGESTION_KM,
  dayTripInterests,
  dayTripRoom,
  dayTripSearches,
  planDayTrips,
  saveWhy,
  SEARCH_RADIUS_KM,
  searchQueues,
  tasteQueries,
  type DayTrip,
  type PlannedStop,
  type Suggestion,
} from "./model/tripSuggest";

/** Apple calls one trip may make, token included; the free quota is 25,000 a day per team. */
const MAX_APPLE_CALLS = 24;
/** Saved places without a pin that may be looked up; the rest of the budget suggests places. */
const MAX_SAVE_LOOKUPS = 6;
/** Suggestions past the days' room, left unplanned to swap in. */
const EXTRA_SUGGESTIONS = 5;
const CLAIM_POLL_MS = 1_000;

/** What claimTripPlanInternal returns, read off its validator so the two cannot drift. */
type ClaimAnswer = FunctionReturnType<
  typeof internal.tripPlannerData.claimTripPlanInternal
>;
type Claim = Extract<ClaimAnswer, { from: "saves" | "list" }>;
type SavesClaim = Extract<Claim, { from: "saves" }>;
type ListClaim = Extract<Claim, { from: "list" }>;
type SavedPin = SavesClaim["pins"][number];

type Maps = { token: string; left: number; lang?: string };

export function appleLang(locale: string | undefined): string | undefined {
  const tag = locale?.trim();
  return tag && tag.length <= 20 && /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(tag)
    ? tag
    : undefined;
}

async function openMaps(lang: string | undefined): Promise<Maps | null> {
  const config = appleMapsConfig(env);
  if (config === null) {
    logEvent("info", "trip_plan_maps_unconfigured", {});
    return null;
  }
  const token = await appleMapsAccessToken(config);
  if (token === null) {
    logEvent("warn", "trip_plan_map_token_failed", {});
    return null;
  }
  return {
    token,
    left: MAX_APPLE_CALLS - 1,
    ...(lang !== undefined ? { lang } : {}),
  };
}

/** Charges `calls` requests to the trip's Apple budget, when there is room for all of them. */
function spend(maps: Maps | null, calls = 1): maps is Maps {
  if (maps === null || maps.left < calls) return false;
  maps.left -= calls;
  return true;
}

// appleMapsLookup's search retries as a point of interest when the first answer is only a city.
const SEARCH_LOOKUP_CALLS = 2;

function pinNamesPlace(pin: SavedPin, place: PlanPlace): boolean {
  const key = placeKey(place.name);
  return (
    pin.itemId === place.itemId &&
    (placeKey(pin.name) === key ||
      placeKey(splitSavedPlace(pin.name).name) === key)
  );
}

export function unvisitedSavedPlaces(
  claim: Pick<SavesClaim, "been" | "sources" | "pins" | "visitMarks">,
): { place: PlanPlace; pin: SavedPin | null }[] {
  const visited = visitMatcher(claim.visitMarks, claim.pins);
  const places = suggestSavedPlaces(
    claim.sources,
    new Set(claim.been.map(placeKey)),
    Number.MAX_SAFE_INTEGER,
    { distinctSaves: true },
  );
  return places.flatMap<{ place: PlanPlace; pin: SavedPin | null }>((place) => {
    const matching = claim.pins.filter((pin) => pinNamesPlace(pin, place));
    if (matching.length === 0) return [{ place, pin: null }];
    const unvisited = matching
      .filter((pin) => !visited(pin))
      .map((pin) => ({ ...pin, name: place.name }));
    return uniquePlacePins(unvisited, (kept, repeat) => ({
      ...kept,
      category: kept.category ?? repeat.category,
    })).map((pin) => ({ place, pin }));
  });
}

function saveStop(
  place: PlanPlace,
  at: LatLng & { appleId?: string; category?: string },
  why: string | undefined,
): PlannedStop {
  return {
    source: "save",
    itemId: place.itemId,
    name: place.name,
    ...(place.area ? { area: place.area } : {}),
    lat: at.lat,
    lng: at.lng,
    ...(at.appleId !== undefined ? { appleId: at.appleId } : {}),
    ...(at.category !== undefined ? { category: at.category } : {}),
    ...(why !== undefined ? { why } : {}),
  };
}

function distinctSavedStops(stops: PlannedStop[]): PlannedStop[] {
  return mergeSavedNamesakes(uniquePlacePins(stops));
}

function listStops(claim: ListClaim): {
  stops: PlannedStop[];
  centre: LatLng | null;
} {
  const stops = distinctSavedStops(
    shuffled(claim.places).map(
      ({ addedAt: _addedAt, tags: _tags, ...place }): PlannedStop => ({
        source: "save",
        ...place,
      }),
    ),
  ).slice(0, tripPlaceCap(claim.days));
  return { stops, centre: middleOf(stops) };
}

/** The city's unvisited saved places with a pin: stored pins first, then a few looked up near the city. */
async function savedStops(
  claim: SavesClaim,
  maps: Maps | null,
): Promise<{ stops: PlannedStop[]; centre: LatLng | null }> {
  const cap = tripPlaceCap(claim.days);
  const candidates = unvisitedSavedPlaces(claim);
  const pinned = dropStrays(candidates.map(({ pin }) => pin));
  const visited = visitAtPin(claim.visitMarks);
  const sources = new Map(
    claim.sources.map((source) => [source.itemId, source]),
  );
  const why = (place: PlanPlace) => saveWhy(place, sources.get(place.itemId));
  const mapped: PlannedStop[] = [];
  const unpinned: PlanPlace[] = [];
  candidates.forEach(({ place }, i) => {
    const pin = pinned[i];
    if (pin) mapped.push(saveStop(place, pin, why(place)));
    else unpinned.push(place);
  });
  const stops = distinctSavedStops(mapped).slice(0, cap);
  let centre = middleOf(stops);
  if (centre === null && spend(maps)) {
    centre = await appleMapsLookup(maps.token, "geocode", claim.city);
  }
  // Place names come from the model's reading of a save, so they reach Apple only while AI is allowed.
  if (centre !== null && claim.aiAllowed && maps !== null) {
    const room = Math.min(
      MAX_SAVE_LOOKUPS,
      cap - stops.length,
      Math.floor(maps.left / SEARCH_LOOKUP_CALLS),
    );
    const asked = unpinned.slice(0, Math.max(0, room));
    maps.left -= asked.length * SEARCH_LOOKUP_CALLS;
    const found = await Promise.all(
      asked.map((place) =>
        appleMapsLookup(
          maps.token,
          "search",
          lookupQuery(place, claim.city),
          centre!,
        ),
      ),
    );
    asked.forEach((place, i) => {
      const at = found[i];
      if (
        at &&
        !visited({ name: place.name, ...at }) &&
        !isRemovedSuggestion(
          removalsSince(claim.removed, sources.get(place.itemId)!.savedAt),
          { name: place.name, ...at },
        )
      )
        stops.push(saveStop(place, at, why(place)));
    });
  }
  return { stops: distinctSavedStops(stops), centre };
}

function suggestedStop(found: Suggestion): PlannedStop {
  const { interest: _interest, ...poi } = found;
  return { source: "suggested", ...poi };
}

/** Apple Maps places for the chosen interests, searched from the saves' taste first, balanced across interests. */
async function suggestStops(
  claim: Claim,
  maps: Maps | null,
  centre: LatLng,
  taken: PlannedStop[],
  wanted: number,
  interests: TripInterest[],
  needs: ReadonlyMap<StopKind, number>,
  catalog: readonly Suggestion[],
): Promise<{ stops: PlannedStop[]; searches: number }> {
  const taste = claim.aiAllowed
    ? tasteQueries(claim.tastes, interests, claim.city)
    : {};
  const queues = searchQueues(interests, taste, centre);
  const need = Math.ceil(wanted / interests.length) + 1;
  const lists = new Map<TripInterest, Suggestion[]>(
    interests.map((interest) => [interest, []]),
  );
  const been = new Set(claim.been.map(placeKey));
  const visited = visitAtPin(claim.visitMarks);
  const seen: ApplePoi[] = [];
  const kept: { name: string; lat: number; lng: number; appleId?: string }[] = [
    ...taken,
  ];
  for (const place of catalog) {
    if (alreadyTaken(kept, place)) continue;
    lists.get(place.interest)?.push(place);
    kept.push(place);
  }
  const total = () => [...lists.values()].reduce((n, l) => n + l.length, 0);
  const short = (interest: TripInterest) => {
    const chains = chainNames(seen);
    return [...needs].some(
      ([kind, count]) =>
        INTEREST_CATEGORIES[interest].some(
          (category) => kindOf({ category }) === kind,
        ) &&
        [...lists.values()]
          .flat()
          .filter(
            (place) =>
              kindOf(place) === kind && !chains.has(placeKey(place.name)),
          ).length < count,
    );
  };
  const more = (interest: TripInterest) =>
    (lists.get(interest)?.length ?? 0) < need ||
    total() < wanted ||
    short(interest);
  let searches = 0;
  while (maps !== null) {
    const batch = nextBatch(
      queues,
      more,
      Math.min(interests.length, maps.left),
    );
    if (batch.length === 0) break;
    maps.left -= batch.length;
    searches += batch.length;
    const replies = await Promise.all(
      batch.map((search) =>
        appleMapsSearchPlaces(maps.token, search.query, {
          near: search.at,
          categories: search.categories,
          ...(maps.lang !== undefined ? { lang: maps.lang } : {}),
        }),
      ),
    );
    batch.forEach((search, i) => {
      for (const found of replies[i]) {
        seen.push(found);
        const suggestion = { ...found, interest: search.interest };
        if (
          visited(found) ||
          !keepSuggestion(suggestion, {
            centre,
            been,
            taken: kept,
            removed: claim.removed,
          })
        )
          continue;
        lists.get(search.interest)?.push(suggestion);
        kept.push(suggestion);
      }
    });
  }
  return {
    stops: rhythmSuggestions(
      lists,
      interests,
      wanted,
      needs,
      chainNames(seen),
    ).map(suggestedStop),
    searches,
  };
}

async function suggestDayTripStops(
  claim: Claim,
  maps: Maps,
  dayTrips: DayTrip[],
  taken: PlannedStop[],
  interests: TripInterest[],
  pace: TripPace,
): Promise<{ stops: PlannedStop[]; searches: number }> {
  const planned = dayTripSearches(dayTrips, interests, pace).slice(
    0,
    maps.left,
  );
  if (planned.length === 0) return { stops: [], searches: 0 };
  maps.left -= planned.length;
  const replies = await Promise.all(
    planned.map((search) =>
      appleMapsSearchPlaces(maps.token, search.query, {
        near: search.at,
        categories: search.categories,
        ...(maps.lang !== undefined ? { lang: maps.lang } : {}),
      }),
    ),
  );
  const been = new Set(claim.been.map(placeKey));
  const visited = visitAtPin(claim.visitMarks);
  const kept: { name: string; lat: number; lng: number; appleId?: string }[][] =
    dayTrips.map(() => [...taken]);
  const seen: ApplePoi[] = [];
  const lists = dayTrips.map(() => new Map<TripInterest, Suggestion[]>());
  planned.forEach((search, i) => {
    for (const found of replies[i]) {
      seen.push(found);
      const suggestion = { ...found, interest: search.interest };
      if (
        visited(found) ||
        distanceKm(found, search.at) > DAY_TRIP_SUGGESTION_KM ||
        !keepSuggestion(suggestion, {
          centre: search.at,
          been,
          taken: kept[search.dayTrip],
          removed: claim.removed,
        })
      )
        continue;
      const list = lists[search.dayTrip];
      list.set(search.interest, [
        ...(list.get(search.interest) ?? []),
        suggestion,
      ]);
      kept[search.dayTrip].push(suggestion);
    }
  });
  const chains = chainNames(seen);
  const room = dayTripRoom(pace);
  const chosen: Suggestion[] = [];
  return {
    stops: dayTrips.flatMap((dayTrip, i) => {
      const free = new Map(
        [...lists[i]].map(([interest, list]) => [
          interest,
          list.filter((place) => !alreadyTaken(chosen, place)),
        ]),
      );
      const picks = balanceSuggestions(
        free,
        dayTripInterests(interests),
        room - dayTrip.stops.length,
        chains,
      );
      chosen.push(...picks);
      return picks.map(suggestedStop);
    }),
    searches: planned.length,
  };
}

type TripCatalog = { centre: LatLng; places: CatalogTripPlace[] };

async function readTripCatalog(
  ctx: ActionCtx,
  claim: Claim,
): Promise<TripCatalog | null> {
  if (claim.interests.length === 0) return null;
  const catalog: TripCatalog | null = await orNoCatalog(() =>
    ctx.runQuery(internal.plannerCatalogData.tripPlaces, {
      city: claim.city,
      interests: claim.interests,
      ...(claim.startDate !== undefined ? { startDate: claim.startDate } : {}),
    }),
  );
  if (catalog === null) return null;
  const isNew = newToPerson(claim);
  return { ...catalog, places: catalog.places.filter(isNew) };
}

function catalogNear(
  catalog: TripCatalog | null,
  claim: Claim,
  centre: LatLng | null,
  taken: PlannedStop[],
): CatalogTripPlace[] {
  if (catalog === null || centre === null) return [];
  if (!sameCity(catalog.centre, [centre])) return [];
  const been = new Set(claim.been.map(placeKey));
  return catalog.places.filter((place) =>
    keepSuggestion(catalogSuggestion(place), {
      centre,
      been,
      taken,
      removed: claim.removed,
    }),
  );
}

function openLayout(
  layout: ReturnType<typeof layoutTripPlan>,
  reviewed: CatalogTripPlace[],
  startDate: string | undefined,
  stay: LatLng | undefined,
): ReturnType<typeof layoutTripPlan> {
  if (reviewed.length === 0) return layout;
  return keepOpenStops(layout, reviewed, {
    ...(startDate !== undefined ? { startDate } : {}),
    ...(stay ? { stay } : {}),
  });
}

async function locateStay(
  claim: Claim,
  maps: Maps | null,
  centre: LatLng | null,
  at: LatLng | undefined,
): Promise<{ name: string; lat?: number; lng?: number } | undefined> {
  if (claim.stay === undefined) return undefined;
  if (at !== undefined) return { name: claim.stay, lat: at.lat, lng: at.lng };
  if (centre === null || !spend(maps, SEARCH_LOOKUP_CALLS))
    return { name: claim.stay };
  const found = await appleMapsLookup(maps.token, "search", claim.stay, centre);
  return found
    ? { name: claim.stay, lat: found.lat, lng: found.lng }
    : { name: claim.stay };
}

function suggestionRoom(pace: TripPace, days: number, saves: number): number {
  const missing = STOPS_PER_DAY[pace] * days - saves;
  return missing > 0 ? missing + EXTRA_SUGGESTIONS : 0;
}

function nothingToPlan(
  stops: number,
  args: {
    include?: Infer<typeof tripIncludeValidator>;
    listId?: Id<"sharedLists">;
  },
): boolean {
  return stops === 0 && chosenSave(args).include === undefined;
}

function chosenSave(args: {
  include?: Infer<typeof tripIncludeValidator>;
  listId?: Id<"sharedLists">;
}): { include?: Infer<typeof tripIncludeValidator> } {
  return args.include !== undefined && args.listId === undefined
    ? { include: args.include }
    : {};
}

async function madeFor(
  ctx: ActionCtx,
  operationId: string | undefined,
): Promise<
  FunctionReturnType<typeof internal.tripPlannerData.operationTripInternal>
> {
  if (operationId === undefined) return null;
  return await ctx.runQuery(internal.tripPlannerData.operationTripInternal, {
    operationId,
  });
}

type PlannedTrip = {
  tripId: Id<"tripPlans"> | null;
  saves: number;
  suggested: number;
};

async function claimPlan(
  ctx: ActionCtx,
  args: FunctionArgs<typeof internal.tripPlannerData.claimTripPlanInternal>,
): Promise<Exclude<ClaimAnswer, { from: "running" }>> {
  for (let waited = 0; ; waited += CLAIM_POLL_MS) {
    const claim = await ctx.runMutation(
      internal.tripPlannerData.claimTripPlanInternal,
      args,
    );
    if (claim.from !== "running") return claim;
    if (waited >= TRIP_PLAN_LEASE_MS) throw new Error("Trip still planning");
    await new Promise((resolve) => setTimeout(resolve, CLAIM_POLL_MS));
  }
}

async function planTrip(
  ctx: ActionCtx,
  args: {
    pace: TripPace;
    stayAt?: LatLng;
    locale?: string;
    listId?: Id<"sharedLists">;
    operationId?: string;
    include?: Infer<typeof tripIncludeValidator>;
  },
  claim: Claim,
): Promise<PlannedTrip> {
  // No interests means no suggestions: the trip is planned from the saves alone.
  const interests = claim.interests;
  // The city, the stay and points from the saves would all reach Apple, so a declined
  // account plans from its stored pins alone, as pin lookup does.
  const maps = claim.aiAllowed ? await openMaps(appleLang(args.locale)) : null;
  const catalog = await readTripCatalog(ctx, claim);
  const { stops: saves, centre: savedCentre } =
    claim.from === "list" ? listStops(claim) : await savedStops(claim, maps);
  const centre = savedCentre ?? catalog?.centre ?? null;
  const stay = await locateStay(claim, maps, centre, args.stayAt);
  const stayPoint =
    stay?.lat !== undefined && stay.lng !== undefined
      ? { lat: stay.lat, lng: stay.lng }
      : undefined;
  const { dayTrips, city } = planDayTrips(saves, {
    days: claim.days,
    pace: args.pace,
    ...(stayPoint ? { stay: stayPoint } : {}),
  });
  const nearDayTrips =
    maps !== null && interests.length > 0
      ? await suggestDayTripStops(
          claim,
          maps,
          dayTrips,
          saves,
          interests,
          args.pace,
        )
      : { stops: [], searches: 0 };
  const cityCentre = dayTrips.length > 0 ? (middleOf(city) ?? centre) : centre;
  const wanted = suggestionRoom(
    args.pace,
    claim.days - dayTrips.length,
    city.length,
  );
  const needs = rhythmNeeds(dayRhythm(args.pace, interests), city, {
    days: claim.days - dayTrips.length,
    pace: args.pace,
  });
  const reviewed = catalogNear(catalog, claim, cityCentre, [
    ...saves,
    ...nearDayTrips.stops,
  ]);
  const inCity =
    (maps !== null || reviewed.length > 0) &&
    cityCentre !== null &&
    wanted > 0 &&
    interests.length > 0
      ? await suggestStops(
          claim,
          maps,
          cityCentre,
          [...saves, ...nearDayTrips.stops],
          wanted,
          interests,
          needs,
          nearSaves(reviewed, city, claim.days - dayTrips.length).map(
            catalogSuggestion,
          ),
        )
      : { stops: [], searches: 0 };
  const suggested = {
    stops: [...nearDayTrips.stops, ...inCity.stops],
    searches: inCity.searches + nearDayTrips.searches,
  };
  const fields = {
    days: claim.days,
    day_trips: dayTrips.length,
    saves: saves.length,
    suggested: suggested.stops.length,
    catalog_places: reviewed.length,
    searches: suggested.searches,
    apple_calls: maps === null ? 0 : MAX_APPLE_CALLS - maps.left,
    ai_allowed: claim.aiAllowed,
  };
  if (nothingToPlan(saves.length + suggested.stops.length, args)) {
    logEvent("info", "trip_plan_empty", fields);
    return (
      (await madeFor(ctx, args.operationId)) ?? {
        tripId: null,
        saves: 0,
        suggested: 0,
      }
    );
  }
  const layout = openLayout(
    layoutTripPlan([...saves, ...suggested.stops], {
      days: claim.days,
      pace: args.pace,
      interests,
      ...(stayPoint ? { stay: stayPoint } : {}),
    }),
    reviewed,
    claim.startDate,
    stayPoint,
  );
  const stored = (stops: PlannedStop[]): PlannedStop[] =>
    claim.from === "list"
      ? stops.map((stop) =>
          stop.source === "save" ? { ...stop, source: "list" } : stop,
        )
      : stops;
  const counts = { saves: saves.length, suggested: suggested.stops.length };
  const tripId: Id<"tripPlans"> | null = await ctx.runMutation(
    internal.tripPlannerData.saveTripPlanInternal,
    {
      city: claim.city,
      ...(args.listId !== undefined ? { listId: args.listId } : {}),
      dayCount: claim.days,
      pace: args.pace,
      interests,
      ...(claim.startDate !== undefined ? { startDate: claim.startDate } : {}),
      ...(stay !== undefined ? { stay } : {}),
      days: layout.days.map(stored),
      unplanned: stored(layout.unplanned),
      ...chosenSave(args),
      ...(args.operationId !== undefined
        ? { operation: { operationId: args.operationId, ...counts } }
        : {}),
    },
  );
  if (tripId === null) {
    logEvent("info", "trip_plan_empty", fields);
    return { tripId: null, saves: 0, suggested: 0 };
  }
  logEvent("info", "trip_plan_created", fields);
  return (await madeFor(ctx, args.operationId)) ?? { tripId, ...counts };
}

export const createTripPlan = action({
  args: {
    city: v.string(),
    days: v.number(),
    startDate: v.optional(v.string()),
    pace: tripPaceValidator,
    interests: v.array(tripInterestValidator),
    stay: v.optional(v.string()),
    stayAt: v.optional(v.object({ lat: v.number(), lng: v.number() })),
    locale: v.optional(v.string()),
    listId: v.optional(v.id("sharedLists")),
    include: v.optional(tripIncludeValidator),
    operationId: v.optional(v.string()),
  },
  returns: createTripPlanResultValidator,
  // Annotated: inferring through `internal` is circular for an action.
  handler: async (ctx, args): Promise<PlannedTrip> => {
    if (
      args.stayAt !== undefined &&
      !validPoint(args.stayAt.lat, args.stayAt.lng)
    )
      throw new Error("Invalid stay");
    const claim = await claimPlan(ctx, {
      city: args.city,
      days: args.days,
      interests: args.interests,
      ...(args.startDate !== undefined ? { startDate: args.startDate } : {}),
      ...(args.stay !== undefined ? { stay: args.stay } : {}),
      ...(args.listId !== undefined ? { listId: args.listId } : {}),
      ...(args.operationId !== undefined
        ? { operationId: args.operationId }
        : {}),
    });
    if (claim.from === "made") {
      const { from: _from, ...made } = claim;
      return made;
    }
    const lease = claim.lease;
    try {
      return await planTrip(ctx, args, claim);
    } finally {
      if (lease !== undefined)
        await ctx.runMutation(
          internal.tripPlannerData.releaseTripPlanLeaseInternal,
          { lease },
        );
    }
  },
});

const MIN_SEARCH_CHARS = 2;
const MAX_SEARCH_CHARS = 100;
const MAX_SEARCH_RESULTS = 15;

export const searchTripCities = action({
  args: { query: v.string(), locale: v.optional(v.string()) },
  returns: v.array(
    v.object({
      label: v.string(),
      locality: v.string(),
      location: v.optional(v.object({ lat: v.number(), lng: v.number() })),
    }),
  ),
  handler: async (ctx, args): Promise<AppleCity[]> => {
    const query = args.query.trim();
    if (query.length < MIN_SEARCH_CHARS || query.length > MAX_CITY_CHARS)
      return [];
    if (
      !(await ctx.runMutation(
        internal.tripPlannerData.claimCitySearchInternal,
        {},
      ))
    )
      return [];
    const maps = await openMaps(appleLang(args.locale));
    return maps === null
      ? []
      : appleMapsSearchCities(maps.token, query, maps.lang);
  },
});

type SearchClaim = {
  city: string;
  centre: LatLng | null;
  aiAllowed: boolean;
  countries?: string[];
};

type SearchResult = { available: boolean; places: TripPlace[] };

const SEARCH_UNAVAILABLE: SearchResult = { available: false, places: [] };

async function placeSearch(
  typed: string,
  locale: string | undefined,
  claimSearch: () => Promise<SearchClaim>,
): Promise<SearchResult> {
  const query = typed.replace(/\s+/g, " ").trim().slice(0, MAX_SEARCH_CHARS);
  if (query.length < MIN_SEARCH_CHARS) return { available: true, places: [] };
  const claim = await claimSearch();
  // The trip's centre comes from the saves' pins, so a declined account sends Apple nothing,
  // as createTripPlan does.
  const maps = claim.aiAllowed ? await openMaps(appleLang(locale)) : null;
  if (maps === null) return SEARCH_UNAVAILABLE;
  if (claim.countries?.length) {
    const near =
      claim.centre ??
      (claim.countries.some(
        (code) => cityKey(countryName(code) ?? "") === cityKey(claim.city),
      )
        ? null
        : await appleMapsLookup(maps.token, "geocode", claim.city));
    const places = await appleMapsFindPlaces(maps.token, query, {
      countries: claim.countries,
      ...(near ? { near } : {}),
      ...(maps.lang ? { lang: maps.lang } : {}),
    });
    if (places === UNAVAILABLE) return SEARCH_UNAVAILABLE;
    return { available: true, places };
  }
  const centre =
    claim.centre ?? (await appleMapsFind(maps.token, "geocode", claim.city));
  if (centre === UNAVAILABLE) return SEARCH_UNAVAILABLE;
  if (centre === null) {
    logEvent("info", "trip_search_no_centre", {});
    return { available: true, places: [] };
  }
  const found = await appleMapsFindPlaces(maps.token, query, {
    near: centre,
    ...(maps.lang !== undefined ? { lang: maps.lang } : {}),
  });
  if (found === UNAVAILABLE) return SEARCH_UNAVAILABLE;
  const places = found
    .filter((place) => distanceKm(place, centre) <= SEARCH_RADIUS_KM)
    .slice(0, MAX_SEARCH_RESULTS);
  logEvent("info", "trip_search_done", {
    found: found.length,
    kept: places.length,
  });
  return { available: true, places };
}

/** Add a place: an Apple Maps search for what the person typed, near the trip. */
export const searchTripPlaces = action({
  args: {
    tripId: v.id("tripPlans"),
    query: v.string(),
    locale: v.optional(v.string()),
  },
  returns: searchTripPlacesResultValidator,
  handler: async (ctx, args): Promise<SearchResult> =>
    await placeSearch(args.query, args.locale, () =>
      ctx.runMutation(internal.tripPlannerData.claimTripSearchInternal, {
        tripId: args.tripId,
      }),
    ),
});

export const searchTripStays = action({
  args: {
    query: v.string(),
    countries: v.array(v.string()),
    city: v.optional(v.string()),
    locale: v.optional(v.string()),
  },
  returns: searchTripPlacesResultValidator,
  handler: async (ctx, args): Promise<SearchResult> => {
    const query = args.query.trim();
    if (
      query.length < MIN_SEARCH_CHARS ||
      query.length > MAX_SEARCH_CHARS ||
      !args.countries.length ||
      args.countries.length > MAX_TRIP_COUNTRIES ||
      args.countries.some((code) => !countryName(code))
    )
      return { available: true, places: [] };
    if (
      !(await ctx.runMutation(
        internal.tripPlannerData.claimCitySearchInternal,
        {},
      ))
    )
      return SEARCH_UNAVAILABLE;
    const maps = await openMaps(appleLang(args.locale));
    if (maps === null) return SEARCH_UNAVAILABLE;
    const city = args.city?.trim().slice(0, MAX_CITY_CHARS);
    const places = await appleMapsFindPlaces(
      maps.token,
      city ? `${query}, ${city}` : query,
      {
        countries: args.countries,
        categories: ["Hotel"],
        ...(maps.lang ? { lang: maps.lang } : {}),
      },
    );
    if (places === UNAVAILABLE) return SEARCH_UNAVAILABLE;
    return { available: true, places };
  },
});

export const searchListPlaces = action({
  args: {
    listId: v.id("sharedLists"),
    city: v.string(),
    query: v.string(),
    locale: v.optional(v.string()),
  },
  returns: searchTripPlacesResultValidator,
  handler: async (ctx, args): Promise<SearchResult> =>
    await placeSearch(args.query, args.locale, () =>
      ctx.runMutation(internal.sharedLists.claimListSearchInternal, {
        listId: args.listId,
        city: args.city,
      }),
    ),
});
