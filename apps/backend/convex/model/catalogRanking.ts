import type { Doc, Id } from "../_generated/dataModel";
import {
  DATE_KINDS,
  type DateAsk,
  type DateKind,
  type DateSlot,
  sameVenue,
} from "./datePlan";
import type { EditorialCandidate } from "./editorialCandidates";
import { localTimestamp } from "./notificationSchedule";
import { placeKey } from "./plan";
import { isExcluded, type RECOMMENDATION_WORDS } from "./placeVocab";
import { TRIP_INTERESTS } from "./tripPlan";
import { validPoint } from "./tripPlace";
import { catalogDateSlot, venueInterest, venueKind } from "./venueRoles";
import {
  isInstant,
  usableHours,
  venueClock,
  visitLength,
  visitWindow,
} from "./venueTiming";

export type CatalogRankRequest = {
  mode: "date" | "trip";
  cityId: Id<"cities">;
  dateKind?: DateAsk;
  interests?: readonly string[];
  startAtMs?: number;
  timezone?: string;
  minutes?: number;
  maxPriceLevel?: number;
  excludedPlaceIds?: readonly Id<"places">[];
  limit: number;
};

export type RankedCatalogCandidate = EditorialCandidate & { score: number };

type WordList = Exclude<keyof typeof RECOMMENDATION_WORDS, "dayparts">;
type Words = {
  [L in WordList]?: readonly (typeof RECOMMENDATION_WORDS)[L][number][];
};
type Daypart = (typeof RECOMMENDATION_WORDS)["dayparts"][number];
type Role = { group: string; words: Words; dateSlot?: DateSlot };
type Span = { fromMs: number; untilMs: number };
type Scored = { ranked: RankedCatalogCandidate; group: string };

export const MAX_RANKED_VENUES = 100;
const MAX_GROUP_POOL = 200;

const MINUTE_MS = 60_000;
const SECOND_STOP_FROM_MS = 30 * MINUTE_MS;
const SECOND_STOP_UNTIL_MS = 180 * MINUTE_MS;
const DAYPART_STEP_MS = 30 * MINUTE_MS;
const MAX_UNCHECKED_MS = 2 * 365 * 24 * 60 * MINUTE_MS;
const MAX_INTERESTS = 20;

const POINTS = {
  open: 600,
  price: 300,
  interest: 150,
  pick: 30,
  daypart: 10,
  word: 6,
  editorVerified: 5,
  detail: 3,
};
const MAX_WORD_MATCHES = 3;
const REPEATED_TYPE_COST = 8;
const REPEATED_BRAND_COST = 20;
const MAX_REPEAT_COST = 60;

const ACTIVITY_INTERESTS = new Set(["culture", "sights", "outdoors"]);

const DATE_WORDS: Record<DateKind, Words> = {
  classic: {
    vibes: ["romantic", "intimate", "cozy"],
    occasions: ["date_night", "first_date", "celebration"],
    groups: ["couple"],
  },
  lowkey: {
    vibes: ["cozy", "minimal", "intimate"],
    occasions: ["first_date", "picnic", "sunset", "brunch"],
    groups: ["couple"],
  },
};
const TRIP_WORDS: Words = { occasions: ["first_visit"] };

const DAYPARTS: readonly { from: number; daypart: Daypart }[] = [
  { from: 22, daypart: "late_night" },
  { from: 17, daypart: "evening" },
  { from: 14, daypart: "afternoon" },
  { from: 11, daypart: "lunch" },
  { from: 5, daypart: "morning" },
  { from: 0, daypart: "late_night" },
];

const wordKey = (word: string) =>
  word
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

function usable(
  { place, selectionPickedAt }: EditorialCandidate,
  request: CatalogRankRequest,
) {
  const { cityId, startAtMs } = request;
  const checkedAt = Math.max(
    place.addedAt,
    place.updatedAt ?? 0,
    place.verifiedAt ?? 0,
    place.pickedAt ?? 0,
    selectionPickedAt ?? 0,
  );
  return (
    place.cityId === cityId &&
    place.status !== "hidden" &&
    place.hiddenBy === undefined &&
    place.mergedInto === undefined &&
    !isClosed(place) &&
    placeKey(place.name) !== "" &&
    validPoint(place.lat, place.lng) &&
    venueKind(place) !== "stay" &&
    !(place.type !== undefined && isExcluded([place.type])) &&
    !(startAtMs !== undefined && startAtMs - checkedAt > MAX_UNCHECKED_MS)
  );
}

