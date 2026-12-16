import { isRemovedSuggestion, type Removal } from "./placeRemovals";
import type { Id } from "../_generated/dataModel";
import type { ApplePoi } from "./appleMaps";
import { nameWithin, nameWords, samePlace, type Placed } from "./placeIdentity";
import {
  clip,
  MAX_WHY_CHARS,
  placeKey,
  splitSavedPlace,
  type PlanPlace,
  type PlanSource,
} from "./plan";
import {
  clusterPlaces,
  distanceKm,
  middleOf,
  STOPS_PER_DAY,
  type LatLng,
  type TripPace,
  type TripSlot,
} from "./trip";
import { TRIP_INTERESTS, type TripInterest } from "./tripPlan";

// The trip planner's pure rules: which Apple Maps categories and queries each
// interest searches, which results are kept, and how stops are laid out in days.
// Server only: the app never imports this module.

/** Apple Maps Server API `PoiCategory` values each interest searches. */
export const INTEREST_CATEGORIES: Record<TripInterest, readonly string[]> = {
  food: ["Restaurant", "Bakery"],
  coffee: ["Cafe"],
  drinks: ["Nightlife", "Brewery", "Winery", "Distillery"],
  culture: ["Museum", "Theater", "MusicVenue", "Planetarium"],
  sights: ["Landmark", "NationalMonument", "Castle", "Fortress"],
  outdoors: ["Park", "NationalPark", "Beach", "Marina"],
  shopping: ["Store"],
};

/** Plain words that search an interest when the saves offer no taste of their own. Never the bare word "landmark": it returns junk. */
export const GENERIC_QUERIES: Record<TripInterest, readonly string[]> = {
  food: ["restaurants", "bakery", "local food"],
  coffee: ["coffee", "cafes"],
  drinks: ["bars", "cocktails"],
  culture: ["museums", "galleries"],
  sights: ["attractions", "monuments"],
  outdoors: ["parks", "gardens"],
  shopping: ["shops", "markets"],
};

/** Tag words that place a save without an Apple category under an interest. */
const TASTE_HINTS: Record<TripInterest, readonly string[]> = {
  food: ["food", "foodie", "restaurant", "restaurants", "eats", "brunch"],
  coffee: ["coffee", "cafe", "café", "coffee shop", "espresso", "matcha"],
  drinks: ["bar", "bars", "cocktails", "wine", "wine bar", "nightlife", "beer"],
  culture: ["museum", "museums", "art", "gallery", "theatre", "theater"],
  sights: ["sightseeing", "attractions", "landmarks", "viewpoint", "history"],
  outdoors: ["park", "parks", "hike", "hiking", "beach", "nature", "garden"],
  shopping: ["shopping", "shop", "boutique", "vintage", "thrift", "market"],
};

/** Tags too broad to search by: the interest's own query covers them. */
const GENERIC_TAGS = new Set([
  "food",
  "foodie",
  "restaurant",
  "restaurants",
  "eats",
  "lunch",
  "dinner",
  "breakfast",
  "coffee",
  "cafe",
  "café",
  "cafes",
  "coffee shop",
  "bar",
  "bars",
  "drinks",
  "nightlife",
  "museum",
  "museums",
  "art",
  "culture",
  "park",
  "parks",
  "nature",
  "outdoors",
  "shopping",
  "shop",
  "shops",
  "store",
  "sightseeing",
  "sights",
  "attractions",
  "landmark",
  "landmarks",
  "history",
  "travel",
  "trip",
  "travel tips",
  "vacation",
  "holiday",
  "places",
  "things to do",
  "activities",
  "date",
  "date night",
  "date ideas",
  "romantic",
  "hidden gem",
  "hidden gems",
  "must try",
  "must visit",
  "bucket list",
  "recommendations",
  "guide",
  "list",
  "best",
  "top",
  "local",
  "tiktok",
  "instagram",
  "reel",
  "video",
  "recipe",
  "hotel",
  "hotels",
  "stay",
]);

const MAX_TASTE_CHARS = 30;
const MAX_TASTE_WORDS = 3;
/** Taste words searched per interest; the rest of the budget goes to plain words and spread. */
export const TASTES_PER_INTEREST = 2;

const CATEGORY_INTEREST = new Map<string, TripInterest>(
  TRIP_INTERESTS.flatMap((interest) =>
    INTEREST_CATEGORIES[interest].map((category) => [category, interest]),
  ),
);

export function interestOfCategory(
  category: string | undefined,
): TripInterest | undefined {
  return category === undefined ? undefined : CATEGORY_INTEREST.get(category);
}

