import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  acceptsValue,
  decide,
  type FieldObservation,
  fieldsFor,
  type ProvenanceSource,
  type ProvenanceView,
} from "./fieldProvenance";
import { DIETARY, isDetailField, validDetail } from "./placeDetailsFields";
import { RECOMMENDATION_WORDS } from "./placeVocab";
import { normalizeVenueDrafts, type VenueDraftProposal } from "./venueDrafts";
import { normalizeVenueFacts, type VenueFactProposal } from "./venueFacts";

const VENUE = { timezone: "Europe/Lisbon" };

function freeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Reflect.ownKeys(value).forEach((key) =>
      freeze((value as Record<PropertyKey, unknown>)[key]),
    );
  }
  return value;
}

const ranges = fc
  .uniqueArray(fc.integer({ min: 0, max: 1439 }), {
    minLength: 1,
    maxLength: 6,
  })
  .chain((starts) => {
    const opens = starts.toSorted((a, b) => a - b);
    return fc
      .tuple(
        ...opens.map((start, i) =>
          fc.integer({ min: start + 1, max: opens[i + 1] ?? start + 1440 }),
        ),
      )
      .map((closes) =>
        opens.map((start, i) => ({ opens: start, closes: closes[i] })),
      );
  });

const day = fc.oneof(
  fc.constant({ state: "closed" as const }),
  ranges.map((some) => ({ state: "open" as const, ranges: some })),
);

const week = fc
  .tuple(day, day, day, day, day, day, day)
  .map((days) => days.map((said, i) => ({ day: i + 1, ...said })));

const dates = fc
  .uniqueArray(fc.integer({ min: 0, max: 400 }), { maxLength: 5 })
  .chain((offsets) =>
    fc.tuple(
      ...offsets.map((offset) =>
        day.map((said) => ({
          date: new Date(Date.UTC(2026, 11, 1 + offset))
            .toISOString()
            .slice(0, 10),
          ...said,
        })),
      ),
    ),
  );

const hours = fc.record(
  { weekly: week, exceptions: dates },
  { requiredKeys: ["weekly"] },
);

const words = <T extends string>(list: readonly T[]) =>
  fc.array(fc.constantFrom(...list), { minLength: 1, maxLength: 8 });

const facts = fc.record(
  {
    hours,
    priceLevel: fc.constantFrom(1, 2, 3, 4),
    costPerPerson: fc
      .tuple(fc.nat(500), fc.nat(500))
      .map(([min, more]) => ({ min, max: min + more, currency: "EUR" })),
    visitMinutes: fc
      .tuple(fc.integer({ min: 1, max: 700 }), fc.nat(700))
      .map(([min, more]) => ({ min, max: min + more })),
    dietary: words(DIETARY),
    walkIns: fc.boolean(),
    seating: fc.record({ outdoor: fc.boolean() }),
  },
  { requiredKeys: [] },
);

const observed = (said: unknown) => ({
  source: "official",
  sourceUrl: "https://cafe.example",
  observedAt: 100,
  facts: said,
});

const draftOf = (said: Record<string, unknown>) => ({
  source: "ai_draft",
  sourceKind: "open_data",
  sourceUrl: "https://cafe.example",
  observedAt: 100,
  confidence: 0.5,
  ...said,
});

const drafts = fc.record(
  {
    words: fc.record(
      {
        vibes: words(RECOMMENDATION_WORDS.vibes),
        occasions: words(RECOMMENDATION_WORDS.occasions),
        groups: words(RECOMMENDATION_WORDS.groups),
      },
      { requiredKeys: [] },
    ),
    texts: fc.uniqueArray(
      fc.record({
        locale: fc.constantFrom("en", "de", "ja"),
        summary: fc.constantFrom("Calm  room", " Pale wood ", "Cafe\u0301"),
      }),
      { selector: ({ locale }) => locale },
    ),
  },
  { requiredKeys: [] },
);

type StoredHours = {
  weekly: { day: number; ranges: unknown[] }[];
  exceptions?: { date: string; ranges: unknown[] }[];
};

const said = (list: unknown[]) =>
  list.length > 0 ? { state: "open", ranges: list } : { state: "closed" };

function spoken(value: StoredHours) {
  return {
    weekly: [1, 2, 3, 4, 5, 6, 7].map((number) => ({
      day: number,
      ...said(value.weekly.find((row) => row.day === number)?.ranges ?? []),
    })),
    exceptions: (value.exceptions ?? []).map((row) => ({
      ...row,
      ...said(row.ranges),
    })),
  };
}

type Said = { state: string; ranges?: { opens: number; closes: number }[] };

