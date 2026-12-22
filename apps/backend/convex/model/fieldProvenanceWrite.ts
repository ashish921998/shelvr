import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  acceptsValue,
  canonical,
  confirmedExpiry,
  decide,
  expirationPlan,
  fieldsFor,
  nextExpiry,
  outcomeName,
  type DecideResult,
  type FieldObservation,
  type FieldValue,
  PLACE_FIELD_KEYS,
} from "./fieldProvenance";
import { isOutdated, isReleaseTime } from "./catalogRelease";
import { foldedSearchName } from "./placeName";
import { indexPlace } from "./placeIndex";
import { logEvent } from "./log";
import type { ProvenanceSource } from "./placeRefFields";
import { matchId, newestRelease, placeRefs } from "./providerRefs";
import { validPoint } from "./tripPlace";

const SOURCE_URL_LIMIT = 500;
const VALUE_LIMIT = 200;
const LIST_LIMIT = 50;
const GROUP_LIMIT = 50;
const LEASE_MS = 10 * 60 * 1000;
const DUE_PAGE = 50;
const OPEN_CONFLICTS = 8;
const MAX_HISTORY = 200;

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
  ref?: string;
  release?: true;
  groups: GroupInput[];
};

type PlacePatch = Partial<Doc<"places">>;

export async function proposeGroups(
  ctx: MutationCtx,
  place: Doc<"places">,
  request: ProposeRequest,
): Promise<string[]> {
  assertObservation(request);
  assertGroups(place, request.groups);
  const authority = await authorityOf(ctx, place, request);
  let current = place;
  const outcomes: string[] = [];
  for (const group of request.groups) {
    const next = await proposeOne(ctx, current, request, authority, group);
    outcomes.push(next.outcome);
    if (next.place) current = next.place;
  }
  return outcomes;
}

export async function previewGroups(
  ctx: QueryCtx,
  place: Doc<"places">,
  request: ProposeRequest,
): Promise<{ outcome: string; changesVenue: boolean }[]> {
  assertObservation(request);
  assertGroups(place, request.groups);
  const authority = await authorityOf(ctx, place, request);
  const previews = [];
  for (const group of request.groups) {
    const { result } = await decideGroup(ctx, place, request, authority, group);
    previews.push({
      outcome: outcomeName(result),
      changesVenue:
        result.kind === "apply" && Object.keys(result.patch).length > 0,
    });
  }
  return previews;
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
  const byPlace = new Map<Id<"places">, string[]>();
  for (const row of due) {
    await ctx.db.patch(row._id, { refreshAt: now + LEASE_MS });
    byPlace.set(row.placeId, [...(byPlace.get(row.placeId) ?? []), row.field]);
  }
  const claimed = [...byPlace].map(([placeId, fields]) => ({
    placeId,
    fields,
  }));
  const fieldCount = due.length;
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
  const cap = Math.min(Math.max(limit, 1), DUE_PAGE);
  const reviews = await expireProposals(ctx, now, cap);
  const page = await ctx.db
    .query("placeFieldSources")
    .withIndex("by_expires_at", (q) =>
      q.gte("expiresAt", 0).lte("expiresAt", now),
    )
    .paginate({ numItems: cap, cursor });
  const done = page.isDone && reviews < cap;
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
    await expireRow(ctx, row, plan.keys, now);
    cleared += 1;
  }
  logEvent("info", "place_provenance_expired", {
    examined: page.page.length,
    cleared,
    skippedDisabled,
    reviews,
    done,
  });
  return {
    examined: page.page.length,
    cleared,
    skippedDisabled,
    done,
    continueCursor: page.continueCursor,
  };
}

type Authority = FieldObservation["authority"];

async function authorityOf(
  ctx: QueryCtx,
  place: Doc<"places">,
  { source, ref, observedAt, release }: ProposeRequest,
): Promise<Authority> {
  if (source !== "overture" && source !== "foursquare") return undefined;
  const match = ref === undefined ? undefined : await matchId(ctx, source, ref);
  if (
    (match?.kind !== "current" && match?.kind !== "retired") ||
    match.place._id !== place._id
  )
    return { state: "unverified" };
  if (match.kind === "retired") return { state: "retired" };
  const refs = await placeRefs(ctx, place._id, source);
  const outdated = release
    ? observedAt < newestRelease(refs)
    : await isOutdated(ctx, [place._id], source, observedAt);
  return {
    state: outdated ? "outdated" : "active",
    unstamped: refs.every(
      (row) => row.ref !== ref || row.newestRelease === undefined,
    ),
  };
}

