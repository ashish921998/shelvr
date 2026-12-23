import { v } from "convex/values";
import type { GroupInput } from "./fieldProvenanceWrite";
import type { OpenProvider } from "./openRelease";
import { foldedSearchName } from "./placeName";
import { classify, isExcluded, foursquarePath } from "./placeVocab";
import { validPoint } from "./tripPlace";

export const MAX_IMPORT_BATCH = 100;

const MAX_REF = 128;
const MAX_NAME = 200;
const MAX_TEXT = 200;
const MAX_ALIASES = 10;
const MAX_PATH = 8;
const MIN_CONFIDENCE = 0.8;
const FOURSQUARE_ID = /^[0-9a-f]{24}$/;
const LICENSES = new Set<unknown>([
  "CC0-1.0",
  "CDLA-Permissive-2.0",
  "Apache-2.0",
]);

export const openPlaceValidator = v.object({
  ref: v.string(),
  foursquareRef: v.optional(v.string()),
  name: v.string(),
  aliases: v.optional(v.array(v.string())),
  brandKey: v.optional(v.string()),
  lat: v.number(),
  lng: v.number(),
  address: v.optional(v.string()),
  locality: v.optional(v.string()),
  region: v.optional(v.string()),
  countryCode: v.optional(v.string()),
  postalCode: v.optional(v.string()),
  path: v.array(v.string()),
  operatingStatus: v.optional(
    v.union(
      v.literal("open"),
      v.literal("temporarily_closed"),
      v.literal("closed"),
    ),
  ),
  confidence: v.optional(v.number()),
});

export type OpenPlace = typeof openPlaceValidator.type;

const skippedPlaceValidator = v.object({
  skipped: v.literal(true),
  ref: v.string(),
  foursquareRef: v.optional(v.string()),
});

export type SkippedPlace = typeof skippedPlaceValidator.type;

export const sentPlaceValidator = v.union(
  openPlaceValidator,
  skippedPlaceValidator,
);

export type SentPlace = OpenPlace | SkippedPlace;

export const isSkipped = (place: SentPlace): place is SkippedPlace =>
  "skipped" in place;

export type RejectReason =
  | "not_a_place"
  | "unlicensed"
  | "flagged"
  | "invalid_id"
  | "invalid_name"
  | "invalid_point"
  | "invalid_text"
  | "untyped"
  | "unsupported_type";

export type Normalized =
  | { kind: "place"; place: OpenPlace }
  | { kind: "rejected"; reason: RejectReason; type?: string };

type Raw = Record<string, unknown>;

