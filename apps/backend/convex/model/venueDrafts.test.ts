import { describe, expect, it } from "vitest";

import { DETAIL_FIELD_KEYS, PLACE_FIELD_KEYS } from "./fieldProvenance";
import { DIETARY } from "./placeDetailsFields";
import { RECOMMENDATION_WORDS } from "./placeVocab";
import { normalizeVenueDrafts } from "./venueDrafts";

const draft = (extra: Record<string, unknown> = {}) => ({
  source: "ai_draft",
  sourceKind: "official_site",
  sourceUrl: "https://cafe.example/about",
  observedAt: 100,
  confidence: 0.6,
  words: { vibes: ["cozy"] },
  ...extra,
});

const reasons = (extra: Record<string, unknown>) => {
  const { proposal, rejections } = normalizeVenueDrafts(draft(extra));
  expect(proposal).toBeNull();
  return rejections.map(({ reason }) => reason);
};

const textReasons = (text: unknown) => reasons({ words: {}, texts: [text] });

describe("draft words", () => {
  it("sorts them, drops repeats and stays unreviewed", () => {
    expect(
      normalizeVenueDrafts(
        draft({
          refreshAt: 200,
          expiresAt: 300,
          words: {
            vibes: ["romantic", "cozy", "romantic"],
            occasions: ["date_night"],
            groups: ["couple"],
            dayparts: ["evening"],
          },
        }),
      ),
    ).toEqual({
      proposal: {
        review: "unreviewed",
        source: "ai_draft",
        sourceKind: "official_site",
        sourceUrl: "https://cafe.example/about",
        observedAt: 100,
        refreshAt: 200,
        expiresAt: 300,
        confidence: 0.6,
        words: {
          vibes: ["cozy", "romantic"],
          occasions: ["date_night"],
          groups: ["couple"],
          dayparts: ["evening"],
        },
        texts: [],
      },
      rejections: [],
    });
  });

  it("keeps the good lists beside a bad one", () => {
    const { proposal, rejections } = normalizeVenueDrafts(
      draft({ words: { vibes: ["cozy"], groups: ["pets"] } }),
    );
    expect(proposal?.words).toEqual({ vibes: ["cozy"] });
    expect(rejections).toEqual([
      { field: "words.groups", reason: "unknown_word" },
    ]);
  });

  it.each<[unknown, string]>([
    [{ vibes: ["Cozy"] }, "unknown_word"],
    [{ vibes: ["date_night"] }, "unknown_word"],
    [{ vibes: ["x".repeat(10_000)] }, "unknown_word"],
    [{ vibes: [] }, "empty"],
    [{ vibes: "cozy" }, "malformed"],
    [{ vibes: [1] }, "malformed"],
    [{ vibes: null }, "malformed"],
    [{ vibes: ["vegan"] }, "factual_claim"],
    [{ dietary: ["vegan"] }, "factual_claim"],
    [{ features: ["rooftop"] }, "factual_claim"],
    [{ noise: ["quiet"] }, "unknown_field"],
    [{ toString: ["cozy"] }, "unknown_field"],
    [{ approved: ["cozy"] }, "self_approval"],
    [RECOMMENDATION_WORDS, "too_many_words"],
    [[], "malformed"],
    [null, "malformed"],
  ])("refuses %j", (words, reason) => {
    expect(reasons({ words })).toEqual([reason]);
  });

  it("offers no word twice and no word that states a fact", () => {
    const words: string[] = Object.values(RECOMMENDATION_WORDS).flat();
    expect(new Set(words).size).toBe(words.length);
    expect(words.filter((word) => /[^a-z_]/.test(word))).toEqual([]);
    for (const fact of DIETARY) expect(words).not.toContain(fact);
  });
});

