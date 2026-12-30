import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  acceptsValue,
  canonical,
  confirmedExpiry,
  decide,
  DETAIL_FIELD_KEYS,
  FIELD_GROUPS,
  expirationPlan,
  groupKeys,
  holdsDetails,
  nextExpiry,
  outcomeName,
  type DecideResult,
  type FieldObservation,
  type FieldValue,
  PLACE_FIELD_KEYS,
} from "./fieldProvenance";
import { isOutdated } from "./catalogRelease";
import { foldedSearchName } from "./placeName";
import { indexPlace } from "./placeIndex";
import { logEvent } from "./log";
import { isDetailField, validDetail } from "./placeDetailsFields";
import type { ProvenanceSource } from "./placeRefFields";
import { matchId } from "./providerRefs";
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
  groups: GroupInput[];
};

type Details = Doc<"placeDetails">;
type Stored = Record<string, FieldValue | undefined>;

export type GroupOutcome = {
  outcome: string;
  changesVenue: boolean;
  opensReview: boolean;
};

export async function proposeGroups(
  ctx: MutationCtx,
  place: Doc<"places">,
  request: ProposeRequest,
): Promise<string[]> {
  const outcomes = await proposeEach(ctx, place, request);
  return outcomes.map(({ outcome }) => outcome);
}