export async function carryFieldHistory(
  ctx: MutationCtx,
  from: Id<"places">,
  to: Id<"places">,
): Promise<void> {
  const history = await ctx.db
    .query("placeFieldExpirations")
    .withIndex("by_place_and_field_and_source", (q) => q.eq("placeId", from))
    .take(MAX_HISTORY + 1);
  const sources = await ctx.db
    .query("placeFieldSources")
    .withIndex("by_place_and_field", (q) => q.eq("placeId", from))
    .take(MAX_HISTORY + 1);
  if (Math.max(history.length, sources.length) > MAX_HISTORY)
    throw new Error("Too much field history on one place");
  const dated = sources.filter((row) => row.expiresAt !== undefined);
  for (const row of [...history, ...dated])
    await recordExpiration(ctx, { ...row, placeId: to });
  for (const { field } of sources) {
    const open = await openValueConflicts(ctx, from, field);
    for (const review of open) {
      const { proposedSource: source, proposedObservedAt: observedAt } = review;
      if (
        review.proposedExpiresAt !== undefined &&
        source !== undefined &&
        observedAt !== undefined
      )
        await recordExpiration(ctx, { placeId: to, field, source, observedAt });
    }
    await resolveConflicts(ctx, open, Date.now());
  }
}

async function expireProposals(
  ctx: MutationCtx,
  now: number,
  cap: number,
): Promise<number> {
  const due = await ctx.db
    .query("placeMatchReviews")
    .withIndex("by_proposed_expires_at", (q) =>
      q.gte("proposedExpiresAt", 0).lte("proposedExpiresAt", now),
    )
    .take(cap);
  await resolveConflicts(ctx, due, now);
  return due.length;
}

async function expireRow(
  ctx: MutationCtx,
  row: Doc<"placeFieldSources">,
  keys: readonly string[],
  now: number,
): Promise<void> {
  await resolveConflicts(
    ctx,
    await openValueConflicts(ctx, row.placeId, row.field),
    now,
  );
  const before = await ctx.db.get(row.placeId);
  if (before) await clearExpiredFields(ctx, before, row.expiringKeys ?? keys);
  const place = await ctx.db.get(row.placeId);
  if (place) await recordExpiration(ctx, row);
  const stored = place ? storedValues(place) : {};
  const group = fieldsFor(row.field) ?? [];
  const kept = group.filter((key) => stored[key] !== undefined);
  if (!place || (kept.length === 0 && !(row.locked && group.length > 0))) {
    await ctx.db.delete(row._id);
    return;
  }
  await ctx.db.patch(row._id, {
    expiresAt: undefined,
    expiringKeys: undefined,
    summary: canonical(
      row.field,
      Object.fromEntries(kept.map((key) => [key, stored[key]])),
    ),
  });
}

async function expirationRow(
  ctx: QueryCtx,
  placeId: Id<"places">,
  field: string,
  source: ProvenanceSource,
) {
  return await ctx.db
    .query("placeFieldExpirations")
    .withIndex("by_place_and_field_and_source", (q) =>
      q.eq("placeId", placeId).eq("field", field).eq("source", source),
    )
    .unique();
}

async function recordExpiration(
  ctx: MutationCtx,
  {
    placeId,
    field,
    source,
    observedAt,
  }: Pick<
    Doc<"placeFieldSources">,
    "placeId" | "field" | "source" | "observedAt"
  >,
): Promise<void> {
  const known = await expirationRow(ctx, placeId, field, source);
  if (!known)
    await ctx.db.insert("placeFieldExpirations", {
      placeId,
      field,
      source,
      observedAt,
    });
  else if (known.observedAt < observedAt)
    await ctx.db.patch(known._id, { observedAt });
}

