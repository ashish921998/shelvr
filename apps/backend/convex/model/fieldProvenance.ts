import type { ProvenanceSource } from "./placeRefFields";
import type { placeDetailValidators } from "./placeDetailsFields";
import { stableJson } from "./stableJson";
import { clipText } from "./clipText";

export type { ProvenanceSource };

export const FIELD_GROUPS = [
  "identity",
  "point",
  "address",
  "type",
  "operatingStatus",
  "hours",
  "contact",
  "booking",
  "price",
  "attributes",
] as const;

export type FieldGroup = (typeof FIELD_GROUPS)[number];

type FieldKind = "string" | "number" | "boolean" | "list" | "object";

const PLACE_FIELDS = {
  name: { group: "identity", kind: "string", required: true },
  aliases: { group: "identity", kind: "list" },
  brandKey: { group: "identity", kind: "string" },
  lat: { group: "point", kind: "number", required: true },
  lng: { group: "point", kind: "number", required: true },
  city: { group: "address", kind: "string", required: true },
  cityId: { group: "address", kind: "string" },
  address: { group: "address", kind: "string" },
  neighborhood: { group: "address", kind: "string" },
  region: { group: "address", kind: "string" },
  countryCode: { group: "address", kind: "string" },
  postalCode: { group: "address", kind: "string" },
  timezone: { group: "address", kind: "string" },
  type: { group: "type", kind: "string" },
  sourceType: { group: "type", kind: "string" },
  kind: { group: "type", kind: "string" },
  cuisine: { group: "type", kind: "string" },
  cuisines: { group: "type", kind: "list" },
  category: { group: "type", kind: "string" },
  emoji: { group: "type", kind: "string" },
  operatingStatus: { group: "operatingStatus", kind: "string" },
  priceLevel: { group: "price", kind: "number" },
  features: { group: "attributes", kind: "list" },
} as const satisfies Record<
  string,
  { group: FieldGroup; kind: FieldKind; required?: true }
>;

const DETAIL_FIELDS = {
  hours: { group: "hours", kind: "object" },
  website: { group: "contact", kind: "string" },
  phone: { group: "contact", kind: "string" },
  instagram: { group: "contact", kind: "string" },
  tiktok: { group: "contact", kind: "string" },
  menuUrl: { group: "booking", kind: "string" },
  booking: { group: "booking", kind: "object" },
  reservations: { group: "booking", kind: "string" },
  walkIns: { group: "booking", kind: "boolean" },
  costPerPerson: { group: "price", kind: "object" },
  visitMinutes: { group: "attributes", kind: "object" },
  seating: { group: "attributes", kind: "object" },
  accessibility: { group: "attributes", kind: "object" },
  dietary: { group: "attributes", kind: "list" },
} as const satisfies Record<
  keyof typeof placeDetailValidators,
  { group: FieldGroup; kind: FieldKind }
>;

const FIELDS: Record<
  string,
  { group: FieldGroup; kind: FieldKind; required?: true }
> = { ...PLACE_FIELDS, ...DETAIL_FIELDS };

export const PLACE_FIELD_KEYS = Object.keys(PLACE_FIELDS);
export const DETAIL_FIELD_KEYS = Object.keys(DETAIL_FIELDS);

const GROUP_FIELDS: Record<string, readonly string[]> = Object.fromEntries(
  FIELD_GROUPS.map((group) => [
    group,
    Object.keys(FIELDS).filter((key) => FIELDS[key]?.group === group),
  ]),
);

const DETAIL_GROUPS = new Set<string>(
  Object.values(DETAIL_FIELDS).map(({ group }) => group),
);

const SUMMARY_GROUPS = new Set(["hours", "contact", "booking"]);

export const holdsDetails = (field: string) => DETAIL_GROUPS.has(field);

export function acceptsValue(
  key: string,
  value: FieldValue | undefined,
): boolean {
  const spec = Object.hasOwn(FIELDS, key) ? FIELDS[key] : undefined;
  if (spec === undefined) return false;
  if (value === undefined) return spec.required !== true;
  if (Array.isArray(value)) return spec.kind === "list";
  return typeof value === spec.kind;
}

const REQUIRED_FIELDS = new Set<string>(
  PLACE_FIELD_KEYS.filter((key) => FIELDS[key]?.required),
);
const EXPIRATION_KEEP = new Set(["name", "city", "lat", "lng", "cityId"]);
const EXPIRATION_DISABLED = new Set<string>(["identity", "point"]);

