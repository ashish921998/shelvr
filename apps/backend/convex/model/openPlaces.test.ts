import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  createBlock,
  normalizeOpenPlace,
  openPlaceGroups,
  placeProblem,
} from "./openPlaces";
import { releaseTime } from "./openRelease";
import { CURATED_KINDS } from "./placeKinds";
import { CATEGORY_KINDS, classify, foursquarePath } from "./placeVocab";

const CAFE = ["food_and_drink", "casual_eatery", "cafe"];

const overture = (properties: Record<string, unknown> = {}, id = "gers-1") => ({
  type: "Feature",
  id,
  geometry: { type: "Point", coordinates: [-9.14, 38.72] },
  properties: {
    names: { primary: "Café Azul" },
    taxonomy: { primary: "cafe", hierarchy: CAFE },
    confidence: 0.9,
    addresses: [
      {
        freeform: "Rua Um 1",
        locality: "Lisboa",
        region: "PT-11",
        country: "PT",
        postcode: "1100-001",
      },
    ],
    sources: [
      { property: "", dataset: "meta", license: "CDLA-Permissive-2.0" },
    ],
    ...properties,
  },
});

const foursquare = (fields: Record<string, unknown> = {}) => ({
  fsq_place_id: "0123456789abcdef01234567",
  name: "Café Azul",
  latitude: 38.72,
  longitude: -9.14,
  locality: "Lisboa",
  country: "PT",
  fsq_category_labels: [
    "Dining and Drinking > Cafe, Coffee, and Tea House > Coffee Shop",
  ],
  ...fields,
});

const placeOf = (raw: unknown, provider: "overture" | "foursquare") => {
  const result = normalizeOpenPlace(provider, raw);
  if (result.kind !== "place") throw new Error(result.reason);
  return result.place;
};

describe("an Overture place", () => {
  it("keeps only the public venue facts the catalog stores", () => {
    const place = placeOf(
      overture({
        phones: ["private phone"],
        emails: ["private email"],
        socials: ["private social"],
        websites: ["https://example.com"],
      }),
      "overture",
    );
    expect(place).toEqual({
      ref: "gers-1",
      name: "Café Azul",
      lat: 38.72,
      lng: -9.14,
      address: "Rua Um 1",
      locality: "Lisboa",
      region: "PT-11",
      countryCode: "PT",
      postalCode: "1100-001",
      path: CAFE,
      confidence: 0.9,
    });
    expect(JSON.stringify(place)).not.toContain("private");
  });

  it("leaves a fact the source does not state unset", () => {
    const place = placeOf(
      overture({ addresses: [], confidence: undefined }),
      "overture",
    );
    expect(Object.keys(place).sort()).toEqual([
      "lat",
      "lng",
      "name",
      "path",
      "ref",
    ]);
    expect(openPlaceGroups(place).map(({ field }) => field)).toEqual([
      "identity",
      "point",
      "type",
    ]);
  });

  it.each([
    ["open", "open"],
    ["temporarily_closed", "temporarily_closed"],
    ["permanently_closed", "closed"],
    ["something_new", undefined],
    [undefined, undefined],
  ])("reads the status %s as %s", (status, expected) => {
    expect(
      placeOf(overture({ operating_status: status }), "overture")
        .operatingStatus,
    ).toBe(expected);
  });

  it.each([
    [
      [
        ["en", "Blue Cafe"],
        ["pt", "Café Azul"],
      ],
    ],
    [{ pt: "Café Azul", en: "Blue Cafe" }],
  ])("reads aliases from either shape of names.common", (common) => {
    expect(
      placeOf(
        overture({
          names: {
            primary: "Café Azul",
            common,
            rules: [{ variant: "short", value: "Azul" }],
          },
        }),
        "overture",
      ).aliases,
    ).toEqual(["Azul", "Blue Cafe"]);
  });

  it("takes a Foursquare id only from a whole Foursquare record", () => {
    const id = "0123456789abcdef01234567";
    const from = (source: Record<string, unknown>) =>
      placeOf(
        overture({ sources: [{ license: "Apache-2.0", ...source }] }),
        "overture",
      ).foursquareRef;
    expect(from({ property: "", dataset: "Foursquare", record_id: id })).toBe(
      id,
    );
    expect(
      from({ property: "", dataset: "PinMeTo", record_id: id }),
    ).toBeUndefined();
    expect(
      from({
        property: "/properties/confidence",
        dataset: "Foursquare",
        record_id: id,
      }),
    ).toBeUndefined();
  });

  it.each([
    ["not_a_place", null],
    ["not_a_place", { type: "Feature", properties: {} }],
    ["unlicensed", overture({ sources: [] })],
    ["unlicensed", overture({ sources: [{ license: "ODbL-1.0" }] })],
    ["invalid_id", overture({}, "")],
    ["invalid_id", overture({}, " padded")],
    ["invalid_name", overture({ names: {} })],
    ["invalid_name", overture({ names: { primary: "!!!" } })],
    ["invalid_name", overture({ names: { primary: "x".repeat(201) } })],
    [
      "invalid_point",
      { ...overture(), geometry: { type: "Point", coordinates: [0, 91] } },
    ],
    [
      "invalid_point",
      { ...overture(), geometry: { type: "Point", coordinates: [null, null] } },
    ],
    ["untyped", overture({ taxonomy: undefined })],
    [
      "unsupported_type",
      overture({ taxonomy: { hierarchy: ["health_care", "hospital"] } }),
    ],
  ])("is rejected as %s", (reason, raw) => {
    expect(normalizeOpenPlace("overture", raw)).toMatchObject({
      kind: "rejected",
      reason,
    });
  });
});

