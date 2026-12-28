import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  attachImportIds,
  type Release,
  isOutdated,
  releaseTarget,
} from "./catalogRelease";
import { locationsClash, resolveCity } from "./cityResolution";
import {
  type GroupInput,
  type GroupOutcome,
  proposeEach,
  provenanceRow,
} from "./fieldProvenanceWrite";
import { type Coverage, isCovered } from "./openDataset";
import { isElsewhere, isNear } from "./matchDistance";
import {
  type CreateBlock,
  createBlock,
  isSkipped,
  type OpenPlace,
  openPlaceGroups,
  openPlaceKind,
  placeProblem,
  type SentPlace,
  type SkippedPlace,
} from "./openPlaces";
import {
  hasApplePoint,
  kindsClash,
  type MatchRecord,
  matchVenue,
} from "./placeMatcher";
import { foldedSearchName } from "./placeName";
import type { MatchReviewReason } from "./placeRefFields";
import {
  canonicalPlace,
  type ImportId,
  type ImportRecord,
  type Match,
  matchIds,
  openReviews,
  recordReview,
  senderOf,
  type ReviewDraft,
  wholeRecord,
} from "./providerRefs";
import {
  acceptedPoint,
  editorsVenue,
  settledNearby,
  withoutRejectedVenues,
} from "./settledIds";

const MAX_ALIASES = 10;
const MAX_NEWER_RUNS = 500;
const BUDGET_SHARE = 0.7;

export type ImportContext = Release & {
  newer: Coverage[];
  runId?: Id<"placeImportRuns">;
};

export type VenueOutcome =
  | "existing"
  | "matched"
  | "created"
  | "outdated"
  | "retiredRef"
  | "conflict"
  | "ambiguous_match"
  | "incomplete_candidates"
  | CreateBlock;

export type RecordResult = {
  outcome: VenueOutcome;
  attached: number;
  openedReviews: number;
  fields: GroupOutcome[];
  unknownCity: boolean;
};

const CREATE_BLOCKS: ReadonlySet<VenueOutcome> = new Set<CreateBlock>([
  "closed",
  "low_confidence",
  "no_locality",
]);

type Place = Doc<"places">;
type Review = Doc<"placeMatchReviews">;

type Incoming = {
  place: OpenPlace;
  ids: ImportId[];
  record: ImportRecord;
  match: MatchRecord;
};

type Settled = {
  outcome: "existing" | "matched" | "created";
  placeId: Id<"places">;
  matchedBy: "import" | "checked_search";
  ids: ImportId[];
};

type Decision =
  | Settled
  | {
      outcome: Exclude<VenueOutcome, Settled["outcome"]>;
      drafts: ReviewDraft[];
      replaces?: ImportId[];
      settledAt?: Id<"places">;
    };

export async function newerCoverages(
  ctx: QueryCtx,
  { provider, observedAt }: Release,
): Promise<Coverage[]> {
  const coverages: Coverage[] = [];
  for (const state of ["finalizing", "completed"] as const) {
    const runs = await ctx.db
      .query("placeImportRuns")
      .withIndex("by_provider_and_state_and_observed_at", (q) =>
        q
          .eq("provider", provider)
          .eq("state", state)
          .gt("observedAt", observedAt),
      )
      .order("desc")
      .take(MAX_NEWER_RUNS + 1);
    if (runs.length > MAX_NEWER_RUNS)
      throw new Error(
        "Too many newer imports to compare. Import a newer release",
      );
    coverages.push(...runs.map((run) => run.coverage));
  }
  return coverages;
}

export async function importContext(
  ctx: QueryCtx,
  { provider, observedAt }: Release,
): Promise<ImportContext> {
  const unnamed = await ctx.db
    .query("places")
    .withIndex("by_search_name_and_lat", (q) => q.eq("searchName", undefined))
    .first();
  if (unnamed !== null)
    throw new Error(
      "A venue has no search name. Run places:backfillSearchName first",
    );
  const newer = await newerCoverages(ctx, { provider, observedAt });
  return { provider, observedAt, newer };
}

export async function hasBudget(ctx: QueryCtx): Promise<boolean> {
  const metrics = await ctx.meta.getTransactionMetrics();
  return Object.values(metrics).every(
    ({ used, remaining }) => used <= BUDGET_SHARE * (used + remaining),
  );
}