function overlaps({ ranges: today = [] }: Said, { ranges: next = [] }: Said) {
  return (
    today.length > 0 &&
    next.length > 0 &&
    Math.max(...today.map(({ closes }) => closes)) - 1440 >
      Math.min(...next.map(({ opens }) => opens))
  );
}

function valuesOf(proposal: VenueFactProposal | null): Record<string, unknown> {
  return Object.assign(
    {},
    ...(proposal?.groups ?? []).map(({ values }) => values),
  );
}

function expectStorable(proposal: VenueFactProposal | null) {
  for (const { field, values } of proposal?.groups ?? [])
    for (const [key, value] of Object.entries(values)) {
      expect(fieldsFor(field)).toContain(key);
      expect(acceptsValue(key, value)).toBe(true);
      if (isDetailField(key)) expect(validDetail(key, value)).toBe(true);
    }
}

describe("normalizing facts", () => {
  it("gives the same storable answer every time, in any order, and changes no input", () => {
    fc.assert(
      fc.property(facts, (some) => {
        const input = freeze(observed(some));
        const first = normalizeVenueFacts(input, VENUE);
        expect(normalizeVenueFacts(input, VENUE)).toEqual(first);
        const reversed = {
          ...Object.fromEntries(Object.entries(some).reverse()),
          ...(some.hours
            ? {
                hours: {
                  weekly: some.hours.weekly.toReversed(),
                  ...(some.hours.exceptions
                    ? { exceptions: some.hours.exceptions.toReversed() }
                    : {}),
                },
              }
            : {}),
        };
        expect(normalizeVenueFacts(observed(reversed), VENUE).proposal).toEqual(
          first.proposal,
        );
        expectStorable(first.proposal);
        expect(
          first.rejections.filter(({ field }) => !field.startsWith("hours")),
        ).toEqual([]);
      }),
    );
  });

  it("changes nothing the second time", () => {
    fc.assert(
      fc.property(facts, (some) => {
        const { proposal } = normalizeVenueFacts(observed(some), VENUE);
        const values = valuesOf(proposal);
        const again = {
          ...values,
          ...(values.hours
            ? { hours: spoken(values.hours as StoredHours) }
            : {}),
        };
        expect(normalizeVenueFacts(observed(again), VENUE).proposal).toEqual(
          proposal,
        );
      }),
    );
  });

  it("opens the venue exactly when the source said, or not at all", () => {
    fc.assert(
      fc.property(week, (weekly) => {
        const { proposal, rejections } = normalizeVenueFacts(
          observed({ hours: { weekly } }),
          VENUE,
        );
        const spill = weekly.some((row, i) =>
          overlaps(row, weekly[(i + 1) % 7]),
        );
        const openDays = weekly.filter(({ state }) => state === "open");
        if (spill || openDays.length === 0) {
          expect(proposal).toBeNull();
          expect(rejections).toHaveLength(1);
        } else
          expect(valuesOf(proposal).hours).toEqual({
            weekly: openDays.map((row) => ({
              day: row.day,
              ranges: "ranges" in row ? row.ranges : [],
            })),
          });
      }),
    );
  });

  it("never throws, and proposes only what storage accepts, for any input", () => {
    const key = fc.constantFrom(
      "hours",
      "priceLevel",
      "costPerPerson",
      "visitMinutes",
      "dietary",
      "accessibility",
      "seating",
      "reservations",
      "walkIns",
      "booking",
      "menuUrl",
      "name",
      "__proto__",
    );
    const near = fc.oneof(
      fc.anything(),
      fc.record({ min: fc.double(), max: fc.double(), currency: fc.string() }),
      fc.record({ weekly: fc.anything(), exceptions: fc.anything() }),
      fc.record({ url: fc.webUrl(), provider: fc.string() }),
    );
    fc.assert(
      fc.property(fc.dictionary(key, near), fc.anything(), (some, junk) => {
        expectStorable(normalizeVenueFacts(observed(some), VENUE).proposal);
        expect(normalizeVenueFacts(junk, VENUE).proposal).toBeNull();
      }),
      { numRuns: 300 },
    );
  });
});