/** A tag that can search Apple Maps: short, letters only, not generic, and not the city itself. */
export function tasteWord(tag: string, city: string): string | null {
  const word = tag.replace(/\s+/g, " ").trim().toLowerCase();
  if (word.length < 3 || word.length > MAX_TASTE_CHARS) return null;
  if (word.split(" ").length > MAX_TASTE_WORDS) return null;
  if (!/^[\p{L}][\p{L}\p{M}' &-]*$/u.test(word)) return null;
  if (GENERIC_TAGS.has(word)) return null;
  const cityWord = placeKey(city);
  if (cityWord !== "" && placeKey(word).includes(cityWord)) return null;
  return word;
}

function hintedInterests(tags: string[]): TripInterest[] {
  const lower = new Set(tags.map((tag) => tag.trim().toLowerCase()));
  return TRIP_INTERESTS.filter((interest) =>
    TASTE_HINTS[interest].some((hint) => lower.has(hint)),
  );
}

export type SaveTaste = { tags: string[]; categories: string[] };

/** Each interest's taste words from the saves filed under it (by pin category, else by tag), most frequent first. */
export function tasteQueries(
  tastes: SaveTaste[],
  interests: readonly TripInterest[],
  city: string,
): Record<TripInterest, string[]> {
  const counts = new Map<TripInterest, Map<string, number>>();
  for (const taste of tastes) {
    const byCategory = [
      ...new Set(
        taste.categories
          .map(interestOfCategory)
          .filter((interest) => interest !== undefined),
      ),
    ];
    const under =
      byCategory.length > 0 ? byCategory : hintedInterests(taste.tags);
    const words = [
      ...new Set(
        taste.tags
          .map((tag) => tasteWord(tag, city))
          .filter((word) => word !== null),
      ),
    ];
    for (const interest of under) {
      if (!interests.includes(interest)) continue;
      const tally = counts.get(interest) ?? new Map<string, number>();
      for (const word of words) tally.set(word, (tally.get(word) ?? 0) + 1);
      counts.set(interest, tally);
    }
  }
  const result = {} as Record<TripInterest, string[]>;
  for (const interest of interests) {
    // Map keeps insertion order, so a stable sort breaks ties by first seen.
    result[interest] = [...(counts.get(interest) ?? new Map<string, number>())]
      .sort((a, b) => b[1] - a[1])
      .slice(0, TASTES_PER_INTEREST)
      .map(([word]) => word);
  }
  return result;
}

const SPREAD_KM = 4;

/** The centre, then four points a few km off it, so one dense block does not fill the trip. */
export function searchPoints(centre: LatLng): LatLng[] {
  const dLat = SPREAD_KM / 111;
  const dLng =
    SPREAD_KM / (111 * Math.max(0.2, Math.cos((centre.lat * Math.PI) / 180)));
  return [
    centre,
    { lat: centre.lat + dLat, lng: centre.lng + dLng },
    { lat: centre.lat - dLat, lng: centre.lng - dLng },
    { lat: centre.lat + dLat, lng: centre.lng - dLng },
    { lat: centre.lat - dLat, lng: centre.lng + dLng },
  ];
}

export type PlannedSearch = {
  interest: TripInterest;
  query: string;
  at: LatLng;
  categories: readonly string[];
};

/** One queue per interest: every query at the centre first, then the queries again from the spread points. */
export function searchQueues(
  interests: readonly TripInterest[],
  taste: Partial<Record<TripInterest, string[]>>,
  centre: LatLng,
): PlannedSearch[][] {
  const [middle, ...spread] = searchPoints(centre);
  return interests.map((interest) => {
    const queries = [
      ...new Set([...(taste[interest] ?? []), ...GENERIC_QUERIES[interest]]),
    ];
    const categories = INTEREST_CATEGORIES[interest];
    return [
      ...queries.map((query) => ({ interest, query, at: middle, categories })),
      ...spread.map((at, i) => ({
        interest,
        query: queries[i % queries.length],
        at,
        categories,
      })),
    ];
  });
}

/** Takes the next search from each queue still wanted, up to `size`, so every interest gets a turn before any gets two. */
export function nextBatch(
  queues: PlannedSearch[][],
  wanted: (interest: TripInterest) => boolean,
  size: number,
): PlannedSearch[] {
  const batch: PlannedSearch[] = [];
  for (const queue of queues) {
    if (batch.length >= size) break;
    const next = queue[0];
    if (next === undefined || !wanted(next.interest)) continue;
    batch.push(next);
    queue.shift();
  }
  return batch;
}

const KNOWN_CHAINS = new Set(
  [
    "Starbucks",
    "Starbucks Coffee",
    "McDonald's",
    "Burger King",
    "KFC",
    "Subway",
    "Dunkin'",
    "Dunkin' Donuts",
    "Tim Hortons",
    "Costa Coffee",
    "Pret A Manger",
    "Domino's",
    "Domino's Pizza",
    "Pizza Hut",
    "Taco Bell",
    "Wendy's",
    "Chipotle",
    "Chipotle Mexican Grill",
    "Nando's",
    "Five Guys",
    "Panda Express",
    "Chick-fil-A",
    "Popeyes",
    "Papa John's",
    "Greggs",
    "Wagamama",
    "Caffè Nero",
    "Dutch Bros",
    "Peet's Coffee",
    "Hard Rock Cafe",
    "H&M",
    "Zara",
    "Uniqlo",
    "Primark",
    "Sephora",
    "Walmart",
    "Target",
    "7-Eleven",
    "FamilyMart",
    "Lawson",
    "Aldi",
    "Lidl",
    "Tesco",
    "Sainsbury's",
    "Carrefour",
    "IKEA",
    "Walgreens",
    "CVS",
    "Boots",
    "Decathlon",
  ].map(placeKey),
);

/** Long chain names also catch a branch label ("Starbucks Reserve", "McDonald's Rossio"). */
const PREFIX_CHAIN_CHARS = 7;

export function isKnownChain(name: string): boolean {
  const key = placeKey(name);
  if (KNOWN_CHAINS.has(key)) return true;
  for (const chain of KNOWN_CHAINS) {
    if (chain.length >= PREFIX_CHAIN_CHARS && key.startsWith(chain))
      return true;
  }
  return false;
}

/** A name Apple returns under this many different ids in one city is a chain. */
export const CHAIN_BRANCHES = 3;

export function chainNames(
  results: { name: string; appleId?: string }[],
): Set<string> {
  const ids = new Map<string, Set<string>>();
  for (const result of results) {
    if (result.appleId === undefined) continue;
    const key = placeKey(result.name);
    const seen = ids.get(key) ?? new Set<string>();
    seen.add(result.appleId);
    ids.set(key, seen);
  }
  return new Set(
    [...ids]
      .filter(([, seen]) => seen.size >= CHAIN_BRANCHES)
      .map(([key]) => key),
  );
}

/** Results farther than this from the city centre are another town, whatever Apple calls the locality. */
export const SUGGEST_RADIUS_KM = 25;
export const SEARCH_RADIUS_KM = SUGGEST_RADIUS_KM * 2;

export type Suggestion = ApplePoi & { interest: TripInterest };

/** Apple `PoiCategory` values for somewhere to sleep, never a stop. */
export const LODGING_CATEGORIES: ReadonlySet<string> = new Set([
  "Hotel",
  "Campground",
  "RVPark",
]);

/**
 * A suggestion named after a place already in the trip ("Locke de Santa Joana" beside the saved
 * "Santa Joana") wherever its pin is: a saved pin can be a lookup miss across town, so distance
 * alone lets the venue's hotel back in. One-word names are too common to match city-wide.
 */
export function namesake(a: Placed, b: Placed): boolean {
  const shorter = Math.min(nameWords(a.name).length, nameWords(b.name).length);
  return shorter >= 2 && nameWithin(a.name, b.name);
}

/** Keeps a result that is near the centre, of the interest's kind, not lodging, not a chain, not visited, and new. */
export function keepSuggestion(
  found: Suggestion,
  context: {
    centre: LatLng;
    been: ReadonlySet<string>;
    removed?: readonly Removal[];
    taken: Placed[];
  },
): boolean {
  if (isRemovedSuggestion(context.removed ?? [], found)) return false;
  if (placeKey(found.name) === "") return false;
  if (distanceKm(found, context.centre) > SUGGEST_RADIUS_KM) return false;
  if (found.category !== undefined && LODGING_CATEGORIES.has(found.category))
    return false;
  if (
    found.category !== undefined &&
    interestOfCategory(found.category) !== found.interest
  )
    return false;
  if (isKnownChain(found.name)) return false;
  if (context.been.has(placeKey(found.name))) return false;
  return !alreadyTaken(context.taken, found);
}

export function alreadyTaken(taken: Placed[], found: Placed): boolean {
  return taken.some(
    (place) => samePlace(place, found) || namesake(place, found),
  );
}

/** Takes suggestions in turn across the interests (each list best first) until `count`, never the same venue twice. */
export function balanceSuggestions(
  lists: ReadonlyMap<TripInterest, Suggestion[]>,
  interests: readonly TripInterest[],
  count: number,
  chains: ReadonlySet<string> = new Set(),
): Suggestion[] {
  const queues = interests.map((interest) =>
    (lists.get(interest) ?? []).filter(
      (place) => !chains.has(placeKey(place.name)),
    ),
  );
  const picked: Suggestion[] = [];
  while (picked.length < count && queues.some((queue) => queue.length > 0)) {
    for (const queue of queues) {
      if (picked.length >= count) break;
      let next = queue.shift();
      while (next && picked.some((place) => samePlace(place, next!))) {
        next = queue.shift();
      }
      if (next) picked.push(next);
    }
  }
  return picked;
}

export type PlannedStop = LatLng & {
  source: "save" | "suggested" | "list";
  itemId?: Id<"items">;
  name: string;
  area?: string;
  appleId?: string;
  category?: string;
  why?: string;
  slot?: TripSlot;
};

function isLodging(stop: PlannedStop): boolean {
  return stop.category !== undefined && LODGING_CATEGORIES.has(stop.category);
}

/**
 * One stop per venue among the saves: a guide can name a restaurant and the hotel it sits in
 * ("Santa Joana", "Locke de Santa Joana"), and their pins can land apart when one lookup missed.
 * The venue keeps the name that isn't lodging, and the pin Apple matched when its own wasn't.
 */
export function mergeSavedNamesakes(stops: PlannedStop[]): PlannedStop[] {
  const kept: PlannedStop[] = [];
  for (const stop of stops) {
    const at = kept.findIndex((other) => namesake(other, stop));
    if (at === -1) {
      kept.push(stop);
      continue;
    }
    const other = kept[at];
    const [keep, drop] =
      isLodging(other) && !isLodging(stop) ? [stop, other] : [other, stop];
    const matched = keep.appleId === undefined && drop.appleId !== undefined;
    // Only the pin moves: the other venue's Apple id would open the hotel's place card.
    kept[at] = matched ? { ...keep, lat: drop.lat, lng: drop.lng } : keep;
  }
  return kept;
}

/** Distinct places a save names, by name. */
function namedPlaces(source: PlanSource): number {
  return new Set(
    source.places
      .map((value) => placeKey(splitSavedPlace(value).name))
      .filter(Boolean),
  ).size;
}

/**
 * Why a saved place is on the trip. A save naming one place keeps its own reason; a guide
 * naming several gives its title (else its site), since its description is about the
 * whole list, not this place. Saves carry no per-place note to prefer.
 */
export function saveWhy(
  place: PlanPlace,
  source: PlanSource | undefined,
): string | undefined {
  if (source === undefined || namedPlaces(source) <= 1) return place.why;
  const label = clip(
    source.title?.trim() || source.siteName?.trim() || "",
    MAX_WHY_CHARS,
  );
  return label === "" ? undefined : label;
}

const MORNING = new Set(["Cafe", "Bakery"]);
const EVENING = new Set(["Nightlife", "Brewery", "Distillery", "Winery"]);

const isMorning = (stop: PlannedStop) =>
  stop.category !== undefined && MORNING.has(stop.category);
const isEvening = (stop: PlannedStop) =>
  stop.category !== undefined && EVENING.has(stop.category);

export type StopKind = "breakfast" | "meal" | "drinks" | "activity";

const KIND_ORDER: readonly StopKind[] = [
  "meal",
  "breakfast",
  "drinks",
  "activity",
];

export function kindOf(stop: { category?: string }): StopKind {
  if (stop.category === undefined) return "activity";
  if (MORNING.has(stop.category)) return "breakfast";
  if (stop.category === "Restaurant") return "meal";
  if (EVENING.has(stop.category)) return "drinks";
  return "activity";
}

type Beat = "breakfast" | "activity" | "lunch" | "dinner" | "evening";

const RHYTHM: Record<TripPace, readonly Beat[]> = {
  easy: ["breakfast", "activity", "lunch"],
  balanced: ["breakfast", "activity", "lunch", "activity", "evening"],
  packed: [
    "breakfast",
    "activity",
    "activity",
    "lunch",
    "activity",
    "evening",
    "dinner",
  ],
};

export type RhythmStep = { kind: StopKind; slot?: TripSlot };

export type DayRhythm = {
  steps: readonly RhythmStep[];
  quota: ReadonlyMap<StopKind, number>;
};

function beatStep(
  beat: Beat,
  has: (interest: TripInterest) => boolean,
  pace: TripPace,
): RhythmStep {
  const meal = (slot: TripSlot): RhythmStep =>
    has("food") ? { kind: "meal", slot } : { kind: "activity" };
  if (beat === "breakfast")
    return has("food") || has("coffee")
      ? { kind: "breakfast", slot: "morning" }
      : { kind: "activity" };
  if (beat === "lunch") return meal("lunch");
  if (beat === "dinner") return meal("dinner");
  if (beat === "evening" && has("drinks"))
    return { kind: "drinks", slot: "evening" };
  if (beat === "evening" && pace === "balanced") return meal("dinner");
  return { kind: "activity" };
}

export function dayRhythm(
  pace: TripPace,
  interests: readonly TripInterest[],
): DayRhythm {
  const has = (interest: TripInterest) => interests.includes(interest);
  const beats = RHYTHM[pace].map((beat) => beatStep(beat, has, pace));
  const bar = beats.findIndex((step) => step.kind === "drinks");
  const later = beats.slice(bar + 1);
  const steps =
    bar === -1
      ? beats
      : [
          ...beats.slice(0, bar),
          ...later.filter((step) => step.kind === "activity"),
          beats[bar],
          ...later.filter((step) => step.kind !== "activity"),
        ];
  const quota = new Map<StopKind, number>();
  for (const { kind } of steps) quota.set(kind, (quota.get(kind) ?? 0) + 1);
  return { steps, quota };
}

function typed(rhythm: DayRhythm): boolean {
  return [...rhythm.quota.keys()].some((kind) => kind !== "activity");
}

export function rhythmNeeds(
  rhythm: DayRhythm,
  city: PlannedStop[],
  options: { days: number; pace: TripPace },
): Map<StopKind, number> {
  const needs = new Map<StopKind, number>();
  if (!typed(rhythm) || options.days <= 0) return needs;
  const perDay = STOPS_PER_DAY[options.pace];
  const { groups } = citySaveDays(
    city.slice(0, perDay * options.days),
    options.days,
    perDay,
  );
  for (const day of groups) {
    let free = perDay - day.length;
    for (const kind of KIND_ORDER) {
      const quota = rhythm.quota.get(kind);
      if (quota === undefined) continue;
      const short = quota - day.filter((stop) => kindOf(stop) === kind).length;
      const take = Math.max(0, Math.min(short, free));
      free -= take;
      needs.set(kind, (needs.get(kind) ?? 0) + take);
    }
  }
  return needs;
}

export function rhythmSuggestions(
  lists: ReadonlyMap<TripInterest, Suggestion[]>,
  interests: readonly TripInterest[],
  count: number,
  needs: ReadonlyMap<StopKind, number>,
  chains: ReadonlySet<string> = new Set(),
): Suggestion[] {
  const picked: Suggestion[] = [];
  const uncoveredFirst = () => {
    const covered = (interest: TripInterest) =>
      picked.some((place) => place.interest === interest);
    return [
      ...interests.filter((interest) => !covered(interest)),
      ...interests.filter(covered),
    ];
  };
  const without = (keep: (place: Suggestion) => boolean) =>
    new Map(
      [...lists].map(([interest, list]) => [
        interest,
        list.filter((place) => keep(place) && !alreadyTaken(picked, place)),
      ]),
    );
  for (const kind of KIND_ORDER) {
    const want = Math.min(needs.get(kind) ?? 0, count - picked.length);
    if (want <= 0) continue;
    picked.push(
      ...balanceSuggestions(
        without((place) => kindOf(place) === kind),
        uncoveredFirst(),
        want,
        chains,
      ),
    );
  }
  picked.push(
    ...balanceSuggestions(
      without(() => true),
      uncoveredFirst(),
      count - picked.length,
      chains,
    ),
  );
  return picked;
}

/** Walking length of a route in order, in km. */
export function routeKm(stops: LatLng[]): number {
  let km = 0;
  for (let i = 1; i < stops.length; i++)
    km += distanceKm(stops[i - 1], stops[i]);
  return km;
}

export function dayKm(stops: LatLng[], stay?: LatLng): number {
  if (stay === undefined || stops.length === 0) return routeKm(stops);
  return routeKm([stay, ...stops, stay]);
}

/** Shorter by more than rounding: keeps ties on the earlier order, so the result is deterministic. */
const EPSILON_KM = 1e-9;

const OFF_RHYTHM_KM = 10_000;

const OUT_OF_HOURS_KM = 1_000;

function extraCost(
  kind: StopKind,
  gap: number,
  steps: readonly RhythmStep[],
): number {
  const lateAt = steps.findIndex(
    (step) => step.slot === "evening" || step.slot === "dinner",
  );
  const late = lateAt === -1 ? steps.length : lateAt;
  const first = steps[0]?.kind === "breakfast" ? 1 : 0;
  const fits =
    kind === "drinks"
      ? gap >= late
      : kind === "breakfast"
        ? gap <= late
        : gap >= first && (kind === "meal" || gap <= late);
  return fits ? 0 : OUT_OF_HOURS_KM;
}

function firstRow(steps: readonly RhythmStep[]): number[] {
  return Array.from({ length: steps.length + 1 }, (_, j) => j * OFF_RHYTHM_KM);
}

function nextRow(
  row: readonly number[],
  kind: StopKind,
  steps: readonly RhythmStep[],
): number[] {
  const next = [row[0] + extraCost(kind, 0, steps)];
  for (let j = 1; j <= steps.length; j++)
    next.push(
      Math.min(
        row[j] + extraCost(kind, j, steps),
        next[j - 1] + OFF_RHYTHM_KM,
        steps[j - 1].kind === kind ? row[j - 1] : Infinity,
      ),
    );
  return next;
}

function rhythmOrder(
  stops: PlannedStop[],
  steps: readonly RhythmStep[],
  stay?: LatLng,
): PlannedStop[] {
  const kinds = stops.map(kindOf);
  const outOfHours = (route: PlannedStop[], kind: StopKind) => {
    const before = route.map(kindOf);
    const late =
      (kind === "breakfast" && before.some((k) => k !== "breakfast")) ||
      ((kind === "activity" || kind === "breakfast") &&
        before.includes("drinks"));
    return late ? OUT_OF_HOURS_KM : 0;
  };
  let best: PlannedStop[] = [];
  let bestCost = Infinity;
  const extend = (
    route: PlannedStop[],
    left: number[],
    km: number,
    row: number[],
  ) => {
    if (km + Math.min(...row) >= bestCost - EPSILON_KM) return;
    if (left.length === 0) {
      const last = route[route.length - 1];
      const total =
        km +
        (stay === undefined ? 0 : distanceKm(last, stay)) +
        row[steps.length];
      if (total < bestCost - EPSILON_KM) {
        best = route;
        bestCost = total;
      }
      return;
    }
    for (const i of left) {
      const next = stops[i];
      const from = route.length === 0 ? stay : route[route.length - 1];
      const leg = from === undefined ? 0 : distanceKm(from, next);
      extend(
        [...route, next],
        left.filter((j) => j !== i),
        km + leg + outOfHours(route, kinds[i]),
        nextRow(row, kinds[i], steps),
      );
    }
  };
  extend(
    [],
    stops.map((_, i) => i),
    0,
    firstRow(steps),
  );
  return best;
}

/**
 * Orders a day's stops as the shortest route, trying every order (a day holds at most
 * `STOPS_PER_DAY.packed` stops, so at most 5,040). With a stay the route leaves it and comes
 * back to it. A day with a cafe or bakery starts at one, and a day with a bar ends at one;
 * ties go to the earlier order. With `steps`, the route first matches as many of the day's
 * steps in order as it can (breakfast, things to do, lunch, more, dinner or drinks), keeps
 * any extra stop in the hours that suit it, and only then is the shortest.
 */
export function routeOrder(
  stops: PlannedStop[],
  stay?: LatLng,
  steps?: readonly RhythmStep[],
): PlannedStop[] {
  if (stops.length <= 1) return [...stops];
  if (steps !== undefined) return rhythmOrder(stops, steps, stay);
  const mornings = stops.some(isMorning);
  const evenings = stops.some(isEvening);
  let best: PlannedStop[] = [];
  let bestKm = Infinity;
  const extend = (route: PlannedStop[], left: PlannedStop[], km: number) => {
    if (km >= bestKm - EPSILON_KM) return;
    if (left.length === 0) {
      const last = route[route.length - 1];
      const total = km + (stay === undefined ? 0 : distanceKm(last, stay));
      if (total < bestKm - EPSILON_KM && (!evenings || isEvening(last))) {
        best = route;
        bestKm = total;
      }
      return;
    }
    for (const [i, next] of left.entries()) {
      if (route.length === 0 && mornings && !isMorning(next)) continue;
      const from = route.length === 0 ? stay : route[route.length - 1];
      const leg = from === undefined ? 0 : distanceKm(from, next);
      extend(
        [...route, next],
        left.filter((_, j) => j !== i),
        km + leg,
      );
    }
  };
  extend([], stops, 0);
  return best;
}

function rhythmSlots(
  route: PlannedStop[],
  steps: readonly RhythmStep[],
): PlannedStop[] {
  const kinds = route.map(kindOf);
  const rows = [firstRow(steps)];
  for (const kind of kinds)
    rows.push(nextRow(rows[rows.length - 1], kind, steps));
  const slots = new Map<number, TripSlot>();
  let i = route.length;
  let j = steps.length;
  while (i > 0 && j > 0) {
    const match =
      steps[j - 1].kind === kinds[i - 1] && rows[i][j] === rows[i - 1][j - 1];
    const extra =
      rows[i][j] === rows[i - 1][j] + extraCost(kinds[i - 1], j, steps);
    if (match && !(extra && kinds[i - 1] === "breakfast")) {
      const slot = steps[j - 1].slot;
      if (slot !== undefined) slots.set(i - 1, slot);
      i--;
      j--;
    } else if (extra) i--;
    else j--;
  }
  return route.map((stop, at) => {
    const { slot: _old, ...plain } = stop;
    const slot = slots.get(at);
    return slot === undefined ? plain : { ...plain, slot };
  });
}

/**
 * Slots that agree with the route: a cafe or bakery that opens the day is morning, a bar
 * that closes it is evening, the first restaurant in the first half is lunch and the
 * first in the second half dinner. Any other stop gets no slot rather than a wrong one.
 * With the day's steps, a stop takes the slot of the step it matched in the route's order.
 */
function slotsAlong(
  route: PlannedStop[],
  steps?: readonly RhythmStep[],
): PlannedStop[] {
  if (steps !== undefined) return rhythmSlots(route, steps);
  const mid = (route.length - 1) / 2;
  let lunch = false;
  let dinner = false;
  return route.map((stop, i) => {
    const { slot: _old, ...plain } = stop;
    if (i === 0 && isMorning(stop)) return { ...plain, slot: "morning" };
    if (i === route.length - 1 && isEvening(stop))
      return { ...plain, slot: "evening" };
    if (stop.category !== "Restaurant") return plain;
    if (!lunch && i <= mid) {
      lunch = true;
      return { ...plain, slot: "lunch" };
    }
    if (!dinner && i > mid) {
      dinner = true;
      return { ...plain, slot: "dinner" };
    }
    return plain;
  });
}

function savesIn(day: PlannedStop[]): number {
  return day.filter((stop) => stop.source === "save").length;
}

function nearestIndex(
  stops: PlannedStop[],
  to: LatLng | null,
  source: PlannedStop["source"],
): number {
  let pick = -1;
  let best = Infinity;
  stops.forEach((stop, i) => {
    if (stop.source !== source) return;
    const d = to === null ? 0 : distanceKm(stop, to);
    if (d < best) {
      best = d;
      pick = i;
    }
  });
  return pick;
}

/**
 * Gives every day at least its whole share of the saves (saves ÷ days, rounded down, at
 * most `most`), so one day is not all suggestions. A short day takes the save nearest it from a day with
 * more than its share, and hands that day its own nearest suggestion so day lengths hold.
 */
export function spreadSaves(
  groups: PlannedStop[][],
  most = Infinity,
): PlannedStop[][] {
  const days = groups.map((day) => [...day]);
  const share = Math.min(
    most,
    Math.floor(
      days.reduce((n, day) => n + savesIn(day), 0) / Math.max(1, days.length),
    ),
  );
  for (;;) {
    const short = days.findIndex((day) => savesIn(day) < share);
    if (short === -1) return days;
    const target = middleOf(days[short]);
    let from = -1;
    let at = -1;
    let best = Infinity;
    days.forEach((day, i) => {
      if (i === short || savesIn(day) <= share) return;
      const pick = nearestIndex(day, target, "save");
      const d = target === null ? -savesIn(day) : distanceKm(day[pick], target);
      if (d < best) {
        best = d;
        from = i;
        at = pick;
      }
    });
    // Unreachable: a day under the share means another is over it.
    if (from === -1) return days;
    const [save] = days[from].splice(at, 1);
    const back = nearestIndex(
      days[short],
      middleOf(days[from]) ?? save,
      "suggested",
    );
    if (back !== -1) days[from].push(days[short].splice(back, 1)[0]);
    days[short].push(save);
  }
}

export const OUT_OF_TOWN_MIN_KM = 8;
const OUT_OF_TOWN_TIMES_TYPICAL = 3;
export const SAME_DAY_TRIP_KM = 6;
export const DAY_TRIP_SUGGESTION_KM = 3;
const DAY_TRIP_JOURNEY_STOPS = 2;
const SEARCHES_PER_DAY_TRIP = 2;
export const MAX_DAY_TRIP_SEARCHES = 4;
const MIN_CITY_DAY_REACH_KM = 3;
const CITY_DAY_REACH_TIMES_TYPICAL = 1.5;

export type DayTrip = { anchor: LatLng; stops: PlannedStop[] };

const isSuggested = (stop: PlannedStop) => stop.source === "suggested";

export function dayTripRoom(pace: TripPace): number {
  return Math.max(2, STOPS_PER_DAY[pace] - DAY_TRIP_JOURNEY_STOPS);
}

function typicalKm(points: LatLng[], middle: LatLng): number {
  const km = points.map((p) => distanceKm(p, middle)).sort((a, b) => a - b);
  return km[Math.floor((km.length - 1) / 2)] ?? 0;
}

type FarGroup = { anchor: LatLng; stops: PlannedStop[]; first: number };

function farGroups(
  saves: PlannedStop[],
  middle: LatLng,
): { city: PlannedStop[]; groups: FarGroup[] } {
  const farKm = Math.max(
    OUT_OF_TOWN_MIN_KM,
    OUT_OF_TOWN_TIMES_TYPICAL * typicalKm(saves, middle),
  );
  const city: PlannedStop[] = [];
  const groups: FarGroup[] = [];
  saves.forEach((save, i) => {
    if (distanceKm(save, middle) <= farKm) {
      city.push(save);
      return;
    }
    const group = groups.find(
      (g) => distanceKm(g.anchor, save) <= SAME_DAY_TRIP_KM,
    );
    if (group) group.stops.push(save);
    else groups.push({ anchor: save, stops: [save], first: i });
  });
  return { city, groups };
}

function dayTripCount(
  ranked: FarGroup[],
  city: number,
  options: { days: number; pace: TripPace },
): number {
  const perDay = STOPS_PER_DAY[options.pace];
  const saves = (groups: FarGroup[], from: number) =>
    groups.reduce((n, group) => n + Math.max(0, group.stops.length - from), 0);
  for (
    let count = Math.min(Math.floor(options.days / 2), ranked.length);
    count > 0;
    count--
  ) {
    const inTown =
      city +
      saves(ranked.slice(0, count), perDay) +
      saves(ranked.slice(count), 0);
    if (inTown <= perDay * (options.days - count)) return count;
  }
  return 0;
}

function townOf(save: PlannedStop, saves: PlannedStop[]): PlannedStop[] {
  return saves.filter((other) => distanceKm(other, save) <= OUT_OF_TOWN_MIN_KM);
}

export function cityMiddle(saves: PlannedStop[], stay?: LatLng): LatLng | null {
  if (saves.length === 0) return null;
  const sizes = saves.map((save) => townOf(save, saves).length);
  const most = Math.max(...sizes);
  const leaders = saves.filter((_, i) => sizes[i] === most);
  const split = leaders.some((a) =>
    leaders.some((b) => distanceKm(a, b) > OUT_OF_TOWN_MIN_KM),
  );
  if (split && stay === undefined) return null;
  const core = split
    ? leaders.reduce((best, save) =>
        distanceKm(save, stay!) < distanceKm(best, stay!) ? save : best,
      )
    : leaders[0];
  return middleOf(townOf(core, saves));
}

export function planDayTrips(
  saves: PlannedStop[],
  options: { days: number; pace: TripPace; stay?: LatLng },
): { dayTrips: DayTrip[]; city: PlannedStop[] } {
  const middle = cityMiddle(saves, options.stay);
  const none = { dayTrips: [], city: [...saves] };
  if (middle === null) return none;
  const { city, groups } = farGroups(saves, middle);
  if (city.length === 0) return none;
  const ranked = [...groups].sort(
    (a, b) => b.stops.length - a.stops.length || a.first - b.first,
  );
  const count = dayTripCount(ranked, city.length, options);
  if (count === 0) return none;
  const perDay = STOPS_PER_DAY[options.pace];
  const dayTrips = ranked
    .slice(0, count)
    .sort((a, b) => a.first - b.first)
    .map((group) => {
      const stops = group.stops.slice(0, perDay);
      return { anchor: middleOf(stops) ?? group.anchor, stops };
    });
  const away = new Set(dayTrips.flatMap((dayTrip) => dayTrip.stops));
  return { dayTrips, city: saves.filter((save) => !away.has(save)) };
}

export function dayTripInterests(
  interests: readonly TripInterest[],
): TripInterest[] {
  return [...interests].sort(
    (a, b) => Number(b === "food") - Number(a === "food"),
  );
}

export function dayTripSearches(
  dayTrips: DayTrip[],
  interests: readonly TripInterest[],
  pace: TripPace,
): (PlannedSearch & { dayTrip: number })[] {
  const room = dayTripRoom(pace);
  const order = dayTripInterests(interests).slice(0, SEARCHES_PER_DAY_TRIP);
  const queues = dayTrips.map((dayTrip, i) =>
    dayTrip.stops.length >= room
      ? []
      : order.map((interest) => ({
          dayTrip: i,
          interest,
          query: GENERIC_QUERIES[interest][0],
          at: dayTrip.anchor,
          categories: INTEREST_CATEGORIES[interest],
        })),
  );
  const searches: (PlannedSearch & { dayTrip: number })[] = [];
  for (let turn = 0; turn < SEARCHES_PER_DAY_TRIP; turn++) {
    for (const queue of queues) {
      const next = queue[turn];
      if (next !== undefined && searches.length < MAX_DAY_TRIP_SEARCHES)
        searches.push(next);
    }
  }
  return searches;
}

type DayPlan = {
  stops: PlannedStop[];
  centre: LatLng | null;
  reach: number;
  room: number;
  away: boolean;
};

function reaches(day: DayPlan, stop: LatLng): boolean {
  return day.centre !== null && distanceKm(day.centre, stop) <= day.reach;
}

function forDayTrip(days: DayPlan[], stop: LatLng): boolean {
  return days.some((day) => day.away && reaches(day, stop));
}

function hasNeighbour(
  stop: PlannedStop,
  others: PlannedStop[],
  reach: number,
): boolean {
  return others.some(
    (other) => other !== stop && distanceKm(other, stop) <= reach,
  );
}

function seedEmptyDays(
  days: DayPlan[],
  cityDays: number,
  suggestions: PlannedStop[],
): void {
  for (const day of days.slice(0, cityDays)) {
    const free = suggestions.filter((stop) => !forDayTrip(days, stop));
    if (day.stops.length > 0 || free.length === 0) continue;
    const centres = days.flatMap((d) => (d.centre === null ? [] : [d.centre]));
    const grouped = free.filter((s) => hasNeighbour(s, free, day.reach));
    const pool = grouped.length > 0 ? grouped : free;
    let seed = pool[0];
    let farthest = -1;
    if (centres.length > 0) {
      for (const stop of pool) {
        const near = Math.min(...centres.map((c) => distanceKm(c, stop)));
        if (near > farthest) {
          farthest = near;
          seed = stop;
        }
      }
    }
    suggestions.splice(suggestions.indexOf(seed), 1);
    day.stops.push(seed);
    day.centre = { lat: seed.lat, lng: seed.lng };
  }
}

function eligibleDays(days: DayPlan[], stop: PlannedStop): number[] {
  const away = forDayTrip(days, stop);
  return days
    .map((day, i) => ({ i, day }))
    .filter(({ day }) => day.away === away && reaches(day, stop))
    .sort(
      (a, b) =>
        distanceKm(a.day.centre!, stop) - distanceKm(b.day.centre!, stop),
    )
    .map(({ i }) => i);
}

type Movable = {
  stops: Set<PlannedStop>;
  spare: (d: number) => number;
  fits: (stop: PlannedStop, d: number) => boolean;
};

type Move = { stop: PlannedStop; from: number; to: number };

type Walk = {
  path: Set<number>;
  blocked: boolean;
  failed: Set<string>;
  moves: Move[];
  budget: { left: number };
};

const MOVE_SEARCH_LIMIT = 500;

function moveStop(days: DayPlan[], move: Move): void {
  const from = days[move.from].stops;
  from.splice(from.indexOf(move.stop), 1);
  days[move.to].stops.push(move.stop);
}

function undoMoves(days: DayPlan[], walk: Walk, mark: number): void {
  while (walk.moves.length > mark) {
    const move = walk.moves.pop()!;
    moveStop(days, { stop: move.stop, from: move.to, to: move.from });
  }
}

function roomFor(
  days: DayPlan[],
  e: number,
  stop: PlannedStop,
  movable: Movable,
  walk: Walk,
): boolean {
  const fits = () => movable.spare(e) > 0 && movable.fits(stop, e);
  const key = `${e}:${kindOf(stop)}`;
  if (fits()) return true;
  if (walk.failed.has(key)) return false;
  const blocked = walk.blocked;
  walk.blocked = false;
  const open = freeSlot(days, e, fits, movable, walk);
  if (!open && !walk.blocked) walk.failed.add(key);
  walk.blocked ||= blocked;
  return open;
}

function freeSlot(
  days: DayPlan[],
  d: number,
  ready: () => boolean,
  movable: Movable,
  walk: Walk,
): boolean {
  if (walk.budget.left-- <= 0) {
    walk.blocked = true;
    return false;
  }
  walk.path.add(d);
  const freed = [...days[d].stops].some(
    (stop) =>
      movable.stops.has(stop) &&
      eligibleDays(days, stop).some((e) => {
        if (walk.path.has(e)) {
          walk.blocked = true;
          return false;
        }
        const mark = walk.moves.length;
        if (roomFor(days, e, stop, movable, walk)) {
          const move = { stop, from: d, to: e };
          moveStop(days, move);
          walk.moves.push(move);
          if (ready()) return true;
        }
        undoMoves(days, walk, mark);
        return false;
      }),
  );
  walk.path.delete(d);
  return freed;
}

function shiftPlaced(
  days: DayPlan[],
  d: number,
  movable: Movable,
  room: (d: number) => number,
  search: Pick<Walk, "failed" | "budget">,
): boolean {
  return freeSlot(days, d, () => room(d) > 0, movable, {
    ...search,
    path: new Set<number>(),
    blocked: false,
    moves: [],
  });
}

function fillDays(
  days: DayPlan[],
  suggestions: PlannedStop[],
  seeded: ReadonlySet<PlannedStop> = new Set(),
): PlannedStop[] {
  const homes = days.flatMap((day, d) =>
    day.stops.filter((stop) => seeded.has(stop)).map((stop) => ({ stop, d })),
  );
  for (const day of days)
    day.stops = day.stops.filter((stop) => !seeded.has(stop));
  const all = [...homes.map(({ stop }) => stop), ...suggestions];
  const eligible = all.map((stop) => eligibleDays(days, stop));
  const taken: number[][] = days.map(() => []);
  homes.forEach(({ d }, s) => taken[d].push(s));
  const room = (d: number) =>
    days[d].room - days[d].stops.length - taken[d].length;
  const place = (s: number, seen: Set<number>): boolean => {
    const open = eligible[s].find((d) => room(d) > 0);
    if (open !== undefined) {
      taken[open].push(s);
      return true;
    }
    for (const d of eligible[s]) {
      if (seen.has(d)) continue;
      seen.add(d);
      const moved = taken[d].findIndex((other) => place(other, seen));
      if (moved !== -1) {
        taken[d][moved] = s;
        return true;
      }
    }
    return false;
  };
  const left = suggestions.filter(
    (_, s) => !place(homes.length + s, new Set()),
  );
  taken.forEach((picked, d) =>
    days[d].stops.push(...[...picked].sort((a, b) => a - b).map((s) => all[s])),
  );
  return left;
}

function placeEach(
  days: DayPlan[],
  stops: PlannedStop[],
  room: (d: number) => number,
  movable: Movable,
): PlannedStop[] {
  const left: PlannedStop[] = [];
  const failed = new Set<string>();
  for (const stop of stops) {
    const eligible = eligibleDays(days, stop);
    const search = { failed, budget: { left: MOVE_SEARCH_LIMIT } };
    const day =
      eligible.find((d) => room(d) > 0) ??
      eligible.find((d) => shiftPlaced(days, d, movable, room, search));
    if (day === undefined) {
      left.push(stop);
      continue;
    }
    days[day].stops.push(stop);
    movable.stops.add(stop);
    failed.clear();
  }
  return left;
}

function fillByRhythm(
  days: DayPlan[],
  suggestions: PlannedStop[],
  rhythm: DayRhythm,
): PlannedStop[] {
  let left = suggestions;
  const placed = new Set<PlannedStop>();
  const free = (d: number) => days[d].room - days[d].stops.length;
  const under = (kind: StopKind, d: number) =>
    (rhythm.quota.get(kind) ?? 0) -
    days[d].stops.filter((stop) => kindOf(stop) === kind).length;
  const movable: Movable = {
    stops: placed,
    spare: free,
    fits: (stop, d) => days[d].away || under(kindOf(stop), d) > 0,
  };
  for (const kind of KIND_ORDER) {
    if ((rhythm.quota.get(kind) ?? 0) === 0) continue;
    const missed = new Set(
      placeEach(
        days,
        left.filter((stop) => kindOf(stop) === kind),
        (d) => (days[d].away ? free(d) : Math.min(free(d), under(kind, d))),
        movable,
      ),
    );
    left = left.filter((stop) => kindOf(stop) !== kind || missed.has(stop));
  }
  const activity = (stop: PlannedStop) => kindOf(stop) === "activity";
  return fillDays(
    days,
    [...left.filter(activity), ...left.filter((stop) => !activity(stop))],
    placed,
  );
}

function interleave(
  city: PlannedStop[][],
  dayTrips: PlannedStop[][],
): PlannedStop[][] {
  const days: PlannedStop[][] = [];
  city.forEach((day, i) => {
    days.push(day);
    if (i < dayTrips.length) days.push(dayTrips[i]);
  });
  return [...days, ...dayTrips.slice(city.length)];
}

function citySaveDays(
  saves: PlannedStop[],
  cityDays: number,
  perDay: number,
): { groups: PlannedStop[][]; left: PlannedStop[] } {
  const groups: PlannedStop[][] = Array.from({ length: cityDays }, () => []);
  const left: PlannedStop[] = [];
  const assignment = clusterPlaces(saves, cityDays, perDay);
  saves.forEach((save, i) => {
    const day = assignment[i];
    if (day === undefined || day < 0) left.push(save);
    else groups[day].push(save);
  });
  return { groups: spreadSaves(groups, 1), left };
}

/**
 * Lays out ranked stops (saves first) as `days` days at `pace`. Far saves get day trips of
 * their own (`planDayTrips`); the city's saves are grouped into nearby days, each with its
 * share; suggestions then fill each day from near its saves, best first, and the ones near
 * no day with room are unplanned. Each day runs as the shortest route, from and back to the
 * stay when it has a point.
 */
export function layoutTripPlan(
  stops: PlannedStop[],
  options: {
    days: number;
    pace: TripPace;
    stay?: LatLng;
    interests?: readonly TripInterest[];
  },
): { days: PlannedStop[][]; unplanned: PlannedStop[] } {
  const perDay = STOPS_PER_DAY[options.pace];
  const rhythm = dayRhythm(options.pace, options.interests ?? []);
  const rhythmic = typed(rhythm);
  const { dayTrips, city } = planDayTrips(
    stops.filter((stop) => !isSuggested(stop)),
    options,
  );
  const cityDays = options.days - dayTrips.length;
  const room = perDay * cityDays;
  const saveDays = citySaveDays(city.slice(0, room), cityDays, perDay);
  const middle = middleOf(city);
  const reach =
    middle === null
      ? MIN_CITY_DAY_REACH_KM
      : Math.max(
          MIN_CITY_DAY_REACH_KM,
          CITY_DAY_REACH_TIMES_TYPICAL * typicalKm(city, middle),
        );
  const days: DayPlan[] = [
    ...saveDays.groups.map((group) => ({
      stops: group,
      centre: middleOf(group),
      reach,
      room: perDay,
      away: false,
    })),
    ...dayTrips.map((dayTrip) => ({
      stops: [...dayTrip.stops],
      centre: dayTrip.anchor,
      reach: DAY_TRIP_SUGGESTION_KM,
      room: dayTripRoom(options.pace),
      away: true,
    })),
  ];
  const suggestions = stops.filter(isSuggested);
  seedEmptyDays(days, cityDays, suggestions);
  const unplanned = [
    ...city.slice(room),
    ...saveDays.left,
    ...(rhythmic
      ? fillByRhythm(days, suggestions, rhythm)
      : fillDays(days, suggestions)),
  ];
  const rank = new Map(stops.map((stop, i) => [stop, i]));
  const firstRank = (group: PlannedStop[]) =>
    group.length === 0
      ? Infinity
      : Math.min(...group.map((stop) => rank.get(stop) ?? Infinity));
  const cityOrder = days
    .slice(0, cityDays)
    .map((day) => day.stops)
    .sort((a, b) => firstRank(a) - firstRank(b));
  const dayTripDays = days.slice(cityDays).map((day) => day.stops);
  return {
    days: interleave(cityOrder, dayTripDays).map((group) =>
      slotsAlong(
        routeOrder(group, options.stay, rhythmic ? rhythm.steps : undefined),
        rhythmic ? rhythm.steps : undefined,
      ),
    ),
    unplanned: unplanned.sort(
      (a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0),
    ),
  };
}
