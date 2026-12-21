import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
  decide,
  expirationPlan,
  foldedPlaceName,
  outcomeName,
  type DecideResult,
  type FieldObservation,
  type FieldValue,
  type ProvenanceView,
} from "./fieldProvenance";
import { indexPlace } from "./placeIndex";
import { logEvent } from "./log";
import type { ProvenanceSource } from "./placeRefFields";

const SOURCE_URL_LIMIT = 500;
const LEASE_MS = 10 * 60 * 1000;
const DUE_PAGE = 50;
const FIELDS_PER_PLACE = 24;
const OPEN_CONFLICTS = 8;

export type GroupInput = {
  field: string;
  values?: FieldObservation["values"];
  summary?: string;
  draft?: string[];
};

export type ProposeRequest = {
  source: ProvenanceSource;
  observedAt: number;
  refreshAt?: number;
  expiresAt?: number;
  sourceUrl?: string;
  confidence?: number;
  authority?: { state: "active" | "retired" };
  groups: GroupInput[];
};

type PlacePatch = Partial<Doc<"places">>;

export async function proposeGroups(
  ctx: MutationCtx,
  place: Doc<"places">,
  request: ProposeRequest,
): Promise<string[]> {
  assertObservation(request);
  let current = place;
  const outcomes: string[] = [];
  for (const group of request.groups) {
    const next = await proposeOne(ctx, current, request, group);
    outcomes.push(next.outcome);
    if (next.place) current = next.place;
  }
  return outcomes;
}

export async function leaseDueRefreshes(
  ctx: MutationCtx,
  now: number,
  limit: number,
): Promise<{ placeId: Id<"places">; fields: string[] }[]> {
  const cap = Math.min(Math.max(limit, 1), DUE_PAGE);
  const due = await ctx.db
    .query("placeFieldSources")
    .withIndex("by_refresh_at", (q) =>
      q.gte("refreshAt", 0).lte("refreshAt", now),
    )
    .take(cap);
  const placeIds: Id<"places">[] = [];
  const seen = new Set<string>();
  for (const row of due) {
    if (seen.has(row.placeId)) continue;
    seen.add(row.placeId);
    placeIds.push(row.placeId);
  }
  const claimed: { placeId: Id<"places">; fields: string[] }[] = [];
  let fieldCount = 0;
  for (const placeId of placeIds) {
    const fields = await leasePlace(ctx, placeId, now);
    fieldCount += fields.length;
    if (fields.length > 0) claimed.push({ placeId, fields });
  }
  logEvent("info", "place_provenance_leased", {
    places: claimed.length,
    fields: fieldCount,
  });
  return claimed;
}

export async function expireDueFields(
  ctx: MutationCtx,
  now: number,
  cursor: string | null,
  limit: number,
): Promise<{
  examined: number;
  cleared: number;
  skippedDisabled: number;
  done: boolean;
  continueCursor: string;
}> {
  const page = await ctx.db
    .query("placeFieldSources")
    .withIndex("by_expires_at", (q) =>
      q.gte("expiresAt", 0).lte("expiresAt", now),
    )
    .paginate({ numItems: Math.min(Math.max(limit, 1), DUE_PAGE), cursor });
  let cleared = 0;
  let skippedDisabled = 0;
  for (const row of page.page) {
    if (row.expiresAt === undefined || row.expiresAt > now) continue;
    const plan = expirationPlan(row.field);
    if (plan.kind === "skip_disabled") {
      skippedDisabled += 1;
      await ctx.db.patch(row._id, { expiresAt: undefined });
      continue;
    }
    const place = await ctx.db.get(row.placeId);
    if (place) await clearExpiredFields(ctx, place, plan.keys);
    await ctx.db.delete(row._id);
    cleared += 1;
  }
  logEvent("info", "place_provenance_expired", {
    examined: page.page.length,
    cleared,
    skippedDisabled,
    done: page.isDone,
  });
  return {
    examined: page.page.length,
    cleared,
    skippedDisabled,
    done: page.isDone,
    continueCursor: page.continueCursor,
  };
}

