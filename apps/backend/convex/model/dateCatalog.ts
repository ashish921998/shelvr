import { type Infer, v } from "convex/values";
import {
  catalogPlace,
  type CatalogCity,
  type CatalogPlace,
  type EditorialCandidate,
} from "./plannerCatalog";
import {
  type DateKind,
  dateKindValidator,
  type DateSlot,
  type DateStop,
  dateStopValidator,
  pairs,
  sameVenue,
} from "./datePlan";
import { dateSlotOf, rankEvenings, type ScoredStop } from "./dateRank";
import { localHourOnDayAt } from "./notificationSchedule";
import { openDuring } from "./openHours";
import { calendarDay } from "./trip";

const DAY_MINUTES = 24 * 60;
const WALK_MINUTES = 20;
const MAX_STOPS_PER_SLOT = 30;
const UNKNOWN_HOURS_PENALTY = 3;

const STAY_MINUTES: Record<DateKind, Record<DateSlot, number>> = {
  classic: { first: 90, second: 60 },
  lowkey: { first: 60, second: 45 },
};

export const dateWhenValidator = v.object({
  date: v.string(),
  classic: v.number(),
  lowkey: v.number(),
});
export type DateWhen = Infer<typeof dateWhenValidator>;

export const catalogDateStopsValidator = v.object({
  kind: dateKindValidator,
  stops: v.array(v.object({ stop: dateStopValidator, score: v.number() })),
});
export type CatalogDateStops = Infer<typeof catalogDateStopsValidator>;

function startOf(kind: DateKind, when: DateWhen | undefined) {
  if (when === undefined || calendarDay(when.date) === undefined)
    return undefined;
  const minute = when[kind];
  return Number.isInteger(minute) && minute >= 0 && minute < DAY_MINUTES
    ? { date: when.date, minute }
    : undefined;
}

type Start = NonNullable<ReturnType<typeof startOf>>;

function instantOf({ date, minute }: Start, timezone: string): number {
  const hour = Math.floor(minute / 60);
  return (
    localHourOnDayAt(date, Math.floor(hour / 24), hour % 24, timezone) +
    (minute % 60) * 60_000
  );
}

function after(start: Start, kind: DateKind, slot: DateSlot): Start {
  return {
    ...start,
    minute: start.minute + STAY_MINUTES[kind][slot] + WALK_MINUTES,
  };
}

function openAt(place: CatalogPlace, at: Start, usual: number): boolean | null {
  return openDuring(
    place.hours,
    at.date,
    at.minute,
    place.visitMinutes?.min ?? usual,
  );
}

function catalogStop(
  place: CatalogPlace,
  slot: DateSlot,
  keepsOrder: boolean,
): DateStop {
  const { tags: _tags, hours: _hours, visitMinutes: _visit, ...fields } = place;
  return {
    ...fields,
    slot,
    source: "catalog",
    ...(keepsOrder ? { keepsOrder: true } : {}),
  };
}

function slotStops(
  { city, rank }: CatalogCity,
  candidates: readonly EditorialCandidate[],
  kind: DateKind,
  slot: DateSlot,
  start: Start | undefined,
): ScoredStop[] {
  const at = start && (slot === "first" ? start : after(start, kind, "first"));
  const swapped =
    start && (slot === "second" ? start : after(start, kind, "second"));
  const usual = STAY_MINUTES[kind][slot];
  const fitting = candidates.filter((candidate) => {
    const place = catalogPlace(candidate);
    return (
      place !== null &&
      dateSlotOf(kind, place.category, place.tags, true) === slot &&
      (place.visitMinutes?.min ?? 0) <= usual &&
      !(at && openAt(place, at, usual) === false)
    );
  });
  const ranked = rank(fitting, {
    mode: "date",
    cityId: city._id,
    dateKind: kind,
    timezone: city.timezone,
    ...(at ? { startAtMs: instantOf(at, city.timezone) } : {}),
    limit: MAX_STOPS_PER_SLOT,
  }).slice(0, MAX_STOPS_PER_SLOT);
  return ranked.flatMap((candidate, i) => {
    const place = catalogPlace(candidate);
    if (place === null) return [];
    const known = !at || openAt(place, at, usual) === true;
    const keepsOrder =
      swapped !== undefined && openAt(place, swapped, usual) === false;
    return [
      {
        stop: catalogStop(place, slot, keepsOrder),
        score: 1 - i / ranked.length - (known ? 0 : UNKNOWN_HOURS_PENALTY),
      },
    ];
  });
}

export function catalogDateStops(
  catalog: CatalogCity,
  kind: DateKind,
  when: DateWhen | undefined,
): ScoredStop[] {
  const start = startOf(kind, when);
  const stops: ScoredStop[] = [];
  for (const slot of ["first", "second"] as const)
    for (const entry of slotStops(
      catalog,
      catalog.candidates,
      kind,
      slot,
      start,
    ))
      if (!stops.some(({ stop }) => sameVenue(stop, entry.stop)))
        stops.push(entry);
  return stops;
}

const isOwn = (stop: DateStop) =>
  stop.source === "save" || stop.source === "list";

function ownTier(a: DateStop, b: DateStop): number | null {
  if (!pairs(a, b)) return null;
  if (isOwn(a) && isOwn(b)) return 2;
  if (!isOwn(a) && !isOwn(b)) return null;
  return a.source === "catalog" || b.source === "catalog" ? 1 : 0;
}

export const rankOwnEvenings = (scored: readonly ScoredStop[]) =>
  rankEvenings(scored, Math.random, ownTier);

export type KindOption = { kind: DateKind; scored: ScoredStop[] };

export function chooseCatalogKind(
  options: readonly KindOption[],
  catalog: (kind: DateKind) => ScoredStop[],
): KindOption | undefined {
  const makes = ({ kind, scored }: KindOption) =>
    rankOwnEvenings([...scored, ...catalog(kind)]).evenings.length > 0;
  return (
    options.find(makes) ??
    options.find(({ scored }) => scored.length > 0) ??
    options.find(({ kind }) => rankEvenings(catalog(kind)).evenings.length > 0)
  );
}
