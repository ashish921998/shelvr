import { v } from "convex/values";

import { pluralRules } from "./localization";
import { DIETARY } from "./placeDetailsFields";
import { RECOMMENDATION_WORDS } from "./placeVocab";
import {
  asFields,
  attempt,
  isUnsafeText,
  join,
  read,
  readContext,
  readFields,
  refuse,
  type Rejection,
  type SourceContext,
  strayReason,
  tidySpaces,
} from "./venueObservation";

type WordList = keyof typeof RECOMMENDATION_WORDS;
type DraftWords = {
  [L in WordList]?: (typeof RECOMMENDATION_WORDS)[L][number][];
};
type DraftText = { locale: string; summary?: string; description?: string };

const SOURCE_KINDS = ["official_site", "open_data", "editor_attached"] as const;

export type VenueDraftProposal = SourceContext<"ai_draft"> & {
  review: "unreviewed";
  sourceKind: (typeof SOURCE_KINDS)[number];
  confidence: number;
  words: DraftWords;
  texts: DraftText[];
};

export type VenueDraftsResult = {
  proposal: VenueDraftProposal | null;
  rejections: Rejection[];
};

const MAX_WORDS = 20;
const TEXT_LIMITS = { summary: 160, description: 1200 } as const;

const starting = (stems: string) => new RegExp(`(?<!\\p{L})(?:${stems})`, "iu");
const whole = (words: string) =>
  new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, "iu");

const DAYS_EN = "mon|tues|wednes|thurs|fri|satur|sun";

const FACTUAL_CLAIMS = [
  /[\p{N}\p{Sc}]/u,
  /https?:|www\.|@|\/\/|\]\s*\(/iu,
  /(?<!\p{L})(?:[\p{L}\p{M}-]+\.)+[\p{L}\p{M}]{2,}(?!\p{L})/iu,
  /\p{Script=Latin}[．｡。]\p{Script=Latin}{2,}/u,
  starting("v[eé]gan|v[eé]g[eé]ta[rl]|hall?al|kosc?her|gl[uú]ten"),
  whole("ca[cs]her"),
  /ヴィーガン|ビーガン|ベジタリアン|ハラー?ル|コーシャ|グルテン/u,
  /비건|채식|할랄|코셔|글루텐/u,
  starting(
    "wheelchair|step[\\s-]?free|accessib|accesib|acessib|acess[ií]v|barrierefrei|rollstuhl|silla de ruedas|fauteuil roulant|cadeira de rodas",
  ),
  /車椅子|車いす|車イス|バリアフリー|휠체어/u,
  starting("free (?:entry|entrance|admission|of charge)|kostenlos|gratis"),
  starting("gratuit(?!ous)|grátis|freier eintritt"),
  whole("(?:entry|entrance|admission) (?:is )?free|eintritt (?:ist )?frei"),
  whole("entrada (?:es |é )?(?:libre|livre|franca)|entrée libre"),
  whole(
    "euros?|dollars?|dólar(?:es)?|pesos?|(?:um|dois|três|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|quinze|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|mil) reais",
  ),
  /無料|[一二三四五六七八九十百千万](?:ユーロ|ドル|円)|무료|[일이삼사오육칠팔구십백천만]\s?(?:유로|달러)(?!운)|[십백천만]\s?원/u,
  starting("(?:always|now) open"),
  whole(
    "open(?:s|ing)? (?:daily|late|until|till|['’]?til|every|all|at|on|from|hours)",
  ),
  starting(`open(?:s)? (?:${DAYS_EN})day`),
  whole("closes|closed|close (?:at|on)|shut|shuts"),
  whole("(?:ge)?öffnet|öffnungszeiten|geschlossen|schließt"),
  whole("abren?|cierran?|cerrad[oa]s?|abrem|fecham?|fechad[oa]s?"),
  whole(
    "ouvre(?:nt)?|fermetures?|fermée?s?|ferment|ferme (?:à|le|les|tous|tard|tôt)",
  ),
  whole(
    "abiert[oa]s? (?:todos|todas|cada|los|las|de|desde|hasta|toda|por|ahora)",
  ),
  whole(
    "ouverte?s? (?:tous|toute|le|les|du|de|chaque|en|à|au|jusqu(?:’|')à|tard)",
  ),
  whole("abert[oa]s? (?:todos|todas|de|das|até|aos|às|à|diariamente|toda)"),
  /営業|定休|無休|(?<!窓が)(?:開いて|開きます)|閉ま|開店|閉店/u,
  /영업|휴무|무휴|쉽니다|엽니다|닫습니다/u,
  starting(
    "reservations?(?!\\p{L})|reservas?(?!\\p{L})|reservaci[oó]n|reservar|réserve[rz]|reserve (?:a|your|sua|su)(?!\\p{L})|réservations?(?!\\p{L})",
  ),
  whole("bookings?|bookable|book (?:ahead|a table|online|early)"),
  starting("walk[\\s-]?ins?(?!\\p{L})"),
  /reservier/iu,
  /予約|예약/u,
  starting("availab|verfügbar|disponib|disponív"),
];