describe("text that cannot be stored", () => {
  it("keeps an emoji and rejects half of one", () => {
    const named = (primary: string) =>
      normalizeOpenPlace("overture", overture({ names: { primary } }));
    expect(named("Cafe \u{1F375}")).toMatchObject({ kind: "place" });
    expect(named("Cafe \ud83c")).toMatchObject({ kind: "rejected" });
  });

  it("rejects a type that is too long", () => {
    const hierarchy = ["cafe", "x".repeat(201)];
    expect(
      normalizeOpenPlace("overture", overture({ taxonomy: { hierarchy } })),
    ).toEqual({ kind: "rejected", reason: "invalid_text" });
  });
});

describe("a row with a value that is not text", () => {
  const broken = { toString: null };

  it("is rejected instead of stopping the import", () => {
    expect(
      normalizeOpenPlace(
        "foursquare",
        foursquare({
          fsq_category_labels: ["Dining and Drinking > Bar", broken],
        }),
      ),
    ).toEqual({ kind: "rejected", reason: "untyped" });
    expect(
      normalizeOpenPlace(
        "overture",
        overture({ taxonomy: { hierarchy: ["cafe", broken] } }),
      ),
    ).toEqual({ kind: "rejected", reason: "untyped" });
    expect(
      normalizeOpenPlace(
        "overture",
        overture({ sources: [{ license: broken }] }),
      ),
    ).toEqual({ kind: "rejected", reason: "unlicensed" });
  });
});

describe("a Foursquare place", () => {
  it.each([
    "Arts and Entertainment > Strip Club",
    "Arts and Entertainment > Museum > Erotic Museum",
    "Travel and Transportation > Lodging > Vacation Rental",
  ])("is left out when any label is excluded: %s", (label) => {
    const bar = "Dining and Drinking > Bar";
    for (const labels of [
      [label, bar],
      [bar, label],
    ])
      expect(
        normalizeOpenPlace(
          "foursquare",
          foursquare({ fsq_category_labels: labels }),
        ),
      ).toMatchObject({ kind: "rejected", reason: "unsupported_type" });
  });

  it("becomes the same record shape", () => {
    expect(placeOf(foursquare(), "foursquare")).toEqual({
      ref: "0123456789abcdef01234567",
      name: "Café Azul",
      lat: 38.72,
      lng: -9.14,
      locality: "Lisboa",
      countryCode: "PT",
      path: ["non_alcoholic_beverage_venue", "coffee_shop"],
    });
  });

  it.each([
    "duplicate",
    "delete",
    "privatevenue",
    "inappropriate",
    "doesnt_exist",
    "closed",
  ])("is rejected while it is flagged %s", (flag) => {
    expect(
      normalizeOpenPlace(
        "foursquare",
        foursquare({ unresolved_flags: [flag] }),
      ),
    ).toEqual({ kind: "rejected", reason: "flagged" });
  });

  it("is closed once it has a closing date", () => {
    const place = placeOf(
      foursquare({ date_closed: "2026-01-02" }),
      "foursquare",
    );
    expect(place.operatingStatus).toBe("closed");
    expect(createBlock("foursquare", place)).toBe("closed");
  });

  it("names the label when no type covers it", () => {
    expect(
      normalizeOpenPlace(
        "foursquare",
        foursquare({ fsq_category_labels: ["Health and Medicine > Dentist"] }),
      ),
    ).toEqual({
      kind: "rejected",
      reason: "unsupported_type",
      type: "Health and Medicine > Dentist",
    });
  });
});

describe("who may create a venue", () => {
  it.each([
    [null, {}],
    ["closed", { operating_status: "permanently_closed" }],
    ["closed", { operating_status: "temporarily_closed" }],
    ["low_confidence", { confidence: 0.79 }],
    ["low_confidence", { confidence: undefined }],
    ["no_locality", { addresses: [] }],
  ])("is %s", (block, properties) => {
    expect(
      createBlock("overture", placeOf(overture(properties), "overture")),
    ).toBe(block);
  });
});

