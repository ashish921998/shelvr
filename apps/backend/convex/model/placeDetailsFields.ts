import { v } from "convex/values";

const MAX_URL = 500;
const MAX_NOTE = 200;
const MAX_PROVIDER = 60;
const MAX_RANGES = 6;
const MAX_EXCEPTIONS = 60;
const DAY_MINUTES = 24 * 60;

export const DIETARY = [
  "vegetarian",
  "vegan",
  "halal",
  "kosher",
  "gluten_free",
] as const;

const rangesValidator = v.array(
  v.object({ opens: v.number(), closes: v.number() }),
);

export const placeDetailValidators = {
  website: v.string(),
  phone: v.string(),
  instagram: v.string(),
  tiktok: v.string(),
  menuUrl: v.string(),
  booking: v.object({ url: v.string(), provider: v.optional(v.string()) }),
  reservations: v.union(
    v.literal("required"),
    v.literal("recommended"),
    v.literal("accepted"),
    v.literal("not_taken"),
  ),
  walkIns: v.boolean(),
  hours: v.object({
    weekly: v.array(v.object({ day: v.number(), ranges: rangesValidator })),
    exceptions: v.optional(
      v.array(
        v.object({
          date: v.string(),
          ranges: rangesValidator,
          note: v.optional(v.string()),
        }),
      ),
    ),
  }),
  accessibility: v.object({
    stepFreeEntrance: v.optional(v.boolean()),
    accessibleRestroom: v.optional(v.boolean()),
    accessibleSeating: v.optional(v.boolean()),
  }),
  seating: v.object({
    indoor: v.optional(v.boolean()),
    outdoor: v.optional(v.boolean()),
  }),
  dietary: v.array(v.string()),
  visitMinutes: v.object({ min: v.number(), max: v.number() }),
  costPerPerson: v.object({
    min: v.number(),
    max: v.number(),
    currency: v.string(),
  }),
};

type DetailValues = {
  [K in keyof typeof placeDetailValidators]: (typeof placeDetailValidators)[K]["type"];
};

type DetailField = keyof DetailValues;

const tidy = (text: string, max: number) =>
  text.length > 0 && text.length <= max && text === text.trim();

function publicUrl(value: string): boolean {
  if (!tidy(value, MAX_URL)) return false;
  try {
    const { protocol, username, password } = new URL(value);
    return (
      (protocol === "https:" || protocol === "http:") && !username && !password
    );
  } catch {
    return false;
  }
}

const whole = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;

const increases = (values: readonly (string | number)[]) =>
  values.every((value, i) => i === 0 || values[i - 1] < value);

function validRanges(ranges: DetailValues["hours"]["weekly"][0]["ranges"]) {
  return (
    ranges.length <= MAX_RANGES &&
    ranges.every(
      ({ opens, closes }, i) =>
        whole(opens, i === 0 ? 0 : ranges[i - 1].closes, DAY_MINUTES - 1) &&
        whole(closes, opens + 1, opens + DAY_MINUTES),
    )
  );
}

const validDate = (date: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  !Number.isNaN(Date.parse(date)) &&
  new Date(date).toISOString().startsWith(date);

function validHours({
  weekly,
  exceptions = [],
}: DetailValues["hours"]): boolean {
  return (
    weekly.length + exceptions.length > 0 &&
    exceptions.length <= MAX_EXCEPTIONS &&
    weekly.every(
      ({ day, ranges }) => whole(day, 1, 7) && validRanges(ranges),
    ) &&
    increases(weekly.map(({ day }) => day)) &&
    exceptions.every(
      ({ date, ranges, note }) =>
        validDate(date) &&
        validRanges(ranges) &&
        (note === undefined || tidy(note, MAX_NOTE)),
    ) &&
    increases(exceptions.map(({ date }) => date))
  );
}

const states = (flags: Record<string, boolean | undefined>) =>
  Object.values(flags).some((flag) => flag !== undefined);

const CHECKS: { [K in DetailField]: (value: DetailValues[K]) => boolean } = {
  website: publicUrl,
  menuUrl: publicUrl,
  phone: (value) => /^\+[1-9]\d{6,14}$/.test(value),
  instagram: (value) => /^[a-z0-9._]{1,30}$/i.test(value),
  tiktok: (value) => /^[a-z0-9._]{2,24}$/i.test(value),
  booking: ({ url, provider }) =>
    publicUrl(url) && (provider === undefined || tidy(provider, MAX_PROVIDER)),
  reservations: () => true,
  walkIns: () => true,
  hours: validHours,
  accessibility: states,
  seating: states,
  dietary: (words) =>
    words.length > 0 &&
    words.every((word) => (DIETARY as readonly string[]).includes(word)) &&
    increases(words),
  visitMinutes: ({ min, max }) =>
    whole(min, 1, DAY_MINUTES) && whole(max, min, DAY_MINUTES),
  costPerPerson: ({ min, max, currency }) =>
    Number.isFinite(max) &&
    min >= 0 &&
    max >= min &&
    /^[A-Z]{3}$/.test(currency),
};

export const isDetailField = (key: string): key is DetailField =>
  Object.hasOwn(CHECKS, key);

export const validDetail = (key: DetailField, value: unknown): boolean =>
  (CHECKS[key] as (value: unknown) => boolean)(value);
