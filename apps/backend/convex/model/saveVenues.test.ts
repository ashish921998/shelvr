import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Id } from "../_generated/dataModel";
import type { Removal } from "./placeRemovals";
import {
  auditSources,
  type CatalogRow,
  conflictingAppleIds,
  type Occurrence,
  resolveOccurrence,
  saveCities,
  saveOccurrences,
  unpairedNamesWithPin,
  type VenueSave,
} from "./saveVenues";

const SAVED_AT = 1_000;

function save(fields: Partial<VenueSave>): VenueSave {
  return { _creationTime: SAVED_AT, ...fields };
}

function pin(
  name: string,
  lat: number,
  lng: number,
  extra: { city?: string; appleId?: string; category?: string } = {},
) {
  return { name, lat, lng, ...extra };
}

function catalogRow(id: string, fields: Partial<CatalogRow> = {}): CatalogRow {
  return {
    _id: id as Id<"places">,
    status: "live",
    city: "Lisbon",
    lat: 38.71,
    lng: -9.14,
    ...fields,
  };
}

function resolveAll(
  item: VenueSave,
  catalog: Record<string, CatalogRow[]> = {},
  removals: Removal[] = [],
) {
  const occurrences = saveOccurrences(item, removals);
  const conflicts = conflictingAppleIds(occurrences);
  return occurrences.map((occurrence) =>
    resolveOccurrence(occurrence, {
      cities: saveCities(item),
      conflicts,
      catalog: occurrence.appleId ? (catalog[occurrence.appleId] ?? []) : [],
    }),
  );
}

function expectNothingLost(item: VenueSave, occurrences: Occurrence[]) {
  expect(auditSources(item, occurrences)).toEqual({
    unclaimed: 0,
    claimedTwice: 0,
  });
}

const TABERNA = pin("Taberna Moderna", 38.7101, -9.1401, {
  city: "Lisbon",
  appleId: "apple-taberna",
});
const PASTEIS = pin("Pastéis de Belém", 38.6975, -9.2033, {
  city: "Lisbon",
  appleId: "apple-pasteis",
});