export async function importPlace(
  ctx: MutationCtx,
  run: ImportContext,
  place: OpenPlace,
): Promise<RecordResult> {
  const none = {
    attached: 0,
    openedReviews: 0,
    fields: [],
    unknownCity: false,
  };
  if (isCovered(place, run.newer)) return { outcome: "outdated", ...none };
  const incoming = await incomingOf(ctx, run, place);
  const own: Review[] = [];
  for (const { provider, ref } of incoming.ids)
    own.push(...(await openReviews(ctx, provider, ref)));
  if (
    own.some(
      (row) =>
        row.proposedSource === run.provider &&
        Math.max(row.proposedObservedAt ?? 0, row.lastSeenAt ?? 0) >
          run.observedAt,
    )
  )
    return { outcome: "outdated", ...none };
  const decision = await decideVenue(ctx, run, incoming);
  if (!("placeId" in decision)) {
    let openedReviews = 0;
    for (const draft of decision.drafts)
      if ((await recordReview(ctx, draft)).opened) openedReviews++;
    for (const { provider, ref } of decision.replaces ?? [])
      for (const row of await openReviews(ctx, provider, ref))
        if (isAnswered(row, run, place.ref)) await resolveReview(ctx, row._id);
    if (decision.settledAt !== undefined)
      await settleReviews(
        ctx,
        run,
        [incoming.ids[0]],
        place.ref,
        decision.settledAt,
      );
    if (decision.outcome !== "outdated")
      await confirmReviews(
        ctx,
        run,
        own,
        incoming.record,
        CREATE_BLOCKS.has(decision.outcome),
      );
    return { outcome: decision.outcome, ...none, openedReviews };
  }
  const { outcome, placeId, matchedBy, ids } = decision;
  const { refused, attached, openedReviews } = await attachImportIds(
    ctx,
    placeId,
    ids,
    run,
    { matchedBy, record: incoming.record },
  );
  if (refused) {
    if (outcome === "created")
      throw new Error("Conflicting catalog place identifiers");
    await confirmReviews(ctx, run, own, incoming.record);
    return { outcome: "conflict", ...none, openedReviews };
  }
  const venue = await ctx.db.get(placeId);
  if (venue === null) throw new Error("Place not found");
  const ours = venue.status === "catalog";
  const fields = ours
    ? await proposeFacts(ctx, run, venue, incoming, outcome)
    : [];
  const city = ours
    ? await reviewCity(ctx, placeId, incoming)
    : { unknown: false, opened: false };
  await settleReviews(ctx, run, incoming.ids, place.ref, placeId);
  await confirmReviews(ctx, run, own, incoming.record);
  return {
    outcome,
    attached,
    fields,
    unknownCity: city.unknown,
    openedReviews:
      fields.filter(({ opensReview }) => opensReview).length +
      (city.opened ? 1 : 0),
  };
}

function idsOf(
  { provider }: Release,
  { ref, foursquareRef }: SentPlace,
): ImportId[] {
  return [
    { provider, ref },
    ...(provider === "overture" && foursquareRef !== undefined
      ? [{ provider: "foursquare" as const, ref: foursquareRef }]
      : []),
  ];
}

async function skipPlace(
  ctx: MutationCtx,
  run: ImportContext,
  place: SkippedPlace,
): Promise<void> {
  for (const { provider, ref } of idsOf(run, place))
    for (const row of await openReviews(ctx, provider, ref))
      if (
        row.proposedSource === run.provider &&
        row.reason !== "value_conflict" &&
        mayBeFrom(row, place.ref) &&
        Math.max(row.proposedObservedAt ?? 0, row.lastSeenAt ?? 0) <
          run.observedAt &&
        !isCovered(row, run.newer)
      )
        await ctx.db.patch(row._id, { lastSeenAt: run.observedAt });
}

