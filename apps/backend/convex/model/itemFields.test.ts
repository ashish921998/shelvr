import { describe, expect, it } from "vitest";
import {
  countriesOfAll,
  MAX_ITEM_CITIES,
  MAX_ITEM_PLACES,
  normalizeCities,
  normalizePlaces,
  normalizePlaceCuisines,
  normalizePlaceLocations,
} from "./itemFields";

describe("normalizePlaceCuisines", () => {
  it("keeps the first known cuisine of each named place, under its normalized name", () => {
    expect(
      normalizePlaceCuisines(
        [
          { name: " lucy's, Houston ", cuisine: "burger" },
          { name: "Lucy's", cuisine: "pizza" },
          { name: "Invented", cuisine: "sushi" },
          { name: "Marlowe's", cuisine: "emoji" as "wine" },
        ],
        ["Lucy's", "Marlowe's"],
        ["Houston"],
      ),
    ).toEqual([{ name: "Lucy's", cuisine: "burger" }]);
    expect(normalizePlaceCuisines(undefined, ["Lucy's"])).toEqual([]);
  });
});

describe("normalizePlaceLocations", () => {
  it("keeps only bounded clues for named places, matching normalized names", () => {
    expect(
      normalizePlaceLocations(
        [
          { name: " carette, Paris ", location: " Place  du Trocadéro " },
          { name: "Carette", location: "Place des Vosges" },
          { name: "Invented", location: "Somewhere" },
          { name: "Louvre", location: " " },
          { name: "Cafe", location: "x".repeat(121) },
        ],
        ["Carette", "Louvre", "Cafe"],
        ["Paris"],
      ),
    ).toEqual([{ name: "Carette", location: "Place du Trocadéro" }]);
    expect(normalizePlaceLocations(undefined, ["Carette"])).toEqual([]);
    expect(
      normalizePlaceLocations(
        [{ name: "Carette", location: "Paris" }],
        undefined,
      ),
    ).toEqual([]);
  });
  it("keeps multi-city branch clues attached to their qualified names", () => {
    expect(
      normalizePlaceLocations(
        [
          { name: "Cafe, Paris", location: "Rue Royale" },
          { name: "Cafe, Lyon", location: "Rue Victor Hugo" },
        ],
        ["Cafe, Paris", "Cafe, Lyon"],
        ["Paris", "Lyon"],
      ),
    ).toEqual([
      { name: "Cafe, Paris", location: "Rue Royale" },
      { name: "Cafe, Lyon", location: "Rue Victor Hugo" },
    ]);
  });
  it("keeps the first clue listed for a respelled place, with its spelling", () => {
    expect(
      normalizePlaceLocations(
        [
          { name: "Café Joe’s", location: "Rue Neuve" },
          { name: "Cafe Joe's", location: "Rue Vieille" },
        ],
        ["Café Joe’s", "Cafe Joe's"],
        ["Paris"],
      ),
    ).toEqual([{ name: "Café Joe’s", location: "Rue Neuve" }]);
  });
});

describe("countriesOfAll", () => {
  it("joins known countries, and gives none when one list of places has none", () => {
    const caption = { places: ["Uluru"], placeCountries: ["au"] };
    const speech = { places: ["Petra"], placeCountries: ["JO", "AU"] };
    expect(countriesOfAll([caption, speech, { places: [] }])).toEqual([
      "AU",
      "JO",
    ]);
    expect(countriesOfAll([caption, { places: ["Petra"] }])).toEqual([]);
    expect(
      countriesOfAll([{ places: ["Big Ben"], placeCountries: ["UK", "FR"] }]),
    ).toEqual([]);
  });

  it("gives none for more than 20 countries, where one is easily left out", () => {
    const codes =
      "AU BR CA CH CL CN CZ DE EG ES FR GB GR IN IS IT JO JP KE KH".split(" ");
    const first = { places: ["Big Ben"], placeCountries: codes.slice(0, 11) };
    const second = { places: ["Petra"], placeCountries: codes.slice(11) };
    const falls = { places: ["Victoria Falls"], placeCountries: ["ZW", "zw"] };
    expect(countriesOfAll([first, second])).toEqual(codes);
    expect(countriesOfAll([first, second, falls])).toEqual([]);
  });
});

describe("normalizeCities", () => {
  it("trims, single-spaces and drops trailing punctuation", () => {
    expect(normalizeCities(["  New   York. ", "Goa,"])).toEqual([
      "New York",
      "Goa",
    ]);
  });

  it("trims the space left behind by trailing punctuation", () => {
    expect(normalizeCities(["Goa .", "Paris !"])).toEqual(["Goa", "Paris"]);
  });

  it("keeps one entry per city, ignoring case, in first-seen order", () => {
    expect(normalizeCities(["Mumbai", "mumbai", "Goa", "MUMBAI"])).toEqual([
      "Mumbai",
      "Goa",
    ]);
  });

  it("drops empty entries, placeholders and runaway text", () => {
    expect(
      normalizeCities(["", "  ", "Unknown", "n/a", "x".repeat(61), "Paris"]),
    ).toEqual(["Paris"]);
  });

  it("caps the list", () => {
    expect(
      normalizeCities(
        Array.from({ length: MAX_ITEM_CITIES + 2 }, (_, i) => `City ${i}`),
      ),
    ).toHaveLength(MAX_ITEM_CITIES);
  });

  it("treats a missing answer as no cities", () => {
    expect(normalizeCities(undefined)).toEqual([]);
  });
});

describe("normalizePlaces", () => {
  it("removes only the sole source city's trailing qualifier before deduplication", () => {
    expect(
      normalizePlaces(
        [
          " Guest House, AUSTIN. ",
          "Guest House",
          "Cafe, Downtown, Austin",
          "Austin Java",
          "Cafe, Dallas",
        ],
        [" Austin ", "austin"],
      ),
    ).toEqual(["Guest House", "Cafe, Downtown", "Austin Java", "Cafe, Dallas"]);
  });

  it("removes a sole source city that itself contains a comma", () => {
    expect(
      normalizePlaces(
        ["Founding Farmers, Washington, D.C.", "Founding Farmers", "D.C"],
        ["Washington, D.C."],
      ),
    ).toEqual(["Founding Farmers", "D.C"]);
  });

  it("keeps city qualifiers when the source has multiple cities or no city", () => {
    const places = ["Cafe, Austin", "Cafe, Dallas"];
    expect(normalizePlaces(places, ["Austin", "Dallas"])).toEqual(places);
    expect(normalizePlaces(places)).toEqual(places);
  });

  it("keeps each place once, ignoring case, tidied, in first-seen order", () => {
    expect(
      normalizePlaces([" Café  de Flore. ", "Santelmo", "café de flore", ""]),
    ).toEqual(["Café de Flore", "Santelmo"]);
  });

  it("drops runaway text and caps the list", () => {
    expect(normalizePlaces(["x".repeat(81), "Intenso"])).toEqual(["Intenso"]);
    const many = Array.from({ length: 40 }, (_, i) => `Place ${i}`);
    expect(normalizePlaces(many)).toHaveLength(MAX_ITEM_PLACES);
  });

  it("trims the space left behind by trailing punctuation", () => {
    expect(normalizePlaces(["Café de Flore .", "café de flore"])).toEqual([
      "Café de Flore",
    ]);
  });

  it("reads a missing list as none", () => {
    expect(normalizePlaces(undefined)).toEqual([]);
  });
});
