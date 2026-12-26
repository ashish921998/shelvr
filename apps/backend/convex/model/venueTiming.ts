import type { Doc } from "../_generated/dataModel";
import {
  isValidTimezone,
  localTimestamp,
  wallClockFormatter,
} from "./notificationSchedule";
import { validDetail } from "./placeDetailsFields";
import { venueKind, type VenueKind } from "./venueRoles";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MAX_HOURS_AGE_MS = 365 * DAY_MS;
const MAX_WINDOW_MS = 16 * DAY_MS;
const MAX_INSTANT = Date.UTC(9999, 0);
const USUAL_MINUTES: Record<VenueKind, number> = {
  food: 90,
  drinks: 90,
  activities: 90,
  coffee: 45,
  shopping: 45,
  dessert: 30,
  stay: 60,
};
const UNKNOWN_KIND_MINUTES = 60;
const POSSIBLE_RANGES = [{ opens: 0, closes: 30 * 60 }];

type Venue = {
  place: Doc<"places">;
  details: Doc<"placeDetails"> | null;
};
type Hours = NonNullable<Doc<"placeDetails">["hours"]>;
type Clock = Intl.DateTimeFormat;
type OpenSpell = { opens: number; closes: number };

export type VisitRequest = {
  fromMs: number;
  untilMs?: number;
  timezone?: string;
  minutes?: number;
};

export type VisitWindow =
  | { hours: "open"; startAtMs: number; endAtMs: number }
  | { hours: "closed" }
  | { hours: "unknown" };

const clocks = new Map<string, Clock>();

const ownDetails = ({ place, details }: Venue) =>
  details?.placeId === place._id ? details : null;

export function visitLength(venue: Venue): { minutes: number; known: boolean } {
  const stated = ownDetails(venue)?.visitMinutes;
  if (stated && validDetail("visitMinutes", stated))
    return {
      minutes: Math.round((stated.min + stated.max) / 2),
      known: true,
    };
  const kind = venueKind(venue.place);
  return {
    minutes: kind ? USUAL_MINUTES[kind] : UNKNOWN_KIND_MINUTES,
    known: false,
  };
}

export function usableHours(venue: Venue, atMs?: number): Hours | null {
  const details = ownDetails(venue);
  if (!details?.hours || !validDetail("hours", details.hours)) return null;
  const stale =
    atMs !== undefined && atMs - details.updatedAt > MAX_HOURS_AGE_MS;
  return stale ? null : details.hours;
}

export function venueClock(
  { place }: Pick<Venue, "place">,
  timezone?: string,
): Clock | null {
  for (const zone of [place.timezone, timezone]) {
    if (zone === undefined) continue;
    const known = clocks.get(zone);
    if (known) return known;
    if (!isValidTimezone(zone)) continue;
    const clock = wallClockFormatter(zone);
    clocks.set(zone, clock);
    return clock;
  }
  return null;
}

export const isInstant = (ms: number) =>
  Number.isFinite(ms) && ms >= 0 && ms <= MAX_INSTANT;

function rangesOn({ weekly, exceptions = [] }: Hours, day: number) {
  const date = new Date(day * DAY_MS);
  const iso = date.toISOString().slice(0, 10);
  const dated = exceptions.find((exception) => exception.date === iso);
  if (dated) return dated.ranges;
  if (weekly.length === 0) return null;
  const weekday = date.getUTCDay() || 7;
  return weekly.find((entry) => entry.day === weekday)?.ranges ?? [];
}

function openSpells(
  hours: Hours,
  [firstDay, lastDay]: readonly [number, number],
  whenUnknown: Hours["weekly"][number]["ranges"],
) {
  const spells: OpenSpell[] = [];
  for (let day = firstDay; day <= lastDay; day++)
    for (const range of rangesOn(hours, day) ?? whenUnknown) {
      const opens = day * DAY_MS + range.opens * MINUTE_MS;
      const closes = day * DAY_MS + range.closes * MINUTE_MS;
      const last = spells.at(-1);
      if (last && opens <= last.closes)
        last.closes = Math.max(last.closes, closes);
      else spells.push({ opens, closes });
    }
  return spells;
}

function instantsAt(clock: Clock, wallTime: number): number[] {
  const instants = [wallTime - DAY_MS, wallTime + DAY_MS].map(
    (near) => wallTime - (localTimestamp(clock, near) - near),
  );
  const exact = instants.filter(
    (instant) => localTimestamp(clock, instant) === wallTime,
  );
  if (exact.length > 0) return exact;
  let [before, after] = [Math.min(...instants), Math.max(...instants)];
  while (after - before > MINUTE_MS) {
    const middle =
      before + Math.floor((after - before) / (2 * MINUTE_MS)) * MINUTE_MS;
    if (localTimestamp(clock, middle) < wallTime) before = middle;
    else after = middle;
  }
  return [after];
}

export function visitWindow(venue: Venue, request: VisitRequest): VisitWindow {
  const { fromMs, untilMs = fromMs, timezone } = request;
  const minutes = request.minutes ?? visitLength(venue).minutes;
  const answerable =
    isInstant(fromMs) &&
    isInstant(untilMs) &&
    untilMs >= fromMs &&
    untilMs - fromMs <= MAX_WINDOW_MS &&
    minutes > 0 &&
    minutes * MINUTE_MS <= DAY_MS;
  const clock = venueClock(venue, timezone);
  const hours = usableHours(venue, fromMs);
  if (!answerable || !clock || !hours) return { hours: "unknown" };
  const dayOf = (ms: number) => Math.floor(localTimestamp(clock, ms) / DAY_MS);
  const days = [dayOf(fromMs) - 1, dayOf(untilMs) + 2] as const;
  const firstFit = (whenUnknown: typeof POSSIBLE_RANGES) => {
    for (const { opens, closes } of openSpells(hours, days, whenUnknown)) {
      const opensAt = Math.min(...instantsAt(clock, opens));
      const closesAt = Math.min(...instantsAt(clock, closes));
      const startAtMs = Math.max(fromMs, opensAt);
      const endAtMs = startAtMs + minutes * MINUTE_MS;
      if (startAtMs <= untilMs && endAtMs <= closesAt)
        return { startAtMs, endAtMs };
    }
    return null;
  };
  const known = firstFit([]);
  if (known) return { hours: "open", ...known };
  return { hours: firstFit(POSSIBLE_RANGES) ? "unknown" : "closed" };
}
