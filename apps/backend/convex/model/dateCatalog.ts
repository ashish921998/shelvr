import { type Infer, v } from "convex/values";
import {
  catalogPlace,
  type CatalogCity,
  type CatalogPlace,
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
import { rankEvenings, type ScoredStop } from "./dateRank";
import { localHourOnDayAt } from "./notificationSchedule";
import { calendarDay } from "./trip";
import type { EditorialCandidate } from "./editorialCandidates";
import { catalogDateSlot } from "./venueRoles";
import { visitWindow } from "./venueTiming";

const DAY_MINUTES = 24 * 60;
const MINUTE_MS = 60_000;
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

const instantOf = ({ date, minute }: Start, timezone: string): number =>
  localHourOnDayAt(date, 0, Math.floor(minute / 60), timezone) +
  (minute % 60) * MINUTE_MS;

const after = (startMs: number, kind: DateKind, slot: DateSlot): number =>
  startMs + (STAY_MINUTES[kind][slot] + WALK_MINUTES) * MINUTE_MS;

function catalogStop(
  place: CatalogPlace,
  slot: DateSlot,
  keepsOrder: boolean,
): DateStop {
  const { hours: _hours, visitMinutes: _visit, ...fields } = place;
  return {
    ...fields,
    slot,
    source: "catalog",
    ...(keepsOrder ? { keepsOrder: true } : {}),
  };
}

function slotStops(
  { city, candidates, rank }: CatalogCity,
  kind: DateKind,
  slot: DateSlot,
  startMs: number | undefined,
): ScoredStop[] {
  const { timezone } = city;
  const usual = STAY_MINUTES[kind][slot];
  const at =
    startMs === undefined || slot === "first"
      ? startMs
      : after(startMs, kind, "first");
  const swapped =
    startMs === undefined || slot === "second"
      ? startMs
      : after(startMs, kind, "second");
  const hoursAt = (candidate: EditorialCandidate, fromMs: number) =>
    visitWindow(candidate, {
      fromMs,
      timezone,
      minutes: candidate.details?.visitMinutes?.min ?? usual,
    }).hours;
  const fitting = candidates.filter(
    (candidate) =>
      catalogDateSlot(kind, candidate.place) === slot &&
      (candidate.details?.visitMinutes?.min ?? 0) <= usual &&
      !(at !== undefined && hoursAt(candidate, at) === "closed"),
  );
  const ranked = rank(fitting, {
    mode: "date",
    cityId: city._id,
    dateKind: kind,
    timezone,
    ...(startMs !== undefined ? { startAtMs: startMs } : {}),
    limit: MAX_STOPS_PER_SLOT,
  });
  return ranked.flatMap((candidate, i) => {
    const place = catalogPlace(candidate);
    if (place === null) return [];
    const known = at === undefined || hoursAt(candidate, at) === "open";
    const keepsOrder =
      swapped !== undefined && hoursAt(candidate, swapped) === "closed";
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
  const startMs = start && instantOf(start, catalog.city.timezone);
  const stops: ScoredStop[] = [];
  for (const slot of ["first", "second"] as const)
    for (const entry of slotStops(catalog, kind, slot, startMs))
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
