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
    [{ locale: "en", summary: "Great ve\u200dgan plates." }, "unsafe_text"],
    [{ locale: "en", summary: "Calm\ud800" }, "unsafe_text"],
    [{ locale: "en", summary: "Calm\ue000" }, "unsafe_text"],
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
    ["es", "Entrada gratuita."],
    ["es", "Conciertos gratuitos."],
    ["pt-BR", "Acesso gratuito."],
    ["en", "Open til midnight."],
    ["en", "Open 'til late."],
    ["en", "Open ’til late."],
    ["de", "Tischreservierung nötig."],
    ["es", "Reserve su mesa."],
    ["es", "Reservación necesaria."],
    ["fr", "Réservez votre table."],
    ["fr", "Spectacles gratuits."],
    ["fr", "La gratuité du lieu."],
    ["pt-BR", "Custa dez reais."],
    ["pt-BR", "Cinco reais."],
    ["pt-BR", "Acessibilidade para todos."],
    ["ja", "車イス対応です。"],
    ["ja", "夜に開きます。"],
    ["ko", "오십 원입니다."],
    ["en", "Step free throughout."],
    ["en", "The kitchen shuts early."],
    ["en", "Reserve a table."],
    ["fr", "Ouvert jusqu'à minuit."],
    ["fr", "Ouvert tard."],
    ["fr", "Fermeture le lundi."],
    ["fr", "Les cuisines ferment tard."],
    ["fr", "Pensez à réserver."],
    ["es", "Abierto por la noche."],
    ["es", "Está abierto ahora."],
    ["es", "Hay que reservar."],
    ["pt-BR", "Aberto à noite."],
    ["pt-BR", "Reserve sua mesa."],
    ["en", "Dinner for €40."],
    ["en", "See www.cafe.example."],
    ["en", "Write to hi@cafe.example."],
    ["en", "See https:cafe."],
    ["en", "Great vegan plates."],
    ["en", "A vegetarian menu."],
    ["en", "All halal."],
    ["en", "A kosher kitchen."],
    ["en", "Gluten free cakes."],
    ["en", "Wheelchair friendly."],
    ["en", "A step-free entrance."],
    ["en", "Fully accessible."],
    ["en", "Free entry."],
    ["en", "Free of charge."],
    ["en", "Entry is free."],
    ["en", "Dinner costs forty euros."],
    ["en", "A ten dollar lunch."],
    ["en", "Always open."],
    ["en", "Now open."],
    ["en", "Open late."],
    ["en", "Opens daily."],
    ["en", "Opening hours vary."],
    ["en", "Open Monday to Friday."],
    ["en", "Closed on Mondays."],
    ["en", "Closes early."],
    ["en", "They close at midnight."],
    ["en", "Shut on Mondays."],
    ["en", "Reservations needed."],
    ["en", "Booking is a must."],
    ["en", "Book ahead."],
    ["en", "Tables are bookable."],
    ["en", "Walk-ins welcome."],
    ["en", "Tables are always available."],
    ["de", "Barrierefrei und ruhig."],
    ["de", "Rollstuhlgerecht."],
    ["de", "Koscher."],
    ["de", "Eintritt frei."],
    ["de", "Freier Eintritt."],
    ["de", "Kostenlos."],
    ["de", "Hauptgerichte für zwanzig Euro."],
    ["de", "Sonntags geöffnet."],
    ["de", "Öffnet um acht Uhr."],
    ["de", "Lange Öffnungszeiten."],
    ["de", "Montags geschlossen."],
    ["de", "Schließt um Mitternacht."],
    ["de", "Bitte reservieren."],
    ["de", "Tische verfügbar."],
    ["es", "Entrada libre."],
    ["es", "Agua gratis."],
    ["es", "Cuesta veinte dólares."],
    ["es", "Cuesta cien pesos."],
    ["es", "Abre todos los días."],
    ["es", "Cierra los lunes."],
    ["es", "Cerrado los lunes."],
    ["es", "Abierto todos los días."],
    ["es", "Con silla de ruedas."],
    ["es", "Es accesible."],
    ["es", "Mejor con reserva."],
    ["es", "Mesas disponibles."],
    ["fr", "Carte végétarienne."],
    ["fr", "Plats végans."],
    ["fr", "Viande casher."],
    ["fr", "Viande cacher."],
    ["fr", "Pour fauteuil roulant."],
    ["fr", "Entrée libre."],
    ["fr", "Café gratuit."],
    ["fr", "Ouvre tous les jours."],
    ["fr", "Ouvert le dimanche."],
    ["fr", "Fermé le lundi."],
    ["fr", "Ferme à minuit."],
    ["fr", "Réservation conseillée."],
    ["pt-BR", "Sem glúten."],
    ["pt-BR", "Entrada acessível."],
    ["pt-BR", "Cadeira de rodas."],
    ["pt-BR", "Entrada livre."],
    ["pt-BR", "Água grátis."],
    ["pt-BR", "Custa vinte reais."],
    ["pt-BR", "Abrem cedo."],
    ["pt-BR", "Fecha às segundas."],
    ["pt-BR", "Fechado às segundas."],
    ["pt-BR", "Aberto todos os dias."],
    ["pt-BR", "Lugares disponíveis."],
    ["ja", "ヴィーガンの料理。"],
    ["ja", "ビーガンの料理。"],
    ["ja", "ベジタリアン向け。"],
    ["ja", "ハラールの料理。"],
    ["ja", "ハラルの料理。"],
    ["ja", "コーシャの料理。"],
    ["ja", "グルテンなし。"],
    ["ja", "車椅子でどうぞ。"],
    ["ja", "車いすでどうぞ。"],
    ["ja", "バリアフリーです。"],
    ["ja", "入場無料。"],
    ["ja", "十ユーロです。"],
    ["ja", "十ドルです。"],
    ["ja", "三千円です。"],
    ["ja", "毎日営業しています。"],
    ["ja", "月曜定休。"],
    ["ja", "年中無休。"],
    ["ja", "夜十時まで開いています。"],
    ["ja", "早く閉まります。"],
    ["ja", "朝に開店。"],
    ["ja", "夜に閉店。"],
    ["ja", "予約が必要。"],
    ["ja", "１０時から。"],
    ["ko", "비건 요리."],
    ["ko", "채식 요리."],
    ["ko", "할랄 요리."],
    ["ko", "코셔 요리."],
    ["ko", "글루텐 없음."],
    ["ko", "휠체어 가능."],
    ["ko", "입장 무료."],
    ["ko", "십 유로."],
    ["ko", "십 달러."],
    ["ko", "오천 원입니다."],
    ["ko", "매일 영업."],
    ["ko", "월요일 휴무."],
    ["ko", "연중무휴."],
    ["ko", "월요일은 쉽니다."],
    ["ko", "일찍 엽니다."],
    ["ko", "늦게 닫습니다."],
    ["ko", "예약이 필요합니다."],
  ])("refuses a fact written as prose in %s: %s", (locale, summary) => {
    expect(textReasons({ locale, summary })).toEqual(["factual_claim"]);
  });
});

