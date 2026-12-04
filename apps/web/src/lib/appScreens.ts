export const APP_SCREEN_SIZE = { width: 900, height: 1957 } as const;

export const APP_SCREENS = {
  cities: {
    src: "/images/app/deck-cities.webp",
    alt: "Shelvr’s home screen: San Francisco, Austin and New York, each holding the places saved from reels and TikToks",
    statusBar: "#fbf6ed",
  },
  map: {
    src: "/images/app/deck-map.webp",
    alt: "Shelvr’s map of San Francisco with every saved place pinned",
    statusBar: "#eef2ee",
  },
  date: {
    src: "/images/app/deck-date.webp",
    alt: "A date night in San Francisco built from saved places: dinner at Ula Restaurant, then drinks at Pacific Cocktail Haven",
    statusBar: "#f7f3ec",
  },
  trip: {
    src: "/images/app/deck-trip.webp",
    alt: "A three-day San Francisco trip built from saved places, one area a day",
    statusBar: "#e4eded",
  },
} as const;

export type AppScreenName = keyof typeof APP_SCREENS;

export const DECK_SCREENS: readonly {
  screen: AppScreenName;
  caption: string;
}[] = [
  { screen: "cities", caption: "Your cities, from the reels you saved" },
  { screen: "map", caption: "Every spot pinned on your map" },
  { screen: "date", caption: "A date night from your saves" },
  { screen: "trip", caption: "A trip, one area a day" },
];