export async function proposeEach(
  ctx: MutationCtx,
  place: Doc<"places">,
  request: ProposeRequest,
): Promise<GroupOutcome[]> {
  assertObservation(request);
  assertGroups(place, request.groups);
  const authority = await authorityOf(ctx, place, request);
  let current = place;
  const outcomes: GroupOutcome[] = [];
  for (const group of request.groups) {
    const {
      result,
      place: next,
      opensReview = false,
    } = await proposeOne(ctx, current, request, authority, group);
    outcomes.push({
      outcome: outcomeName(result),
      changesVenue:
        result.kind === "apply" && Object.keys(result.patch).length > 0,
      opensReview,
    });
    if (next) current = next;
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
  { source, ref, observedAt }: ProposeRequest,
): Promise<Authority> {
  if (source !== "overture" && source !== "foursquare") return undefined;
  const match = ref === undefined ? undefined : await matchId(ctx, source, ref);
  if (
    (match?.kind !== "current" && match?.kind !== "retired") ||
    match.place._id !== place._id
  )
    return { state: "unverified" };
  if (match.kind === "retired") return { state: "retired" };
  const outdated = await isOutdated(ctx, [place._id], source, observedAt);
  return { state: outdated ? "outdated" : "active" };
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
  await carryValueConflicts(ctx, await openConflictsOf(ctx, from), to);
}

export async function openConflictsOf(
  ctx: QueryCtx,
  placeId: Id<"places">,
): Promise<Doc<"placeMatchReviews">[]> {
  const sources = await ctx.db
    .query("placeFieldSources")
    .withIndex("by_place_and_field", (q) => q.eq("placeId", placeId))
    .take(MAX_HISTORY);
  const fields = new Set([...FIELD_GROUPS, ...sources.map((row) => row.field)]);
  const open: Doc<"placeMatchReviews">[] = [];
  for (const field of fields)
    open.push(...(await openValueConflicts(ctx, placeId, field)));
  return open;
}

export async function carryValueConflicts(
  ctx: MutationCtx,
  open: Doc<"placeMatchReviews">[],
  to: Id<"places">,
): Promise<void> {
  for (const review of open) {
    const {
      field,
      proposedSource: source,
      proposedObservedAt: observedAt,
    } = review;
    if (
      review.proposedExpiresAt !== undefined &&
      field !== undefined &&
      source !== undefined &&
      observedAt !== undefined
    )
      await recordExpiration(ctx, { placeId: to, field, source, observedAt });
  }
  await resolveConflicts(ctx, open, Date.now());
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
  const held = before ? await storedValues(ctx, before, row.field) : {};
  if (before)
    await writePlace(
      ctx,
      before,
      Object.fromEntries(
        (row.expiringKeys ?? keys)
          .filter((key) => held[key] !== undefined)
          .map((key) => [key, null]),
      ),
    );
  const place = await ctx.db.get(row.placeId);
  if (place) await recordExpiration(ctx, row);
  const stored = place ? await storedValues(ctx, place, row.field) : {};
  const group = groupKeys(row.field, held) ?? [];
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
  const stored = await storedValues(ctx, place, group.field);
  const expired = await expirationRow(
    ctx,
    place._id,
    group.field,
    request.source,
  );
  const decided = decide(
    observation,
    existingRow,
    stored,
    open.length > 0,
    expired?.observedAt,
  );
  const proposed = open.find(
    (row) =>
      row.proposedSource === request.source &&
      row.existingSource === existingRow?.source,
  );
  const result: DecideResult =
    decided.kind === "conflict" &&
    (proposed?.proposedObservedAt ?? 0) > request.observedAt
      ? { kind: "refuse", reason: "stale_observation" }
      : decided;
  return { existingRow, open, proposed, observation, stored, result };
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
): Promise<{
  result: DecideResult;
  place: Doc<"places"> | null;
  opensReview?: boolean;
}> {
  const { existingRow, open, proposed, observation, stored, result } =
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
      const expiry = confirmedExpiry(existingRow, observation, stored);
      if (expiry)
        await ctx.db.patch(existingRow._id, {
          observedAt: observation.observedAt,
          expiresAt: expiry.expiresAt,
          expiringKeys: expiry.expiringKeys,
        });
    }
    return { result, place: null };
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
    return { result, place: null, opensReview: proposed === undefined };
  }
  if (result.kind === "unchanged") {
    if (request.source === "editor")
      await resolveConflicts(ctx, open, request.observedAt);
    return { result, place: null };
  }
  await writeProvenance(ctx, place, existingRow, observation, stored, result);
  const updated =
    result.kind === "apply" ? await writePlace(ctx, place, result.patch) : null;
  if (result.kind === "apply")
    await resolveConflicts(ctx, open, request.observedAt);
  return { result, place: updated };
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
  stored: Stored,
  result: Extract<DecideResult, { kind: "apply" | "draft" }>,
): Promise<void> {
  const sameSource = existing?.source === observation.source;
  const refreshAt =
    observation.refreshAt ?? (sameSource ? existing?.refreshAt : undefined);
  const { expiresAt, expiringKeys } = nextExpiry(existing, observation, stored);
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

async function writePlace(
  ctx: MutationCtx,
  place: Doc<"places">,
  changes: Record<string, FieldValue | null>,
): Promise<Doc<"places"> | null> {
  const patch: Partial<Doc<"places">> = {};
  const details: Partial<Details> = {};
  for (const [key, value] of Object.entries(changes)) {
    const cleared = value === null ? undefined : value;
    if (acceptsValue(key, cleared))
      Object.assign(isDetailField(key) ? details : patch, { [key]: cleared });
  }
  if (Object.keys(details).length > 0)
    await writeDetails(ctx, place._id, details);
  if (typeof patch.name === "string")
    patch.searchName = foldedSearchName(patch.name);
  if (Object.keys(patch).length === 0 && Object.keys(details).length === 0)
    return null;
  await ctx.db.patch(place._id, {
    ...patch,
    updatedAt: Math.max(Date.now(), (place.updatedAt ?? 0) + 1),
  });
  const fresh = await ctx.db.get(place._id);
  if (fresh && fresh.status === "live" && ("lat" in patch || "lng" in patch))
    await indexPlace(ctx, fresh);
  return fresh;
}

async function writeDetails(
  ctx: MutationCtx,
  placeId: Id<"places">,
  changes: Partial<Details>,
): Promise<void> {
  const row = await detailsRow(ctx, placeId);
  const left = { ...row, ...changes } as Record<string, unknown>;
  const empty = DETAIL_FIELD_KEYS.every((key) => left[key] === undefined);
  if (row === null) {
    if (!empty)
      await ctx.db.insert("placeDetails", {
        ...changes,
        placeId,
        updatedAt: Date.now(),
      });
  } else if (empty) await ctx.db.delete(row._id);
  else await ctx.db.patch(row._id, { ...changes, updatedAt: Date.now() });
}

async function detailsRow(
  ctx: QueryCtx,
  placeId: Id<"places">,
): Promise<Details | null> {
  return await ctx.db
    .query("placeDetails")
    .withIndex("by_place", (q) => q.eq("placeId", placeId))
    .unique();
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

export async function openValueConflicts(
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

export async function provenanceRow(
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

async function storedValues(
  ctx: QueryCtx,
  place: Doc<"places">,
  field: string,
): Promise<Stored> {
  const details = holdsDetails(field)
    ? await detailsRow(ctx, place._id)
    : undefined;
  return {
    ...pickValues(place, PLACE_FIELD_KEYS),
    ...pickValues(details ?? {}, DETAIL_FIELD_KEYS),
  };
}

function pickValues(
  row: Record<string, unknown>,
  keys: readonly string[],
): Stored {
  return Object.fromEntries(
    keys.flatMap((key) =>
      row[key] === undefined ? [] : [[key, row[key] as FieldValue]],
    ),
  );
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
    for (const [key, value] of Object.entries(values)) {
      if (!isDetailField(key)) {
        if (!fitsLimit(value)) throw new Error("Place value is too long");
      } else if (
        value !== undefined &&
        value !== null &&
        value !== "unknown" &&
        !validDetail(key, value)
      )
        throw new Error("Invalid place detail");
    }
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
