import { type Infer, v } from "convex/values";

import { isValidTimezone } from "./notificationSchedule";
import { placeDetailValidators, validDetail } from "./placeDetailsFields";
import {
  isUnsafeText,
  join,
  read,
  refuse,
  tidySpaces,
} from "./venueObservation";

type Hours = Infer<typeof placeDetailValidators.hours>;
type Ranges = Hours["weekly"][number]["ranges"];
type Exception = NonNullable<Hours["exceptions"]>[number];

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_MINUTES = 24 * 60;
const DAYS = [1, 2, 3, 4, 5, 6, 7];

const spokenDay = {
  state: v.union(v.literal("open"), v.literal("closed"), v.literal("unknown")),
  ranges: v.optional(
    placeDetailValidators.hours.fields.weekly.element.fields.ranges,
  ),
};

const observedHours = v.object({
  weekly: v.array(v.object({ day: v.number(), ...spokenDay })),
  exceptions: v.optional(
    v.array(
      v.object({
        date: v.string(),
        note: v.optional(v.string()),
        ...spokenDay,
      }),
    ),
  ),
});

type ObservedHours = Infer<typeof observedHours>;

const storable = (hours: Hours) => validDetail("hours", hours);

export function readTimezone(
  venueZone: string | undefined,
  statedZone: unknown,
): string {
  if (venueZone === undefined || zoneName(venueZone) === undefined)
    refuse("timezone_unknown", "hours");
  if (statedZone === undefined) return venueZone;
  const stated =
    typeof statedZone === "string" ? zoneName(statedZone) : undefined;
  if (stated === undefined) refuse("timezone_unknown", "timezone");
  if (stated !== zoneName(venueZone)) refuse("timezone_mismatch", "timezone");
  return venueZone;
}

export function readHours(input: unknown): Hours {
  const observed = read(observedHours, input, "hours");
  const week = readWeek(observed.weekly);
  const exceptions = readExceptions(observed.exceptions ?? []);
  for (const day of DAYS)
    if (spillsInto(week.get(day), week.get((day % 7) + 1)))
      refuse("overlapping_ranges", "hours.weekly");
  assertExceptionsFit(week, exceptions);
  const weekly = [...week]
    .filter(([, ranges]) => ranges.length > 0)
    .map(([day, ranges]) => ({ day, ranges }));
  if (weekly.length === 0) refuse("no_open_day", "hours.weekly");
  const hours = { weekly, ...(exceptions.length > 0 ? { exceptions } : {}) };
  if (!storable(hours)) refuse("too_many_exceptions", "hours.exceptions");
  return hours;
}

function zoneName(zone: string): string | undefined {
  if (!/^[A-Za-z]/.test(zone) || !isValidTimezone(zone)) return undefined;
  return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions()
    .timeZone;
}

function readWeek(weekly: ObservedHours["weekly"]): Map<number, Ranges> {
  const path = "hours.weekly";
  const week = new Map<number, Ranges>();
  let unknown = false;
  weekly.forEach(({ day, state, ranges }, i) => {
    const at = join(path, i);
    if (!storable({ weekly: [{ day, ranges: [] }] })) refuse("invalid_day", at);
    if (week.has(day)) refuse("duplicate_day", at);
    week.set(day, readRanges(state, ranges, at));
    unknown ||= state === "unknown";
  });
  if (unknown || week.size < DAYS.length) refuse("unknown_days", path);
  return new Map([...week].sort(([a], [b]) => a - b));
}

function readRanges(
  state: ObservedHours["weekly"][number]["state"],
  ranges: Ranges = [],
  path: string,
): Ranges {
  if ((state === "open") !== ranges.length > 0)
    refuse("contradictory_day", path);
  const fits = (some: Ranges) =>
    storable({ weekly: [{ day: 1, ranges: some }] });
  if (!ranges.every((range) => fits([range]))) refuse("invalid_range", path);
  const sorted = ranges.toSorted((a, b) => a.opens - b.opens);
  if (sorted.some(({ opens }, i) => i > 0 && opens < sorted[i - 1].closes))
    refuse("overlapping_ranges", path);
  if (!fits(sorted)) refuse("too_many_ranges", path);
  return sorted;
}

function readExceptions(
  observed: NonNullable<ObservedHours["exceptions"]>,
): Exception[] {
  const dates = new Set<string>();
  return observed
    .map(({ date, state, ranges, note }, i) => {
      const at = join("hours.exceptions", i);
      const fits = (words?: string) =>
        storable({
          weekly: [],
          exceptions: [{ date, ranges: [], note: words }],
        });
      if (!fits()) refuse("invalid_date", at);
      if (dates.has(date)) refuse("duplicate_date", at);
      dates.add(date);
      if (state === "unknown") refuse("unknown_exception", at);
      const words = note === undefined ? undefined : tidySpaces(note);
      if (!fits(words) || isUnsafeText(words ?? "")) refuse("invalid_note", at);
      return {
        date,
        ranges: readRanges(state, ranges, at),
        ...(words === undefined ? {} : { note: words }),
      };
    })
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

function assertExceptionsFit(
  week: Map<number, Ranges>,
  exceptions: Exception[],
): void {
  const dated = new Map(
    exceptions.map(({ date, ranges }) => [Date.parse(date), ranges]),
  );
  const rangesOn = (time: number) =>
    dated.get(time) ?? week.get(new Date(time).getUTCDay() || 7);
  for (const [time, ranges] of dated)
    if (
      spillsInto(rangesOn(time - DAY_MS), ranges) ||
      spillsInto(ranges, rangesOn(time + DAY_MS))
    )
      refuse("overlapping_ranges", "hours.exceptions");
}

function spillsInto(before: Ranges = [], after: Ranges = []): boolean {
  const last = before.at(-1);
  return (
    last !== undefined &&
    after.length > 0 &&
    last.closes - DAY_MINUTES > after[0].opens
  );
}
