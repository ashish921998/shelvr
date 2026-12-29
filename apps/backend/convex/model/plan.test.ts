import { expect, it, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import {
  isAddressPart,
  placeKey,
  suggestSavedPlaces,
  type PlanSource,
} from "./plan";

function source(fields: Partial<PlanSource>): PlanSource {
  return { itemId: "item1" as Id<"items">, savedAt: 0, places: [], ...fields };
}

it("drops names that are only generic words or too short to tell apart", () => {
  const places = [
    "The Wine Bar, London",
    "Cafe",
    "12 Cafe",
    "Go",
    "A",
    "\u{1F355}",
    "Si Si, Brooklyn, NY",
    "Au 79",
    "Tigre cocktail bar",
    "L'Artusi",
    "すし匠",
    "을지로 골뱅이",
  ];
  expect(
    suggestSavedPlaces([source({ places })], new Set())
      .map((place) => place.name)
      .sort(),
  ).toEqual(
    [
      "Si Si",
      "Au 79",
      "Tigre cocktail bar",
      "L'Artusi",
      "すし匠",
      "을지로 골뱅이",
    ].sort(),
  );
});

it("lists a place once per save, and once for each save that names it", () => {
  const places = ["Café Lola, Lisbon", "CAFE LOLA", "Cafe Lola, Porto"];
  const suggested = suggestSavedPlaces(
    [
      source({ itemId: "a" as Id<"items">, places }),
      source({ itemId: "b" as Id<"items">, places }),
    ],
    new Set(),
  );
  expect(suggested.map((place) => [place.itemId, place.name]).sort()).toEqual([
    ["a", "Café Lola"],
    ["b", "Café Lola"],
  ]);
});

it("tidies the area and leaves it out when it has no words", () => {
  const areas = suggestSavedPlaces(
    [
      source({
        places: ["Ramiro,Anjos , \u{1F1F5}\u{1F1F9},Lisbon", "Prado, -"],
      }),
    ],
    new Set(),
  );
  expect(areas.find((place) => place.name === "Ramiro")?.area).toBe(
    "Anjos, Lisbon",
  );
  expect(areas.find((place) => place.name === "Prado")).not.toHaveProperty(
    "area",
  );
});

it("shortens a long name, area and reason instead of dropping the place", () => {
  const [place] = suggestSavedPlaces(
    [
      source({
        description: "x".repeat(300),
        places: [`${"Longname ".repeat(12)}, ${"Longarea ".repeat(12)}`],
      }),
    ],
    new Set(),
  );
  expect(place.name).toMatch(/^Longname .{70}…$/);
  expect(place.area).toMatch(/^Longarea .{50}…$/);
  expect(place.why).toBe(`${"x".repeat(139)}…`);
});

it("gives the description, then the title, then the name as the reason", () => {
  const why = (fields: Partial<PlanSource>) =>
    suggestSavedPlaces(
      [source({ places: ["Ramiro"], ...fields })],
      new Set(),
    )[0].why;
  expect(why({ description: "Best clams", title: "Lisbon" })).toBe(
    "Best clams",
  );
  expect(why({ description: "  ", title: "Lisbon" })).toBe("Lisbon");
  expect(why({})).toBe("Ramiro");
});

it("shuffles the stored places without inventing or dropping candidates", () => {
  const sources = [source({ places: ["Place A", "Place B", "Place C"] })];
  const random = vi.spyOn(Math, "random");
  try {
    random.mockReturnValue(0);
    const first = suggestSavedPlaces(sources, new Set()).map((p) => p.name);
    random.mockReturnValue(0.99);
    const second = suggestSavedPlaces(sources, new Set()).map((p) => p.name);
    expect(first).not.toEqual(second);
    expect([...first].sort()).toEqual([...second].sort());
    expect(first).toHaveLength(3);
  } finally {
    random.mockRestore();
  }
});

it("excludes street-address labels without discarding numbered business names", () => {
  const sources = [
    source({
      places: [
        "80 Spring Street, New York, NY",
        "205 East Houston Street, New York",
        "12 rue de Richelieu, Paris",
        "Rue de Richelieu, Paris",
        "5 Guys, New York",
        "7th Street Burger, New York",
      ],
    }),
  ];
  expect(
    suggestSavedPlaces(sources, new Set())
      .map((p) => p.name)
      .sort(),
  ).toEqual(["5 Guys", "7th Street Burger"]);
});

it("tells a street from a neighbourhood that starts with St", () => {
  expect(isAddressPart("St John's Wood")).toBe(false);
  expect(isAddressPart("Times Square")).toBe(false);
  expect(isAddressPart("Rupert St")).toBe(true);
  expect(isAddressPart("9 Rupert St")).toBe(true);
});

it("merges supported aliases at the same saved map point and excludes the group when either name was visited", () => {
  const sources = [
    source({
      places: ["Belém Tower", "Torre de Belén"],
      pins: [
        { name: "Belém Tower", lat: 38.6916, lng: -9.216 },
        { name: "Torre de Belén", lat: 38.6916, lng: -9.216 },
      ],
    }),
  ];
  expect(suggestSavedPlaces(sources, new Set())).toHaveLength(1);
  expect(
    suggestSavedPlaces(sources, new Set([placeKey("Torre de Belén")])),
  ).toEqual([]);
});

it("does not guess alias identity without pins or merge nearby or co-located distinct businesses", () => {
  const names = ["Belém Tower", "Torre de Belén"];
  expect(
    suggestSavedPlaces([source({ places: names })], new Set()),
  ).toHaveLength(2);
  const sources = [
    source({
      places: [...names, "Belém Cafe", "Other Restaurant"],
      pins: [
        { name: names[0], lat: 38.6916, lng: -9.216 },
        { name: names[1], lat: 38.692, lng: -9.216 },
        { name: "Belém Cafe", lat: 38.6916, lng: -9.216 },
        { name: "Other Restaurant", lat: 38.6916, lng: -9.216 },
      ],
    }),
  ];
  expect(suggestSavedPlaces(sources, new Set())).toHaveLength(4);
});

it("keeps co-located venues distinct when only part of their name matches", () => {
  const names = [
    "National Art Museum",
    "National Air Museum",
    "National Design Museum",
  ];
  const sources = [
    source({
      places: names,
      pins: names.map((name) => ({ name, lat: 38.6916, lng: -9.216 })),
    }),
  ];
  expect(suggestSavedPlaces(sources, new Set())).toHaveLength(3);
});