async function incomingOf(
  ctx: QueryCtx,
  run: Release,
  place: OpenPlace,
): Promise<Incoming> {
  const { provider, observedAt } = run;
  const { name, lat, lng, locality, region, countryCode } = place;
  const ids = idsOf(run, place);
  const city =
    locality === undefined
      ? null
      : await resolveCity(ctx, {
          name: locality,
          countryCode,
          region,
          point: { lat, lng },
        });
  const searchName = foldedSearchName(name);
  const kind = openPlaceKind(place);
  return {
    place,
    ids,
    record: {
      name,
      ...(locality === undefined ? {} : { city: locality }),
      ...(countryCode === undefined ? {} : { countryCode }),
      ...(region === undefined ? {} : { region }),
      ...(kind === undefined ? {} : { kind }),
      searchName,
      lat,
      lng,
      proposedSource: provider,
      proposedRef: place.ref,
      proposedObservedAt: observedAt,
    },
    match: {
      ids,
      searchName,
      lat,
      lng,
      kind,
      locality,
      cityId: city?.cityId ?? undefined,
      countryCode,
    },
  };
}

async function decideVenue(
  ctx: MutationCtx,
  run: ImportContext,
  incoming: Incoming,
): Promise<Decision> {
  const { place, record, match } = incoming;
  const ownDraft = (
    reason: MatchReviewReason,
    placeIds: Id<"places">[],
  ): ReviewDraft => ({ reason, ...incoming.ids[0], placeIds, record });
  const known = await matchIds(ctx, incoming.ids, record);
  const matches = await withoutRejectedVenues(ctx, known);
  const ids = matches.map(({ provider, ref }) => ({ provider, ref }));
  const target = await releaseTarget(ctx, matches, run, record);
  if (target.kind === "outdated") return { outcome: "outdated", drafts: [] };
  const settledAt = retiredByEditor(matches);
  if (settledAt !== undefined)
    return { outcome: "retiredRef", drafts: [], settledAt };
  const block = createBlock(run.provider, place);
  const settled = await settledNearby(ctx, known, place);
  if (
    settled.length > 0 &&
    (target.kind === "insert" || target.kind === "write")
  ) {
    if (await isOutdated(ctx, settled, run.provider, run.observedAt))
      return { outcome: "outdated", drafts: [] };
    return block !== null
      ? { outcome: block, drafts: [] }
      : {
          outcome: "conflict",
          drafts: [
            ownDraft("provider_conflict", [
              ...settled,
              ...(target.kind === "write" ? [target.place._id] : []),
            ]),
          ],
        };
  }
  switch (target.kind) {
    case "lookup":
      return { outcome: "retiredRef", drafts: [] };
    case "conflict":
      return { outcome: "conflict", drafts: target.reviews };
    case "pair":
      return {
        outcome: "conflict",
        drafts: [
          ownDraft(
            "provider_conflict",
            target.places.map((venue) => venue._id),
          ),
        ],
        replaces: incoming.ids.slice(1),
      };
    case "write": {
      const venue = target.place;
      const own = matches[0].kind === "current";
      if (!own && block !== null) return { outcome: block, drafts: [] };
      const agrees = own
        ? !(await hasMoved(ctx, run, venue, place)) ||
          (await acceptedPoint(ctx, matches[0], place))
        : await sameVenue(ctx, venue, match);
      return agrees
        ? {
            outcome: own ? "existing" : "matched",
            placeId: venue._id,
            matchedBy: "import",
            ids,
          }
        : {
            outcome: "ambiguous_match",
            drafts: [ownDraft("ambiguous_match", [venue._id])],
          };
    }
    case "insert":
      break;
  }
  if (block !== null) return { outcome: block, drafts: [] };
  const found = await matchVenue(ctx, match, run);
  switch (found.kind) {
    case "outdated":
      return { outcome: "outdated", drafts: [] };
    case "match":
      return {
        outcome: "matched",
        placeId: found.place._id,
        matchedBy: "checked_search",
        ids,
      };
    case "review":
      return {
        outcome:
          found.reason === "provider_conflict" ? "conflict" : found.reason,
        drafts: [ownDraft(found.reason, found.placeIds)],
      };
    case "new":
      return {
        outcome: "created",
        placeId: await insertVenue(ctx, run, incoming),
        matchedBy: "import",
        ids,
      };
  }
}

function retiredByEditor(matches: readonly Match[]): Id<"places"> | undefined {
  const [own, ...others] = matches;
  const venue = editorsVenue(own);
  const contested = others.some(
    (match) =>
      match.kind === "conflict" ||
      (match.kind !== "free" && match.place._id !== venue),
  );
  return own.kind === "retired" && !contested ? venue : undefined;
}

