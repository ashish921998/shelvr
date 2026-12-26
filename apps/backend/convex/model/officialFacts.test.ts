import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { CASA, restaurant, SITE, WEEK } from "../officialVenue.test.helpers";
import { readOfficialFacts } from "./officialFacts";
import { jsonLdBlocks } from "./officialPage";
import { normalizeVenueFacts } from "./venueFacts";

const TODAY = "2026-12-20";

const read = (...blocks: unknown[]) =>
  readOfficialFacts(
    blocks.map((block) =>
      typeof block === "string" ? block : JSON.stringify(block),
    ),
    CASA,
    { pageUrl: SITE, today: TODAY },
  );

const facts = (fields: Record<string, unknown>) => {
  const result = read(restaurant(fields));
  if ("problem" in result) throw new Error(result.problem);
  const { facts, unreadable } = result;
  return { facts, unreadable };
};

const normalized = (fields: Record<string, unknown>) =>
  normalizeVenueFacts(
    {
      source: "official",
      sourceUrl: SITE,
      observedAt: 1,
      facts: facts(fields).facts,
    },
    { timezone: "Europe/Lisbon" },
  );

const hoursOf = (fields: Record<string, unknown>) =>
  normalized(fields).proposal?.groups[0]?.values.hours;

const special = (validFrom: string, validThrough: string, times = {}) => ({
  "@type": "OpeningHoursSpecification",
  validFrom,
  validThrough,
  ...times,
});