describe("normalizing drafts", () => {
  it("gives the same unreviewed answer every time and changes no input", () => {
    fc.assert(
      fc.property(drafts, (some) => {
        const input = freeze(draftOf(some));
        const { proposal, rejections } = normalizeVenueDrafts(input);
        expect(rejections).toEqual([]);
        expect(normalizeVenueDrafts(input).proposal).toEqual(proposal);
        if (proposal === null) return;
        const { review, ...again } = proposal;
        expect(review).toBe("unreviewed");
        expect(normalizeVenueDrafts(again).proposal).toEqual(proposal);
      }),
    );
  });

  it("never throws, and lets only listed words through, for any input", () => {
    const known: string[] = Object.values(RECOMMENDATION_WORDS).flat();
    const word = fc.oneof(fc.constantFrom(...known), fc.string());
    const lists = fc.dictionary(
      fc.constantFrom(...Object.keys(RECOMMENDATION_WORDS), "dietary"),
      fc.oneof(fc.array(word), fc.anything()),
    );
    const texts = fc.array(
      fc.oneof(
        fc.anything(),
        fc.record({ locale: fc.constant("en"), summary: fc.string() }),
      ),
    );
    fc.assert(
      fc.property(lists, texts, fc.anything(), (some, prose, junk) => {
        expect(normalizeVenueDrafts(junk).proposal).toBeNull();
        const { proposal } = normalizeVenueDrafts(
          draftOf({ words: some, texts: prose }),
        );
        for (const [list, held] of Object.entries(proposal?.words ?? {}))
          for (const each of held)
            expect(
              RECOMMENDATION_WORDS[list as keyof typeof RECOMMENDATION_WORDS],
            ).toContain(each);
        for (const { summary } of proposal?.texts ?? [])
          expect(summary).not.toMatch(/[\p{N}\p{Sc}]/u);
      }),
      { numRuns: 300 },
    );
  });
});

const RANK: Record<Exclude<ProvenanceSource, "apple">, number> = {
  editor: 1,
  official: 2,
  overture: 3,
  foursquare: 3,
  community: 4,
  ai_draft: 5,
};

const existing: fc.Arbitrary<ProvenanceView | null> = fc.option(
  fc
    .record({
      source: fc.constantFrom(...(Object.keys(RANK) as (keyof typeof RANK)[])),
      observedAt: fc.integer({ min: 50, max: 150 }),
    })
    .map((row) => ({
      ...row,
      summary: "kept",
      ...(row.source === "editor" ? { locked: true as const } : {}),
    })),
);

const factObservations = (proposal: VenueFactProposal): FieldObservation[] =>
  proposal.groups.map((group) => ({
    source: proposal.source,
    observedAt: proposal.observedAt,
    sourceUrl: proposal.sourceUrl,
    ...group,
  }));

const draftObservations = (
  proposal: VenueDraftProposal,
): FieldObservation[] => {
  const shared = {
    source: proposal.source,
    observedAt: proposal.observedAt,
    sourceUrl: proposal.sourceUrl,
    confidence: proposal.confidence,
    values: {},
  };
  return [
    {
      ...shared,
      field: "attributes",
      draft: Object.values(proposal.words).flat(),
    },
    ...proposal.texts.map(({ locale, summary }) => ({
      ...shared,
      field: `text:${locale}`,
      summary,
    })),
  ];
};

describe("a proposal under the provenance rules", () => {
  it("never replaces a lock, a stronger source or a newer reading", () => {
    fc.assert(
      fc.property(facts, existing, (some, row) => {
        const { proposal } = normalizeVenueFacts(observed(some), VENUE);
        if (proposal === null) return;
        for (const observation of factObservations(proposal)) {
          const result = decide(observation, row, {}, false);
          if (row?.locked)
            expect(result).toEqual({ kind: "refuse", reason: "locked" });
          else if (row?.source === "official" && row.observedAt > 100)
            expect(result).toEqual({
              kind: "refuse",
              reason: "stale_observation",
            });
          else expect(result.kind).toBe("apply");
        }
      }),
    );
  });

  it("waits while two equal sources disagree about the stored official value", () => {
    const { proposal } = normalizeVenueFacts(
      observed({ priceLevel: 2 }),
      VENUE,
    );
    const [observation] = proposal ? factObservations(proposal) : [];
    const row = { source: "official" as const, observedAt: 1 };
    expect(decide(observation, row, { priceLevel: 3 }, true)).toEqual({
      kind: "refuse",
      reason: "pending_conflict",
    });
    expect(
      decide(observation, { ...row, source: "overture" }, {}, true).kind,
    ).toBe("apply");
  });

  it("writes no value from a draft, whatever is stored", () => {
    fc.assert(
      fc.property(drafts, existing, (some, row) => {
        const { proposal } = normalizeVenueDrafts(draftOf(some));
        if (proposal === null) return;
        for (const observation of draftObservations(proposal)) {
          const result = decide(observation, row, {}, false);
          expect(["draft", "unchanged", "refuse"]).toContain(result.kind);
          if (row !== null && row.source !== "ai_draft")
            expect(result.kind).toBe("refuse");
          if (result.kind === "draft")
            expect(result.draft).toEqual(observation.draft ?? []);
        }
      }),
    );
  });
});
