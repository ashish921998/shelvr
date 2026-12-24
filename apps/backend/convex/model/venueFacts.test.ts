import { describe, expect, it } from "vitest";

import { normalizeVenueFacts } from "./venueFacts";

const VENUE = { timezone: "Europe/Lisbon" };
const LUNCH = { opens: 720, closes: 900 };
const DINNER = { opens: 1140, closes: 1380 };

type Day = {
  day: number;
  state: string;
  ranges?: { opens: number; closes: number }[];
};

const week = (...changes: Day[]): Day[] =>
  [1, 2, 3, 4, 5, 6, 7].map(
    (day) =>
      changes.find((change) => change.day === day) ?? { day, state: "closed" },
  );

const open = (day: number, ...ranges: { opens: number; closes: number }[]) => ({
  day,
  state: "open",
  ranges,
});

const observed = (
  facts: unknown,
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  source: "official",
  sourceUrl: "https://cafe.example/visit",
  observedAt: 100,
  facts,
  ...extra,
});

const normalize = (facts: unknown, extra?: Record<string, unknown>) =>
  normalizeVenueFacts(observed(facts, extra), VENUE);

const reasons = (facts: unknown, extra?: Record<string, unknown>) => {
  const { proposal, rejections } = normalize(facts, extra);
  expect(proposal).toBeNull();
  return rejections.map(({ reason }) => reason);
};

const hoursOf = (hours: unknown, extra?: Record<string, unknown>) => {
  const { proposal, rejections } = normalize({ hours }, extra);
  expect(rejections).toEqual([]);
  return proposal?.groups[0]?.values.hours;
};

describe("weekly hours", () => {
  it("keeps several ranges a day, sorts them, and leaves out the closed days", () => {
    expect(
      hoursOf({ weekly: week(open(3, LUNCH), open(1, DINNER, LUNCH)) }),
    ).toEqual({
      weekly: [
        { day: 1, ranges: [LUNCH, DINNER] },
        { day: 3, ranges: [LUNCH] },
      ],
    });
  });

  it("keeps the zone the hours are read in", () => {
    const { proposal } = normalize({ hours: { weekly: week(open(1, LUNCH)) } });
    expect(proposal?.hoursTimezone).toBe("Europe/Lisbon");
    expect(normalize({ walkIns: true }).proposal).not.toHaveProperty(
      "hoursTimezone",
    );
  });

  it("keeps a night that ends after midnight and a day that never closes", () => {
    const night = { opens: 1320, closes: 1560 };
    const allDay = { opens: 0, closes: 1440 };
    expect(hoursOf({ weekly: week(open(5, night)) })).toEqual({
      weekly: [{ day: 5, ranges: [night] }],
    });
    const everyDay = [1, 2, 3, 4, 5, 6, 7].map((day) => open(day, allDay));
    expect(hoursOf({ weekly: everyDay })).toMatchObject({
      weekly: everyDay.map(({ day, ranges }) => ({ day, ranges })),
    });
  });

  it("lets a night end when the next day opens", () => {
    const night = { opens: 1200, closes: 1440 + 720 };
    expect(
      hoursOf({ weekly: week(open(7, night), open(1, LUNCH)) }),
    ).toBeDefined();
  });

  it.each<[string, unknown, string]>([
    [
      "a day nobody read",
      week(open(1, LUNCH), { day: 2, state: "unknown" }),
      "unknown_days",
    ],
    ["a missing day", week(open(1, LUNCH)).slice(0, 6), "unknown_days"],
    ["no days", [], "unknown_days"],
    ["a week with no open day", week(), "no_open_day"],
    [
      "a day twice",
      [...week(open(1, LUNCH)), { day: 1, state: "closed" }],
      "duplicate_day",
    ],
    ["day 0", [{ day: 0, state: "closed" }], "invalid_day"],
    ["day 8", [{ day: 8, state: "closed" }], "invalid_day"],
    ["day 1.5", [{ day: 1.5, state: "closed" }], "invalid_day"],
    ["an open day with no times", week(open(1)), "contradictory_day"],
    [
      "a closed day with times",
      week({ day: 1, state: "closed", ranges: [LUNCH] }),
      "contradictory_day",
    ],
    [
      "an unknown day with times",
      week({ day: 1, state: "unknown", ranges: [LUNCH] }),
      "contradictory_day",
    ],
    [
      "a range that ends before it starts",
      week(open(1, { opens: 1320, closes: 120 })),
      "invalid_range",
    ],
    ["an empty range", week(open(1, { opens: 0, closes: 0 })), "invalid_range"],
    [
      "a range that starts the next day",
      week(open(1, { opens: 1440, closes: 1500 })),
      "invalid_range",
    ],
    [
      "a range longer than a day",
      week(open(1, { opens: 60, closes: 1501 })),
      "invalid_range",
    ],
    [
      "a fraction of a minute",
      week(open(1, { opens: 60.5, closes: 90 })),
      "invalid_range",
    ],
    [
      "overlapping ranges",
      week(open(1, LUNCH, { opens: 890, closes: 1000 })),
      "overlapping_ranges",
    ],
    ["the same range twice", week(open(1, LUNCH, LUNCH)), "overlapping_ranges"],
    [
      "a night that runs into the next day's hours",
      week(
        open(1, { opens: 1320, closes: 1560 }),
        open(2, { opens: 60, closes: 90 }),
      ),
      "overlapping_ranges",
    ],
    [
      "a Sunday night that runs into Monday",
      week(
        open(7, { opens: 1320, closes: 1560 }),
        open(1, { opens: 60, closes: 90 }),
      ),
      "overlapping_ranges",
    ],
    [
      "seven ranges in a day",
      week(
        open(
          1,
          ...[0, 1, 2, 3, 4, 5, 6].map((i) => ({
            opens: i * 100,
            closes: i * 100 + 50,
          })),
        ),
      ),
      "too_many_ranges",
    ],
    [
      "a time that is not finite",
      week(open(1, { opens: 0, closes: Number.POSITIVE_INFINITY })),
      "not_finite",
    ],
    ["a word for a day", [{ day: "Monday", state: "closed" }], "malformed"],
    ["an unknown state", [{ day: 1, state: "maybe" }], "malformed"],
    [
      "an unknown key inside a range",
      week({
        ...open(1),
        ranges: [{ ...LUNCH, zone: "UTC" } as typeof LUNCH],
      }),
      "unknown_field",
    ],
    ["a week that is not a list", { 1: LUNCH }, "malformed"],
  ])("refuses %s", (_, weekly, reason) => {
    expect(reasons({ hours: { weekly } })).toEqual([reason]);
  });

  it("names where the problem is", () => {
    const weekly = week(open(1, LUNCH), open(2, { opens: 5, closes: 1 }));
    expect(normalize({ hours: { weekly } }).rejections).toEqual([
      { field: "hours.weekly.1", reason: "invalid_range" },
    ]);
  });
});

