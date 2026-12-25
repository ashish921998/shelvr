import type { GenericValidator, Infer } from "convex/values";

import { DETAIL_FIELD_KEYS, PLACE_FIELD_KEYS } from "./fieldProvenance";
import { validDetail } from "./placeDetailsFields";

export type RejectReason =
  | "malformed"
  | "not_finite"
  | "unknown_field"
  | "unsupported_field"
  | "factual_claim"
  | "self_approval"
  | "untrusted_source"
  | "invalid_url"
  | "invalid_time"
  | "invalid_value"
  | "cannot_clear"
  | "empty"
  | "unknown_word"
  | "out_of_range"
  | "invalid_currency"
  | "timezone_unknown"
  | "timezone_mismatch"
  | "invalid_day"
  | "duplicate_day"
  | "unknown_days"
  | "no_open_day"
  | "contradictory_day"
  | "invalid_range"
  | "overlapping_ranges"
  | "too_many_ranges"
  | "invalid_date"
  | "duplicate_date"
  | "unknown_exception"
  | "too_many_exceptions"
  | "invalid_note"
  | "invalid_confidence"
  | "invalid_locale"
  | "duplicate_locale"
  | "too_many_words"
  | "too_many_texts"
  | "too_long"
  | "unsafe_text";

export type Rejection = { field: string; reason: RejectReason };

export type SourceContext<Source extends string> = {
  source: Source;
  sourceUrl: string;
  observedAt: number;
  refreshAt?: number;
  expiresAt?: number;
};

type Fields = Record<string, unknown>;

const MAX_PATH = 80;

const VENUE_FIELDS = new Set([...PLACE_FIELD_KEYS, ...DETAIL_FIELD_KEYS]);

const APPROVAL_FIELDS = new Set([
  "approved",
  "approvedAt",
  "approvedBy",
  "locked",
  "published",
  "review",
  "reviewed",
  "reviewedAt",
  "reviewedBy",
  "status",
  "verification",
  "verified",
  "verifiedAt",
]);

const CONTEXT_FIELDS = [
  "source",
  "sourceUrl",
  "observedAt",
  "refreshAt",
  "expiresAt",
];

class Refusal extends Error {
  constructor(
    readonly reason: RejectReason,
    readonly field: string,
  ) {
    super(reason);
  }
}

export function refuse(reason: RejectReason, field: string): never {
  throw new Refusal(reason, field.slice(0, MAX_PATH));
}

export function attempt<T>(
  rejections: Rejection[],
  read: () => T,
): T | undefined {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    rejections.push({ field: error.field, reason: error.reason });
    return undefined;
  }
}

export const isVenueField = (key: string) => VENUE_FIELDS.has(key);

export function strayReason(
  key: string,
  venueField: RejectReason,
): RejectReason {
  if (APPROVAL_FIELDS.has(key)) return "self_approval";
  return isVenueField(key) ? venueField : "unknown_field";
}

export function readFields(
  input: unknown,
  path: string,
  allowed: readonly string[],
  venueField: RejectReason = "unsupported_field",
): Fields {
  const fields = asFields(input, path);
  const stray = Object.keys(fields).find((key) => !allowed.includes(key));
  if (stray !== undefined)
    refuse(strayReason(stray, venueField), join(path, stray));
  return fields;
}

export function asFields(input: unknown, path: string): Fields {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    refuse("malformed", path);
  return input as Fields;
}

export function read<V extends GenericValidator>(
  validator: V,
  input: unknown,
  path: string,
): Infer<V> {
  return readValue(validator, input, path) as Infer<V>;
}

export function readUrl(input: string, path: string): string {
  const url = input.trim();
  if (/\s/.test(url) || !validDetail("website", url))
    refuse("invalid_url", path);
  return url;
}

export function readContext<Source extends string>(
  input: unknown,
  source: Source,
  extra: readonly string[],
  venueField?: RejectReason,
): { fields: Fields; context: SourceContext<Source> } {
  const fields = readFields(
    input,
    "",
    [...CONTEXT_FIELDS, ...extra],
    venueField,
  );
  if (fields.source !== source) refuse("untrusted_source", "source");
  if (typeof fields.sourceUrl !== "string") refuse("invalid_url", "sourceUrl");
  const refreshAt = readTime(fields, "refreshAt");
  const expiresAt = readTime(fields, "expiresAt");
  return {
    fields,
    context: {
      source,
      sourceUrl: readUrl(fields.sourceUrl, "sourceUrl"),
      observedAt:
        readTime(fields, "observedAt") ?? refuse("invalid_time", "observedAt"),
      ...(refreshAt === undefined ? {} : { refreshAt }),
      ...(expiresAt === undefined ? {} : { expiresAt }),
    },
  };
}

const EMOJI_JOINER =
  /(?<=\p{Extended_Pictographic}[\u{FE0F}\p{Emoji_Modifier}]?)\u200d(?=\p{Extended_Pictographic})/gu;

export const isUnsafeText = (text: string) =>
  /[\p{Cc}\p{Cf}\p{Cs}\p{Co}]/u.test(text.replace(EMOJI_JOINER, ""));

export const tidySpaces = (text: string) => text.replace(/\s+/gu, " ").trim();

export const join = (path: string, key: string | number) =>
  path === "" ? String(key) : `${path}.${key}`;

function readTime(fields: Fields, key: string): number | undefined {
  const time = fields[key];
  if (time === undefined) return undefined;
  if (typeof time !== "number" || !Number.isFinite(time) || time < 0)
    refuse("invalid_time", key);
  return time;
}

function readNumber(input: unknown, path: string): number {
  if (typeof input !== "number") refuse("malformed", path);
  if (!Number.isFinite(input)) refuse("not_finite", path);
  return input === 0 ? 0 : input;
}

function readValue(
  validator: GenericValidator,
  input: unknown,
  path: string,
): unknown {
  switch (validator.kind) {
    case "float64":
      return readNumber(input, path);
    case "string":
    case "boolean":
      return typeof input === validator.kind
        ? input
        : refuse("malformed", path);
    case "literal":
      return input === validator.value ? input : refuse("malformed", path);
    case "union":
      return validator.members.some(
        (member) => member.kind === "literal" && member.value === input,
      )
        ? input
        : refuse("malformed", path);
    case "array":
      if (!Array.isArray(input)) refuse("malformed", path);
      return Array.from(input as unknown[], (entry, i) =>
        readValue(validator.element, entry, join(path, i)),
      );
    case "object":
      return readObject(validator.fields, input, path);
    default:
      return refuse("malformed", path);
  }
}

function readObject(
  shape: Record<string, GenericValidator>,
  input: unknown,
  path: string,
): Fields {
  const fields = readFields(input, path, Object.keys(shape));
  return Object.fromEntries(
    Object.entries(shape).flatMap(([key, validator]) => {
      const entry = fields[key];
      if (entry === undefined && validator.isOptional === "optional") return [];
      return [[key, readValue(validator, entry, join(path, key))]];
    }),
  );
}