it.each([
  ["en", "Close to the river, with an open kitchen and warm light."],
  ["en", "House-fermented pickles by the old reservoir."],
  ["en", "A good corner to read a book beside the nature reserve."],
  ["de", "Offene Küche und warmes Licht."],
  ["es", "Cocina abierta y luz cálida."],
  ["fr", "Cuisine ouverte et pain à fermentation lente."],
  ["fr", "Produits de la ferme, un lieu qui préserve son charme."],
  ["pt-BR", "Cozinha aberta e madeira clara."],
  ["ja", "静かな木の空間。"],
  ["ja", "キャンドルの灯りが静かな店。"],
  ["ja", "窓が開いていて風が通る。"],
  ["ko", "자유로운 분위기의 카페."],
  ["ko", "여유로운 공간."],
  ["ko", "오래된 사원 옆의 카페."],
  ["en", "A cook 👩🏽\u200d🍳 at the counter."],
  ["pt-BR", "Histórias reais nas paredes."],
  ["ko", "정원이 보이는 조용한 공간."],
])("lets ordinary prose in %s through: %s", (locale, summary) => {
  const { proposal, rejections } = normalizeVenueDrafts(
    draft({ texts: [{ locale, summary }] }),
  );
  expect(rejections).toEqual([]);
  expect(proposal?.texts).toEqual([{ locale, summary }]);
});

it("refuses more texts than there are languages", () => {
  const texts = Array.from({ length: 10 }, () => ({ locale: "en" }));
  expect(reasons({ words: {}, texts })).toEqual(["too_many_texts"]);
});

describe.each(["summary", "description"])("links in a draft %s", (key) => {
  it.each([
    "Menu at [the café](//cafe.example/menu).",
    "Menu at [the café](/menu).",
    "Menu at cafe.example/menu.",
    "Menu at //cafe.example/menu.",
    'Menu at "cafe.example".',
    "Menu at cafe．example/menu.",
    "Menu at cafe｡example/menu.",
    "Menu at cafe。example/menu.",
    "Menu at café。example.",
  ])("refuses %s", (text) => {
    expect(
      normalizeVenueDrafts(
        draft({ words: {}, texts: [{ locale: "en", [key]: text }] }),
      ),
    ).toEqual({
      proposal: null,
      rejections: [{ field: `texts.0.${key}`, reason: "factual_claim" }],
    });
  });

  it.each([
    "A reading room / garden.",
    "A calm café. Warm lighting.",
    "Gratuitous decor.",
    "静かな空間。木の香り。",
    "静かな店．明るい雰囲気．",
    "静かな店｡明るい雰囲気｡",
    "静かな店。Jazz喫茶です。",
    "Small plates, e.g. olives.",
  ])("keeps %s", (text) => {
    const { proposal, rejections } = normalizeVenueDrafts(
      draft({ words: {}, texts: [{ locale: "en", [key]: text }] }),
    );
    expect(rejections).toEqual([]);
    expect(proposal).toMatchObject({
      review: "unreviewed",
      texts: [{ locale: "en", [key]: text }],
    });
  });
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