async function decideGroup(
  ctx: QueryCtx,
  place: Doc<"places">,
  request: ProposeRequest,
  authority: Authority,
  group: GroupInput,
) {
  const existingRow = await provenanceRow(ctx, place._id, group.field);
  const open = await openValueConflicts(ctx, place._id, group.field);
  const observation = observationFor(request, authority, group);
  const expired = await expirationRow(
    ctx,
    place._id,
    group.field,
    request.source,
  );
  const known = (time: number) =>
    request.release &&
    request.source === "overture" &&
    authority?.unstamped &&
    !isReleaseTime(time)
      ? request.observedAt - 1
      : time;
  const existing = existingRow && {
    ...existingRow,
    observedAt:
      existingRow.source === request.source
        ? known(existingRow.observedAt)
        : existingRow.observedAt,
  };
  const decided = decide(
    observation,
    existing,
    storedValues(place),
    open.length > 0,
    expired === null ? undefined : known(expired.observedAt),
  );
  const proposed = open.find(
    (row) =>
      row.proposedSource === request.source &&
      row.existingSource === existingRow?.source,
  );
  const result: DecideResult =
    decided.kind === "conflict" &&
    known(proposed?.proposedObservedAt ?? 0) > request.observedAt
      ? { kind: "refuse", reason: "stale_observation" }
      : decided;
  return { existingRow, open, proposed, observation, result };
}

function droppedDeadline(
  request: ProposeRequest,
  existing: Doc<"placeFieldSources"> | null,
  result: DecideResult,
): boolean {
  if (request.expiresAt === undefined) return false;
  if (result.kind === "refuse")
    return (
      result.reason !== "unknown_field" && result.reason !== "provider_policy"
    );
  return result.kind === "unchanged" && existing?.source !== request.source;
}

async function proposeOne(
  ctx: MutationCtx,
  place: Doc<"places">,
  request: ProposeRequest,
  authority: Authority,
  group: GroupInput,
): Promise<{ outcome: string; place: Doc<"places"> | null }> {
  const { existingRow, open, proposed, observation, result } =
    await decideGroup(ctx, place, request, authority, group);
  if (droppedDeadline(request, existingRow, result))
    await recordExpiration(ctx, {
      placeId: place._id,
      field: group.field,
      source: request.source,
      observedAt: request.observedAt,
    });
  if (result.kind === "refuse") {
    if (existingRow && result.reason === "pending_conflict") {
      const expiry = confirmedExpiry(
        existingRow,
        observation,
        storedValues(place),
      );
      if (expiry)
        await ctx.db.patch(existingRow._id, {
          observedAt: observation.observedAt,
          expiresAt: expiry.expiresAt,
          expiringKeys: expiry.expiringKeys,
        });
    }
    return { outcome: outcomeName(result), place: null };
  }
  if (result.kind === "conflict") {
    await upsertConflict(
      ctx,
      place,
      observation,
      result,
      existingRow?.source,
      proposed,
    );
    return { outcome: outcomeName(result), place: null };
  }
  if (result.kind === "unchanged") {
    if (request.source === "editor")
      await resolveConflicts(ctx, open, request.observedAt);
    return { outcome: outcomeName(result), place: null };
  }
  await writeProvenance(ctx, place, existingRow, observation, result);
  const updated =
    result.kind === "apply" ? await patchPlace(ctx, place, result.patch) : null;
  if (result.kind === "apply")
    await resolveConflicts(ctx, open, request.observedAt);
  return {
    outcome: outcomeName(result),
    place: updated ?? place,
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
  authority: Authority,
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
    ...(authority ? { authority } : {}),
    expired: request.expiresAt !== undefined && request.expiresAt <= Date.now(),
  };
}

