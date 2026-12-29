import { describe, expect, it } from "vitest";
import type { Doc, Id } from "../_generated/dataModel";
import recorded from "../testdata/settlement/rows.json";
import { completionPatch, type ItemPatch } from "./settlement";
import {
  consentOf,
  gridArgs,
  itemFields,
  SCENARIOS,
  snapshotRow,
  type GridIds,
  type Scenario,
} from "./settlement.grid";

const ids: GridIds = {
  poster: "poster" as Id<"_storage">,
  newPoster: "newPoster" as Id<"_storage">,
  image: "image" as Id<"_storage">,
};

const rows: Record<string, unknown> = recorded;

function seeded(s: Scenario): Doc<"items"> {
  return {
    _id: "item" as Id<"items">,
    _creationTime: 0,
    ...itemFields(s, ids, "owner" as Id<"users">),
  };
}

function patched(item: Doc<"items">, patch: ItemPatch): Doc<"items"> {
  const next: Record<string, unknown> = { ...item };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      delete next[key];
    } else {
      next[key] = value;
    }
  }
  return next as Doc<"items">;
}

function savedItem(fields: Partial<Doc<"items">> = {}): Doc<"items"> {
  return {
    _id: "item" as Id<"items">,
    _creationTime: 0,
    userId: "owner" as Id<"users">,
    type: "link",
    status: "failed",
    tags: [],
    searchText: "",
    ...fields,
  };
}

it("marks a save whose later step failed and clears the mark on a whole run", () => {
  const failed = completionPatch(
    savedItem(),
    { reading: { enrichment: "partial", stepFailed: true } },
    true,
  );
  expect(failed).toMatchObject({ enrichment: "partial", stepFailed: true });

  const whole = completionPatch(
    savedItem({ status: "ready", enrichment: "partial", stepFailed: true }),
    { reading: { content: "Body" } },
    true,
  );
  expect(whole).toHaveProperty("stepFailed", undefined);
  expect(whole.enrichment).toBeUndefined();
});

it("replaces only pins whose branch clue changed and retains them without AI permission", () => {
  const oldPins = [
    { name: "Carette, Paris", lat: 48.855, lng: 2.365 },
    { name: "Louvre", lat: 48.86, lng: 2.337 },
  ];
  const item = savedItem({
    places: ["Carette", "Louvre"],
    cities: ["Paris"],
    placePins: oldPins,
  });
  const run = {
    reading: {},
    classification: {
      description: "Paris cafes",
      tags: [],
      cities: ["Paris"],
      places: ["Carette", "Louvre"],
      placeLocations: [
        { name: "Carette, Paris", location: "Place du Trocadéro" },
      ],
    },
  };
  const patch = completionPatch(item, run, true);
  expect(patch.placeLocations).toEqual([
    { name: "Carette", location: "Place du Trocadéro" },
  ]);
  expect(patch.placePins).toEqual([oldPins[1]]);
  expect(completionPatch(item, run, false)).not.toHaveProperty("placePins");
  expect(completionPatch(item, run, false)).not.toHaveProperty(
    "placeLocations",
  );
  expect(
    completionPatch(
      { ...item, placeLocations: patch.placeLocations },
      run,
      true,
    ),
  ).not.toHaveProperty("placePins");
});

it("keeps a pin when a reread adds only the country it is in", () => {
  const pin = { name: "Micho", lat: 48.867, lng: 2.337 };
  const settle = (location: string) =>
    completionPatch(
      savedItem({ places: ["Micho"], placePins: [pin] }),
      {
        reading: {},
        classification: {
          description: "France",
          tags: [],
          places: ["Micho"],
          placeLocations: [{ name: "Micho", location }],
        },
      },
      true,
    );
  expect(settle("France")).not.toHaveProperty("placePins");
  expect(settle("Rue de Richelieu, France").placePins).toEqual([]);
});

it("keeps a pin when a reread adds only the city it is in", () => {
  const settle = (location: string) =>
    completionPatch(
      savedItem({
        cities: ["Paris", "London"],
        places: ["Micho"],
        placePins: [{ name: "Micho", lat: 48.867, lng: 2.337, city: "Paris" }],
      }),
      {
        reading: {},
        classification: {
          description: "France",
          tags: [],
          places: ["Micho"],
          placeLocations: [{ name: "Micho", location }],
        },
      },
      true,
    );
  expect(settle("Paris, France")).not.toHaveProperty("placePins");
  expect(settle("London").placePins).toEqual([]);
  expect(settle("Belleville, Paris").placePins).toEqual([]);
});

it("clears a pin whose name differs from the clue only by accents or punctuation", () => {
  const item = savedItem({
    places: ["Cafe Joe's"],
    cities: ["Paris"],
    placePins: [{ name: "Cafe Joe's", lat: 48.855, lng: 2.365 }],
  });
  const patch = completionPatch(
    item,
    {
      reading: {},
      classification: {
        description: "Paris cafes",
        tags: [],
        cities: ["Paris"],
        places: ["Café Joe’s"],
        placeLocations: [{ name: "Café Joe’s", location: "Rue Oberkampf" }],
      },
    },
    true,
  );
  expect(patch.placePins).toEqual([]);
});

