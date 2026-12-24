import { v } from "convex/values";

import { pluralRules } from "./localization";
import { DIETARY } from "./placeDetailsFields";
import { RECOMMENDATION_WORDS } from "./placeVocab";
import {
  asFields,
  attempt,
  join,
  read,
  readContext,
  readFields,
  refuse,
  type Rejection,
  type SourceContext,
  strayReason,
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

const FACTUAL_CLAIMS = [
  /[\p{N}\p{Sc}]/u,
  /https?:|www\.|@/iu,
  /v[eé]gan|v[eé]g[eé]ta[rl]|hall?al|kosc?her|ca[cs]her\b|gluten/iu,
  /[ビヴ]ィ?ーガン|ベジタリアン|ハラー?ル|コーシャ|グルテン|비건|채식|할랄|코셔|글루텐/u,
  /wheelchair|step[\s-]?free|accessib|accesib|acess[ií]v|barrierefrei|rollstuhl/iu,
  /silla de ruedas|fauteuil roulant|cadeira de rodas|車椅子|車いす|バリアフリー|휠체어/iu,
  /free (?:entry|entrance|admission|of charge)|kostenlos|gratis|gratuit|grátis/iu,
  /無料|무료/u,
  /\bopen(?:s|ing)? (?:daily|late|until|till|every|all|at|on|from|hours)\b/iu,
  /\bclose(?:s|d| at| on)\b|ge(?:öffnet|schlossen)|abiert|cerrad|\bouvert|ferm[eé]|\babert|fechad/iu,
  /営業|定休|영업|휴무/u,
  /reserv|r[eé]serv|\bbook(?:ing|ings|able)?\b|walk[\s-]?ins?\b|予約|예약/iu,
  /availab|verfügbar|disponib|disponív/iu,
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
  const text = read(v.string(), fields[key], path)
    .normalize("NFC")
    .replace(/\s+/gu, " ")
    .trim();
  if (text === "") refuse("empty", path);
  if (text.length > TEXT_LIMITS[key]) refuse("too_long", path);
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Co}<>]/u.test(text)) refuse("unsafe_text", path);
  if (FACTUAL_CLAIMS.some((claim) => claim.test(text)))
    refuse("factual_claim", path);
  return text;
}