async function proposeOne(
  ctx: MutationCtx,
  place: Doc<"places">,
  request: ProposeRequest,
  group: GroupInput,
): Promise<{ outcome: string; place: Doc<"places"> | null }> {
  const existingRow = await provenanceRow(ctx, place._id, group.field);
  const open = await openValueConflicts(ctx, place._id, group.field);
  const observation = observationFor(request, group);
  const result = decide(
    observation,
    existingRow ? viewOf(existingRow) : null,
    storedValues(place),
    open.length > 0,
  );
  if (result.kind === "refuse")
    return { outcome: outcomeName(result), place: null };
  if (result.kind === "conflict") {
    await upsertConflict(ctx, place, observation, result);
    return { outcome: outcomeName(result), place: null };
  }
  if (result.kind === "unchanged") {
    if (request.source === "editor")
      await resolveConflicts(ctx, open, request.observedAt);
    return { outcome: outcomeName(result), place: null };
  }
  const written = await writeProvenance(
    ctx,
    place._id,
    existingRow,
    observation,
    result,
  );
  const updated =
    result.kind === "apply" ? await patchPlace(ctx, place, result.patch) : null;
  if (request.source === "editor")
    await resolveConflicts(ctx, open, request.observedAt);
  return {
    outcome: outcomeName(result),
    place: updated ?? (written ? place : null),
  };
}

function storedExpiry(
  field: string,
  expiresAt: number | undefined,
): { expiresAt: number } | Record<string, never> {
  if (expiresAt === undefined || expirationPlan(field).kind === "skip_disabled")
    return {};
  return { expiresAt };
}

function observationFor(
  request: ProposeRequest,
  group: GroupInput,
): FieldObservation {
  return {
    source: request.source,
    field: group.field,
    values: group.values ?? {},
    observedAt: request.observedAt,
    ...(request.refreshAt !== undefined
      ? { refreshAt: request.refreshAt }
      : {}),
    ...storedExpiry(group.field, request.expiresAt),
    ...(request.sourceUrl !== undefined
      ? { sourceUrl: request.sourceUrl }
      : {}),
    ...(request.confidence !== undefined
      ? { confidence: request.confidence }
      : {}),
    ...(group.summary !== undefined ? { summary: group.summary } : {}),
    ...(group.draft !== undefined ? { draft: group.draft } : {}),
    ...(request.authority ? { authority: request.authority } : {}),
  };
}

