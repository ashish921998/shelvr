import type { Infer } from "convex/values";
import type { placeDetailValidators } from "./placeDetailsFields";
import { calendarDay } from "./trip";

export type OpenHours = Infer<typeof placeDetailValidators.hours>;

const DAY_MINUTES = 24 * 60;
const MONDAY_1970_OFFSET = 3;
const WEEK = [0, 1, 2, 3, 4, 5, 6];

type Ranges = OpenHours["weekly"][number]["ranges"];

const weekday = (day: number) => ((day + MONDAY_1970_OFFSET) % 7) + 1;

const dateOf = (day: number) =>
  new Date(day * DAY_MINUTES * 60_000).toISOString().slice(0, 10);

function covers(
  rangesOn: (offset: number) => Ranges,
  from: number,
  to: number,
): boolean {
  const spans = [-1, 0, 1]
    .flatMap((offset) =>
      rangesOn(offset).map(({ opens, closes }) => ({
        opens: opens + offset * DAY_MINUTES,
        closes: closes + offset * DAY_MINUTES,
      })),
    )
    .sort((a, b) => a.opens - b.opens);
  let reached = from;
  for (const { opens, closes } of spans) {
    if (opens <= reached && closes > reached) reached = closes;
  }
  return reached >= to;
}

export function openDuring(
  hours: OpenHours | undefined,
  date: string | undefined,
  from: number,
  minutes: number,
): boolean | null {
  if (hours === undefined) return null;
  const usual = (day: number) =>
    hours.weekly.find((row) => row.day === weekday(day))?.ranges ?? [];
  const day = date === undefined ? undefined : calendarDay(date);
  if (day !== undefined) {
    const start = day + Math.floor(from / DAY_MINUTES);
    const dated = hours.exceptions?.some((row) => row.date === dateOf(start));
    if (hours.weekly.length === 0 && !dated) return null;
    const minute = from % DAY_MINUTES;
    const rangesOn = (offset: number) =>
      hours.exceptions?.find((row) => row.date === dateOf(start + offset))
        ?.ranges ?? usual(start + offset);
    return covers(rangesOn, minute, minute + minutes);
  }
  if (hours.weekly.length === 0) return null;
  const minute = from % DAY_MINUTES;
  const open = WEEK.filter((start) =>
    covers((offset) => usual(start + offset + 7), minute, minute + minutes),
  );
  if (open.length === 0) return false;
  return open.length === WEEK.length ? true : null;
}