describe("the vocabulary", () => {
  it.each([
    ["restaurants", "food_and_drink/restaurant/asian_restaurant"],
    ["cafes", "food_and_drink/casual_eatery/cafe"],
    ["bars", "food_and_drink/alcoholic_beverage_venue/bar/hotel_bar"],
    ["bakeries", "food_and_drink/casual_eatery/bakery"],
    ["desserts", "food_and_drink/casual_eatery/dessert_shop/ice_cream_shop"],
    ["museums", "arts_and_entertainment/museum/art_museum"],
    ["galleries", "arts_and_entertainment/arts_and_crafts_space/art_gallery"],
    ["attractions", "arts_and_entertainment/animal_attraction/zoo"],
    ["landmarks", "cultural_and_historic/historic_site/castle"],
    ["parks", "sports_and_recreation/park/national_park"],
    ["beaches", "geographic_entities/land_feature/beach"],
    ["activities", "arts_and_entertainment/movie_theater"],
    ["shopping", "shopping/fashion_and_apparel_store/clothing_store"],
    ["markets", "shopping/second_hand_store/flea_market"],
    ["accommodation", "lodging/private_lodging/guest_house"],
  ])("files %s under %s", (category, path) => {
    expect(classify(path.split("/"))?.category).toBe(category);
  });

  it("files a scenic lookout as a viewpoint", () => {
    const path = foursquarePath("Landmarks and Outdoors > Scenic Lookout");
    expect(classify(path ?? [])?.category).toBe("viewpoints");
  });

  it.each([
    "food_and_drink/casual_eatery/cafe/internet_cafe",
    "food_and_drink/alcoholic_beverage_venue/lounge/airport_lounge",
    "arts_and_entertainment/nightlife_venue/adult_entertainment_venue/strip_club",
    "sports_and_recreation/park/dog_park",
    "lodging/private_lodging/holiday_rental_home",
    "shopping/vehicle_dealer/auto_dealer",
    "shopping",
    "a_new_overture_type",
  ])("does not guess a category for %s", (path) => {
    expect(classify(path.split("/"))).toBeNull();
  });

  it("does not take a gym inside a hotel, or a supermarket, for its parent", () => {
    for (const label of [
      "Travel and Transportation > Lodging > Hotel > Hotel Gym",
      "Retail > Food and Beverage Retail > Supermarket",
    ])
      expect(classify(foursquarePath(label) ?? [])).toBeNull();
  });

  it("uses only kinds a client knows, and never one that is an opinion", () => {
    for (const kind of Object.values(CATEGORY_KINDS))
      expect(CURATED_KINDS).toContain(kind);
  });

  it("sets a cuisine only when the type names it", () => {
    expect(
      classify(["restaurant", "italian_restaurant", "pizza_restaurant"]),
    ).toEqual({
      type: "pizza_restaurant",
      category: "restaurants",
      kind: "food",
      cuisine: "pizza",
    });
    expect(classify(["restaurant", "italian_restaurant"])).not.toHaveProperty(
      "cuisine",
    );
  });
});

describe("any input at all", () => {
  const json = fc.jsonValue();
  const raw = fc.oneof(
    json,
    fc
      .dictionary(
        fc.constantFrom(
          "names",
          "taxonomy",
          "addresses",
          "sources",
          "confidence",
          "brand",
          "operating_status",
        ),
        json,
      )
      .map((properties) => overture(properties)),
    fc
      .dictionary(
        fc.constantFrom(
          "fsq_place_id",
          "name",
          "latitude",
          "longitude",
          "fsq_category_labels",
          "unresolved_flags",
          "date_closed",
        ),
        json,
      )
      .map(foursquare),
  );

  function checkPlace(provider: "overture" | "foursquare", input: unknown) {
    const result = normalizeOpenPlace(provider, input);
    if (result.kind === "rejected") return false;
    expect(placeProblem(result.place)).toBeNull();
    expect(normalizeOpenPlace(provider, input)).toEqual(result);
    for (const { values } of openPlaceGroups(result.place))
      expect(Object.values(values ?? {})).not.toContain(undefined);
    return true;
  }

  it("is either rejected or a record that passes its own check", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("overture" as const, "foursquare" as const),
        raw,
        (provider, input) => {
          checkPlace(provider, input);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("accepts valid records from both providers and checks their normalized fields", () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        const name = `Café ${id}`;
        expect(
          checkPlace("overture", overture({ names: { primary: name } })),
        ).toBe(true);
        expect(checkPlace("foursquare", foursquare({ name }))).toBe(true);
      }),
      { numRuns: 25 },
    );
  });
});

describe("a release", () => {
  const now = Date.UTC(2026, 11, 22);

  it("orders a patched release after the one it fixes", () => {
    const at = (release: string) => releaseTime("overture", release, now);
    expect(at("2026-12-16.0")).toBe(Date.UTC(2026, 11, 16));
    expect(at("2026-12-16.1")).toBeGreaterThan(at("2026-12-16.0"));
    expect(at("2026-12-16.0")).toBeGreaterThan(at("2026-11-18.9"));
    for (const broken of [NaN, Infinity, -Infinity])
      expect(() => releaseTime("overture", "2026-12-16.0", broken)).toThrow(
        "Future overture release",
      );
    expect(releaseTime("foursquare", "2026-12-17", now)).toBe(
      Date.UTC(2026, 11, 17),
    );
  });
});