describe("holiday hours", () => {
  const weekly = week(
    open(4, { opens: 1080, closes: 1440 + 120 }),
    open(5, LUNCH),
  );
  const holiday = (...exceptions: unknown[]) => ({
    hours: { weekly, exceptions },
  });

  it("keeps closed days, other hours and notes, by date", () => {
    expect(
      hoursOf({
        weekly,
        exceptions: [
          { date: "2027-01-01", state: "open", ranges: [DINNER] },
          {
            date: "2026-12-25",
            state: "closed",
            note: " Closed.\n👩\u200d🍳 ",
          },
          { date: "2028-02-29", state: "closed" },
        ],
      }),
    ).toMatchObject({
      exceptions: [
        { date: "2026-12-25", ranges: [], note: "Closed. 👩\u200d🍳" },
        { date: "2027-01-01", ranges: [DINNER] },
        { date: "2028-02-29", ranges: [] },
      ],
    });
  });

  it("drops an empty list of holidays", () => {
    expect(hoursOf({ weekly, exceptions: [] })).not.toHaveProperty(
      "exceptions",
    );
  });

  it.each<[string, unknown[], string]>([
    [
      "a day that is not in the calendar",
      [{ date: "2026-02-30", state: "closed" }],
      "invalid_date",
    ],
    [
      "29 February in a common year",
      [{ date: "2027-02-29", state: "closed" }],
      "invalid_date",
    ],
    [
      "a holiday with no year",
      [{ date: "12-25", state: "closed" }],
      "invalid_date",
    ],
    [
      "a date in another order",
      [{ date: "25/12/2026", state: "closed" }],
      "invalid_date",
    ],
    [
      "a date with a time",
      [{ date: "2026-12-25T00:00", state: "closed" }],
      "invalid_date",
    ],
    [
      "a date twice",
      [
        { date: "2026-12-25", state: "closed" },
        { date: "2026-12-25", state: "closed" },
      ],
      "duplicate_date",
    ],
    [
      "holiday hours that may vary",
      [{ date: "2026-12-25", state: "unknown", note: "May vary" }],
      "unknown_exception",
    ],
    [
      "an open holiday with no times",
      [{ date: "2026-12-25", state: "open" }],
      "contradictory_day",
    ],
    [
      "a blank note",
      [{ date: "2026-12-25", state: "closed", note: "  " }],
      "invalid_note",
    ],
    [
      "a note with a hidden character",
      [{ date: "2026-12-25", state: "closed", note: "a\u0000b" }],
      "invalid_note",
    ],
    [
      "a very long note",
      [{ date: "2026-12-25", state: "closed", note: "a".repeat(201) }],
      "invalid_note",
    ],
    [
      "a holiday that opens inside the night before",
      [
        {
          date: "2026-12-25",
          state: "open",
          ranges: [{ opens: 60, closes: 90 }],
        },
      ],
      "overlapping_ranges",
    ],
    [
      "a holiday night that runs into the next day",
      [
        {
          date: "2026-12-31",
          state: "open",
          ranges: [{ opens: 1080, closes: 1440 + 721 }],
        },
      ],
      "overlapping_ranges",
    ],
    [
      "61 holidays",
      Array.from({ length: 61 }, (_, i) => ({
        date: new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10),
        state: "closed",
      })),
      "too_many_exceptions",
    ],
  ])("refuses the hours for %s", (_, exceptions, reason) => {
    expect(reasons(holiday(...exceptions))).toEqual([reason]);
  });

  it("checks a holiday against the holiday beside it, not the usual day", () => {
    const night = { opens: 1080, closes: 1440 + 721 };
    expect(
      hoursOf({
        weekly,
        exceptions: [
          { date: "2026-12-31", state: "open", ranges: [night] },
          { date: "2027-01-01", state: "closed" },
        ],
      }),
    ).toBeDefined();
  });

  it("checks a Monday holiday against Sunday night", () => {
    const early = { opens: 60, closes: 90 };
    expect(
      reasons({
        hours: {
          weekly: week(open(7, { opens: 1320, closes: 1560 })),
          exceptions: [{ date: "2026-12-28", state: "open", ranges: [early] }],
        },
      }),
    ).toEqual(["overlapping_ranges"]);
  });

  it("does not take holidays alone for a week", () => {
    expect(
      reasons({
        hours: {
          weekly: [],
          exceptions: [{ date: "2026-12-25", state: "closed" }],
        },
      }),
    ).toEqual(["unknown_days"]);
  });
});