describe("saveOccurrences", () => {
  it("gives a save without places no occurrences", () => {
    expect(saveOccurrences(save({ cities: ["Lisbon"] }))).toEqual([]);
    expect(saveOccurrences(save({ places: [], placePins: [] }))).toEqual([]);
  });

  it("keeps several venues from one reel in their source order", () => {
    const item = save({
      cities: ["Lisbon"],
      places: ["Taberna Moderna", "Pastéis de Belém", "Miradouro Secreto"],
      placePins: [PASTEIS, TABERNA],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => [row.order, row.name])).toEqual([
      [0, "Taberna Moderna"],
      [1, "Pastéis de Belém"],
      [2, "Miradouro Secreto"],
    ]);
    expect(occurrences.map((row) => row.appleId)).toEqual([
      "apple-taberna",
      "apple-pasteis",
      undefined,
    ]);
    expectNothingLost(item, occurrences);
  });

  it("counts a name and its pin once", () => {
    const item = save({
      cities: ["Lisbon"],
      places: ["Taberna Moderna"],
      placePins: [TABERNA],
      intents: [{ kind: "open_maps", label: "Map", value: "Taberna Moderna" }],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0].sources).toEqual([
      { kind: "name", index: 0 },
      { kind: "pin", index: 0 },
      { kind: "intent", index: 0 },
    ]);
    expectNothingLost(item, occurrences);
  });

  it("keeps a pin whose name the names list lacks, and an intent-only label", () => {
    const item = save({
      cities: ["Lisbon"],
      places: ["Taberna Moderna"],
      placePins: [TABERNA, PASTEIS],
      intents: [
        { kind: "open_maps", label: "Map", value: "Cervejaria Ramiro" },
        { kind: "web_search", label: "Search", value: "ignored" },
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => row.name)).toEqual([
      "Taberna Moderna",
      "Pastéis de Belém",
      "Cervejaria Ramiro",
    ]);
    expect(occurrences[2].sources).toEqual([{ kind: "intent", index: 0 }]);
    expectNothingLost(item, occurrences);
  });

  it("keeps two branches of one name in one city apart", () => {
    const item = save({
      cities: ["Lisbon"],
      placesEdited: true,
      places: ["Manteigaria"],
      placePins: [
        pin("Manteigaria", 38.7105, -9.1435, { appleId: "apple-chiado" }),
        pin("Manteigaria", 38.7071, -9.1365, { appleId: "apple-baixa" }),
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => [row.key, row.appleId])).toEqual([
      ["manteigaria", "apple-chiado"],
      ["manteigaria#2", "apple-baixa"],
    ]);
    expect(conflictingAppleIds(occurrences).size).toBe(0);
    expectNothingLost(item, occurrences);
  });

  it("groups names the same way in either order", () => {
    const groups = (item: VenueSave) =>
      saveOccurrences(item)
        .map((row) =>
          row.sources
            .map(({ kind, index }) =>
              kind === "name" ? (item.places ?? [])[index] : `pin ${index}`,
            )
            .sort()
            .join(" + "),
        )
        .sort();
    const londons = save({
      cities: ["London", "East London"],
      places: ["Tigre East London", "Tigre East, London", "Tigre, East London"],
      placePins: [pin("Tigre East London", 51.5, -0.05)],
    });
    const portos = save({
      cities: ["Porto", "Lisbon"],
      places: ["Tigre Porto", "Tigre, Porto"],
      placePins: [
        pin("Tigre Porto", 41, -8, { city: "Porto", appleId: "apple-porto" }),
        pin("Tigre Porto", 38, -9, { city: "Lisbon", appleId: "apple-lisbon" }),
      ],
    });
    for (const item of [londons, portos]) {
      const reversed = { ...item, places: [...(item.places ?? [])].reverse() };
      expect(groups(reversed)).toEqual(groups(item));
    }
    expect(saveOccurrences(portos).map((row) => row.name)).toEqual([
      "Tigre Porto",
      "Tigre Porto",
    ]);
  });

  it("classifies names that share a key the same in either order", () => {
    const item = save({
      cities: ["Lisbon"],
      places: ["Tigre12", "Tigre 12"],
      placePins: [pin("Tigre12", 38.71, -9.14, { appleId: "apple-tigre" })],
    });
    const reversed = { ...item, places: ["Tigre 12", "Tigre12"] };
    const catalog = { "apple-tigre": [catalogRow("a")] };
    expect(resolveAll(reversed)).toEqual(resolveAll(item));
    expect(resolveAll(reversed, catalog)).toEqual(resolveAll(item, catalog));
    expect(saveOccurrences(reversed).map((row) => row.name)).toEqual(
      saveOccurrences(item).map((row) => row.name),
    );
  });

  it("treats two spellings of a save's one city as one city", () => {
    const item = save({
      cities: ["Sao Paulo", "São Paulo"],
      places: ["Tigre"],
      placePins: [pin("Tigre", -23.55, -46.63, { appleId: "apple-tigre" })],
    });
    expect(saveCities(item)).toEqual(["Sao Paulo"]);
    expect(saveOccurrences(item).map((row) => row.city)).toEqual(["Sao Paulo"]);
  });

  it("excludes an address whichever spelling of it names the occurrence", () => {
    const item = save({
      cities: ["Lisbon"],
      places: ["12 Main Street", "(12 Main Street)"],
      placePins: [
        pin("12 Main Street", 38.71, -9.14, { appleId: "apple-street" }),
      ],
    });
    const reversed = { ...item, places: [...(item.places ?? [])].reverse() };
    const catalog = { "apple-street": [catalogRow("a")] };
    for (const each of [item, reversed])
      expect(resolveAll(each, catalog)).toEqual([
        { status: "excluded", reason: "address" },
      ]);
  });

  it("reads a city suffix that holds a comma in any spelling", () => {
    const item = save({
      cities: ["Washington, D.C."],
      places: ["Tigre, Washington, DC"],
      placePins: [pin("Tigre", 38.9, -77.03, { city: "Washington, D.C." })],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => row.sources)).toEqual([
      [
        { kind: "name", index: 0 },
        { kind: "pin", index: 0 },
      ],
    ]);
    expectNothingLost(item, occurrences);
  });

  it("excludes a pin named after a city that holds a comma", () => {
    const item = save({
      cities: ["Washington, DC"],
      placePins: [
        pin("Washington, DC", 38.9, -77.03, { appleId: "apple-city" }),
      ],
    });
    expect(
      resolveAll(item, {
        "apple-city": [
          catalogRow("a", { city: "Washington, DC", lat: 38.9, lng: -77.03 }),
        ],
      }),
    ).toEqual([{ status: "excluded", reason: "locality" }]);
  });

  it("excludes an address that only the pin's name spells", () => {
    const item = save({
      cities: ["Lisbon"],
      places: ["(12 Main Street)"],
      placePins: [
        pin("12 Main Street", 38.71, -9.14, { appleId: "apple-street" }),
      ],
    });
    expect(resolveAll(item, { "apple-street": [catalogRow("a")] })).toEqual([
      { status: "excluded", reason: "address" },
    ]);
  });

  it("excludes a same-key pin spelled like an address", () => {
    const item = save({
      cities: ["New York"],
      places: ["Studio54"],
      placePins: [pin("Studio 54", 40.76, -73.98, { appleId: "apple-studio" })],
    });
    expect(
      resolveAll(item, {
        "apple-studio": [
          catalogRow("a", { city: "New York", lat: 40.76, lng: -73.98 }),
        ],
      }),
    ).toEqual([{ status: "excluded", reason: "address" }]);
  });

  it("reads a whole comma city suffix in a label when a save lists two spellings", () => {
    const item = save({
      cities: ["Washington DC", "Washington, D.C"],
      placePins: [
        pin("Tigre, Washington, D.C", 40.71, -74.0, {
          city: "New York",
          appleId: "apple-tigre",
        }),
      ],
    });
    expect(
      resolveAll(item, {
        "apple-tigre": [
          catalogRow("a", { city: "New York", lat: 40.71, lng: -74.0 }),
        ],
      }),
    ).toEqual([{ status: "ambiguous", reason: "city_conflict" }]);
  });

  it("pairs an area-qualified name whose city suffix holds a comma", () => {
    const item = save({
      cities: ["Washington DC", "New York"],
      places: ["Tigre, Georgetown, Washington, DC"],
      placePins: [
        pin("Tigre, Georgetown", 38.9, -77.06, { city: "Washington DC" }),
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => row.sources)).toEqual([
      [
        { kind: "name", index: 0 },
        { kind: "pin", index: 0 },
      ],
    ]);
    expectNothingLost(item, occurrences);
  });

  it("keeps the pin's own name beside the save's wording", () => {
    const item = save({
      cities: ["Lisbon"],
      places: ["Orchid, Alfama", "Tasca"],
      placePins: [pin("Orchid", 38.71, -9.13, { appleId: "apple-orchid" })],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map(({ name, pinName }) => ({ name, pinName }))).toEqual(
      [
        { name: "Orchid, Alfama", pinName: "Orchid" },
        { name: "Tasca", pinName: undefined },
      ],
    );
    expectNothingLost(item, occurrences);
  });

  it("keeps a repeated name as one occurrence with both source positions", () => {
    const item = save({
      cities: ["Lisbon"],
      places: ["Taberna Moderna", "taberna moderna"],
      placePins: [TABERNA],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0].sources).toEqual([
      { kind: "name", index: 0 },
      { kind: "name", index: 1 },
      { kind: "pin", index: 0 },
    ]);
    expectNothingLost(item, occurrences);
  });

  it("tells same-named restaurants in two cities apart in a multi-city save", () => {
    const item = save({
      cities: ["Lisbon", "Porto"],
      places: ["Cantinho do Avillez, Lisbon", "Cantinho do Avillez, Porto"],
      placePins: [
        pin("Cantinho do Avillez, Lisbon", 38.71, -9.142, {
          city: "Lisbon",
          appleId: "apple-cantinho-lisbon",
        }),
        pin("Cantinho do Avillez, Porto", 41.146, -8.611, {
          city: "Porto",
          appleId: "apple-cantinho-porto",
        }),
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => [row.city, row.appleId])).toEqual([
      ["Lisbon", "apple-cantinho-lisbon"],
      ["Porto", "apple-cantinho-porto"],
    ]);
    expect(new Set(occurrences.map((row) => row.key)).size).toBe(2);
  });

  it("never gives an unlabelled pin a city in a multi-city save", () => {
    const item = save({
      cities: ["Lisbon", "Sintra"],
      places: ["Tascantiga", "Piriquita, Sintra"],
      placePins: [pin("Tascantiga", 38.79, -9.39)],
    });
    const [unlabelled, named] = saveOccurrences(item);
    expect(unlabelled.city).toBeUndefined();
    expect(named.city).toBe("Sintra");
  });

  it("gives an unlabelled pin the city of a single-city save, and none without cities", () => {
    const single = saveOccurrences(
      save({ cities: ["Lisbon"], placePins: [pin("Tascantiga", 38.7, -9.1)] }),
    );
    expect(single[0].city).toBe("Lisbon");
    const legacy = saveOccurrences(
      save({ placePins: [pin("Tascantiga", 38.7, -9.1)] }),
    );
    expect(legacy[0].city).toBeUndefined();
    expect(legacy[0].point).toEqual({ lat: 38.7, lng: -9.1 });
  });

  it("keeps a name-only place without coordinates", () => {
    const item = save({ cities: ["Lisbon"], places: ["Miradouro Secreto"] });
    const [occurrence] = saveOccurrences(item);
    expect(occurrence.point).toBeUndefined();
    expect(occurrence.name).toBe("Miradouro Secreto");
    expect(resolveAll(item)).toEqual([{ status: "name_only" }]);
  });

  it("marks a correction and keeps its point", () => {
    const corrected = pin("Taberna Moderna", 38.7205, -9.1501, {
      city: "Lisbon",
      appleId: "apple-taberna",
    });
    const [occurrence] = saveOccurrences(
      save({
        cities: ["Lisbon"],
        placesEdited: true,
        places: ["Taberna Moderna"],
        placePins: [corrected],
      }),
    );
    expect(occurrence.corrected).toBe(true);
    expect(occurrence.point).toEqual({ lat: 38.7205, lng: -9.1501 });
  });

  it("flags a removed place without dropping it, and only for older saves", () => {
    const removal: Removal = {
      name: "Taberna Moderna",
      city: "Lisbon",
      lat: TABERNA.lat,
      lng: TABERNA.lng,
      appleId: "apple-taberna",
      _creationTime: SAVED_AT + 1,
    };
    const item = save({
      cities: ["Lisbon"],
      places: ["Taberna Moderna", "Pastéis de Belém"],
      placePins: [TABERNA, PASTEIS],
    });
    const occurrences = saveOccurrences(item, [removal]);
    expect(occurrences.map((row) => [row.name, row.hidden])).toEqual([
      ["Taberna Moderna", true],
      ["Pastéis de Belém", false],
    ]);
    expectNothingLost(item, occurrences);
    expect(resolveAll(item, {}, [removal])[0]).toEqual({
      status: "excluded",
      reason: "removed",
    });
    const newer = saveOccurrences({ ...item, _creationTime: SAVED_AT + 2 }, [
      removal,
    ]);
    expect(newer.every((row) => !row.hidden)).toBe(true);
  });

  it("hides a removed branch even when its name still names the other branch", () => {
    const removal: Removal = {
      name: "Manteigaria",
      city: "Lisbon",
      lat: 38.7105,
      lng: -9.1435,
      appleId: "apple-chiado",
      _creationTime: SAVED_AT + 1,
    };
    const item = save({
      cities: ["Lisbon"],
      places: ["Manteigaria"],
      placePins: [
        pin("Manteigaria", 38.7105, -9.1435, { appleId: "apple-chiado" }),
        pin("Manteigaria", 38.7071, -9.1365, { appleId: "apple-baixa" }),
      ],
    });
    const occurrences = saveOccurrences(item, [removal]);
    expect(occurrences.map((row) => [row.appleId, row.hidden])).toEqual([
      ["apple-chiado", true],
      ["apple-baixa", false],
    ]);
    expect(resolveAll(item, {}, [removal])[0]).toEqual({
      status: "excluded",
      reason: "removed",
    });
    expectNothingLost(item, occurrences);
  });

  it("pairs a name that adds its area with the one pin of that venue", () => {
    const item = save({
      cities: ["New York"],
      places: ["Joe's Pizza, Soho"],
      placePins: [pin("Joe's Pizza", 40.72, -74.0, { appleId: "apple-joes" })],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]).toMatchObject({
      name: "Joe's Pizza, Soho",
      appleId: "apple-joes",
    });
    expect(unpairedNamesWithPin(item, occurrences)).toBe(0);
    expectNothingLost(item, occurrences);
  });

  it("never pairs a name with a pin from the other city it names", () => {
    const item = save({
      cities: ["Lisbon", "Porto"],
      places: ["Cantinho do Avillez, Porto", "Cantinho do Avillez, Lisbon"],
      placePins: [
        pin("Cantinho do Avillez", 38.71, -9.14, {
          city: "Lisbon",
          appleId: "apple-cantinho-lisbon",
        }),
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => [row.name, row.appleId, row.city])).toEqual(
      [
        ["Cantinho do Avillez, Porto", undefined, "Porto"],
        ["Cantinho do Avillez, Lisbon", "apple-cantinho-lisbon", "Lisbon"],
      ],
    );
    expectNothingLost(item, occurrences);
  });

  it("never pairs a city-qualified name with an unqualified pin in another city", () => {
    const item = save({
      cities: ["Lisbon", "Porto"],
      places: ["Tigre, Lisbon"],
      placePins: [
        pin("Tigre", 41.15, -8.61, { city: "Porto", appleId: "apple-tigre" }),
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => [row.name, row.appleId, row.city])).toEqual(
      [
        ["Tigre, Lisbon", undefined, "Lisbon"],
        ["Tigre", "apple-tigre", "Porto"],
      ],
    );
    expectNothingLost(item, occurrences);
  });

  it("joins a map label that adds the city to the pin it names", () => {
    const item = save({
      cities: ["Lisbon", "Porto"],
      placePins: [
        pin("Tigre, Alfama", 38.71, -9.13, {
          city: "Lisbon",
          appleId: "apple-tigre",
        }),
      ],
      intents: [
        { kind: "open_maps", label: "Map", value: "Tigre, Alfama, Lisbon" },
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]).toMatchObject({
      appleId: "apple-tigre",
      sources: [
        { kind: "pin", index: 0 },
        { kind: "intent", index: 0 },
      ],
    });
    expectNothingLost(item, occurrences);
  });

  it("never pairs a name with a pin whose own label names another city", () => {
    const item = save({
      cities: ["Lisbon", "Porto"],
      places: ["Cantinho do Avillez, Lisbon", "Cantinho do Avillez, Porto"],
      placePins: [
        pin("Cantinho do Avillez, Porto", 41.15, -8.61, {
          appleId: "apple-cantinho-porto",
        }),
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => [row.name, row.appleId])).toEqual([
      ["Cantinho do Avillez, Lisbon", undefined],
      ["Cantinho do Avillez, Porto", "apple-cantinho-porto"],
    ]);
    expectNothingLost(item, occurrences);
  });

  it("keeps a name and a map label in two cities as two places", () => {
    const item = save({
      cities: ["Lisbon", "Porto"],
      places: ["Tigre, Lisbon"],
      intents: [{ kind: "open_maps", label: "Map", value: "Tigre, Porto" }],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => [row.name, row.city])).toEqual([
      ["Tigre, Lisbon", "Lisbon"],
      ["Tigre, Porto", "Porto"],
    ]);
    expectNothingLost(item, occurrences);
  });

  it("takes the city from a paired pin or map label that names it", () => {
    const fromPin = save({
      cities: ["Lisbon", "Porto"],
      places: ["Tigre"],
      placePins: [
        pin("Tigre, Lisbon", 38.71, -9.13, { appleId: "apple-tigre" }),
      ],
    });
    const pinned = saveOccurrences(fromPin);
    expect(pinned.map((row) => [row.name, row.appleId, row.city])).toEqual([
      ["Tigre", "apple-tigre", "Lisbon"],
    ]);
    const fromLabel = save({
      cities: ["Lisbon", "Porto"],
      places: ["Tigre"],
      intents: [{ kind: "open_maps", label: "Map", value: "Tigre, Lisbon" }],
    });
    const labelled = saveOccurrences(fromLabel);
    expect(labelled.map((row) => [row.name, row.city])).toEqual([
      ["Tigre", "Lisbon"],
    ]);
    expectNothingLost(fromLabel, labelled);
  });

  it("never pairs an exact name with a pin whose city it contradicts", () => {
    const item = save({
      cities: ["Lisbon", "Porto"],
      places: ["Tigre, Lisbon"],
      placePins: [
        pin("Tigre, Lisbon", 41.15, -8.61, {
          city: "Porto",
          appleId: "apple-tigre",
        }),
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(
      occurrences.map((row) => [row.appleId, row.city, row.cityConflict]),
    ).toEqual([
      [undefined, "Lisbon", undefined],
      ["apple-tigre", undefined, true],
    ]);
    expect(
      resolveAll(item, {
        "apple-tigre": [
          catalogRow("place-tigre", { city: "Porto", lat: 41.15, lng: -8.61 }),
        ],
      })[1],
    ).toEqual({ status: "ambiguous", reason: "city_conflict" });
    expectNothingLost(item, occurrences);
  });

  it("keeps a map label for another city off a place its pin already places", () => {
    const item = save({
      cities: ["Lisbon", "Porto"],
      places: ["Tigre"],
      placePins: [
        pin("Tigre, Lisbon", 38.71, -9.13, { appleId: "apple-tigre" }),
      ],
      intents: [{ kind: "open_maps", label: "Map", value: "Tigre, Porto" }],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => [row.name, row.city])).toEqual([
      ["Tigre", "Lisbon"],
      ["Tigre, Porto", "Porto"],
    ]);
    expectNothingLost(item, occurrences);
  });

  it("flags a label that names two save cities instead of picking one", () => {
    const item = save({
      cities: ["Paris", "Lyon"],
      places: ["Cafe X, Paris"],
      intents: [
        { kind: "open_maps", label: "Map", value: "Cafe X, Paris, Lyon" },
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(
      occurrences.map((row) => [row.name, row.city, row.cityConflict]),
    ).toEqual([
      ["Cafe X, Paris", "Paris", undefined],
      ["Cafe X, Paris, Lyon", undefined, true],
    ]);
    expectNothingLost(item, occurrences);
  });

  it("keeps a map label for another area off a place its pin already places", () => {
    const item = save({
      cities: ["Lisbon"],
      places: ["Tigre"],
      placePins: [pin("Tigre, Alfama", 38.71, -9.13, { appleId: "alfama" })],
      intents: [{ kind: "open_maps", label: "Map", value: "Tigre, Chiado" }],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => [row.name, row.appleId])).toEqual([
      ["Tigre", "alfama"],
      ["Tigre, Chiado", undefined],
    ]);
    expectNothingLost(item, occurrences);
  });

  it("joins a map label naming the pin's city even when the save omits it", () => {
    const item = save({
      cities: ["Porto"],
      places: ["Tigre, Alfama"],
      placePins: [
        pin("Tigre, Alfama", 38.71, -9.13, {
          city: "Lisbon",
          appleId: "alfama",
        }),
      ],
      intents: [
        { kind: "open_maps", label: "Map", value: "Tigre, Alfama, Lisbon" },
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]).toMatchObject({ appleId: "alfama", city: "Lisbon" });
    expectNothingLost(item, occurrences);
  });

  it("pairs a name naming the pin's city even when the save omits it", () => {
    const item = save({
      cities: ["Porto"],
      places: ["Tigre, Alfama, Lisbon"],
      placePins: [
        pin("Tigre, Alfama", 38.71, -9.13, {
          city: "Lisbon",
          appleId: "alfama",
        }),
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]).toMatchObject({ appleId: "alfama", city: "Lisbon" });
    expectNothingLost(item, occurrences);
  });

  it("never pairs a name's unknown area with a pin placed in a city", () => {
    const item = save({
      cities: ["Porto"],
      places: ["Tigre, Lisbon"],
      placePins: [
        pin("Tigre", 41.15, -8.61, { city: "Porto", appleId: "apple-tigre" }),
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => [row.name, row.appleId])).toEqual([
      ["Tigre, Lisbon", undefined],
      ["Tigre", "apple-tigre"],
    ]);
    expect(unpairedNamesWithPin(item, occurrences)).toBe(1);
    expectNothingLost(item, occurrences);
  });

  it("joins an area-qualified map label to the pin that names that area", () => {
    const item = save({
      cities: ["Lisbon", "Porto"],
      places: ["Tigre"],
      placePins: [
        pin("Tigre, Alfama", 38.71, -9.13, {
          city: "Lisbon",
          appleId: "alfama",
        }),
      ],
      intents: [
        { kind: "open_maps", label: "Map", value: "Tigre, Alfama" },
        { kind: "open_maps", label: "Map", value: "Tigre, Alfama, Lisbon" },
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]).toMatchObject({ appleId: "alfama", city: "Lisbon" });
    expectNothingLost(item, occurrences);
  });

  it("joins a map label to a name that spells out the pin's city", () => {
    const item = save({
      cities: ["Porto"],
      places: ["Tigre, Alfama, Lisbon"],
      placePins: [
        pin("Tigre, Alfama", 38.71, -9.13, {
          city: "Lisbon",
          appleId: "alfama",
        }),
      ],
      intents: [{ kind: "open_maps", label: "Map", value: "Tigre, Alfama" }],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]).toMatchObject({ appleId: "alfama", city: "Lisbon" });
    expectNothingLost(item, occurrences);
  });

  it("flags a pin that names a second city, however the save spells it", () => {
    const item = save({
      cities: ["St. Louis"],
      placePins: [
        pin("Tigre, Lisbon, St Louis", 38.71, -9.14, { city: "Lisbon" }),
      ],
    });
    const [occurrence] = saveOccurrences(item);
    expect(occurrence.cityConflict).toBe(true);
    expect(occurrence.city).toBeUndefined();
  });

  it("treats two spellings of one city as the same city", () => {
    const item = save({
      cities: ["Sao Paulo"],
      places: ["Tigre, São Paulo"],
      placePins: [
        pin("Tigre", -23.55, -46.63, {
          city: "São Paulo",
          appleId: "tigre-sp",
        }),
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]).toMatchObject({
      appleId: "tigre-sp",
      city: "Sao Paulo",
    });
    expect(occurrences[0].cityConflict).toBeUndefined();
    expect(
      resolveAll(item, {
        "tigre-sp": [
          catalogRow("place-sp", {
            city: "São Paulo",
            lat: -23.55,
            lng: -46.63,
          }),
        ],
      }),
    ).toEqual([
      { status: "matched", placeId: "place-sp", placeStatus: "live" },
    ]);
    expectNothingLost(item, occurrences);
  });

  it("keeps same-named places in two non-Latin cities apart", () => {
    const item = save({
      cities: ["東京", "大阪"],
      placePins: [
        pin("Tigre", 35.68, 139.76, { city: "東京", appleId: "tokyo" }),
        pin("Tigre", 34.69, 135.5, { city: "大阪", appleId: "osaka" }),
      ],
      intents: [
        { kind: "open_maps", label: "Map", value: "Tigre, 東京, 大阪" },
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(
      occurrences.map((row) => [row.appleId, row.city, row.cityConflict]),
    ).toEqual([
      ["tokyo", "東京", undefined],
      ["osaka", "大阪", undefined],
      [undefined, undefined, true],
    ]);
    expectNothingLost(item, occurrences);
  });

  it("leaves a pin with no city unpaired when two names in different cities fit it", () => {
    for (const places of [
      ["Tigre, Lisbon", "Tigre, Porto"],
      ["Tigre, Porto", "Tigre, Lisbon"],
    ]) {
      const item = save({
        cities: ["Lisbon", "Porto"],
        places,
        placePins: [pin("Tigre", 41.15, -8.61, { appleId: "tigre-porto" })],
      });
      const occurrences = saveOccurrences(item);
      expect(occurrences.map((row) => [row.name, row.appleId])).toEqual([
        [places[0], undefined],
        [places[1], undefined],
        ["Tigre", "tigre-porto"],
      ]);
      expect(occurrences[2].city).toBeUndefined();
      expectNothingLost(item, occurrences);
    }
  });

  it("gives a pin to the name that matches it exactly, wherever it comes", () => {
    const item = save({
      cities: ["New York"],
      places: ["Joe's Pizza", "Joe's Pizza, Soho"],
      placePins: [pin("Joe's Pizza, Soho", 40.72, -74.0, { appleId: "soho" })],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => [row.name, row.appleId])).toEqual([
      ["Joe's Pizza", undefined],
      ["Joe's Pizza, Soho", "soho"],
    ]);
    expectNothingLost(item, occurrences);
  });

  it("reads a city suffix in any spelling of the save's one city", () => {
    for (const suffix of ["St. Louis", "St Louis", "st louis"]) {
      const item = save({
        cities: ["St. Louis"],
        places: ["Tigre", `Tigre, ${suffix}`],
      });
      expect(saveOccurrences(item)).toHaveLength(1);
    }
  });

  it("leaves a name unpaired when two pins could be its venue, and counts it", () => {
    const item = save({
      cities: ["New York"],
      places: ["Joe's Pizza, Soho"],
      placePins: [
        pin("Joe's Pizza", 40.72, -74.0, { appleId: "apple-joes-soho" }),
        pin("Joe's Pizza", 40.73, -73.99, { appleId: "apple-joes-village" }),
      ],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.map((row) => row.appleId)).toEqual([
      undefined,
      "apple-joes-soho",
      "apple-joes-village",
    ]);
    expect(unpairedNamesWithPin(item, occurrences)).toBe(1);
    expectNothingLost(item, occurrences);
  });

  it("keeps a Google Maps list part's points without a provider id", () => {
    const item = save({
      cities: ["Porto"],
      places: ["Majestic Café", "Livraria Lello"],
      placePins: [
        pin("Majestic Café", 41.1468, -8.6067, { city: "Porto" }),
        pin("Livraria Lello", 41.1469, -8.6149, { city: "Porto" }),
      ],
    });
    expect(resolveAll(item)).toEqual([
      { status: "missing_id" },
      { status: "missing_id" },
    ]);
  });

  it("reads a cuisine from the save when the pin has none", () => {
    const [occurrence] = saveOccurrences(
      save({
        cities: ["Lisbon"],
        places: ["Taberna Moderna"],
        placePins: [TABERNA],
        placeCuisines: [{ name: "Taberna Moderna", cuisine: "seafood" }],
      }),
    );
    expect(occurrence.cuisine).toBe("seafood");
  });
});

describe("contested pins", () => {
  it("leaves a pin unpaired when the names that fit it name two cities", () => {
    const item = save({
      cities: ["London", "East London"],
      places: ["Tigre East London", "Tigre East, London", "Tigre, East London"],
      placePins: [
        pin("Tigre East London", 51.5, -0.05, { appleId: "apple-tigre" }),
      ],
    });
    const occurrences = saveOccurrences(item);
    const withPin = occurrences.filter((row) => row.point);
    expect(withPin.map(({ city, sources }) => ({ city, sources }))).toEqual([
      { city: undefined, sources: [{ kind: "pin", index: 0 }] },
    ]);
    expectNothingLost(item, occurrences);
  });

  it("leaves every same-named pin unpaired when its names name two cities", () => {
    const tigre = pin("Tigre East London", 51.5, -0.05);
    const item = save({
      cities: ["London", "East London"],
      places: ["Tigre East London", "Tigre East, London", "Tigre, East London"],
      placePins: [tigre, tigre],
    });
    const occurrences = saveOccurrences(item);
    const withPin = occurrences.filter((row) => row.point);
    expect(withPin.map(({ city, sources }) => ({ city, sources }))).toEqual([
      { city: undefined, sources: [{ kind: "pin", index: 0 }] },
      { city: undefined, sources: [{ kind: "pin", index: 1 }] },
    ]);
    expectNothingLost(item, occurrences);
  });

  it("leaves more contested pins than names unpaired", () => {
    const tigre = pin("Tigre East London", 51.5, -0.05);
    const item = save({
      cities: ["London", "East London"],
      places: ["Tigre East London", "Tigre East, London", "Tigre, East London"],
      placePins: [tigre, tigre, tigre, tigre],
    });
    const occurrences = saveOccurrences(item);
    expect(
      occurrences
        .filter((row) => row.point)
        .map(({ city, sources }) => ({ city, sources })),
    ).toEqual(
      [0, 1, 2, 3].map((index) => ({
        city: undefined,
        sources: [{ kind: "pin", index }],
      })),
    );
    expectNothingLost(item, occurrences);
  });

  it("counts every unpaired name, not every unpaired occurrence", () => {
    const repeated = save({
      cities: ["Lisbon", "Porto"],
      places: ["Tigre, Lisbon", "Tigre, Lisbon"],
      placePins: [pin("Tigre", 41.15, -8.61, { city: "Porto" })],
    });
    const spelled = save({
      cities: ["Lisbon"],
      places: ["Orchid, Alfama", "Orchid, Alfáma"],
      placePins: [pin("Orchid", 38.71, -9.13, { city: "Lisbon" })],
    });
    for (const item of [repeated, spelled])
      expect(unpairedNamesWithPin(item, saveOccurrences(item))).toBe(2);
  });

  it("counts an unpaired name by its own key, not the occurrence's wording", () => {
    const item = save({
      cities: ["Porto"],
      places: ["Tigre Alfama", "Tigre, Alfama"],
      placePins: [pin("Tigre", 41.15, -8.61, { city: "Porto" })],
    });
    const occurrences = saveOccurrences(item);
    expect(occurrences.filter((row) => !row.point)).toHaveLength(1);
    expect(unpairedNamesWithPin(item, occurrences)).toBe(1);
  });
});

describe("resolveOccurrence", () => {
  const item = save({
    cities: ["Lisbon"],
    places: ["Taberna Moderna"],
    placePins: [TABERNA],
  });

  it("links a unique, consistent Apple id match", () => {
    expect(
      resolveAll(item, {
        "apple-taberna": [
          catalogRow("place-taberna", { lat: 38.7102, lng: -9.1402 }),
        ],
      }),
    ).toEqual([
      { status: "matched", placeId: "place-taberna", placeStatus: "live" },
    ]);
  });

  it("reports the catalog status it matched, hidden rows included", () => {
    for (const status of ["catalog", "hidden"] as const) {
      expect(
        resolveAll(item, {
          "apple-taberna": [catalogRow("p", { status, lat: 38.7101 })],
        }),
      ).toEqual([{ status: "matched", placeId: "p", placeStatus: status }]);
    }
  });

  it("makes an unknown Apple id a candidate, never a new row", () => {
    expect(resolveAll(item)).toEqual([
      { status: "candidate", appleId: "apple-taberna" },
    ]);
  });

  it("refuses two catalog rows with one Apple id", () => {
    expect(
      resolveAll(item, {
        "apple-taberna": [catalogRow("a"), catalogRow("b")],
      }),
    ).toEqual([{ status: "ambiguous", reason: "catalog_duplicate" }]);
  });

  it("refuses a match in another city", () => {
    expect(
      resolveAll(item, {
        "apple-taberna": [catalogRow("a", { city: "Porto" })],
      }),
    ).toEqual([{ status: "ambiguous", reason: "city_conflict" }]);
  });

  it("refuses a match far from the pin", () => {
    expect(
      resolveAll(item, {
        "apple-taberna": [catalogRow("a", { lat: 38.75 })],
      }),
    ).toEqual([{ status: "ambiguous", reason: "point_conflict" }]);
  });

  it("refuses one Apple id under two names in one save", () => {
    const conflicted = save({
      cities: ["Lisbon"],
      places: ["Taberna Moderna", "Hotel Moderna"],
      placePins: [
        TABERNA,
        pin("Hotel Moderna", 38.7101, -9.1401, { appleId: "apple-taberna" }),
      ],
    });
    expect(
      resolveAll(conflicted, { "apple-taberna": [catalogRow("a")] }),
    ).toEqual([
      { status: "ambiguous", reason: "save_conflict" },
      { status: "ambiguous", reason: "save_conflict" },
    ]);
  });

  it("refuses one Apple id named in two cities or far apart in one save", () => {
    const twoCities = save({
      cities: ["Porto", "Lisbon"],
      placePins: [
        pin("Orchid", 41, -8, { city: "Porto", appleId: "apple-orchid" }),
        pin("Orchid", 38, -9, { city: "Lisbon", appleId: "apple-orchid" }),
      ],
    });
    const conflicted = [
      { status: "ambiguous", reason: "save_conflict" },
      { status: "ambiguous", reason: "save_conflict" },
    ];
    expect(resolveAll(twoCities)).toEqual(conflicted);
    expect(
      resolveAll(twoCities, {
        "apple-orchid": [catalogRow("a", { city: "Porto", lat: 41, lng: -8 })],
      }),
    ).toEqual(conflicted);
    const farApart = save({
      cities: ["Lisbon"],
      placePins: [
        pin("Orchid", 38.71, -9.14, { appleId: "apple-orchid" }),
        pin("Orchid", 38.75, -9.14, { appleId: "apple-orchid" }),
      ],
    });
    expect(resolveAll(farApart)).toEqual(conflicted);
  });

  it("keeps repeated pins of one venue linkable", () => {
    const repeated = save({
      cities: ["Lisbon"],
      placePins: [
        pin("Orchid", 38.71, -9.14, {
          city: "Lisbon",
          appleId: "apple-orchid",
        }),
        pin("Orchid", 38.7101, -9.1401, { appleId: "apple-orchid" }),
      ],
    });
    expect(resolveAll(repeated)).toEqual([
      { status: "candidate", appleId: "apple-orchid" },
      { status: "candidate", appleId: "apple-orchid" },
    ]);
    expect(resolveAll(repeated, { "apple-orchid": [catalogRow("a")] })).toEqual(
      [
        { status: "matched", placeId: "a", placeStatus: "live" },
        { status: "matched", placeId: "a", placeStatus: "live" },
      ],
    );
  });

  it("never links by name or distance alone", () => {
    const namesake = save({
      cities: ["Lisbon"],
      places: ["Taberna Moderna"],
      placePins: [pin("Taberna Moderna", 38.7101, -9.1401)],
    });
    expect(resolveAll(namesake)).toEqual([{ status: "missing_id" }]);
  });

  it("keeps private and sensitive places out of the catalog", () => {
    const privateSave = save({
      cities: ["Lisbon"],
      places: ["12 Rua Augusta", "Lisbon", "Restaurant", "Hospital da Luz"],
      placePins: [
        pin("12 Rua Augusta", 38.71, -9.137, { appleId: "apple-address" }),
        pin("Hospital da Luz", 38.75, -9.17, {
          appleId: "apple-hospital",
          category: "Hospital",
        }),
      ],
    });
    expect(resolveAll(privateSave).map((row) => row.status)).toEqual([
      "excluded",
      "excluded",
      "excluded",
      "excluded",
    ]);
    expect(
      resolveAll(privateSave).map((row) =>
        row.status === "excluded" ? row.reason : null,
      ),
    ).toEqual(["address", "locality", "generic", "sensitive"]);
  });
});

const name = fc.constantFrom(
  "Taberna Moderna",
  "taberna moderna",
  "Manteigaria",
  "Manteigaria, Porto",
  "Manteigaria, Chiado, Lisbon",
  "Pastéis de Belém",
  "Joe's, Soho",
  "Joe's, Tribeca",
  "Café A Brasileira, Lisbon",
  "...",
  "",
);
const city = fc.constantFrom("Lisbon", "Porto", "Sintra");
const arbitrarySave = fc.record({
  _creationTime: fc.constant(SAVED_AT),
  cities: fc.option(fc.array(city, { maxLength: 3 }), { nil: undefined }),
  places: fc.option(fc.array(name, { maxLength: 8 }), { nil: undefined }),
  placesEdited: fc.option(fc.boolean(), { nil: undefined }),
  placePins: fc.option(
    fc.array(
      fc.record({
        name,
        lat: fc.double({ min: 38, max: 42, noNaN: true }),
        lng: fc.double({ min: -10, max: -8, noNaN: true }),
        city: fc.option(city, { nil: undefined }),
        appleId: fc.option(fc.constantFrom("a1", "a2", "a3"), {
          nil: undefined,
        }),
      }),
      { maxLength: 8 },
    ),
    { nil: undefined },
  ),
  intents: fc.option(
    fc.array(
      fc.record({
        kind: fc.constantFrom("open_maps", "web_search") as fc.Arbitrary<
          "open_maps" | "web_search"
        >,
        label: fc.constant("Map"),
        value: name,
      }),
      { maxLength: 4 },
    ),
    { nil: undefined },
  ),
});

describe("mapping properties", () => {
  it("claims every source position exactly once", () => {
    fc.assert(
      fc.property(arbitrarySave, (item) => {
        expectNothingLost(item, saveOccurrences(item));
      }),
    );
  });

  it("gives every occurrence of a save a distinct key", () => {
    fc.assert(
      fc.property(arbitrarySave, (item) => {
        const keys = saveOccurrences(item).map((row) => row.key);
        expect(new Set(keys).size).toBe(keys.length);
      }),
    );
  });

  it("is deterministic", () => {
    fc.assert(
      fc.property(arbitrarySave, (item) => {
        const copy = structuredClone(item);
        expect(saveOccurrences(copy)).toEqual(saveOccurrences(item));
        expect(resolveAll(copy)).toEqual(resolveAll(item));
      }),
    );
  });

  it("groups the same sources whatever the order of the names", () => {
    const groups = (item: VenueSave) =>
      saveOccurrences(item)
        .map((row) =>
          JSON.stringify([
            row.sources
              .map(({ kind, index }) =>
                kind === "name"
                  ? `name:${(item.places ?? [])[index]}`
                  : `${kind}:${index}`,
              )
              .sort(),
            row.city ?? null,
            row.appleId ?? null,
          ]),
        )
        .sort();
    fc.assert(
      fc.property(
        arbitrarySave.chain((item) =>
          fc
            .shuffledSubarray(item.places ?? [], {
              minLength: (item.places ?? []).length,
            })
            .map((places) => [item, { ...item, places }] as const),
        ),
        ([item, shuffled]) => {
          expect(groups(shuffled)).toEqual(groups(item));
        },
      ),
    );
  });

  it("never matches without an Apple id", () => {
    fc.assert(
      fc.property(arbitrarySave, (item) => {
        const occurrences = saveOccurrences(item);
        resolveAll(item, {
          a1: [catalogRow("p1")],
        }).forEach((resolution, index) => {
          if (resolution.status === "matched")
            expect(occurrences[index].appleId).toBe("a1");
        });
      }),
    );
  });
});