describe("which venue a page describes", () => {
  it("reads the one venue that matches by name and place", () => {
    expect(facts({})).toEqual({ facts: {}, unreadable: [] });
    expect(
      read({
        "@context": ["http://schema.org/", { "@language": "pt" }],
        "@graph": [
          { "@type": "WebSite", name: "Casa Exemplo", url: SITE },
          {
            ...restaurant({ "@type": ["Organization", "schema:Restaurant"] }),
            "@context": undefined,
          },
        ],
      }),
    ).toEqual({ facts: {}, unreadable: [], types: ["Restaurant"] });
  });

  it("accepts a street and postal code when there is no point", () => {
    expect(facts({ geo: undefined })).toEqual({ facts: {}, unreadable: [] });
  });

  it.each<[string, unknown[], string]>([
    ["no structured data", [], "no_data"],
    ["broken JSON", ['{"@context":"https://schema.org",'], "malformed_data"],
    [
      "one good block and a broken one",
      [restaurant(), "{,}"],
      "malformed_data",
    ],
    [
      "another vocabulary",
      [restaurant({ "@context": "https://other.example" })],
      "malformed_data",
    ],
    [
      "a renamed term",
      [
        restaurant({
          "@context": { "@vocab": "https://schema.org/", name: "legalName" },
        }),
      ],
      "malformed_data",
    ],
    ["no venue", [restaurant({ "@type": "Article" })], "no_venue"],
    ["two venues", [restaurant(), restaurant({ name: "B" })], "several_venues"],
    [
      "two branches in one graph",
      [
        {
          "@context": "https://schema.org",
          "@graph": [
            restaurant(),
            restaurant({
              geo: { latitude: 38.75, longitude: -9.2 },
              address: undefined,
            }),
          ],
        },
      ],
      "several_venues",
    ],
    [
      "a department",
      [restaurant({ department: { "@type": "Store", name: "Shop" } })],
      "several_venues",
    ],
    [
      "an untyped branch with hours of its own",
      [
        restaurant({
          containsPlace: { name: "Bar", openingHours: "Mo-Su 10:00-12:00" },
        }),
      ],
      "several_venues",
    ],
    [
      "a company at another address",
      [
        restaurant(),
        {
          "@context": "https://schema.org",
          "@type": "Organization",
          address: { streetAddress: "Avenida Falsa 9", postalCode: "4000-001" },
        },
      ],
      "several_venues",
    ],
    ["another name", [restaurant({ name: "Casa Outra" })], "another_venue"],
    [
      "one venue with two addresses",
      [
        restaurant({
          geo: undefined,
          address: [
            { streetAddress: "Rua Inventada 12", addressLocality: "Lisbon" },
            { streetAddress: "Avenida B 5", addressLocality: "Lisbon" },
          ],
        }),
      ],
      "several_venues",
    ],
    [
      "one venue with two points",
      [restaurant({ geo: [restaurant().geo, {}] })],
      "several_venues",
    ],
    [
      "a key said twice",
      [
        JSON.stringify(restaurant({ opens: "12:00" })).replace(
          '"opens":"12:00"',
          '"opens":"12:00","\\u006fpens":"19:00"',
        ),
      ],
      "malformed_data",
    ],
    [
      "a node defined in two parts",
      [
        restaurant({
          amenityFeature: {
            "@id": "#terrace",
            name: "Outdoor seating",
            value: true,
          },
        }),
        {
          "@context": "https://schema.org",
          "@id": `${SITE}#terrace`,
          validThrough: "2026-09-30",
        },
      ],
      "malformed_data",
    ],
    [
      "a context nested without end",
      [
        JSON.stringify(restaurant()).replace(
          '"https://schema.org"',
          `{"@vocab":"https://schema.org/","@language":${"[".repeat(8_000)}${"]".repeat(8_000)}}`,
        ),
      ],
      "malformed_data",
    ],
    ["no name", [restaurant({ name: undefined })], "another_venue"],
    [
      "a point across town",
      [restaurant({ geo: { latitude: 38.75, longitude: -9.2 } })],
      "another_venue",
    ],
    [
      "another postal code",
      [restaurant({ address: { postalCode: "1100-001" } })],
      "another_venue",
    ],
    [
      "another website",
      [restaurant({ url: "https://other.example/" })],
      "another_venue",
    ],
    [
      "no place at all",
      [restaurant({ geo: undefined, address: "Rua Inventada 12" })],
      "unplaced_venue",
    ],
    [
      "a street with no number",
      [
        restaurant({
          geo: undefined,
          address: { streetAddress: "Rua Inventada" },
        }),
      ],
      "unplaced_venue",
    ],
  ])("refuses %s", (_name, blocks, problem) => {
    expect(read(...blocks)).toEqual({ problem });
  });

  it("refuses a page nested or repeated without end", () => {
    let deep: unknown = {};
    for (let i = 0; i < 40; i++) deep = { about: deep };
    expect(read(restaurant({ about: deep }))).toEqual({
      problem: "malformed_data",
    });
    const wide = Array.from({ length: 2_001 }, () => ({}));
    expect(read(restaurant({ about: wide }))).toEqual({
      problem: "malformed_data",
    });
  });

  it("allows a node to be named again or repeated as it was", () => {
    const whole = { "@id": "#casa", ...restaurant() };
    const reference = {
      "@context": "https://schema.org",
      "@type": "WebPage",
      mainEntity: { "@id": `${SITE}#casa` },
    };
    expect(read(whole, whole, reference)).toEqual({
      facts: {},
      unreadable: [],
      types: ["Restaurant"],
    });
  });

  it("reads only real JSON-LD scripts", () => {
    const html = `<!-- <script type="application/ld+json">{"a":1}</script> -->
      <script type="Application/LD+JSON; charset=utf-8">{"b":2}</script>
      <script type="application/json">{"c":3}</script><script>d</script>`;
    expect(jsonLdBlocks(html)).toEqual({ blocks: ['{"b":2}'] });
    expect(jsonLdBlocks("")).toEqual({ blocks: [] });
  });
});