describe("the zone of the hours", () => {
  const hours = { weekly: week(open(1, LUNCH)) };

  it.each([undefined, "", "Europe/Lisbno", "+01:00", "GMT+1"])(
    "refuses hours for a venue in zone %s, and keeps the other facts",
    (timezone) => {
      const result = normalizeVenueFacts(observed({ hours, walkIns: true }), {
        timezone,
      });
      expect(result.rejections).toEqual([
        { field: "hours", reason: "timezone_unknown" },
      ]);
      expect(result.proposal?.groups).toEqual([
        { field: "booking", values: { walkIns: true } },
      ]);
    },
  );

  it.each([
    ["Europe/Madrid", "timezone_mismatch"],
    ["UTC", "timezone_mismatch"],
    ["+00:00", "timezone_unknown"],
    ["local time", "timezone_unknown"],
    [0, "timezone_unknown"],
    [null, "timezone_unknown"],
  ])("does not convert hours stated in %s", (timezone, reason) => {
    expect(reasons({ hours }, { timezone })).toEqual([reason]);
  });

  it("accepts the venue's own zone, under either of its names", () => {
    expect(hoursOf(hours, { timezone: "Europe/Lisbon" })).toBeDefined();
    const result = normalizeVenueFacts(
      observed({ hours }, { timezone: "Asia/Kolkata" }),
      { timezone: "Asia/Calcutta" },
    );
    expect(result.proposal?.hoursTimezone).toBe("Asia/Calcutta");
  });
});

