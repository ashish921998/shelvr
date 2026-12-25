import { isNode, list, localName, type SchemaNode } from "./schemaOrg";
import { stableJson } from "./stableJson";

export const UNREADABLE = Symbol("unreadable");

type Range = { opens: number; closes: number };
type Spoken = { state: "open" | "closed"; ranges?: Range[] };
type ObservedHours = {
  weekly: ({ day: number } & Spoken)[];
  exceptions?: ({ date: string } & Spoken)[];
};

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_MINUTES = 24 * 60;
const MAX_SPECS = 100;
const MAX_LINE = 200;
const MAX_SPECIAL_DAYS = 14;
const DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const SHORT_DAYS = DAYS.map((day) => day.slice(0, 2));
const TIME = /^(?:([01]\d|2[0-3]):([0-5]\d)|(24):(00))(?::00)?$/;
const isDate = (text: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(text) &&
  !Number.isNaN(Date.parse(text)) &&
  new Date(text).toISOString().startsWith(text);
const TIME_KEYS = ["@type", "@id", "opens", "closes"];
const WEEKLY_KEYS = [...TIME_KEYS, "dayOfWeek"];
const SPECIAL_KEYS = [...TIME_KEYS, "validFrom", "validThrough"];

class Unreadable extends Error {}

function unreadable(): never {
  throw new Unreadable();
}

export function readOfficialHours(
  node: SchemaNode,
  today: string,
): ObservedHours | typeof UNREADABLE | undefined {
  const { openingHours, openingHoursSpecification: specs } = node;
  const special = node.specialOpeningHoursSpecification;
  if ([openingHours, specs, special].every((value) => list(value).length === 0))
    return undefined;
  try {
    const weeks = [
      ...(list(specs).length > 0 ? [readWeek(specs)] : []),
      ...(list(openingHours).length > 0 ? [readText(openingHours)] : []),
    ];
    if (weeks.length === 2 && stableJson(weeks[0]) !== stableJson(weeks[1]))
      return UNREADABLE;
    const exceptions = readSpecial(special, today);
    return {
      weekly: weeks[0] ?? [],
      ...(exceptions.length > 0 ? { exceptions } : {}),
    };
  } catch (error) {
    if (error instanceof Unreadable) return UNREADABLE;
    throw error;
  }
}

function readTimes(opens: unknown, closes: unknown): Range | null {
  if ((opens ?? null) === null && (closes ?? null) === null) return null;
  const start = minutes(opens);
  const end = minutes(closes);
  if (start === DAY_MINUTES || start === end) unreadable();
  return { opens: start, closes: end < start ? end + DAY_MINUTES : end };
}

function minutes(value: unknown): number {
  const match = typeof value === "string" ? TIME.exec(value) : null;
  if (match === null) unreadable();
  const [, hours = match[3], rest = match[4]] = match;
  return Number(hours) * 60 + Number(rest);
}

function readSpecs(value: unknown, allowed: readonly string[]): SchemaNode[] {
  const specs = list(value);
  if (specs.length > MAX_SPECS) unreadable();
  return specs.map((spec) =>
    isNode(spec) && Object.keys(spec).every((key) => allowed.includes(key))
      ? spec
      : unreadable(),
  );
}

function gather<K extends string | number>(
  spoken: readonly (readonly [K, Range | null])[],
): [K, Spoken][] {
  const byKey = new Map<K, (Range | null)[]>();
  for (const [key, range] of spoken) {
    const said = byKey.get(key);
    if (said === undefined) byKey.set(key, [range]);
    else said.push(range);
  }
  return [...byKey]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, said]) => {
      const ranges = said.filter((range) => range !== null);
      if (ranges.length === 0) return [key, { state: "closed" }];
      if (ranges.length < said.length) unreadable();
      ranges.sort((a, b) => a.opens - b.opens);
      return [key, { state: "open", ranges }];
    });
}

const weekOf = (spoken: readonly (readonly [number, Range | null])[]) =>
  gather(spoken).map(([day, said]) => ({ day, ...said }));

function readWeek(value: unknown): ObservedHours["weekly"] {
  return weekOf(
    readSpecs(value, WEEKLY_KEYS).flatMap((spec) => {
      const times = readTimes(spec.opens, spec.closes);
      const days = list(spec.dayOfWeek);
      if (days.length === 0 || days.length > DAYS.length) unreadable();
      return days.map((name) => {
        const day = DAYS.indexOf(localName(name) ?? "") + 1;
        return day > 0 ? ([day, times] as const) : unreadable();
      });
    }),
  );
}

function readText(value: unknown): ObservedHours["weekly"] {
  const lines = list(value);
  if (lines.length > MAX_SPECS) unreadable();
  return weekOf(
    lines.flatMap((line) => {
      const [days, times, ...rest] =
        typeof line === "string" && line.length <= MAX_LINE
          ? line.trim().split(/\s+/)
          : [];
      if (days === undefined || times === undefined || rest.length > 0)
        unreadable();
      const ranges = times.split(",").map((range) => {
        const [opens, closes, ...more] = range.split("-");
        return more.length > 0 ? unreadable() : readTimes(opens, closes);
      });
      return days
        .split(",")
        .flatMap(dayRange)
        .flatMap((day) => ranges.map((range) => [day, range] as const));
    }),
  );
}

function dayRange(text: string): number[] {
  const [from, to = from, ...rest] = text
    .split("-")
    .map((name) => SHORT_DAYS.indexOf(name) + 1);
  if (rest.length > 0 || from === 0 || to < from) unreadable();
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

function readSpecial(
  value: unknown,
  today: string,
): NonNullable<ObservedHours["exceptions"]> {
  const spoken = readSpecs(value, SPECIAL_KEYS).flatMap((spec) => {
    const times = readTimes(spec.opens, spec.closes);
    return dates(spec.validFrom, spec.validThrough).map(
      (date) => [date, times] as const,
    );
  });
  return gather(spoken)
    .filter(([date]) => date >= today)
    .map(([date, said]) => ({ date, ...said }));
}

function dates(from: unknown, through: unknown): string[] {
  const [first, last] = [from, through].map((date) =>
    typeof date === "string" && isDate(date) ? Date.parse(date) : NaN,
  );
  const days = (last - first) / DAY_MS + 1;
  if (!(days >= 1 && days <= MAX_SPECIAL_DAYS)) unreadable();
  return Array.from({ length: days }, (_, i) =>
    new Date(first + i * DAY_MS).toISOString().slice(0, 10),
  );
}