const isRecord = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const record = (value: unknown): Raw => (isRecord(value) ? value : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const strings = (value: unknown): string[] => {
  const words = list(value).filter((word) => typeof word === "string");
  return words.length === list(value).length ? words : [];
};

function text(value: unknown, max = MAX_TEXT): string | undefined {
  if (typeof value !== "string" || /\p{Surrogate}/u.test(value))
    return undefined;
  const tidy = value.normalize("NFC").replace(/\s+/g, " ").trim();
  return tidy.length > 0 && tidy.length <= max ? tidy : undefined;
}

const coordinate = (value: unknown) =>
  typeof value === "number" ? value : NaN;

const country = (value: unknown) =>
  typeof value === "string" && /^[A-Za-z]{2}$/.test(value)
    ? value.toUpperCase()
    : undefined;

function present<T extends Record<string, unknown>>(fields: T) {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as { [K in keyof T]?: Exclude<T[K], undefined> };
}

const validIds = ({ ref, foursquareRef }: SentPlace) =>
  ref !== "" &&
  ref === ref.trim() &&
  ref.length <= MAX_REF &&
  (foursquareRef === undefined || FOURSQUARE_ID.test(foursquareRef));

export function placeProblem(place: SentPlace): RejectReason | null {
  if (!validIds(place)) return "invalid_id";
  if (isSkipped(place)) return null;
  const { name, path, aliases = [] } = place;
  if (text(name, MAX_NAME) !== name || foldedSearchName(name) === "")
    return "invalid_name";
  if (!validPoint(place.lat, place.lng)) return "invalid_point";
  const { address, brandKey, locality, region, countryCode, postalCode } =
    place;
  const words = [
    ...path,
    ...aliases,
    address,
    brandKey,
    locality,
    region,
    countryCode,
    postalCode,
  ];
  if (
    aliases.length > MAX_ALIASES ||
    words.some((word) => word !== undefined && text(word) !== word)
  )
    return "invalid_text";
  if (path.length === 0) return "untyped";
  return path.length > MAX_PATH || classify(path) === null
    ? "unsupported_type"
    : null;
}

function checked(place: OpenPlace): Normalized {
  const reason = placeProblem(place);
  if (reason === null) return { kind: "place", place };
  const type = place.path.at(-1);
  return {
    kind: "rejected",
    reason,
    ...(reason === "unsupported_type" && type !== undefined ? { type } : {}),
  };
}

const rejected = (reason: RejectReason): Normalized => ({
  kind: "rejected",
  reason,
});

function overtureAliases(names: Raw, name: string): string[] | undefined {
  const common = isRecord(names.common)
    ? Object.values(names.common)
    : list(names.common).map((pair) => list(pair)[1]);
  const variants = list(names.rules).map((rule) => record(rule).value);
  const seen = new Set([name]);
  for (const value of [...common, ...variants]) {
    const alias = text(value);
    if (alias !== undefined) seen.add(alias);
  }
  seen.delete(name);
  return seen.size > 0 ? [...seen].sort().slice(0, MAX_ALIASES) : undefined;
}

const OVERTURE_STATUS = new Map<unknown, OpenPlace["operatingStatus"]>([
  ["open", "open"],
  ["temporarily_closed", "temporarily_closed"],
  ["permanently_closed", "closed"],
]);

const isFoursquareRecord = ({ dataset, property }: Raw) =>
  dataset === "Foursquare" && property === "";

function overtureIds(feature: unknown) {
  const { id, properties } = record(feature);
  const whole = list(record(properties).sources)
    .map(record)
    .find(isFoursquareRecord);
  const foursquareRef = whole?.record_id;
  return {
    ref: typeof id === "string" ? id : "",
    ...(typeof foursquareRef === "string" && FOURSQUARE_ID.test(foursquareRef)
      ? { foursquareRef }
      : {}),
  };
}

function hasReadableSources(feature: unknown): boolean {
  const sources = list(record(record(feature).properties).sources).map(record);
  return (
    sources.length > 0 &&
    sources.filter(isFoursquareRecord).length <= 1 &&
    sources.every(
      (source) =>
        typeof source.dataset === "string" &&
        typeof source.property === "string" &&
        (!isFoursquareRecord(source) ||
          (typeof source.record_id === "string" &&
            FOURSQUARE_ID.test(source.record_id))),
    )
  );
}

const foursquareIds = (row: unknown) => {
  const { fsq_place_id: ref } = record(row);
  return { ref: typeof ref === "string" ? ref : "" };
};

function normalizeOverture(feature: unknown): Normalized {
  const { type, geometry, properties } = record(feature);
  const point = record(geometry);
  const facts = record(properties);
  if (type !== "Feature" || point.type !== "Point" || !isRecord(properties))
    return rejected("not_a_place");
  const sources = list(facts.sources).map(record);
  if (
    sources.length === 0 ||
    !sources.every(({ license }) => LICENSES.has(license))
  )
    return rejected("unlicensed");
  const names = record(facts.names);
  const name = text(names.primary, MAX_NAME) ?? "";
  const [lng, lat] = list(point.coordinates);
  const address = record(list(facts.addresses)[0]);
  const brand = text(record(record(facts.brand).names).primary);
  return checked({
    ...overtureIds(feature),
    name,
    lat: coordinate(lat),
    lng: coordinate(lng),
    path: strings(record(facts.taxonomy).hierarchy),
    ...present({
      aliases: overtureAliases(names, name),
      brandKey: (brand && foldedSearchName(brand)) || undefined,
      address: text(address.freeform),
      locality: text(address.locality),
      region: text(address.region),
      countryCode: country(address.country),
      postalCode: text(address.postcode),
      operatingStatus: OVERTURE_STATUS.get(facts.operating_status),
      confidence:
        typeof facts.confidence === "number" ? facts.confidence : undefined,
    }),
  });
}

function normalizeFoursquare(row: unknown): Normalized {
  if (!isRecord(row)) return rejected("not_a_place");
  if (list(row.unresolved_flags).length > 0) return rejected("flagged");
  const labels = strings(row.fsq_category_labels);
  const paths = labels.flatMap((label) => {
    const path = foursquarePath(label);
    return path === null ? [] : [path];
  });
  return checked({
    ...foursquareIds(row),
    name: text(row.name, MAX_NAME) ?? "",
    lat: coordinate(row.latitude),
    lng: coordinate(row.longitude),
    path:
      paths.find(isExcluded) ??
      paths.find((path) => classify(path) !== null) ??
      paths[0] ??
      labels.slice(0, 1),
    ...present({
      address: text(row.address),
      locality: text(row.locality),
      region: text(row.region),
      countryCode: country(row.country),
      postalCode: text(row.postcode),
      operatingStatus: row.date_closed ? ("closed" as const) : undefined,
    }),
  });
}

export const normalizeOpenPlace = (
  provider: OpenProvider,
  raw: unknown,
): Normalized =>
  provider === "overture" ? normalizeOverture(raw) : normalizeFoursquare(raw);

export const hasReadableIds = (provider: OpenProvider, raw: unknown) =>
  provider === "foursquare" || hasReadableSources(raw);

export function skippedPlace(
  provider: OpenProvider,
  raw: unknown,
): SkippedPlace | null {
  if (!hasReadableIds(provider, raw)) return null;
  const ids = provider === "overture" ? overtureIds(raw) : foursquareIds(raw);
  const place = { skipped: true as const, ...ids };
  return validIds(place) ? place : null;
}

export type CreateBlock = "closed" | "low_confidence" | "no_locality";

export function createBlock(
  provider: OpenProvider,
  { operatingStatus, confidence, locality }: OpenPlace,
): CreateBlock | null {
  if (operatingStatus === "closed" || operatingStatus === "temporarily_closed")
    return "closed";
  if (
    provider === "overture" &&
    !(confidence !== undefined && confidence >= MIN_CONFIDENCE)
  )
    return "low_confidence";
  return locality === undefined ? "no_locality" : null;
}

export const openPlaceKind = ({ path }: OpenPlace) => classify(path)?.kind;

export function openPlaceGroups(place: OpenPlace): GroupInput[] {
  const { name, aliases, brandKey, lat, lng, operatingStatus } = place;
  const { address, region, countryCode, postalCode } = place;
  const kind = classify(place.path);
  const groups: GroupInput[] = [
    { field: "identity", values: present({ name, aliases, brandKey }) },
    { field: "point", values: { lat, lng } },
    {
      field: "address",
      values: present({ address, region, countryCode, postalCode }),
    },
    {
      field: "type",
      values: present({
        type: kind?.type,
        sourceType: kind?.type,
        kind: kind?.kind,
        cuisine: kind?.cuisine,
      }),
    },
    { field: "operatingStatus", values: present({ operatingStatus }) },
  ];
  return groups.filter(({ values }) => Object.keys(values ?? {}).length > 0);
}