async function hasMoved(
  ctx: QueryCtx,
  { provider }: Release,
  venue: Place,
  place: OpenPlace,
): Promise<boolean> {
  if (!isElsewhere(venue, place)) return false;
  const point = await provenanceRow(ctx, venue._id, "point");
  return point?.source === provider;
}

async function sameVenue(
  ctx: QueryCtx,
  venue: Place,
  match: MatchRecord,
): Promise<boolean> {
  return (
    foldedSearchName(venue.name) === match.searchName &&
    !(await hasApplePoint(ctx, venue)) &&
    isNear(venue, match) &&
    !kindsClash(venue.kind, match.kind) &&
    !(await locationsClash(ctx, venue, match))
  );
}

async function insertVenue(
  ctx: MutationCtx,
  { provider, runId }: ImportContext,
  { place, match }: Incoming,
): Promise<Id<"places">> {
  const { name, lat, lng, locality } = place;
  if (locality === undefined) throw new Error("A venue needs a city");
  const facts: Partial<Place> = {};
  for (const { values } of openPlaceGroups(place)) Object.assign(facts, values);
  return await ctx.db.insert("places", {
    ...facts,
    name,
    lat,
    lng,
    searchName: match.searchName,
    city: locality,
    ...(match.cityId === undefined ? {} : { cityId: match.cityId }),
    ...(provider === "overture" ? { source: provider } : {}),
    ...(runId === undefined ? {} : { importRunId: runId }),
    status: "catalog",
    addedAt: Date.now(),
  });
}

async function proposeFacts(
  ctx: MutationCtx,
  run: Release,
  venue: Place,
  { place, match }: Incoming,
  outcome: Settled["outcome"],
): Promise<GroupOutcome[]> {
  const groups: GroupInput[] = openPlaceGroups(place);
  const address = addressOf(venue, place, match, outcome === "created");
  const known = groups.find(({ field }) => field === "address");
  if (known) known.values = { ...known.values, ...address };
  else if (Object.keys(address).length > 0)
    groups.push({ field: "address", values: address });
  return await proposeEach(ctx, venue, {
    source: run.provider,
    observedAt: run.observedAt,
    ref: place.ref,
    groups:
      outcome === "created"
        ? groups
        : await agreeWithVenue(ctx, run, venue, groups),
  });
}

function addressOf(
  venue: Place,
  { locality }: OpenPlace,
  { cityId }: MatchRecord,
  created: boolean,
): NonNullable<GroupInput["values"]> {
  const moved = cityId !== undefined && venue.cityId !== cityId;
  return {
    ...(cityId === undefined ? {} : { cityId }),
    ...(locality !== undefined && (created || moved) ? { city: locality } : {}),
  };
}

async function agreeWithVenue(
  ctx: QueryCtx,
  { provider }: Release,
  venue: Place,
  groups: GroupInput[],
): Promise<GroupInput[]> {
  const heldByPeer = async (field: string) => {
    const source = (await provenanceRow(ctx, venue._id, field))?.source;
    return (
      source !== provider && (source === "overture" || source === "foursquare")
    );
  };
  const agreed: GroupInput[] = [];
  for (const group of groups) {
    if (group.field === "identity")
      agreed.push({
        field: "identity",
        values: identityOf(venue, group.values, await heldByPeer("identity")),
      });
    else if (
      group.field !== "point" ||
      !isNear(venue, group.values as { lat: number; lng: number }) ||
      !(await heldByPeer("point"))
    )
      agreed.push(group);
  }
  return agreed;
}

function identityOf(
  venue: Place,
  sent: GroupInput["values"] = {},
  heldByPeer: boolean,
): NonNullable<GroupInput["values"]> {
  const name = String(sent.name);
  const renamed = venue.name !== name;
  if (heldByPeer)
    return {
      name:
        foldedSearchName(name) === foldedSearchName(venue.name)
          ? venue.name
          : name,
    };
  const aliases = [
    ...new Set([
      ...(renamed ? [venue.name] : []),
      ...(venue.aliases ?? []),
      ...(Array.isArray(sent.aliases) ? sent.aliases : []),
    ]),
  ].filter((alias) => alias !== name);
  return {
    ...sent,
    ...(aliases.length > 0 ? { aliases: aliases.slice(0, MAX_ALIASES) } : {}),
  };
}