describe("draft texts", () => {
  it("tidies the spacing and sorts by language", () => {
    const { proposal, rejections } = normalizeVenueDrafts(
      draft({
        words: undefined,
        texts: [
          {
            locale: "pt-BR",
            summary: " Um balca\u0303o\n tranquilo ",
            description: "Madeira clara e  luz baixa.",
          },
          { locale: "en", summary: "A calm counter with one chef." },
        ],
      }),
    );
    expect(rejections).toEqual([]);
    expect(proposal?.words).toEqual({});
    expect(proposal?.texts).toEqual([
      { locale: "en", summary: "A calm counter with one chef." },
      {
        locale: "pt-BR",
        summary: "Um balcão tranquilo",
        description: "Madeira clara e luz baixa.",
      },
    ]);
  });

  it("takes a text at its limit and refuses one letter more", () => {
    const at = (key: string, length: number) =>
      normalizeVenueDrafts(
        draft({ texts: [{ locale: "en", [key]: "a".repeat(length) }] }),
      ).rejections;
    expect(at("summary", 160)).toEqual([]);
    expect(at("description", 1200)).toEqual([]);
    expect(at("summary", 161)).toEqual([
      { field: "texts.0.summary", reason: "too_long" },
    ]);
    expect(at("description", 1201)).toEqual([
      { field: "texts.0.description", reason: "too_long" },
    ]);
  });

  it.each([
    "",
    "EN",
    "xx",
    "pt",
    "en-US",
    "en-us",
    "constructor",
    1,
    undefined,
  ])("refuses the language %s", (locale) => {
    expect(textReasons({ locale, summary: "Calm." })).toEqual([
      "invalid_locale",
    ]);
  });

  it("refuses both texts when one language comes twice", () => {
    expect(
      reasons({
        words: {},
        texts: [
          { locale: "en", summary: "Calm." },
          { locale: "en", summary: "Loud." },
        ],
      }),
    ).toEqual(["duplicate_locale"]);
  });

  it.each<[unknown, string]>([
    [{ locale: "en" }, "empty"],
    [{ locale: "en", summary: " \n " }, "empty"],
    [{ locale: "en", summary: 1 }, "malformed"],
    [{ locale: "en", summary: "Calm\u0000" }, "unsafe_text"],
    [{ locale: "en", summary: "Calm\u202e" }, "unsafe_text"],
    [{ locale: "en", summary: "<b>Calm</b>" }, "unsafe_text"],
    [{ locale: "en", summary: "Calm.", tips: ["Go early"] }, "unknown_field"],
    [{ locale: "en", summary: "Calm.", hours: {} }, "factual_claim"],
    [{ locale: "en", summary: "Calm.", reviewedAt: 1 }, "self_approval"],
    ["Calm.", "malformed"],
    [null, "malformed"],
  ])("refuses %j", (text, reason) => {
    expect(textReasons(text)).toEqual([reason]);
  });

  it.each([
    ["en", "Pours until 2am."],
    ["en", "Open late every night."],
    ["en", "Closed on Mondays."],
    ["en", "Dinner for €40."],
    ["en", "Free entry on Sundays."],
    ["en", "Great vegan plates."],
    ["en", "Wheelchair friendly."],
    ["en", "A step-free entrance."],
    ["en", "Tables are always available."],
    ["en", "Walk-ins welcome."],
    ["en", "See https://cafe.example."],
    ["de", "Barrierefrei und ruhig."],
    ["de", "Sonntags geöffnet."],
    ["es", "Abierto cada noche."],
    ["fr", "Carte végétarienne."],
    ["fr", "Fermé le lundi."],
    ["pt-BR", "Entrada acessível."],
    ["ja", "毎日営業しています。"],
    ["ja", "ハラールの料理。"],
    ["ja", "ヴィーガンの料理。"],
    ["ja", "１０時から。"],
    ["ko", "예약이 필요합니다."],
  ])("refuses a fact written as prose in %s: %s", (locale, summary) => {
    expect(textReasons({ locale, summary })).toEqual(["factual_claim"]);
  });
});

it("lets ordinary prose about a place through", () => {
  const summary = "Close to the river, with an open kitchen and warm light.";
  const { proposal, rejections } = normalizeVenueDrafts(
    draft({ texts: [{ locale: "en", summary }] }),
  );
  expect(rejections).toEqual([]);
  expect(proposal?.texts).toEqual([{ locale: "en", summary }]);
});

describe("the draft itself", () => {
  it.each([
    undefined,
    null,
    "0.5",
    -0.1,
    1.1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ])("refuses a confidence of %s", (confidence) => {
    expect(reasons({ confidence })).toEqual(["invalid_confidence"]);
  });

  it.each([0, 1])("takes a confidence of %s", (confidence) => {
    expect(normalizeVenueDrafts(draft({ confidence })).proposal).toMatchObject({
      confidence,
    });
  });

  it.each([
    ["source", "editor"],
    ["source", "official"],
    ["source", undefined],
    ["sourceKind", "user_save"],
    ["sourceKind", "review"],
    ["sourceKind", undefined],
  ])("refuses a %s of %s", (key, value) => {
    expect(reasons({ [key]: value })).toEqual(["untrusted_source"]);
  });

  it.each([
    "approved",
    "locked",
    "review",
    "reviewed",
    "reviewedAt",
    "status",
    "verifiedAt",
  ])("refuses a draft that sets its own %s", (key) => {
    expect(reasons({ [key]: true })).toEqual(["self_approval"]);
  });

  it.each([...PLACE_FIELD_KEYS, ...DETAIL_FIELD_KEYS])(
    "refuses the fact %s on a draft",
    (key) => {
      expect(reasons({ [key]: "x" })).toEqual(["factual_claim"]);
      expect(reasons({ words: { [key]: ["x"] } })).toEqual(["factual_claim"]);
    },
  );

  it.each<[Record<string, unknown>, string]>([
    [{ sourceUrl: "javascript:alert(1)" }, "invalid_url"],
    [{ sourceUrl: undefined }, "invalid_url"],
    [{ observedAt: Number.NaN }, "invalid_time"],
    [{ expiresAt: -5 }, "invalid_time"],
    [{ texts: {} }, "malformed"],
    [{ prompt: "hi" }, "unknown_field"],
  ])("refuses %j", (extra, reason) => {
    expect(reasons(extra)).toEqual([reason]);
  });

  it("makes no proposal from nothing", () => {
    expect(normalizeVenueDrafts(draft({ words: {} }))).toEqual({
      proposal: null,
      rejections: [],
    });
  });
});
