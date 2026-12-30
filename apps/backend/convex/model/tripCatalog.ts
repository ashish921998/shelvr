import { type Infer, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import {
  catalogPlace,
  catalogPlaceValidator,
  type CatalogCity,
  type CatalogPlace,
} from "./plannerCatalog";
import { localHourOnDayAt } from "./notificationSchedule";
import { openDuring } from "./openHours";
import { samePlace, type Placed } from "./placeIdentity";
import { calendarDay, distanceKm, type LatLng, type TripSlot } from "./trip";
import { type TripInterest, tripInterestValidator } from "./tripPlan";
import {
  alreadyTaken,
  kindOf,
  type PlannedStop,
  type Suggestion,
} from "./tripSuggest";
import { venueInterest } from "./venueRoles";

const DAY_START = 9 * 60;
const MAX_PER_INTEREST = 60;
const NEAR_SAVES_KM = 3;
const REPLACE_WITHIN_KM = 3;

export const catalogTripValidator = v.array(
  catalogPlaceValidator.extend({ interest: tripInterestValidator }),
);
export type CatalogTripPlace = Infer<typeof catalogTripValidator>[number];

export function catalogTripPlaces(
  { city, candidates, rank }: CatalogCity,
  interests: readonly TripInterest[],
  startDate?: string,
): CatalogTripPlace[] {
  const startAtMs =
    startDate === undefined || calendarDay(startDate) === undefined
      ? undefined
      : localHourOnDayAt(startDate, 0, DAY_START / 60, city.timezone);
  const fitting = candidates.flatMap((candidate) => {
    const place = catalogPlace(candidate, startAtMs);
    const interest = venueInterest(candidate.place);
    return place !== null && interest && interests.includes(interest)
      ? [{ candidate, interest, place }]
      : [];
  });
  const facts = new Map(
    fitting.map(({ candidate, interest, place }) => [
      candidate.place._id,
      { ...place, interest },
    ]),
  );
  const counts = new Map<TripInterest, number>();
  const ranked = rank(
    fitting.map(({ candidate }) => candidate),
    {
      mode: "trip",
      cityId: city._id,
      interests,
      timezone: city.timezone,
      ...(startAtMs !== undefined ? { startAtMs } : {}),
      limit: fitting.length,
    },
  );
  const seen = new Set<Id<"places">>();
  return ranked.flatMap(({ place: { _id } }) => {
    const place = facts.get(_id);
    if (place === undefined || seen.has(_id)) return [];
    seen.add(_id);
    const count = counts.get(place.interest) ?? 0;
    if (count >= MAX_PER_INTEREST) return [];
    counts.set(place.interest, count + 1);
    return [place];
  });
}

export function catalogSuggestion(place: CatalogTripPlace): Suggestion {
  const { hours: _hours, visitMinutes: _visit, ...poi } = place;
  return poi;
}

export function nearSaves(
  places: readonly CatalogTripPlace[],
  saves: readonly LatLng[],
  days: number,
): CatalogTripPlace[] {
  if (saves.length === 0) return [...places];
  const near = (place: LatLng) =>
    saves.some((save) => distanceKm(save, place) <= NEAR_SAVES_KM);
  const close = places.filter(near);
  return saves.length >= days
    ? close
    : [...close, ...places.filter((place) => !near(place))];
}

const SLOT_OPENS: Partial<Record<TripSlot, number>> = {
  lunch: 12 * 60,
  dinner: 19 * 60,
  evening: 18 * 60,
};
const SLOT_MINUTES: Partial<Record<TripSlot, number>> = {
  lunch: 75,
  dinner: 90,
};
const CATEGORY_MINUTES: Record<string, number> = {
  Restaurant: 75,
  FoodMarket: 45,
  Cafe: 45,
  Bakery: 30,
  Nightlife: 90,
  Brewery: 75,
  Winery: 90,
  Distillery: 60,
  Museum: 120,
  Landmark: 45,
  NationalMonument: 60,
  Castle: 90,
  Fortress: 90,
  Park: 60,
  NationalPark: 180,
  Hiking: 150,
  Beach: 120,
  Theater: 150,
  MovieTheater: 150,
  MusicVenue: 120,
  Stadium: 150,
  Zoo: 150,
  Aquarium: 120,
  Planetarium: 90,
  Spa: 120,
  AmusementPark: 240,
  Store: 45,
};

function travelMinutes(from: LatLng, to: LatLng): number {
  const straight = distanceKm(from, to);
  if (straight < 0.05) return 0;
  const road = straight * 1.3;
  return straight <= 1.5
    ? Math.max(1, Math.ceil((road / 4.8) * 60))
    : Math.ceil((road / 25) * 60) + 5;
}

const usualMinutes = (stop: PlannedStop) =>
  (stop.category === undefined ? undefined : CATEGORY_MINUTES[stop.category]) ??
  (stop.slot === undefined ? undefined : SLOT_MINUTES[stop.slot]) ??
  60;

export function shownStarts(stops: PlannedStop[], stay?: LatLng): number[] {
  let now = DAY_START;
  let previous = stay;
  return stops.map((stop) => {
    const arrival = now + (previous ? travelMinutes(previous, stop) : 0);
    const begins = Math.max(arrival, (stop.slot && SLOT_OPENS[stop.slot]) ?? 0);
    now = begins + usualMinutes(stop);
    previous = stop;
    return begins;
  });
}

type Layout = { days: PlannedStop[][]; unplanned: PlannedStop[] };
type Spot = { day: number; at: number };

export function keepOpenStops(
  layout: Layout,
  catalog: readonly CatalogTripPlace[],
  options: { startDate?: string; stay?: LatLng },
): Layout {
  const days = layout.days.map((day) => [...day]);
  let unplanned = [...layout.unplanned];
  const first =
    options.startDate === undefined
      ? undefined
      : calendarDay(options.startDate);
  const dateOf = (day: number) =>
    first === undefined
      ? undefined
      : new Date((first + day) * 86_400_000).toISOString().slice(0, 10);
  const factsOf = (stop: Placed): CatalogPlace | undefined =>
    catalog.find((place) => samePlace(place, stop));
  const closedAt = (stop: PlannedStop, { day, at }: Spot): boolean => {
    if (stop.source !== "suggested") return false;
    const facts = factsOf(stop);
    if (facts === undefined) return false;
    const placed = days[day].with(at, { ...stop, slot: days[day][at].slot });
    return (
      openDuring(
        facts.hours,
        dateOf(day),
        shownStarts(placed, options.stay)[at],
        Math.max(usualMinutes(placed[at]), facts.visitMinutes?.min ?? 0),
      ) === false
    );
  };
  const unslotted = ({ slot: _slot, ...stop }: PlannedStop): PlannedStop =>
    stop;
  const put = ({ day, at }: Spot, stop: PlannedStop) => {
    const plain = unslotted(stop);
    const slot = days[day][at].slot;
    days[day][at] = slot === undefined ? plain : { ...plain, slot };
  };
  const stands = (stop: PlannedStop, spot: Spot) => {
    const current = days[spot.day][spot.at];
    return (
      stop.source === "suggested" &&
      kindOf(stop) === kindOf(current) &&
      distanceKm(stop, current) <= REPLACE_WITHIN_KM &&
      !closedAt(stop, spot)
    );
  };
  const trade = (spot: Spot): boolean => {
    const stop = days[spot.day][spot.at];
    for (const [day, stops] of days.entries()) {
      if (day === spot.day) continue;
      const at = stops.findIndex(
        (partner, i) => stands(partner, spot) && stands(stop, { day, at: i }),
      );
      if (at === -1) continue;
      const partner = stops[at];
      put(spot, partner);
      put({ day, at }, stop);
      return true;
    }
    return false;
  };
  const replace = (spot: Spot): boolean => {
    const stop = days[spot.day][spot.at];
    const placed = [...days.flat(), ...unplanned];
    const spare =
      unplanned.find((other) => stands(other, spot)) ??
      catalog
        .filter((place) => !alreadyTaken(placed, place))
        .map((place): PlannedStop => {
          const { interest: _interest, ...poi } = catalogSuggestion(place);
          return { source: "suggested", ...poi };
        })
        .find((other) => stands(other, spot));
    if (spare === undefined) return false;
    put(spot, spare);
    unplanned = [
      ...unplanned.filter((other) => other !== spare),
      unslotted(stop),
    ];
    return true;
  };
  const nextClosed = (): Spot | undefined => {
    for (const [day, stops] of days.entries()) {
      const at = stops.findIndex((stop, i) => closedAt(stop, { day, at: i }));
      if (at !== -1) return { day, at };
    }
    return undefined;
  };
  let moves = days.flat().length;
  for (let spot = nextClosed(); spot; spot = nextClosed()) {
    if (moves-- > 0 && (trade(spot) || replace(spot))) continue;
    unplanned.push(...days[spot.day].splice(spot.at, 1).map(unslotted));
  }
  return { days, unplanned };
}
