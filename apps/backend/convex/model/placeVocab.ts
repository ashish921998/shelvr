import type { CURATED_KINDS, Cuisine } from "./placeKinds";

type Kind = (typeof CURATED_KINDS)[number];

export const CATEGORY_KINDS = {
  restaurants: "food",
  cafes: "coffee",
  bars: "drinks",
  bakeries: "dessert",
  desserts: "dessert",
  museums: "activities",
  galleries: "activities",
  attractions: "activities",
  landmarks: "activities",
  parks: "activities",
  beaches: "activities",
  viewpoints: "activities",
  activities: "activities",
  shopping: "shopping",
  markets: "shopping",
  accommodation: "stay",
} as const satisfies Record<string, Kind>;

export type PlaceCategory = keyof typeof CATEGORY_KINDS;

const TYPES: Record<PlaceCategory | "excluded", readonly string[]> = {
  restaurants: ["restaurant", "casual_eatery"],
  cafes: ["cafe", "non_alcoholic_beverage_venue"],
  bars: ["alcoholic_beverage_venue"],
  bakeries: ["bakery", "patisserie_cake_shop"],
  desserts: ["dessert_shop", "candy_store"],
  museums: ["museum"],
  galleries: ["art_gallery"],
  attractions: [
    "amusement_attraction",
    "animal_attraction",
    "observatory",
    "planetarium",
    "water_park",
  ],
  landmarks: [
    "bridge",
    "historic_site",
    "memorial_site",
    "pier",
    "place_of_worship",
    "public_plaza",
    "religious_landmark",
    "sculpture_park",
    "sculpture_statue",
    "street_art",
  ],
  parks: [
    "forest",
    "garden",
    "hiking_trail",
    "national_park",
    "nature_reserve",
    "park",
  ],
  beaches: ["beach"],
  viewpoints: ["viewpoint"],
  activities: [
    "bowling_alley",
    "cultural_center",
    "festival_venue",
    "gaming_venue",
    "miniature_golf_course",
    "movie_theater",
    "nightlife_venue",
    "performing_arts_venue",
    "pool_billiards",
    "recreational_equipment_rental",
    "rock_climbing_spot",
    "skating_rink",
    "stadium_arena",
  ],
  shopping: [
    "arts_crafts_and_hobby_store",
    "books_music_and_video_store",
    "department_store",
    "fashion_and_apparel_store",
    "flowers_and_gifts_store",
    "home_decor_store",
    "home_goods_store",
    "second_hand_store",
    "shopping_mall",
    "souvenir_store",
    "sporting_goods_store",
    "toys_and_games_store",
  ],
  markets: [
    "bazaar",
    "farmers_market",
    "flea_market",
    "flower_market",
    "market",
    "night_market",
    "public_market",
  ],
  accommodation: ["guest_house", "lodging"],
  excluded: [
    "adult_entertainment_venue",
    "airport_lounge",
    "betting_center",
    "bingo_hall",
    "cemetery",
    "choir",
    "cooking_classes",
    "dog_park",
    "health_market",
    "internet_cafe",
    "junkyard",
    "lottery_vendor",
    "orthopedic_shoe_store",
    "pawn_shop",
    "playground",
    "private_lodging",
    "uniform_store",
    "video_and_video_game_rental",
  ],
};

const CATEGORY_OF = new Map(
  Object.entries(TYPES).flatMap(([category, types]) =>
    types.map((type) => [type, category as keyof typeof TYPES] as const),
  ),
);

const CUISINE_OF = new Map<string, Cuisine>([
  ["bagel_shop", "bagels"],
  ["bakery", "bakery"],
  ["barbecue_restaurant", "bbq"],
  ["beer_bar", "beer"],
  ["beer_garden", "beer"],
  ["breakfast_and_brunch_restaurant", "brunch"],
  ["brewery", "beer"],
  ["burger_restaurant", "burger"],
  ["chicken_restaurant", "chicken"],
  ["cocktail_bar", "cocktails"],
  ["coffee_shop", "coffee"],
  ["dessert_shop", "dessert"],
  ["dim_sum_restaurant", "dumplings"],
  ["donut_shop", "donuts"],
  ["dumpling_restaurant", "dumplings"],
  ["gelato_shop", "ice cream"],
  ["ice_cream_shop", "ice cream"],
  ["pizza_restaurant", "pizza"],
  ["ramen_restaurant", "noodles"],
  ["salad_bar", "salad"],
  ["sandwich_shop", "sandwiches"],
  ["seafood_restaurant", "seafood"],
  ["steakhouse", "steak"],
  ["sushi_restaurant", "sushi"],
  ["taco_restaurant", "tacos"],
  ["tea_room", "tea"],
  ["wine_bar", "wine"],
  ["winery", "wine"],
]);

