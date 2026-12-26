import type { Doc } from "../_generated/dataModel";
import type { PlaceKind } from "./placeKinds";
import { list, localName, type SchemaNode } from "./schemaOrg";

type Kind = NonNullable<Doc<"places">["kind"]>;

const SAME_PLACE_KINDS: [string, readonly [Kind, ...Kind[]]][] = [
  ["Restaurant FastFoodRestaurant", ["food"]],
  ["CafeOrCoffeeShop", ["coffee", "dessert", "food"]],
  ["Bakery", ["dessert", "coffee", "food"]],
  ["IceCreamShop", ["dessert"]],
  ["BarOrPub Brewery Distillery Winery", ["drinks", "food"]],
  ["NightClub", ["drinks", "activities"]],
  [
    "ArtGallery Casino AmusementPark MovieTheater Museum Aquarium Zoo Park Beach",
    ["activities"],
  ],
  ["PerformingArtsTheater StadiumOrArena BowlingAlley", ["activities"]],
  ["ComedyClub MusicVenue", ["activities", "drinks"]],
  [
    "BookStore ClothingStore Florist GroceryStore LiquorStore MusicStore GiftShop",
    ["shopping"],
  ],
  [
    "ShoppingCenter HobbyShop JewelryStore ShoeStore ToyStore DepartmentStore",
    ["shopping"],
  ],
  ["Hotel Hostel BedAndBreakfast Resort Motel Campground", ["stay"]],
];

const KINDS_OF = new Map(
  SAME_PLACE_KINDS.flatMap(([types, kinds]) =>
    types.split(" ").map((type) => [type, kinds] as const),
  ),
);

export type CategoryReview = {
  stated: string[];
  current?: PlaceKind;
  suggested?: PlaceKind;
};

export const statedTypes = (node: SchemaNode): string[] =>
  [...new Set(list(node["@type"]).map((type) => localName(type) ?? ""))].filter(
    (type) => KINDS_OF.has(type),
  );

export function reviewCategory(
  types: readonly string[],
  current: PlaceKind | undefined,
): CategoryReview | undefined {
  const stated = types.filter((type) => KINDS_OF.has(type));
  const kinds = stated.flatMap((type) => KINDS_OF.get(type) ?? []);
  if (kinds.length === 0 || kinds.some((kind) => kind === current))
    return undefined;
  const likely = new Set(stated.map((type) => KINDS_OF.get(type)?.[0]));
  const [suggested] = likely;
  return {
    stated,
    ...(current === undefined ? {} : { current }),
    ...(likely.size === 1 && suggested !== undefined ? { suggested } : {}),
  };
}
