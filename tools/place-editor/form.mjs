const DAY_MINUTES = 24 * 60;
export const DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

const PROBLEMS = {
  merged: "This venue was merged into another one.",
  hidden: "This venue is hidden.",
  closed: "This venue is marked closed.",
  invalid_point: "The map point is not a valid latitude and longitude.",
  no_city: "Choose the venue's city first.",
  outside_city: "The map point is more than 50 km from the city.",
  moved_city: "The venue changed city since it was approved. Approve it again.",
  no_kind: "Choose what people go there for.",
  no_purpose: "Choose at least one vibe or occasion.",
  no_groups: "Choose at least one group.",
  no_dayparts: "Choose at least one time of day.",
  apple_facts:
    "The name or map point still comes from Apple. Enter both from a source we may keep.",
  apple_point:
    "This is Apple's own map point. Enter one from a source we may keep.",
  approved_twin: "A venue with this name at this spot is already approved.",
  city_full: "This city already has 300 approved venues.",
  unknown_word: "A planning word is not on Shelvr's list.",
  duplicate:
    "Shelvr already holds this venue, or a hidden one with this name nearby.",
  invalid_apple_id: "This is not an Apple Place ID.",
  apple_id_taken:
    "Another venue holds this Apple Place ID, or this venue already has a different one.",
  unverified_facts:
    "Save the name and the map point from a page you checked first.",
  too_many_namesakes: "Too many venues nearby share this name to compare them.",
  not_added_by_hand: "Only a venue you added by hand can be taken down here.",
  still_selected: "Remove the approval and the Pick first.",
  nothing_to_save: "There is nothing to save.",
  invalid_source: "Enter the public web page you checked, with its full link.",
  borrowed_source:
    "Google Maps, Apple Maps, Mapbox and OpenStreetMap facts may not be copied. Use another page.",
  invalid_name: "Enter a name of at most 200 characters.",
  invalid_text: "A line is too long or holds hidden characters.",
  too_many_aliases: "Enter at most 10 other names.",
  invalid_type: "Enter a type such as wine_bar, or leave it empty.",
  wrong_kind: "This type belongs to another kind.",
  invalid_hours: "The hours are not valid.",
  overlapping_hours: "Two opening times overlap.",
  no_open_day:
    "At least one day must be open. If the venue closed, change its status.",
  invalid_website: "Enter the venue's own public website.",
  social_profile: "This is a social profile, not the venue's website.",
  website_not_checked: "Confirm that this is the venue's official website.",
  invalid_price: "Choose a price level from 1 to 4.",
  invalid_cost: "Enter a lowest and highest cost and a currency such as EUR.",
  invalid_visit: "Enter the shortest and longest visit in whole minutes.",
};

export const explain = (problem) => PROBLEMS[problem] ?? problem;

export class InputError extends Error {}

const fail = (message) => {
  throw new InputError(message);
};

const clock = (minutes) => {
  const pad = (part) => String(part).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
};

const closing = ({ opens, closes }) =>
  closes > DAY_MINUTES && closes - opens < DAY_MINUTES
    ? closes - DAY_MINUTES
    : closes;

function minutesOf(text, day, latest = DAY_MINUTES) {
  const [, hours, minutes] = /^(\d{1,2}):([0-5]\d)$/.exec(text) ?? [];
  const total = Number(hours) * 60 + Number(minutes);
  return total <= latest
    ? total
    : fail(`${day}: write times such as 09:00-17:30.`);
}

export function parseDay(line, day) {
  const text = line.trim().toLowerCase();
  if (text === "") fail(`${day}: write the hours, or closed.`);
  if (text === "closed") return [];
  return text.split(",").map((range) => {
    const parts = range.trim().split(/\s*[-–]\s*/);
    if (parts.length !== 2) fail(`${day}: write times such as 09:00-17:30.`);
    const opens = minutesOf(parts[0], day);
    const closes = minutesOf(parts[1], day, opens + DAY_MINUTES);
    if (opens === closes) fail(`${day}: a time opens and closes at once.`);
    return { opens, closes: closes > opens ? closes : closes + DAY_MINUTES };
  });
}

const formatDay = (ranges) =>
  ranges === undefined || ranges.length === 0
    ? "closed"
    : ranges
        .map(
          ({ opens, closes }) =>
            `${clock(opens)}-${clock(closing({ opens, closes }))}`,
        )
        .join(", ");

export const parseHours = (lines, exceptions) => ({
  weekly: lines
    .map((line, i) => ({ day: i + 1, ranges: parseDay(line, DAYS[i]) }))
    .filter(({ ranges }) => ranges.length > 0),
  ...(exceptions === undefined ? {} : { exceptions }),
});

export const formatHours = (hours) =>
  DAYS.map((_, i) =>
    hours === undefined
      ? ""
      : formatDay(hours.weekly.find(({ day }) => day === i + 1)?.ranges),
  );

export function parseNumber(text, label) {
  const value = text.trim().replace(",", ".");
  return /^-?\d+(\.\d+)?$/.test(value)
    ? Number(value)
    : fail(`${label}: enter a number.`);
}

export function parsePoint(text) {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  if (parts.length !== 2)
    fail("Map point: enter latitude, longitude, such as 38.7223, -9.1393.");
  const [lat, lng] = parts.map((part) => parseNumber(part, "Map point"));
  return { lat, lng };
}

export function parseRange(min, max, label) {
  if (min.trim() === "" && max.trim() === "") return null;
  return { min: parseNumber(min, label), max: parseNumber(max, label) };
}

export const orNull = (text) => (text.trim() === "" ? null : text.trim());

export const parseAliases = (text) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