async function writeProvenance(
  ctx: MutationCtx,
  placeId: Id<"places">,
  existing: Doc<"placeFieldSources"> | null,
  observation: FieldObservation,
  result: Extract<DecideResult, { kind: "apply" | "draft" }>,
): Promise<boolean> {
  const sameSource = existing?.source === observation.source;
  const refreshAt =
    observation.refreshAt ?? (sameSource ? existing?.refreshAt : undefined);
  const expiresAt =
    observation.expiresAt ?? (sameSource ? existing?.expiresAt : undefined);
  const sourceUrl =
    observation.sourceUrl ?? (sameSource ? existing?.sourceUrl : undefined);
  const confidence =
    result.kind === "draft" ? observation.confidence : result.confidence;
  const locked = result.kind === "apply" ? result.locked : undefined;
  const draft = result.kind === "draft" ? result.draft : result.draft;
  const fields = {
    source: observation.source,
    observedAt: observation.observedAt,
    summary: result.summary,
    ...(refreshAt !== undefined ? { refreshAt } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    ...(sourceUrl !== undefined ? { sourceUrl } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(locked ? { locked } : {}),
    ...(draft ? { draft } : {}),
  };
  if (existing) {
    await ctx.db.patch(existing._id, {
      ...fields,
      refreshAt,
      expiresAt,
      sourceUrl,
      confidence,
      locked,
      draft,
    });
    return true;
  }
  await ctx.db.insert("placeFieldSources", {
    placeId,
    field: observation.field,
    ...fields,
  });
  return true;
}

async function patchPlace(
  ctx: MutationCtx,
  place: Doc<"places">,
  changes: Record<string, FieldValue | null>,
): Promise<Doc<"places"> | null> {
  const patch: PlacePatch = {};
  for (const [key, value] of Object.entries(changes))
    assignPatch(patch, key, value);
  if (typeof patch.name === "string")
    patch.searchName = foldedPlaceName(patch.name);
  if (Object.keys(patch).length === 0) return null;
  await ctx.db.patch(place._id, patch);
  const fresh = await ctx.db.get(place._id);
  if (
    fresh &&
    fresh.status === "live" &&
    ("lat" in changes || "lng" in changes)
  )
    await indexPlace(ctx, fresh);
  return fresh;
}

const OPTIONAL_STRINGS = new Set([
  "brandKey",
  "address",
  "neighborhood",
  "region",
  "countryCode",
  "postalCode",
  "timezone",
  "type",
  "sourceType",
  "category",
  "emoji",
]);

function assignPatch(
  patch: PlacePatch,
  key: string,
  value: FieldValue | null,
): void {
  const cleared = value === null ? undefined : value;
  if (OPTIONAL_STRINGS.has(key)) {
    if (cleared === undefined || typeof cleared === "string")
      Object.assign(patch, { [key]: cleared });
    return;
  }
  if (key === "name" && typeof cleared === "string") patch.name = cleared;
  else if (key === "city" && typeof cleared === "string") patch.city = cleared;
  else if (key === "lat" && typeof cleared === "number") patch.lat = cleared;
  else if (key === "lng" && typeof cleared === "number") patch.lng = cleared;
  else if (
    key === "priceLevel" &&
    (cleared === undefined || typeof cleared === "number")
  )
    patch.priceLevel = cleared;
  else if (isListField(key, cleared)) Object.assign(patch, { [key]: cleared });
  else if (
    key === "cityId" &&
    (cleared === undefined || typeof cleared === "string")
  )
    patch.cityId = cleared as Doc<"places">["cityId"];
  else if (
    key === "kind" &&
    (cleared === undefined || typeof cleared === "string")
  )
    patch.kind = cleared as Doc<"places">["kind"];
  else if (
    key === "cuisine" &&
    (cleared === undefined || typeof cleared === "string")
  )
    patch.cuisine = cleared as Doc<"places">["cuisine"];
  else if (
    key === "operatingStatus" &&
    (cleared === undefined || typeof cleared === "string")
  )
    patch.operatingStatus = cleared as Doc<"places">["operatingStatus"];
}

function isListField(key: string, value: FieldValue | undefined): boolean {
  return (
    (key === "aliases" || key === "cuisines" || key === "features") &&
    (value === undefined || Array.isArray(value))
  );
}

async function clearExpiredFields(
  ctx: MutationCtx,
  place: Doc<"places">,
  keys: readonly string[],
): Promise<void> {
  const patch: PlacePatch = {};
  for (const key of keys) {
    if (placeValue(place, key) === undefined) continue;
    assignPatch(patch, key, null);
  }
  if (Object.keys(patch).length > 0) await ctx.db.patch(place._id, patch);
}

async function upsertConflict(
  ctx: MutationCtx,
  place: Doc<"places">,
  observation: FieldObservation,
  result: Extract<DecideResult, { kind: "conflict" }>,
): Promise<void> {
  const open = await openValueConflicts(ctx, place._id, observation.field);
  const existingSource = (
    await provenanceRow(ctx, place._id, observation.field)
  )?.source;
  const match = open.find(
    (row) =>
      row.proposedSource === observation.source &&
      row.existingSource === existingSource,
  );
  const details = {
    currentValue: result.currentValue,
    proposedValue: result.proposedValue,
    ...(observation.sourceUrl ? { sourceUrl: observation.sourceUrl } : {}),
  };
  if (match) {
    if (
      match.currentValue !== details.currentValue ||
      match.proposedValue !== details.proposedValue ||
      match.sourceUrl !== observation.sourceUrl
    )
      await ctx.db.patch(match._id, details);
    return;
  }
  await ctx.db.insert("placeMatchReviews", {
    reason: "value_conflict",
    placeIds: [place._id],
    placeId: place._id,
    field: observation.field,
    ...(existingSource ? { existingSource } : {}),
    proposedSource: observation.source,
    ...details,
    status: "open",
    createdAt: observation.observedAt,
  });
}

async function resolveConflicts(
  ctx: MutationCtx,
  open: Doc<"placeMatchReviews">[],
  resolvedAt: number,
): Promise<void> {
  for (const review of open)
    await ctx.db.patch(review._id, { status: "resolved", resolvedAt });
}

async function openValueConflicts(
  ctx: MutationCtx,
  placeId: Id<"places">,
  field: string,
): Promise<Doc<"placeMatchReviews">[]> {
  const rows = await ctx.db
    .query("placeMatchReviews")
    .withIndex("by_place_field_and_status", (q) =>
      q.eq("placeId", placeId).eq("field", field).eq("status", "open"),
    )
    .take(OPEN_CONFLICTS);
  return rows.filter((row) => row.reason === "value_conflict");
}

async function provenanceRow(
  ctx: MutationCtx,
  placeId: Id<"places">,
  field: string,
) {
  return await ctx.db
    .query("placeFieldSources")
    .withIndex("by_place_and_field", (q) =>
      q.eq("placeId", placeId).eq("field", field),
    )
    .unique();
}

async function leasePlace(
  ctx: MutationCtx,
  placeId: Id<"places">,
  now: number,
): Promise<string[]> {
  const rows = await ctx.db
    .query("placeFieldSources")
    .withIndex("by_place_and_field", (q) => q.eq("placeId", placeId))
    .take(FIELDS_PER_PLACE);
  const fields: string[] = [];
  for (const row of rows) {
    if (row.refreshAt === undefined || row.refreshAt > now) continue;
    await ctx.db.patch(row._id, { refreshAt: now + LEASE_MS });
    fields.push(row.field);
  }
  return fields;
}

function viewOf(row: Doc<"placeFieldSources">): ProvenanceView {
  return {
    source: row.source,
    observedAt: row.observedAt,
    ...(row.refreshAt !== undefined ? { refreshAt: row.refreshAt } : {}),
    ...(row.expiresAt !== undefined ? { expiresAt: row.expiresAt } : {}),
    ...(row.sourceUrl !== undefined ? { sourceUrl: row.sourceUrl } : {}),
    ...(row.confidence !== undefined ? { confidence: row.confidence } : {}),
    ...(row.locked === true ? { locked: true } : {}),
    ...(row.draft ? { draft: row.draft } : {}),
    ...(row.summary !== undefined ? { summary: row.summary } : {}),
  };
}

function storedValues(
  place: Doc<"places">,
): Record<string, FieldValue | undefined> {
  return {
    name: place.name,
    aliases: place.aliases,
    brandKey: place.brandKey,
    lat: place.lat,
    lng: place.lng,
    city: place.city,
    cityId: place.cityId,
    address: place.address,
    neighborhood: place.neighborhood,
    region: place.region,
    countryCode: place.countryCode,
    postalCode: place.postalCode,
    timezone: place.timezone,
    type: place.type,
    sourceType: place.sourceType,
    kind: place.kind,
    cuisine: place.cuisine,
    cuisines: place.cuisines,
    category: place.category,
    emoji: place.emoji,
    operatingStatus: place.operatingStatus,
    priceLevel: place.priceLevel,
    features: place.features,
  };
}

function placeValue(place: Doc<"places">, key: string): FieldValue | undefined {
  return storedValues(place)[key];
}

function assertObservation(request: ProposeRequest): void {
  if (
    request.sourceUrl !== undefined &&
    request.sourceUrl.length > SOURCE_URL_LIMIT
  )
    throw new Error("Source URL is too long");
  if (
    request.confidence !== undefined &&
    (!Number.isFinite(request.confidence) ||
      request.confidence < 0 ||
      request.confidence > 1)
  )
    throw new Error("Confidence must be between 0 and 1");
}
