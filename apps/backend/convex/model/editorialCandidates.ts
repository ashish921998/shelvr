import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { CITY_CONFIRM_KM } from "./cityResolution";
import { RECOMMENDATION_WORDS } from "./placeVocab";
import { distanceKm } from "./trip";
import { validPoint } from "./tripPlace";

type Place = Doc<"places">;
type Selection = Doc<"placeSelections">;

export type WordList = keyof typeof RECOMMENDATION_WORDS;
export type PlanningWords = Record<WordList, string[]>;

export type EditorialCandidate = PlanningWords & {
  place: Place;
  details: Doc<"placeDetails"> | null;
  isPick: boolean;
  selectionPickedAt?: number;
};

export type PlaceProblem =
  | "merged"
  | "hidden"
  | "closed"
  | "invalid_point"
  | "no_city"
  | "outside_city";

export type PlanningProblem =
  | PlaceProblem
  | "no_kind"
  | "no_purpose"
  | "no_groups"
  | "no_dayparts";

export const MAX_EDITORIAL_CANDIDATES = 300;

export const WORD_LISTS = Object.keys(RECOMMENDATION_WORDS) as WordList[];

export const isHidden = ({ status, hiddenBy }: Place) =>
  status === "hidden" || hiddenBy !== undefined;

export function placeProblems(
  place: Place,
  city: Doc<"cities"> | null,
): PlaceProblem[] {
  const located = validPoint(place.lat, place.lng);
  const placed =
    city !== null && city.mergedInto === undefined && place.cityId === city._id;
  const problems: [PlaceProblem, boolean][] = [
    ["merged", place.mergedInto !== undefined],
    ["hidden", isHidden(place)],
    [
      "closed",
      place.operatingStatus !== undefined && place.operatingStatus !== "open",
    ],
    ["invalid_point", !located],
    ["no_city", !placed],
    [
      "outside_city",
      located && placed && distanceKm(place, city) > CITY_CONFIRM_KM,
    ],
  ];
  return problems.flatMap(([problem, found]) => (found ? [problem] : []));
}

export function wordProblems(words: PlanningWords): PlanningProblem[] {
  const problems: PlanningProblem[] = [];
  if (words.vibes.length + words.occasions.length === 0)
    problems.push("no_purpose");
  if (words.groups.length === 0) problems.push("no_groups");
  if (words.dayparts.length === 0) problems.push("no_dayparts");
  return problems;
}

export const planningProblems = (
  place: Place,
  city: Doc<"cities"> | null,
  words: PlanningWords,
): PlanningProblem[] => [
  ...placeProblems(place, city),
  ...(place.kind === undefined ? (["no_kind"] as const) : []),
  ...wordProblems(words),
];

export const wordsOf = ({
  vibes,
  occasions,
  groups,
  dayparts,
}: PlanningWords): PlanningWords => ({ vibes, occasions, groups, dayparts });

export const approvedIn = (ctx: QueryCtx, cityId: Id<"cities">) =>
  ctx.db
    .query("placeSelections")
    .withIndex("by_city_id_and_approved_and_picked_at", (q) =>
      q.eq("cityId", cityId).eq("approved", true),
    )
    .order("desc");

export const selectionOf = (ctx: QueryCtx, placeId: Id<"places">) =>
  ctx.db
    .query("placeSelections")
    .withIndex("by_place_id", (q) => q.eq("placeId", placeId))
    .unique();

export async function isSelected(
  ctx: QueryCtx,
  placeId: Id<"places">,
): Promise<boolean> {
  const selection = await selectionOf(ctx, placeId);
  return selection?.approved === true || selection?.pickedAt !== undefined;
}

export const detailsOf = (ctx: QueryCtx, placeId: Id<"places">) =>
  ctx.db
    .query("placeDetails")
    .withIndex("by_place", (q) => q.eq("placeId", placeId))
    .unique();

const candidateOf = async (
  ctx: QueryCtx,
  place: Place,
  selection: Selection,
): Promise<EditorialCandidate> => ({
  place,
  details: await detailsOf(ctx, place._id),
  ...wordsOf(selection),
  isPick: selection.pickedAt !== undefined,
  ...(selection.pickedAt === undefined
    ? {}
    : { selectionPickedAt: selection.pickedAt }),
});

export async function readEditorialCandidates(
  ctx: QueryCtx,
  cityId: Id<"cities">,
  limit: number,
): Promise<EditorialCandidate[]> {
  const wanted = Math.min(Math.trunc(limit) || 0, MAX_EDITORIAL_CANDIDATES);
  const city = await ctx.db.get(cityId);
  if (city === null || wanted <= 0) return [];
  const candidates: EditorialCandidate[] = [];
  const approved = await approvedIn(ctx, cityId).take(MAX_EDITORIAL_CANDIDATES);
  for (const selection of approved) {
    if (candidates.length === wanted) break;
    const place = await ctx.db.get(selection.placeId);
    if (place === null || planningProblems(place, city, selection).length > 0)
      continue;
    candidates.push(await candidateOf(ctx, place, selection));
  }
  return candidates;
}