describe("hours", () => {
  const lunch = [{ opens: 720, closes: 900 }];
  const night = [{ opens: 1140, closes: 1560 }];

  it("reads a whole week with a closed day and a night past midnight", () => {
    expect(hoursOf({ openingHoursSpecification: WEEK })).toEqual({
      weekly: [
        { day: 2, ranges: lunch },
        { day: 3, ranges: lunch },
        { day: 4, ranges: lunch },
        { day: 5, ranges: night },
        { day: 6, ranges: night },
        { day: 7, ranges: lunch },
      ],
    });
  });

  it("reads the short text form", () => {
    expect(
      hoursOf({
        openingHours: ["Mo-Fr 12:00-15:00,19:00-00:00", "Sa,Su 12:00-15:00"],
      }),
    ).toMatchObject({
      weekly: [
        { day: 1, ranges: [...lunch, { opens: 1140, closes: 1440 }] },
        {},
        {},
        {},
        {},
        { day: 6, ranges: lunch },
        { day: 7, ranges: lunch },
      ],
    });
  });

  it("reads dated exceptions and leaves out the past ones", () => {
    expect(
      hoursOf({
        openingHoursSpecification: WEEK,
        specialOpeningHoursSpecification: [
          special("2026-12-24", "2026-12-25"),
          special("2026-12-31", "2026-12-31", {
            opens: "12:00",
            closes: "16:00",
          }),
          special("2026-12-01", "2026-12-01"),
        ],
      }),
    ).toMatchObject({
      exceptions: [
        { date: "2026-12-24", ranges: [] },
        { date: "2026-12-25", ranges: [] },
        { date: "2026-12-31", ranges: [{ opens: 720, closes: 960 }] },
      ],
    });
  });

  it("never reads an unlisted day as closed", () => {
    const { proposal, rejections } = normalized({
      openingHoursSpecification: WEEK.slice(1),
    });
    expect(proposal).toBeNull();
    expect(rejections).toEqual([
      { field: "hours.weekly", reason: "unknown_days" },
    ]);
  });

  it("refuses exceptions with no usual week", () => {
    expect(
      normalized({
        specialOpeningHoursSpecification: special("2026-12-24", "2026-12-24"),
      }).proposal,
    ).toBeNull();
  });

  const monday = (fields: object) => ({
    openingHoursSpecification: [
      { dayOfWeek: "Monday", opens: "12:00", closes: "15:00", ...fields },
      ...WEEK.slice(1),
    ],
  });

  it.each<[string, Record<string, unknown>]>([
    ["a public holiday rule", monday({ dayOfWeek: "PublicHolidays" })],
    ["a missing day name", monday({ dayOfWeek: undefined })],
    ["only an opening time", monday({ closes: undefined })],
    ["equal times", monday({ opens: "00:00", closes: "00:00" })],
    ["an offset", monday({ opens: "12:00+01:00" })],
    ["a time in words", monday({ closes: "late" })],
    ["an impossible time", monday({ closes: "25:00" })],
    [
      "a season",
      monday({ validFrom: "2026-06-01", validThrough: "2026-09-01" }),
    ],
    ["kitchen hours", monday({ name: "Kitchen" })],
    ["a reference", { openingHoursSpecification: { "@id": "#hours" } }],
    [
      "a day both open and closed",
      {
        openingHoursSpecification: [
          ...WEEK,
          { dayOfWeek: "Monday", opens: "12:00", closes: "15:00" },
        ],
      },
    ],
    [
      "a day listed without end",
      monday({ dayOfWeek: Array(40_000).fill("Monday") }),
    ],
    [
      "a line without end",
      { openingHours: `Mo ${Array(40_000).fill("12:00-15:00").join(",")}` },
    ],
    ["words", { openingHours: "Open late most days" }],
    ["a backwards day range", { openingHours: "Sa-Mo 12:00-15:00" }],
    [
      "two forms that disagree",
      { openingHoursSpecification: WEEK, openingHours: "Mo-Su 12:00-15:00" },
    ],
    [
      "a special day with no end",
      {
        openingHoursSpecification: WEEK,
        specialOpeningHoursSpecification: { validFrom: "2026-12-24" },
      },
    ],
    [
      "a special date that does not exist",
      {
        openingHoursSpecification: WEEK,
        specialOpeningHoursSpecification: special("2027-02-30", "2027-02-30"),
      },
    ],
    [
      "a special period longer than two weeks",
      {
        openingHoursSpecification: WEEK,
        specialOpeningHoursSpecification: special("2026-12-24", "2027-01-31"),
      },
    ],
  ])("refuses %s", (_name, fields) => {
    expect(facts(fields)).toEqual({ facts: {}, unreadable: ["hours"] });
  });
});