const SOURCE_RANK: Record<ProvenanceSource, number> = {
  apple: Number.POSITIVE_INFINITY,
  editor: 1,
  official: 2,
  overture: 3,
  foursquare: 3,
  community: 4,
  ai_draft: 5,
};

export type FieldValue =
  | string
  | number
  | boolean
  | string[]
  | Record<string, unknown>;

type Values = Record<string, FieldValue | null | undefined>;

export type ProvenanceView = {
  source: ProvenanceSource;
  observedAt: number;
  refreshAt?: number;
  expiresAt?: number;
  expiringKeys?: string[];
  sourceUrl?: string;
  confidence?: number;
  locked?: true;
  draft?: string[];
  summary?: string;
};

export type FieldObservation = {
  source: ProvenanceSource;
  field: string;
  values: Record<string, FieldValue | null | "unknown" | undefined>;
  observedAt: number;
  refreshAt?: number;
  expiresAt?: number;
  sourceUrl?: string;
  confidence?: number;
  draft?: string[];
  summary?: string;
  authority?: {
    state: "active" | "retired" | "unverified" | "outdated";
  };
  expired?: boolean;
};

export type RefuseReason =
  | "unknown_field"
  | "partial_group"
  | "retired_reference"
  | "unverified_reference"
  | "provider_policy"
  | "pending_conflict"
  | "locked"
  | "weaker_source"
  | "stale_observation"
  | "expired_observation"
  | "unattributed"
  | "clear_required";

export type DecideResult =
  | { kind: "unchanged" }
  | {
      kind: "apply";
      locked?: true;
      patch: Record<string, FieldValue | null>;
      summary: string;
      draft?: string[];
      confidence?: number;
    }
  | { kind: "draft"; summary: string; draft: string[] }
  | { kind: "conflict"; currentValue: string; proposedValue: string }
  | { kind: "refuse"; reason: RefuseReason };

export type ExpirationPlan =
  | { kind: "skip_disabled" }
  | { kind: "clear"; keys: string[] };

const TEXT_FIELD = /^text:[a-z]{2,3}(?:-[A-Z]{2})?$/;
const SUMMARY_LIMIT = 180;

export function fieldsFor(field: string): readonly string[] | null {
  if (Object.hasOwn(GROUP_FIELDS, field)) return GROUP_FIELDS[field] ?? null;
  return TEXT_FIELD.test(field) ? [] : null;
}

export function groupKeys(
  field: string,
  ...known: Values[]
): readonly string[] | null {
  const keys = fieldsFor(field);
  if (keys === null || !SUMMARY_GROUPS.has(field)) return keys;
  return keys.some((key) => known.some((values) => values[key] !== undefined))
    ? keys
    : [];
}

function observedKeys(
  observation: FieldObservation,
  stored: Values,
): readonly string[] | null {
  const { field } = observation;
  const accepted = acceptedValues(observation, fieldsFor(field) ?? []);
  return groupKeys(field, accepted, stored);
}

export function expirationPlan(
  field: string,
  group: readonly string[] | null = fieldsFor(field),
): ExpirationPlan {
  if (group === null || EXPIRATION_DISABLED.has(field))
    return { kind: "skip_disabled" };
  return {
    kind: "clear",
    keys: group.filter((key) => !EXPIRATION_KEEP.has(key)),
  };
}

export function outcomeName(result: DecideResult): string {
  return result.kind === "refuse" ? `refuse_${result.reason}` : result.kind;
}

export function decide(
  observation: FieldObservation,
  existing: ProvenanceView | null,
  stored: Record<string, FieldValue | undefined>,
  pendingConflict: boolean,
  expiredObservedAt?: number,
): DecideResult {
  const group = observedKeys(observation, stored);
  if (group === null) return { kind: "refuse", reason: "unknown_field" };
  if (observation.authority?.state === "retired")
    return { kind: "refuse", reason: "retired_reference" };
  if (observation.authority?.state === "unverified")
    return { kind: "refuse", reason: "unverified_reference" };
  if (observation.authority?.state === "outdated")
    return { kind: "refuse", reason: "stale_observation" };
  if (observation.source === "apple")
    return { kind: "refuse", reason: "provider_policy" };
  if (observation.expired)
    return { kind: "refuse", reason: "expired_observation" };
  if (
    expiredObservedAt !== undefined &&
    observation.observedAt <= expiredObservedAt
  )
    return { kind: "refuse", reason: "stale_observation" };
  const proposal = acceptedValues(observation, group);
  const conflict = isConflict(existing, observation, group, stored, proposal);
  const outranks =
    existing !== null && rank(observation.source) < rank(existing.source);
  if (
    pendingConflict &&
    observation.source !== "editor" &&
    !conflict &&
    !outranks
  )
    return { kind: "refuse", reason: "pending_conflict" };
  if (existing?.locked === true && observation.source !== "editor")
    return { kind: "refuse", reason: "locked" };
  if (existing && rank(observation.source) > rank(existing.source))
    return { kind: "refuse", reason: "weaker_source" };
  if (
    existing?.source === observation.source &&
    observation.observedAt < existing.observedAt
  )
    return { kind: "refuse", reason: "stale_observation" };
  if (unattributed(existing, observation.source, group, stored, proposal))
    return { kind: "refuse", reason: "unattributed" };
  if (observation.source === "ai_draft")
    return draftDecision(observation, existing);
  if (conflict)
    return {
      kind: "conflict",
      currentValue: currentSummary(observation.field, group, stored, existing),
      proposedValue: proposedSummary(observation, group, proposal),
    };
  return applyDecision(observation, existing, group, stored, proposal);
}