async function reviewCity(
  ctx: MutationCtx,
  placeId: Id<"places">,
  { ids, record, match }: Incoming,
): Promise<{ unknown: boolean; opened: boolean }> {
  const venue = await ctx.db.get(placeId);
  if (match.cityId !== undefined || venue?.cityId !== undefined)
    return { unknown: false, opened: false };
  const { opened } = await recordReview(ctx, {
    reason: "unknown_city",
    ...ids[0],
    placeIds: [placeId],
    record,
  });
  return { unknown: true, opened };
}

async function namesAnotherVenue(
  ctx: QueryCtx,
  { proposedSource, reason, placeIds }: Review,
  placeId: Id<"places">,
): Promise<boolean> {
  if (proposedSource !== undefined || reason !== "provider_conflict")
    return false;
  for (const id of placeIds) {
    const named = await canonicalPlace(ctx, id);
    if (named.kind === "place" && named.place._id !== placeId) return true;
  }
  return false;
}

const resolveReview = (ctx: MutationCtx, id: Review["_id"]) =>
  ctx.db.patch(id, { status: "resolved", resolvedAt: Date.now() });

const mayBeFrom = (row: Review, sender: string | undefined): boolean =>
  senderOf(row) === undefined || senderOf(row) === sender;

const isAnswered = (row: Review, run: Release, sender: string): boolean =>
  row.reason !== "value_conflict" &&
  row.proposedSource === run.provider &&
  mayBeFrom(row, sender) &&
  (row.proposedObservedAt ?? 0) <= run.observedAt;

async function settleReviews(
  ctx: MutationCtx,
  run: Release,
  ids: readonly ImportId[],
  sender: string,
  placeId: Id<"places">,
): Promise<void> {
  const placed = (await ctx.db.get(placeId))?.cityId !== undefined;
  for (const { provider, ref } of ids)
    for (const row of await openReviews(ctx, provider, ref))
      if (
        (row.proposedSource === undefined
          ? !(await namesAnotherVenue(ctx, row, placeId))
          : isAnswered(row, run, sender)) &&
        (row.reason !== "unknown_city" || placed)
      )
        await resolveReview(ctx, row._id);
}

async function confirmReviews(
  ctx: MutationCtx,
  { provider, observedAt }: Release,
  open: readonly Review[],
  record: ImportRecord,
  isLeftOut = false,
): Promise<void> {
  for (const { _id } of open) {
    const row = await ctx.db.get(_id);
    if (row?.status !== "open") continue;
    const isFact = row.reason === "value_conflict";
    const isUnnamed = !isFact && senderOf(row) === undefined;
    const seen = isLeftOut || isUnnamed ? "lastSeenAt" : "proposedObservedAt";
    if (
      row.proposedSource === provider &&
      (isFact || mayBeFrom(row, record.proposedRef)) &&
      (row[seen] ?? 0) < observedAt
    )
      await ctx.db.patch(_id, {
        ...(isFact || isLeftOut || isUnnamed ? {} : wholeRecord(record)),
        [seen]: observedAt,
      });
  }
}

export async function importPlaces(
  ctx: MutationCtx,
  run: ImportContext,
  places: readonly SentPlace[],
  from: number,
  tally: (result: RecordResult | "duplicate" | "invalid" | "skipped") => void,
): Promise<number> {
  const seen = new Set<string>();
  for (const place of places.slice(0, from))
    if (!isSkipped(place)) seen.add(place.ref);
  let next = from;
  while (next < places.length && (next === from || (await hasBudget(ctx)))) {
    const place = places[next];
    next++;
    if (isSkipped(place)) {
      const valid = placeProblem(place) === null;
      if (valid) await skipPlace(ctx, run, place);
      tally(valid ? "skipped" : "invalid");
      continue;
    }
    if (seen.has(place.ref)) tally("duplicate");
    else if (placeProblem(place) !== null) tally("invalid");
    else tally(await importPlace(ctx, run, place));
    seen.add(place.ref);
  }
  return next;
}
