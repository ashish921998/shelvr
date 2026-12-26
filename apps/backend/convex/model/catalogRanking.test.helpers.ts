import type { Doc, Id } from "../_generated/dataModel";
import type { EditorialCandidate } from "./editorialCandidates";

type Hours = NonNullable<Doc<"placeDetails">["hours"]>;
type Fields = {
  place?: Partial<Doc<"places">>;
  details?: Partial<Doc<"placeDetails">> | null;
} & Partial<Omit<EditorialCandidate, "place" | "details">>;

export const CITY = "city-main" as Id<"cities">;
export const LISBON_ZONE = "Europe/Lisbon";
export const CHECKED_AT = Date.UTC(2026, 11, 1);

export const placeId = (id: string) => id as Id<"places">;

export const daily = (opens: number, closes: number): Hours => ({
  weekly: [1, 2, 3, 4, 5, 6, 7].map((day) => ({
    day,
    ranges: [{ opens, closes }],
  })),
});

export function venue(id: string, fields: Fields = {}): EditorialCandidate {
  const { place, details, ...words } = fields;
  const spread = [...id].reduce(
    (sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9973,
    7,
  );
  return {
    place: {
      _id: placeId(id),
      _creationTime: CHECKED_AT,
      name: `Synthetic ${id}`,
      city: "Lisbon",
      cityId: CITY,
      lat: 10 + spread / 1000,
      lng: 10,
      kind: "food",
      type: "restaurant",
      timezone: LISBON_ZONE,
      status: "catalog",
      addedAt: CHECKED_AT,
      ...place,
    },
    details:
      details === null || details === undefined
        ? null
        : {
            _id: `details-${id}` as Id<"placeDetails">,
            _creationTime: CHECKED_AT,
            placeId: placeId(id),
            updatedAt: CHECKED_AT,
            ...details,
          },
    vibes: [],
    occasions: [],
    groups: [],
    dayparts: [],
    isPick: false,
    ...words,
  };
}