export function normalizeVenueDrafts(input: unknown): VenueDraftsResult {
  const rejections: Rejection[] = [];
  const opened = attempt(rejections, () => openDraft(input));
  if (opened === undefined) return { proposal: null, rejections };
  const words = readWords(opened.words, rejections);
  const texts = readTexts(opened.texts, rejections);
  return {
    proposal:
      Object.keys(words).length + texts.length === 0
        ? null
        : { ...opened.context, words, texts },
    rejections,
  };
}

function openDraft(input: unknown) {
  const { fields, context } = readContext(
    input,
    "ai_draft",
    ["sourceKind", "confidence", "words", "texts"],
    "factual_claim",
  );
  const sourceKind =
    SOURCE_KINDS.find((kind) => kind === fields.sourceKind) ??
    refuse("untrusted_source", "sourceKind");
  const { confidence } = fields;
  if (typeof confidence !== "number" || !(confidence >= 0 && confidence <= 1))
    refuse("invalid_confidence", "confidence");
  const { words = {}, texts = [] } = fields;
  if (!Array.isArray(texts)) refuse("malformed", "texts");
  return {
    context: {
      ...context,
      review: "unreviewed" as const,
      sourceKind,
      confidence,
    },
    words: asFields(words, "words"),
    texts: Array.from(texts as unknown[]),
  };
}

function readWords(
  input: Record<string, unknown>,
  rejections: Rejection[],
): DraftWords {
  const words: Record<string, string[]> = {};
  for (const key of Object.keys(input).sort()) {
    const list = attempt(rejections, () =>
      isWordList(key)
        ? readWordList(key, input[key])
        : refuse(strayReason(key, "factual_claim"), join("words", key)),
    );
    if (list !== undefined) words[key] = list;
  }
  if (Object.values(words).flat().length <= MAX_WORDS) return words;
  attempt(rejections, () => refuse("too_many_words", "words"));
  return {};
}

const isWordList = (key: string): key is WordList =>
  Object.hasOwn(RECOMMENDATION_WORDS, key);

function readWordList(key: WordList, input: unknown): string[] {
  const path = join("words", key);
  const words = read(v.array(v.string()), input, path);
  if (words.length === 0) refuse("empty", path);
  const allowed: readonly string[] = RECOMMENDATION_WORDS[key];
  for (const word of words)
    if (!allowed.includes(word))
      refuse(
        (DIETARY as readonly string[]).includes(word)
          ? "factual_claim"
          : "unknown_word",
        path,
      );
  return [...new Set(words)].sort();
}

function readTexts(input: unknown[], rejections: Rejection[]): DraftText[] {
  if (input.length > Object.keys(pluralRules).length) {
    attempt(rejections, () => refuse("too_many_texts", "texts"));
    return [];
  }
  const texts = input.flatMap(
    (entry, i) =>
      attempt(rejections, () => readText(entry, join("texts", i))) ?? [],
  );
  const repeated = new Set(
    texts
      .map(({ locale }) => locale)
      .filter((locale, i, all) => all.indexOf(locale) !== i),
  );
  for (const locale of [...repeated].sort())
    attempt(rejections, () =>
      refuse("duplicate_locale", join("texts", locale)),
    );
  return texts
    .filter(({ locale }) => !repeated.has(locale))
    .sort((a, b) => (a.locale < b.locale ? -1 : 1));
}

function readText(input: unknown, path: string): DraftText {
  const fields = readFields(
    input,
    path,
    ["locale", ...Object.keys(TEXT_LIMITS)],
    "factual_claim",
  );
  const { locale } = fields;
  if (typeof locale !== "string" || !Object.hasOwn(pluralRules, locale))
    refuse("invalid_locale", join(path, "locale"));
  const summary = readProse(fields, "summary", path);
  const description = readProse(fields, "description", path);
  if (summary === undefined && description === undefined) refuse("empty", path);
  return {
    locale,
    ...(summary === undefined ? {} : { summary }),
    ...(description === undefined ? {} : { description }),
  };
}

function readProse(
  fields: Record<string, unknown>,
  key: keyof typeof TEXT_LIMITS,
  parent: string,
): string | undefined {
  if (fields[key] === undefined) return undefined;
  const path = join(parent, key);
  const text = tidySpaces(read(v.string(), fields[key], path).normalize("NFC"));
  if (text === "") refuse("empty", path);
  if (text.length > TEXT_LIMITS[key]) refuse("too_long", path);
  if (isUnsafeText(text) || /[<>]/.test(text)) refuse("unsafe_text", path);
  if (FACTUAL_CLAIMS.some((claim) => claim.test(text)))
    refuse("factual_claim", path);
  return text;
}