describe("other official facts", () => {
  it("groups every supported fact as provenance does", () => {
    const { proposal, rejections, unknown } = normalize({
      walkIns: false,
      menuUrl: " https://cafe.example/menu ",
      booking: { url: "https://book.example/cafe", provider: " Example " },
      reservations: "not_taken",
      priceLevel: 4,
      costPerPerson: { min: 0, max: 0, currency: "EUR" },
      visitMinutes: { min: 30, max: 30 },
      dietary: ["vegan", "halal", "vegan"],
      accessibility: { stepFreeEntrance: false },
      seating: { indoor: undefined, outdoor: true },
    });
    expect(rejections).toEqual([]);
    expect(unknown).toEqual([]);
    expect(proposal).toEqual({
      source: "official",
      sourceUrl: "https://cafe.example/visit",
      observedAt: 100,
      groups: [
        {
          field: "booking",
          values: {
            menuUrl: "https://cafe.example/menu",
            booking: { url: "https://book.example/cafe", provider: "Example" },
            reservations: "not_taken",
            walkIns: false,
          },
        },
        {
          field: "price",
          values: {
            priceLevel: 4,
            costPerPerson: { min: 0, max: 0, currency: "EUR" },
          },
        },
        {
          field: "attributes",
          values: {
            visitMinutes: { min: 30, max: 30 },
            seating: { outdoor: true },
            accessibility: { stepFreeEntrance: false },
            dietary: ["halal", "vegan"],
          },
        },
      ],
    });
    const attributes = proposal?.groups[2]?.values;
    expect(attributes?.seating).not.toHaveProperty("indoor");
    expect(attributes?.accessibility).not.toHaveProperty("accessibleRestroom");
  });

  it("reads minus zero as zero", () => {
    const { proposal } = normalize({
      costPerPerson: { min: -0, max: 5, currency: "EUR" },
    });
    expect(proposal?.groups[0]?.values.costPerPerson).toEqual({
      min: 0,
      max: 5,
      currency: "EUR",
    });
  });

  it("lists what is unknown and proposes nothing for it", () => {
    expect(
      normalize({ walkIns: "unknown", hours: "unknown", dietary: undefined }),
    ).toEqual({
      proposal: null,
      unknown: ["hours", "walkIns"],
      rejections: [],
    });
  });

  it("keeps the good facts beside a bad one", () => {
    const result = normalize({ priceLevel: 9, walkIns: true });
    expect(result.proposal?.groups).toEqual([
      { field: "booking", values: { walkIns: true } },
    ]);
    expect(result.rejections).toEqual([
      { field: "priceLevel", reason: "out_of_range" },
    ]);
  });

  it.each<[string, unknown, string]>([
    ["priceLevel", 0, "out_of_range"],
    ["priceLevel", 5, "out_of_range"],
    ["priceLevel", 2.5, "out_of_range"],
    ["priceLevel", "$$", "malformed"],
    ["priceLevel", Number.NaN, "not_finite"],
    ["priceLevel", null, "cannot_clear"],
    ["costPerPerson", { min: -1, max: 5, currency: "EUR" }, "out_of_range"],
    ["costPerPerson", { min: 9, max: 5, currency: "EUR" }, "out_of_range"],
    ["costPerPerson", { max: 5, currency: "EUR" }, "malformed"],
    ["costPerPerson", { min: 1, max: 5 }, "malformed"],
    ["costPerPerson", { min: 1, max: 5, currency: "€" }, "invalid_currency"],
    ["costPerPerson", { min: 1, max: 5, currency: "eur" }, "invalid_currency"],
    ["costPerPerson", { min: 1, max: 5, currency: "EURO" }, "invalid_currency"],
    [
      "costPerPerson",
      { min: 1, max: Number.POSITIVE_INFINITY, currency: "EUR" },
      "not_finite",
    ],
    ["visitMinutes", { min: 0, max: 10 }, "out_of_range"],
    ["visitMinutes", { min: 60, max: 30 }, "out_of_range"],
    ["visitMinutes", { min: 1, max: 1441 }, "out_of_range"],
    ["visitMinutes", { min: 60 }, "malformed"],
    ["dietary", [], "empty"],
    ["dietary", ["tasty"], "unknown_word"],
    ["dietary", ["Vegan"], "unknown_word"],
    ["dietary", "vegan", "malformed"],
    ["dietary", [["vegan"]], "malformed"],
    ["accessibility", {}, "empty"],
    ["accessibility", { stepFreeEntrance: "yes" }, "malformed"],
    ["accessibility", { elevator: true }, "unknown_field"],
    ["seating", { outdoor: undefined }, "empty"],
    ["seating", { outdoor: null }, "malformed"],
    ["seating", [true], "malformed"],
    ["reservations", "maybe", "malformed"],
    ["walkIns", "false", "malformed"],
    ["walkIns", 0, "malformed"],
    ["booking", { url: "javascript:alert(1)" }, "invalid_url"],
    ["booking", { url: "https://a:b@book.example" }, "invalid_url"],
    ["booking", { provider: "Example" }, "malformed"],
    [
      "booking",
      { url: "https://book.example", provider: "a".repeat(61) },
      "invalid_value",
    ],
    [
      "booking",
      { url: "https://book.example", phone: "1" },
      "unsupported_field",
    ],
    [
      "booking",
      { url: "https://book.example", provider: "a\u202eb" },
      "invalid_value",
    ],
    ["menuUrl", "cafe.example/menu", "invalid_url"],
    ["menuUrl", "https://cafe.example/\nmenu", "invalid_url"],
    ["menuUrl", `https://cafe.example/${"a".repeat(500)}`, "invalid_url"],
    ["website", "https://cafe.example", "unsupported_field"],
    ["phone", "+351210000000", "unsupported_field"],
    ["operatingStatus", "closed", "unsupported_field"],
    ["name", "Cafe", "unsupported_field"],
    ["availableTonight", true, "unknown_field"],
    ["constructor", true, "unknown_field"],
    ["verifiedAt", 1, "self_approval"],
  ])("refuses %s when it is %j", (key, value, reason) => {
    expect(reasons({ [key]: value })).toEqual([reason]);
  });
});