const FOURSQUARE_TYPES: Record<string, string> = {
  "Arts and Entertainment > Amusement Park":
    "amusement_attraction/amusement_park",
  "Arts and Entertainment > Aquarium": "animal_attraction/aquarium",
  "Arts and Entertainment > Art Gallery": "art_gallery",
  "Arts and Entertainment > Movie Theater": "movie_theater",
  "Arts and Entertainment > Museum": "museum",
  "Arts and Entertainment > Museum > Art Museum": "museum/art_museum",
  "Arts and Entertainment > Museum > Erotic Museum":
    "adult_entertainment_venue",
  "Arts and Entertainment > Museum > History Museum": "museum/history_museum",
  "Arts and Entertainment > Museum > Science Museum": "museum/science_museum",
  "Arts and Entertainment > Night Club": "nightlife_venue/dance_club",
  "Arts and Entertainment > Performing Arts Venue": "performing_arts_venue",
  "Arts and Entertainment > Strip Club": "adult_entertainment_venue",
  "Arts and Entertainment > Water Park": "water_park",
  "Arts and Entertainment > Zoo": "animal_attraction/zoo",
  "Dining and Drinking > Bagel Shop": "casual_eatery/bagel_shop",
  "Dining and Drinking > Bakery": "bakery",
  "Dining and Drinking > Bar": "alcoholic_beverage_venue/bar",
  "Dining and Drinking > Bar > Cocktail Bar":
    "alcoholic_beverage_venue/bar/cocktail_bar",
  "Dining and Drinking > Bar > Wine Bar":
    "alcoholic_beverage_venue/bar/wine_bar",
  "Dining and Drinking > Brewery": "alcoholic_beverage_venue/brewery",
  "Dining and Drinking > Cafe, Coffee, and Tea House": "cafe",
  "Dining and Drinking > Cafe, Coffee, and Tea House > Coffee Shop":
    "non_alcoholic_beverage_venue/coffee_shop",
  "Dining and Drinking > Dessert Shop": "dessert_shop",
  "Dining and Drinking > Dessert Shop > Gelato Shop":
    "dessert_shop/gelato_shop",
  "Dining and Drinking > Dessert Shop > Ice Cream Parlor":
    "dessert_shop/ice_cream_shop",
  "Dining and Drinking > Distillery": "alcoholic_beverage_venue/distillery",
  "Dining and Drinking > Donut Shop": "dessert_shop/donut_shop",
  "Dining and Drinking > Night Market": "market/night_market",
  "Dining and Drinking > Restaurant": "restaurant",
  "Dining and Drinking > Restaurant > Pizzeria": "restaurant/pizza_restaurant",
  "Dining and Drinking > Winery": "alcoholic_beverage_venue/winery",
  "Landmarks and Outdoors > Beach": "beach",
  "Landmarks and Outdoors > Botanical Garden": "garden/botanical_garden",
  "Landmarks and Outdoors > Castle": "historic_site/castle",
  "Landmarks and Outdoors > Garden": "garden",
  "Landmarks and Outdoors > Historic and Protected Site": "historic_site",
  "Landmarks and Outdoors > Memorial Site": "memorial_site",
  "Landmarks and Outdoors > Monument": "memorial_site/monument",
  "Landmarks and Outdoors > Palace": "historic_site/palace",
  "Landmarks and Outdoors > Park": "park",
  "Landmarks and Outdoors > Ruin": "historic_site/ruin",
  "Landmarks and Outdoors > Scenic Lookout": "viewpoint",
  "Retail > Flea Market": "flea_market",
  "Retail > Food and Beverage Retail > Farmers Market": "market/farmers_market",
  "Retail > Market": "market",
  "Retail > Shopping Mall": "shopping_mall",
  "Travel and Transportation > Lodging > Bed and Breakfast":
    "lodging/bed_and_breakfast",
  "Travel and Transportation > Lodging > Hostel": "lodging/hostel",
  "Travel and Transportation > Lodging > Hotel": "lodging/hotel",
  "Travel and Transportation > Lodging > Hotel > Hotel Gym": "gym",
  "Travel and Transportation > Lodging > Hotel > Hotel Pool": "swimming_pool",
  "Travel and Transportation > Lodging > Vacation Rental": "private_lodging",
};

export function foursquarePath(label: string): string[] | null {
  const levels = label.split(" > ");
  for (let depth = levels.length; depth > 0; depth--) {
    const prefix = levels.slice(0, depth).join(" > ");
    if (Object.hasOwn(FOURSQUARE_TYPES, prefix))
      return FOURSQUARE_TYPES[prefix]?.split("/") ?? null;
  }
  return null;
}

export type Classification = {
  type: string;
  category: PlaceCategory;
  kind: Kind;
  cuisine?: Cuisine;
};

const deepest = <T>(path: readonly string[], table: Map<string, T>) =>
  path.toReversed().flatMap((type) => table.get(type) ?? [])[0];

export const isExcluded = (path: readonly string[]): boolean =>
  deepest(path, CATEGORY_OF) === "excluded";

export function classify(path: readonly string[]): Classification | null {
  const type = path.at(-1);
  const category = deepest(path, CATEGORY_OF);
  if (type === undefined || category === undefined || category === "excluded")
    return null;
  const cuisine = deepest(path, CUISINE_OF);
  return {
    type,
    category,
    kind: CATEGORY_KINDS[category],
    ...(cuisine ? { cuisine } : {}),
  };
}

export const RECOMMENDATION_WORDS = {
  vibes: ["buzzy", "cozy", "intimate", "minimal", "romantic"],
  occasions: [
    "brunch",
    "celebration",
    "date_night",
    "first_date",
    "first_visit",
    "picnic",
    "rainy_day",
    "sunset",
  ],
  groups: ["couple", "family", "friends", "large_group", "solo"],
  dayparts: ["afternoon", "evening", "late_night", "lunch", "morning"],
} as const satisfies Record<string, readonly string[]>;
