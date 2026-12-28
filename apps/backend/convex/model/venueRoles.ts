import type { Doc } from "../_generated/dataModel";
import type { DateKind, DateSlot } from "./datePlan";
import { type PlaceKind, placeKinds } from "./placeKinds";
import { classify, type PlaceCategory } from "./placeVocab";
import type { TripInterest } from "./tripPlan";
import { interestOfCategory } from "./tripSuggest";

type Venue = Pick<Doc<"places">, "kind" | "type" | "category" | "cuisine">;

export type VenueKind = Exclude<PlaceKind, "dateNight">;

const KIND_INTERESTS: Partial<Record<VenueKind, TripInterest>> = {
  food: "food",
  dessert: "food",
  coffee: "coffee",
  drinks: "drinks",
  shopping: "shopping",
};

const CATEGORY_INTERESTS: Partial<Record<PlaceCategory, TripInterest>> = {
  museums: "culture",
  galleries: "culture",
  attractions: "sights",
  landmarks: "sights",
  viewpoints: "sights",
  parks: "outdoors",
  beaches: "outdoors",
};

const TYPE_INTERESTS = new Map<string, TripInterest>([
  ["amusement_park", "sights"],
  ["aquarium", "sights"],
  ["art_museum", "culture"],
  ["botanical_garden", "outdoors"],
  ["castle", "sights"],
  ["cultural_center", "culture"],
  ["history_museum", "culture"],
  ["monument", "sights"],
  ["movie_theater", "culture"],
  ["palace", "sights"],
  ["performing_arts_venue", "culture"],
  ["planetarium", "culture"],
  ["ruin", "sights"],
  ["science_museum", "culture"],
  ["zoo", "sights"],
]);

const CLASSIC_SLOTS: Partial<Record<VenueKind, DateSlot>> = {
  food: "first",
  drinks: "second",
  dessert: "second",
};

export function venueKind(venue: Venue): VenueKind | undefined {
  const { kind, type, category, cuisine } = venue;
  return (
    kind ??
    (type === undefined ? undefined : classify([type])?.kind) ??
    placeKinds(category, [], cuisine).find((found) => found !== "dateNight")
  );
}

export function venueInterest(venue: Venue): TripInterest | undefined {
  const kind = venueKind(venue);
  if (kind !== "activities") return kind && KIND_INTERESTS[kind];
  const { type, category } = venue;
  if (type === undefined) return interestOfCategory(category);
  const known = classify([type])?.category;
  return TYPE_INTERESTS.get(type) ?? (known && CATEGORY_INTERESTS[known]);
}

export function catalogDateSlot(
  dateKind: DateKind,
  venue: Venue,
): DateSlot | null {
  const kind = venueKind(venue);
  if (kind === undefined) return null;
  if (dateKind === "classic") return CLASSIC_SLOTS[kind] ?? null;
  if (kind === "coffee") return "first";
  return kind === "activities" &&
    (venueInterest(venue) === "outdoors" || venue.type === "viewpoint")
    ? "second"
    : null;
}