export type AuditProvenance = {
  placeId: string;
  field: string;
  source: ProvenanceSource;
  locked: boolean;
};

export type AuditConflict = {
  placeId: string;
  field: string;
  proposedSource: ProvenanceSource;
  status: "open" | "resolved" | "dismissed";
};

export function auditProvenance(input: {
  placeIds: readonly string[];
  provenance: readonly AuditProvenance[];
  conflicts: readonly AuditConflict[];
  publicDraftSources: readonly ProvenanceSource[];
}): string[] {
  const places = new Set(input.placeIds);
  const seen = new Set<string>();
  const violations: string[] = [];
  for (const row of input.provenance) {
    const key = `${row.placeId}\u0000${row.field}`;
    if (seen.has(key)) violations.push("duplicate_provenance");
    seen.add(key);
    if (!places.has(row.placeId)) violations.push("orphan_provenance");
    if (row.locked && row.source !== "editor")
      violations.push("locked_not_editor");
    if (row.source === "apple") violations.push("provider_provenance");
  }
  const open = new Set<string>();
  for (const review of input.conflicts) {
    if (review.status !== "open") continue;
    const key = `${review.placeId}\u0000${review.field}\u0000${review.proposedSource}`;
    if (open.has(key)) violations.push("duplicate_open_conflict");
    open.add(key);
  }
  if (input.publicDraftSources.some((source) => source === "ai_draft"))
    violations.push("ai_public");
  return [...new Set(violations)];
}

function rank(source: ProvenanceSource): number {
  return SOURCE_RANK[source];
}

function acceptedValues(
  observation: FieldObservation,
  group: readonly string[],
): Record<string, FieldValue | null> {
  const values: Record<string, FieldValue | null> = {};
  for (const key of group) {
    const value = observation.values[key];
    if (value === undefined || value === "unknown") continue;
    if (value === null && observation.source !== "editor") continue;
    values[key] = value;
  }
  return values;
}

function suppliedSummary(observation: FieldObservation): string | undefined {
  if (observation.summary === undefined) return undefined;
  const summary = clip(observation.summary);
  return summary.trim() === "" && observation.source !== "editor"
    ? undefined
    : summary;
}

function coversStored(
  observation: FieldObservation,
  stored: Record<string, FieldValue | undefined>,
): boolean {
  const group = observedKeys(observation, stored) ?? [];
  if (group.length === 0) return suppliedSummary(observation) !== undefined;
  const proposal = acceptedValues(observation, group);
  return group.every(
    (key) => stored[key] === undefined || proposal[key] !== undefined,
  );
}

export function nextExpiry(
  existing: ProvenanceView | null,
  observation: FieldObservation,
  stored: Record<string, FieldValue | undefined>,
): { expiresAt?: number; expiringKeys?: string[] } {
  const plan = expirationPlan(
    observation.field,
    observedKeys(observation, stored),
  );
  const before = existing?.expiresAt;
  const sameSource = existing?.source === observation.source;
  if (
    observation.source === "ai_draft" ||
    plan.kind === "skip_disabled" ||
    plan.keys.length === 0
  ) {
    const blank =
      observation.source !== "ai_draft" && !coversStored(observation, stored);
    return {
      expiresAt: blank
        ? before
        : (observation.expiresAt ??
          (sameSource && observation.source !== "editor" ? before : undefined)),
    };
  }
  const proposal = acceptedValues(observation, plan.keys);
  const undatedRefresh =
    sameSource &&
    observation.source !== "editor" &&
    observation.expiresAt === undefined;
  const left =
    before === undefined
      ? []
      : (existing?.expiringKeys ?? plan.keys).filter(
          (key) =>
            stored[key] !== undefined &&
            (undatedRefresh || proposal[key] === undefined),
        );
  const dated =
    observation.expiresAt === undefined
      ? []
      : plan.keys.filter((key) => (proposal[key] ?? null) !== null);
  const deadlines = [
    left.length > 0 ? before : undefined,
    dated.length > 0 ? observation.expiresAt : undefined,
  ].filter((at) => at !== undefined);
  return deadlines.length === 0
    ? {}
    : {
        expiresAt: Math.min(...deadlines),
        expiringKeys: plan.keys.filter(
          (key) => left.includes(key) || dated.includes(key),
        ),
      };
}