describe("where a fact came from", () => {
  const facts = { walkIns: true };

  it("keeps the page and the times it was given, and adds none", () => {
    expect(
      normalize(facts, { refreshAt: 200, expiresAt: 300 }).proposal,
    ).toMatchObject({ observedAt: 100, refreshAt: 200, expiresAt: 300 });
    const { proposal } = normalize(facts);
    expect(Object.keys(proposal ?? {}).sort()).toEqual([
      "groups",
      "observedAt",
      "source",
      "sourceUrl",
    ]);
  });

  it.each([
    "editor",
    "overture",
    "foursquare",
    "community",
    "ai_draft",
    "apple",
    "google",
    "Official",
    undefined,
  ])("refuses facts from %s", (source) => {
    expect(reasons(facts, { source })).toEqual(["untrusted_source"]);
  });

  it.each<[Record<string, unknown>, string]>([
    [{ sourceUrl: undefined }, "invalid_url"],
    [{ sourceUrl: "file:///etc/hosts" }, "invalid_url"],
    [{ sourceUrl: "https://user:pass@cafe.example" }, "invalid_url"],
    [{ observedAt: undefined }, "invalid_time"],
    [{ observedAt: -1 }, "invalid_time"],
    [{ observedAt: Number.NaN }, "invalid_time"],
    [{ observedAt: "2026-12-24" }, "invalid_time"],
    [{ expiresAt: Number.POSITIVE_INFINITY }, "invalid_time"],
    [{ refreshAt: null }, "invalid_time"],
    [{ locked: true }, "self_approval"],
    [{ confidence: 1 }, "unknown_field"],
    [{ placeId: "places:1" }, "unknown_field"],
    [{ facts: null }, "malformed"],
    [{ facts: [] }, "malformed"],
  ])("refuses everything for %j", (extra, reason) => {
    expect(reasons({ ...facts }, extra)).toEqual([reason]);
  });

  it.each([null, undefined, "facts", 1, []])(
    "refuses an observation that is %j",
    (input) => {
      expect(normalizeVenueFacts(input, VENUE)).toEqual({
        proposal: null,
        unknown: [],
        rejections: [{ field: "", reason: "malformed" }],
      });
    },
  );

  it("cuts a very long unknown key", () => {
    const [rejection] = normalize({ ["k".repeat(5000)]: 1 }).rejections;
    expect(rejection?.field).toHaveLength(80);
  });
});