async function writeProvenance(
  ctx: MutationCtx,
  place: Doc<"places">,
  existing: Doc<"placeFieldSources"> | null,
  observation: FieldObservation,
  result: Extract<DecideResult, { kind: "apply" | "draft" }>,
): Promise<void> {
  const sameSource = existing?.source === observation.source;
  const refreshAt =
    observation.refreshAt ?? (sameSource ? existing?.refreshAt : undefined);
  const { expiresAt, expiringKeys } = nextExpiry(
    existing,
    observation,
    storedValues(place),
  );
  const sourceUrl =
    observation.sourceUrl ?? (sameSource ? existing?.sourceUrl : undefined);
  const confidence =
    result.kind === "draft" ? observation.confidence : result.confidence;
  const locked = result.kind === "apply" ? result.locked : undefined;
  const draft = result.draft;
  const fields = {
    source: observation.source,
    observedAt: observation.observedAt,
    summary: result.summary,
    ...(refreshAt !== undefined ? { refreshAt } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    ...(expiringKeys ? { expiringKeys } : {}),
    ...(sourceUrl !== undefined ? { sourceUrl } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(locked ? { locked } : {}),
    ...(draft ? { draft } : {}),
  };
  if (existing) {
    if (!sameSource) await recordExpiration(ctx, existing);
    await ctx.db.patch(existing._id, {
      ...fields,
      refreshAt,
      expiresAt,
      expiringKeys,
      sourceUrl,
      confidence,
      locked,
      draft,
    });
    return;
  }
  await ctx.db.insert("placeFieldSources", {
    placeId: place._id,
    field: observation.field,
    ...fields,
  });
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
    patch.searchName = foldedSearchName(patch.name);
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

function assignPatch(
  patch: PlacePatch,
  key: string,
  value: FieldValue | null,
): void {
  const cleared = value === null ? undefined : value;
  if (acceptsValue(key, cleared)) Object.assign(patch, { [key]: cleared });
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
  existingSource: ProvenanceSource | undefined,
  match: Doc<"placeMatchReviews"> | undefined,
): Promise<void> {
  const details = {
    currentValue: result.currentValue,
    proposedValue: result.proposedValue,
    proposedObservedAt: observation.observedAt,
    proposedExpiresAt: observation.expiresAt ?? match?.proposedExpiresAt,
    sourceUrl: observation.sourceUrl,
  };
  if (match) {
    if (
      match.currentValue !== details.currentValue ||
      match.proposedValue !== details.proposedValue ||
      match.proposedObservedAt !== details.proposedObservedAt ||
      match.proposedExpiresAt !== details.proposedExpiresAt ||
      match.sourceUrl !== details.sourceUrl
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
  for (const review of open) {
    const { placeId, field, proposedSource, proposedObservedAt } = review;
    if (
      placeId !== undefined &&
      field !== undefined &&
      proposedSource !== undefined &&
      proposedObservedAt !== undefined
    )
      await recordExpiration(ctx, {
        placeId,
        field,
        source: proposedSource,
        observedAt: proposedObservedAt,
      });
    await ctx.db.patch(review._id, {
      status: "resolved",
      resolvedAt,
      currentValue: undefined,
      proposedValue: undefined,
      proposedExpiresAt: undefined,
    });
  }
}

async function openValueConflicts(
  ctx: QueryCtx,
  placeId: Id<"places">,
  field: string,
): Promise<Doc<"placeMatchReviews">[]> {
  const rows = await ctx.db
    .query("placeMatchReviews")
    .withIndex("by_place_and_field_and_status", (q) =>
      q.eq("placeId", placeId).eq("field", field).eq("status", "open"),
    )
    .take(OPEN_CONFLICTS);
  return rows.filter((row) => row.reason === "value_conflict");
}

async function provenanceRow(
  ctx: QueryCtx,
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

function storedValues(
  place: Doc<"places">,
): Record<string, FieldValue | undefined> {
  const row: Record<string, unknown> = place;
  return Object.fromEntries(
    PLACE_FIELD_KEYS.flatMap((key) =>
      row[key] === undefined ? [] : [[key, row[key] as FieldValue]],
    ),
  );
}

function placeValue(place: Doc<"places">, key: string): FieldValue | undefined {
  return storedValues(place)[key];
}

function assertObservation(request: ProposeRequest): void {
  const { observedAt, refreshAt = 0, expiresAt = 0 } = request;
  if (
    ![observedAt, refreshAt, expiresAt].every(
      (time) => Number.isFinite(time) && time >= 0,
    )
  )
    throw new Error("Times must be finite and not negative");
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

function assertGroups(
  place: Doc<"places">,
  groups: readonly GroupInput[],
): void {
  if (groups.length > GROUP_LIMIT) throw new Error("Too many groups");
  for (const { field, values = {} } of groups) {
    for (const value of Object.values(values))
      if (!fitsLimit(value)) throw new Error("Place value is too long");
    if (
      field === "point" &&
      !validPoint(
        coordinate(values.lat, place.lat),
        coordinate(values.lng, place.lng),
      )
    )
      throw new Error("Point is out of range");
  }
}

function fitsLimit(value: unknown): boolean {
  if (typeof value === "string") return value.length <= VALUE_LIMIT;
  if (Array.isArray(value))
    return value.length <= LIST_LIMIT && value.every(fitsLimit);
  return true;
}

function coordinate(value: unknown, stored: number): number {
  return typeof value === "number" ? value : stored;
}