export function confirmedExpiry(
  existing: ProvenanceView | null,
  observation: FieldObservation,
  stored: Record<string, FieldValue | undefined>,
): { expiresAt?: number; expiringKeys?: string[] } | null {
  if (
    existing?.source !== observation.source ||
    observation.observedAt < existing.observedAt
  )
    return null;
  const group = observedKeys(observation, stored) ?? [];
  const values = Object.fromEntries(
    Object.entries(acceptedValues(observation, group)).filter(([key, value]) =>
      sameValue(stored[key], value),
    ),
  );
  const confirmed =
    group.length === 0
      ? suppliedSummary(observation) === existing.summary
      : Object.keys(values).length > 0;
  if (!confirmed) return null;
  const { expiresAt } = observation;
  return nextExpiry(
    existing,
    {
      ...observation,
      values,
      ...(expiresAt === undefined
        ? {}
        : { expiresAt: Math.min(expiresAt, existing.expiresAt ?? expiresAt) }),
    },
    stored,
  );
}

function unattributed(
  existing: ProvenanceView | null,
  source: ProvenanceSource,
  group: readonly string[],
  stored: Record<string, FieldValue | undefined>,
  proposal: Record<string, FieldValue | null>,
): boolean {
  if (existing !== null || source === "editor") return false;
  return group.some(
    (key) =>
      stored[key] !== undefined &&
      (source === "ai_draft" || !sameValue(stored[key], proposal[key])),
  );
}

function isConflict(
  existing: ProvenanceView | null,
  observation: FieldObservation,
  group: readonly string[],
  stored: Record<string, FieldValue | undefined>,
  proposal: Record<string, FieldValue | null>,
): boolean {
  if (existing === null || existing.source === observation.source) return false;
  if (rank(existing.source) !== rank(observation.source)) return false;
  if (group.length === 0)
    return (
      (suppliedSummary(observation) ?? existing.summary ?? "") !==
      (existing.summary ?? "")
    );
  return Object.entries(proposal).some(([key, value]) => {
    if (value === null) return stored[key] !== undefined;
    return !sameValue(stored[key], value);
  });
}

function draftDecision(
  observation: FieldObservation,
  existing: ProvenanceView | null,
): DecideResult {
  const draft = (observation.draft ?? [])
    .slice(0, 20)
    .map((word) => clipText(word, 120));
  const supplied = suppliedSummary(observation);
  if (draft.length === 0 && supplied === undefined)
    return { kind: "unchanged" };
  const summary = supplied ?? clip(draft.join("|"));
  if (
    existing?.source === "ai_draft" &&
    existing.observedAt === observation.observedAt &&
    sameValue(existing.draft ?? [], draft) &&
    (existing.summary ?? "") === summary &&
    keepsStored(existing.refreshAt, observation.refreshAt) &&
    keepsStored(existing.expiresAt, observation.expiresAt) &&
    keepsStored(existing.sourceUrl, observation.sourceUrl) &&
    existing.confidence === observation.confidence
  )
    return { kind: "unchanged" };
  return { kind: "draft", summary, draft };
}

function keptDraft(
  existing: ProvenanceView | null,
  observation: FieldObservation,
): string[] | undefined {
  if (observation.source === "editor") return undefined;
  if (existing?.source === "ai_draft" && existing.expiresAt !== undefined)
    return undefined;
  return existing?.draft;
}