describe("other facts", () => {
  const amenities = (...pairs: [string, unknown?][]) => ({
    amenityFeature: pairs.map(([name, value]) => ({
      "@type": "LocationFeatureSpecification",
      name,
      value,
    })),
  });

  it("proposes nothing for what the page does not say", () => {
    expect(
      facts(
        amenities(["Outdoor seating"], ["Free wifi", true], ["Vegan options"]),
      ),
    ).toEqual({ facts: {}, unreadable: [] });
  });

  it("keeps a stated no apart from silence", () => {
    expect(
      facts(
        amenities(
          ["Outdoor seating", false],
          ["Wheelchair-accessible entrance", "https://schema.org/True"],
          ["Walk-ins welcome", "yes"],
          ["Halal options", false],
        ),
      ).facts,
    ).toEqual({
      seating: { outdoor: false },
      accessibility: { stepFreeEntrance: true },
      walkIns: true,
    });
  });

  it("refuses a flag stated both ways, or in other words", () => {
    expect(
      facts(
        amenities(
          ["Outdoor seating", true],
          ["outdoor seating", false],
          ["Walk-ins", "sometimes"],
        ),
      ),
    ).toEqual({ facts: {}, unreadable: ["seating", "walkIns"] });
  });

  it.each([
    { validFrom: "2026-06-01", validThrough: "2026-09-30" },
    { hoursAvailable: { dayOfWeek: "Monday" } },
    { description: "In summer" },
  ])("refuses a feature with a condition", (condition) => {
    const feature = { name: "Outdoor seating", value: true, ...condition };
    expect(facts({ amenityFeature: feature })).toEqual({
      facts: {},
      unreadable: ["seating"],
    });
  });

  it("reads diets stated for the venue, not for one dish", () => {
    expect(
      facts({
        suitableForDiet: ["https://schema.org/VeganDiet", "LowFatDiet"],
        hasMenu: {
          url: "/menu",
          hasMenuItem: { suitableForDiet: "HalalDiet" },
        },
      }).facts,
    ).toEqual({ dietary: ["vegan"], menuUrl: `${SITE}menu` });
  });

  it("reads a diet repeated without end in good time", () => {
    const suitableForDiet = Array(60_000).fill("https://schema.org/VeganDiet");
    expect(facts({ suitableForDiet }).facts).toEqual({ dietary: ["vegan"] });
  });

  it.each<[unknown, object]>([
    [true, { reservations: "accepted" }],
    ["No", { reservations: "not_taken" }],
    [
      "https://book.example/casa",
      {
        reservations: "accepted",
        booking: { url: "https://book.example/casa" },
      },
    ],
  ])("reads acceptsReservations %s", (acceptsReservations, expected) => {
    expect(facts({ acceptsReservations })).toEqual({
      facts: expected,
      unreadable: [],
    });
  });

  it("reads a reserve action as a link and nothing more", () => {
    const potentialAction = {
      "@type": "ReserveAction",
      target: { urlTemplate: "https://book.example/casa" },
    };
    expect(facts({ potentialAction }).facts).toEqual({
      booking: { url: "https://book.example/casa" },
    });
    expect(facts({ potentialAction, acceptsReservations: false })).toEqual({
      facts: {},
      unreadable: ["booking", "reservations"],
    });
  });

  it.each([
    "http://casa-exemplo.example/menu",
    "//evil.example/menu",
    "javascript:alert(1)",
    "https://user:pass@casa-exemplo.example/menu",
    "https://casa-exemplo.example:8443/menu",
    "https://casa-exemplo.example/{lang}/menu",
    "See our menu",
    42,
  ])("refuses the menu link %s", (menu) => {
    expect(facts({ menu })).toEqual({ facts: {}, unreadable: ["menuUrl"] });
  });

  it("refuses two different menus", () => {
    expect(facts({ hasMenu: ["/lunch", "/dinner"] }).unreadable).toEqual([
      "menuUrl",
    ]);
  });

  it("reads a price only when the page says it is per person", () => {
    const price = {
      minPrice: "20",
      maxPrice: 35.5,
      priceCurrency: "EUR",
      unitText: "per person",
    };
    expect(facts({ makesOffer: { priceSpecification: price } }).facts).toEqual({
      costPerPerson: { min: 20, max: 35.5, currency: "EUR" },
    });
    expect(facts({ makesOffer: { ...price, unitText: "table" } })).toEqual({
      facts: {},
      unreadable: [],
    });
    for (const makesOffer of [
      { ...price, minPrice: "20,50" },
      { ...price, maxPrice: undefined },
      { ...price, minPrice: 50 },
      { ...price, priceCurrency: undefined },
      { ...price, validThrough: "2026-01-01" },
      { priceSpecification: price, itemOffered: { name: "Tasting menu" } },
      [price, { ...price, minPrice: 10 }],
    ])
      expect(facts({ makesOffer })).toEqual({
        facts: {},
        unreadable: ["costPerPerson"],
      });
  });

  it("does not guess a price level from symbols or a range", () => {
    for (const priceRange of ["$$", "€10-20", "cheap"])
      expect(facts({ priceRange })).toEqual({
        facts: {},
        unreadable: ["priceLevel"],
      });
  });

  it("reads how long a visit takes", () => {
    expect(facts({ timeRequired: "PT1H30M" }).facts).toEqual({
      visitMinutes: { min: 90, max: 90 },
    });
    const property = { name: "Visit duration", minValue: 1, maxValue: 2 };
    expect(
      facts({ additionalProperty: { ...property, unitCode: "HUR" } }).facts,
    ).toEqual({ visitMinutes: { min: 60, max: 120 } });
    expect(facts({ additionalProperty: property }).unreadable).toEqual([
      "visitMinutes",
    ]);
    expect(facts({ timeRequired: "about an hour" }).unreadable).toEqual([
      "visitMinutes",
    ]);
  });

  it.each([
    { description: "Only for groups of ten or more" },
    { validThrough: "2027-01-31" },
    { valueReference: { name: "Tasting menu" } },
  ])("refuses a visit length with a condition: %o", (condition) => {
    const property = {
      "@type": "PropertyValue",
      name: "Visit duration",
      value: 30,
      unitCode: "MIN",
    };
    expect(facts({ additionalProperty: property }).facts).toEqual({
      visitMinutes: { min: 30, max: 30 },
    });
    expect(
      facts({ additionalProperty: { ...property, ...condition } }),
    ).toEqual({ facts: {}, unreadable: ["visitMinutes"] });
  });

  it("never throws and never changes what it reads", () => {
    const keys = [
      "openingHours",
      "openingHoursSpecification",
      "specialOpeningHoursSpecification",
      "amenityFeature",
      "suitableForDiet",
      "hasMenu",
      "acceptsReservations",
      "potentialAction",
      "makesOffer",
      "additionalProperty",
      "timeRequired",
      "geo",
      "address",
      "url",
      "@type",
    ];
    fc.assert(
      fc.property(
        fc.dictionary(fc.constantFrom(...keys), fc.jsonValue()),
        (fields) => {
          const page = restaurant(fields);
          const result = read(page);
          expect(read(page)).toEqual(result);
          if ("problem" in result) return;
          expect(() =>
            normalizeVenueFacts(
              {
                source: "official",
                sourceUrl: SITE,
                observedAt: 1,
                facts: result.facts,
              },
              { timezone: "Europe/Lisbon" },
            ),
          ).not.toThrow();
        },
      ),
    );
  });
});