it("stores single-city classification places without city suffixes", () => {
  const patch = completionPatch(
    savedItem(),
    {
      reading: {},
      classification: {
        description: "Austin restaurants",
        tags: [],
        cities: ["Austin"],
        places: ["Guest House, Austin", "Guest House", "Eberly, Austin"],
      },
    },
    true,
  );
  expect(patch.places).toEqual(["Guest House", "Eberly"]);
});

it("preserves multi-city classification qualifiers", () => {
  const places = ["Cafe, Austin", "Cafe, Dallas"];
  const patch = completionPatch(
    savedItem(),
    {
      reading: {},
      classification: {
        description: "Two cities",
        tags: [],
        cities: ["Austin", "Dallas"],
        places,
      },
    },
    true,
  );
  expect(patch.places).toEqual(places);
});

describe("a decline that lands at commit", () => {
  const item = savedItem({
    title: "Saved title",
    description: "Saved description",
    tags: ["saved"],
  });
  const reading = { title: "Page title", description: "Page description" };
  const classification = {
    title: "Model title",
    description: "Model description",
    tags: ["model"],
    intents: [],
    cities: ["Paris"],
  };

  it.each(
    SCENARIOS.filter((s) => s.mode === "late").map((s) => [s.id, s] as const),
  )("settles %s like a decline that came earlier", (_id, s) => {
    const saved = seeded(s);
    expect(completionPatch(saved, gridArgs(s, saved, ids), false)).toEqual(
      completionPatch(
        saved,
        gridArgs({ ...s, mode: "early" }, saved, ids),
        false,
      ),
    );
  });

  it("shows what Shelvr read and none of the model's words", () => {
    const patch = completionPatch(item, { reading, classification }, false);
    expect(patch).toMatchObject({
      title: "Page title",
      description: "Page description",
      tags: ["saved"],
    });
    expect(patch.cities).toBeUndefined();
  });
});

describe("the places a run brings", () => {
  const classification = {
    description: "Where to eat",
    tags: ["lisbon"],
    intents: [],
    places: ["Santelmo", "Intenso"],
  };

  it("stores the model's places with AI allowed", () => {
    const patch = completionPatch(
      savedItem(),
      { reading: {}, classification },
      true,
    );
    expect(patch.places).toEqual(["Santelmo", "Intenso"]);
  });

  it("keeps the save's places when AI is declined", () => {
    const patch = completionPatch(
      savedItem({ places: ["Antiga"] }),
      { reading: {}, classification },
      false,
    );
    expect(patch.places).toEqual(["Antiga"]);
  });
});

describe("the cuisines a run brings", () => {
  const classification = {
    description: "Where to eat",
    tags: ["lisbon"],
    intents: [],
    places: ["Santelmo", "Intenso"],
    placeCuisines: [
      { name: "santelmo", cuisine: "steak" as const },
      { name: "Santelmo", cuisine: "pizza" as const },
      { name: "Invented", cuisine: "sushi" as const },
    ],
  };
  const old = [{ name: "Antiga", cuisine: "coffee" as const }];

  it("stores the first cuisine per named place with AI allowed", () => {
    const patch = completionPatch(
      savedItem({ places: ["Antiga"], placeCuisines: old }),
      { reading: {}, classification },
      true,
    );
    expect(patch.placeCuisines).toEqual([
      { name: "Santelmo", cuisine: "steak" },
    ]);
  });

  it("keeps the save's cuisines when AI is declined", () => {
    const patch = completionPatch(
      savedItem({ places: ["Antiga"], placeCuisines: old }),
      { reading: {}, classification },
      false,
    );
    expect(patch.placeCuisines).toEqual(old);
  });

  it("clears them when a re-read brings places without cuisines", () => {
    const { placeCuisines: _omitted, ...plain } = classification;
    const patch = completionPatch(
      savedItem({ places: ["Antiga"], placeCuisines: old }),
      { reading: {}, classification: plain },
      true,
    );
    expect("placeCuisines" in patch).toBe(true);
    expect(patch.placeCuisines).toBeUndefined();
  });

  it("keeps the save's own once the person has edited the places", () => {
    const patch = completionPatch(
      savedItem({
        places: ["Antiga"],
        placeCuisines: old,
        placesEdited: true,
      }),
      { reading: {}, classification },
      true,
    );
    expect(patch.places).toEqual(["Antiga"]);
    expect(patch.placeCuisines).toEqual(old);
  });

  it("writes none when the run brings no places", () => {
    const { places: _places, ...placeless } = classification;
    const patch = completionPatch(
      savedItem({ places: ["Antiga"], placeCuisines: old }),
      { reading: {}, classification: placeless },
      true,
    );
    expect("placeCuisines" in patch).toBe(false);
  });
});

describe("completionPatch", () => {
  it("replays exactly the scenarios the database pass recorded", () => {
    expect(Object.keys(rows).sort()).toEqual(SCENARIOS.map((s) => s.id).sort());
  });

  it.each(SCENARIOS.map((s) => [s.id, s] as const))("settles %s", (_id, s) => {
    const item = seeded(s);
    const args = { itemId: item._id, ...gridArgs(s, item, ids) };
    const patch = completionPatch(item, args, consentOf(s.mode) === "granted");
    expect(snapshotRow(patched(item, patch), ids)).toEqual(rows[s.id]);
  });
});