function applyDecision(
  observation: FieldObservation,
  existing: ProvenanceView | null,
  group: readonly string[],
  stored: Record<string, FieldValue | undefined>,
  proposal: Record<string, FieldValue | null>,
): DecideResult {
  const blank =
    Object.keys(proposal).length === 0 &&
    (group.length > 0 || suppliedSummary(observation) === undefined);
  if (existing === null && blank) return { kind: "unchanged" };
  const patch: Record<string, FieldValue | null> = {};
  let requiredClear = false;
  for (const [key, value] of Object.entries(proposal)) {
    if (value === null) {
      if (REQUIRED_FIELDS.has(key)) {
        requiredClear = true;
        continue;
      }
      if (stored[key] !== undefined) patch[key] = null;
      continue;
    }
    if (!sameValue(stored[key], value)) patch[key] = value;
  }
  if (
    existing !== null &&
    existing.source !== observation.source &&
    (rank(existing.source) === rank(observation.source) || blank)
  )
    return { kind: "unchanged" };
  if (
    existing !== null &&
    existing.source !== observation.source &&
    observation.source !== "editor" &&
    !coversStored(observation, stored)
  )
    return { kind: "refuse", reason: "partial_group" };
  const locked = observation.source === "editor" ? (true as const) : undefined;
  const summary = resultingSummary(observation, existing, group, stored, patch);
  const draft = keptDraft(existing, observation);
  const confidence =
    observation.source === "community" ? observation.confidence : undefined;
  if (Object.keys(patch).length === 0 && requiredClear)
    return { kind: "refuse", reason: "clear_required" };
  if (
    Object.keys(patch).length === 0 &&
    metadataMatches(
      existing,
      observation,
      stored,
      summary,
      draft,
      locked,
      confidence,
    )
  ) {
    return { kind: "unchanged" };
  }
  return {
    kind: "apply",
    ...(locked ? { locked } : {}),
    patch,
    summary,
    ...(draft ? { draft } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
  };
}

function keepsStored<T>(stored: T | undefined, sent: T | undefined): boolean {
  return sent === undefined || sent === stored;
}

function metadataMatches(
  existing: ProvenanceView | null,
  observation: FieldObservation,
  stored: Record<string, FieldValue | undefined>,
  summary: string,
  draft: string[] | undefined,
  locked: true | undefined,
  confidence: number | undefined,
): boolean {
  if (existing === null) return false;
  const expiry = nextExpiry(existing, observation, stored);
  return (
    existing.source === observation.source &&
    existing.observedAt === observation.observedAt &&
    keepsStored(existing.refreshAt, observation.refreshAt) &&
    (existing.expiresAt ?? null) === (expiry.expiresAt ?? null) &&
    sameValue(existing.expiringKeys ?? [], expiry.expiringKeys ?? []) &&
    keepsStored(existing.sourceUrl, observation.sourceUrl) &&
    (existing.confidence ?? null) === (confidence ?? null) &&
    sameValue(existing.draft ?? [], draft ?? []) &&
    (existing.summary ?? "") === summary &&
    (existing.locked === true) === (locked === true)
  );
}

function resultingSummary(
  observation: FieldObservation,
  existing: ProvenanceView | null,
  group: readonly string[],
  stored: Record<string, FieldValue | undefined>,
  patch: Record<string, FieldValue | null>,
): string {
  if (group.length === 0)
    return suppliedSummary(observation) ?? existing?.summary ?? "";
  const merged: Record<string, FieldValue | undefined> = {};
  for (const key of group) {
    const value = Object.hasOwn(patch, key) ? patch[key] : stored[key];
    if (value !== undefined && value !== null) merged[key] = value;
  }
  return canonical(observation.field, merged);
}

function currentSummary(
  field: string,
  group: readonly string[],
  stored: Record<string, FieldValue | undefined>,
  existing: ProvenanceView | null,
): string {
  if (group.length === 0) return existing?.summary ?? "";
  const values: Record<string, FieldValue | undefined> = {};
  for (const key of group) values[key] = stored[key];
  return canonical(field, values);
}

function proposedSummary(
  observation: FieldObservation,
  group: readonly string[],
  proposal: Record<string, FieldValue | null>,
): string {
  if (group.length === 0) return clip(observation.summary ?? "");
  const values: Record<string, FieldValue | undefined> = {};
  for (const [key, value] of Object.entries(proposal))
    if (value !== null) values[key] = value;
  return canonical(observation.field, values);
}

export function canonical(
  field: string,
  values: Record<string, FieldValue | undefined>,
): string {
  const parts = Object.keys(values)
    .sort()
    .flatMap((key) => {
      const value = values[key];
      return value === undefined ? [] : [`${key}=${stableJson(value)}`];
    });
  return clip(`${field}: ${parts.join(", ")}`);
}

function clip(value: string): string {
  return clipText(value, SUMMARY_LIMIT);
}

function sameValue(left: unknown, right: unknown): boolean {
  return stableJson(left) === stableJson(right);
}