function askedInterests({ interests = [] }: CatalogRankRequest): Set<string> {
  return new Set(
    interests.slice(0, MAX_INTERESTS).map(wordKey).filter(Boolean),
  );
}

function tripRole(
  { place }: EditorialCandidate,
  asked: ReadonlySet<string>,
): Role | null {
  const kind = venueKind(place);
  const interest = venueInterest(place);
  const wanted = TRIP_INTERESTS.filter((name) => asked.has(name));
  const fits =
    interest !== undefined
      ? wanted.includes(interest)
      : kind === undefined ||
        wanted.some((name) => ACTIVITY_INTERESTS.has(name));
  return wanted.length === 0 || fits
    ? { group: interest ?? kind ?? "unknown", words: TRIP_WORDS }
    : null;
}

function dateRole(
  { place }: EditorialCandidate,
  asked: DateAsk = "surprise",
): Role | null {
  for (const dateKind of asked === "surprise" ? DATE_KINDS : [asked]) {
    const dateSlot = catalogDateSlot(dateKind, place);
    if (dateSlot)
      return {
        group: `${dateKind}:${dateSlot}`,
        words: DATE_WORDS[dateKind],
        dateSlot,
      };
  }
  return null;
}

function visitSpan(
  { startAtMs }: CatalogRankRequest,
  slot: DateSlot | undefined,
): Span | null {
  if (startAtMs === undefined || slot === undefined) return null;
  return slot === "first"
    ? { fromMs: startAtMs, untilMs: startAtMs }
    : {
        fromMs: startAtMs + SECOND_STOP_FROM_MS,
        untilMs: startAtMs + SECOND_STOP_UNTIL_MS,
      };
}

function wordScore(candidate: EditorialCandidate, words: Words): number {
  const matches = (["vibes", "occasions", "groups"] as const).flatMap((list) =>
    (words[list] ?? []).filter((word: string) =>
      candidate[list].includes(word),
    ),
  );
  return POINTS.word * Math.min(matches.length, MAX_WORD_MATCHES);
}

function interestScore(
  candidate: EditorialCandidate,
  asked: ReadonlySet<string>,
): number {
  const { place, vibes, occasions } = candidate;
  const said = [
    venueInterest(place),
    venueKind(place),
    place.type,
    place.cuisine,
    ...(place.cuisines ?? []),
    ...(place.features ?? []),
    ...vibes,
    ...occasions,
  ];
  return said.some((word) => word !== undefined && asked.has(wordKey(word)))
    ? POINTS.interest
    : 0;
}

function daypartScore(
  candidate: EditorialCandidate,
  { fromMs, untilMs }: Span,
  timezone: string | undefined,
): number {
  const clock = venueClock(candidate, timezone);
  if (!clock || !isInstant(fromMs) || candidate.dayparts.length === 0) return 0;
  for (let at = fromMs; at <= untilMs; at += DAYPART_STEP_MS) {
    const hour = new Date(localTimestamp(clock, at)).getUTCHours();
    const daypart = DAYPARTS.find(({ from }) => hour >= from)?.daypart;
    if (daypart && candidate.dayparts.includes(daypart)) return POINTS.daypart;
  }
  return -POINTS.daypart;
}

function knownPrice({ place }: EditorialCandidate): number | undefined {
  return [1, 2, 3, 4].find((level) => level === place.priceLevel);
}

function qualityScore(
  candidate: EditorialCandidate,
  { startAtMs }: CatalogRankRequest,
): number {
  const known = [
    usableHours(candidate, startAtMs) !== null,
    visitLength(candidate).known,
    knownPrice(candidate) !== undefined,
  ].filter(Boolean).length;
  return (
    (candidate.isPick ? POINTS.pick : 0) +
    (candidate.place.verification === "editor" ? POINTS.editorVerified : 0) +
    known * POINTS.detail
  );
}

function score(
  candidate: EditorialCandidate,
  request: CatalogRankRequest,
  asked: ReadonlySet<string>,
): Scored | null {
  const role =
    request.mode === "date"
      ? dateRole(candidate, request.dateKind)
      : tripRole(candidate, asked);
  if (role === null) return null;
  const { maxPriceLevel } = request;
  const price = knownPrice(candidate);
  const priced = maxPriceLevel !== undefined && price !== undefined;
  if (priced && price > maxPriceLevel) return null;
  const span = visitSpan(request, role.dateSlot);
  const { timezone, minutes } = request;
  const visit = span && visitWindow(candidate, { ...span, timezone, minutes });
  if (visit?.hours === "closed") return null;
  const { place, details, vibes, occasions, groups, dayparts, isPick } =
    candidate;
  const { selectionPickedAt } = candidate;
  return {
    group: role.group,
    ranked: {
      place,
      details,
      vibes,
      occasions,
      groups,
      dayparts,
      isPick,
      ...(selectionPickedAt === undefined ? {} : { selectionPickedAt }),
      score:
        qualityScore(candidate, request) +
        wordScore(candidate, role.words) +
        interestScore(candidate, asked) +
        (span ? daypartScore(candidate, span, timezone) : 0) +
        (priced ? POINTS.price : 0) +
        (visit?.hours === "open" ? POINTS.open : 0),
    },
  };
}

function bestFirst({ ranked: a }: Scored, { ranked: b }: Scored): number {
  if (a.score !== b.score) return b.score - a.score;
  if (a.place._id === b.place._id) return 0;
  return a.place._id < b.place._id ? -1 : 1;
}

const sameCatalogVenue = (a: Doc<"places">, b: Doc<"places">) =>
  a._id === b._id || sameVenue(a, b);

function distinct(scored: readonly Scored[]): Scored[] {
  const kept: Scored[] = [];
  const sizes = new Map<string, number>();
  for (const entry of scored) {
    const size = sizes.get(entry.group) ?? 0;
    const known = ({ ranked }: Scored) =>
      sameCatalogVenue(ranked.place, entry.ranked.place);
    if (size >= MAX_GROUP_POOL || kept.some(known)) continue;
    kept.push(entry);
    sizes.set(entry.group, size + 1);
  }
  return kept;
}

const isClosed = ({ operatingStatus }: Doc<"places">) =>
  operatingStatus === "closed" || operatingStatus === "temporarily_closed";

function closedElsewhere(
  place: Doc<"places">,
  closed: readonly Doc<"places">[],
): boolean {
  return (
    place.operatingStatus === undefined &&
    closed.some(
      (other) =>
        placeKey(other.name) === placeKey(place.name) &&
        sameCatalogVenue(other, place),
    )
  );
}

function takeVaried(
  queue: RankedCatalogCandidate[],
  taken: readonly RankedCatalogCandidate[],
): RankedCatalogCandidate {
  const repeats = (key: "type" | "brandKey", value: string | undefined) =>
    value === undefined
      ? 0
      : taken.filter(({ place }) => place[key] === value).length;
  let best = 0;
  let bestWorth = -Infinity;
  queue.forEach(({ place, score: points }, i) => {
    const worth =
      points -
      Math.min(
        MAX_REPEAT_COST,
        REPEATED_TYPE_COST * repeats("type", place.type) +
          REPEATED_BRAND_COST * repeats("brandKey", place.brandKey),
      );
    if (worth > bestWorth) [best, bestWorth] = [i, worth];
  });
  return queue.splice(best, 1)[0];
}

function inTurn(
  scored: readonly Scored[],
  limit: number,
): RankedCatalogCandidate[] {
  const queues = new Map<string, RankedCatalogCandidate[]>();
  for (const { group, ranked } of scored)
    queues.set(group, [...(queues.get(group) ?? []), ranked]);
  const taken: RankedCatalogCandidate[] = [];
  while (taken.length < limit && queues.size > 0)
    for (const [group, queue] of queues) {
      if (taken.length >= limit) break;
      taken.push(takeVaried(queue, taken));
      if (queue.length === 0) queues.delete(group);
    }
  return taken;
}

export function rankCatalogCandidates(
  candidates: readonly EditorialCandidate[],
  request: CatalogRankRequest,
): RankedCatalogCandidate[] {
  const limit = Math.min(Math.floor(request.limit), MAX_RANKED_VENUES);
  if (!(limit > 0)) return [];
  const excluded = new Set(request.excludedPlaceIds);
  const places = candidates.map(({ place }) => place);
  const targets = new Map(places.map((place) => [place._id, place.mergedInto]));
  for (const id of excluded) {
    const target = targets.get(id);
    if (target) excluded.add(target);
  }
  const barred = places.filter(({ _id }) => excluded.has(_id));
  const closed = places.filter(
    (place) => isClosed(place) && place.mergedInto === undefined,
  );
  const asked = askedInterests(request);
  const scored = candidates
    .flatMap((candidate) => {
      const { place } = candidate;
      if (excluded.has(place._id) || !usable(candidate, request)) return [];
      if (barred.some((other) => sameCatalogVenue(other, place))) return [];
      if (closedElsewhere(place, closed)) return [];
      return score(candidate, request, asked) ?? [];
    })
    .sort(bestFirst);
  return inTurn(distinct(scored), limit);
}
