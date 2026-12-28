"use node";

import type { FunctionReturnType } from "convex/server";
import { v } from "convex/values";
import { action, type ActionCtx, env } from "./_generated/server";
import { internal } from "./_generated/api";
import { savedCandidates } from "./datePlanData";
import {
  appleMapsAccessToken,
  appleMapsConfig,
  appleMapsSearchPlaces,
} from "./model/appleMaps";
import {
  anchoredDateStops,
  fillTargets,
  keepDateSuggestion,
  MIN_SAVED_EVENINGS,
  rankEvenings,
  savedDateStops,
  SLOT_SEARCHES,
  suggestedDateStop,
  type DateCandidate,
  type ScoredStop,
} from "./model/dateRank";
import {
  DATE_KINDS,
  dateAskValidator,
  datePlanResultValidator,
  dateStartValidator,
  type DateAsk,
  sameVenue,
  type DateKind,
  type DatePlanResult,
} from "./model/datePlan";
import {
  type CatalogDateStops,
  chooseCatalogKind,
  type DateWhen,
  dateWhenValidator,
  type KindOption,
  rankOwnEvenings,
} from "./model/dateCatalog";
import { newToPerson, orNoCatalog, sameCity } from "./model/plannerCatalog";
import type { LatLng } from "./model/trip";
import { logEvent } from "./model/log";
import { placeKey } from "./model/plan";
import { visitAtPin } from "./model/placeVisits";
import { chainNames } from "./model/tripSuggest";
import { appleLang } from "./tripPlanner";

/** The whole Apple search, token included, gives up after this and the saves plan alone. */
const FILL_DEADLINE_MS = 10_000;
/** Suggestions kept around each anchor, so a swap has somewhere to go. */
const SUGGESTIONS_PER_ANCHOR = 3;

type Claim = FunctionReturnType<
  typeof internal.datePlanData.claimDatePlanInternal
>;
type ListClaim = Extract<Claim, { from: "list" }>;
type SavesClaim = Extract<Claim, { from: "saves" }>;

/** The kind to plan: the one asked for, or for "surprise" one the saves can make an evening of. */
function chooseKind(
  ask: DateAsk,
  candidates: DateCandidate[],
  now: number,
): { kind: DateKind; scored: ScoredStop[] } {
  if (ask !== "surprise") {
    return { kind: ask, scored: savedDateStops(ask, candidates, now) };
  }
  const options = [...DATE_KINDS]
    .sort(() => Math.random() - 0.5)
    .map((kind) => ({ kind, scored: savedDateStops(kind, candidates, now) }));
  return (
    options.find((option) => rankEvenings(option.scored).evenings.length > 0) ??
    options.find((option) => option.scored.length > 0) ??
    options[0]
  );
}

/** Runs `work`, and at `ms` aborts its fetches and settles on `fallback`. */
function withDeadline<T>(
  work: (signal: AbortSignal) => Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  const deadline = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      deadline.abort();
      resolve(fallback);
    }, ms);
  });
  return Promise.race([work(deadline.signal), late]).finally(() =>
    clearTimeout(timer),
  );
}

/** `fetch` that also stops when `signal` aborts, on top of each request's own timeout. */
function fetchUntil(signal: AbortSignal): typeof fetch {
  return (input, init) =>
    fetch(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
    });
}

/** Apple Maps places for the stop each top saved place is missing: one search per anchor. */
async function suggestStops(
  kind: DateKind,
  scored: ScoredStop[],
  been: ReadonlySet<string>,
  lang: string | undefined,
  signal: AbortSignal,
  removed: Claim["removed"],
  firstLocked: boolean,
  visitMarks: Claim["visitMarks"],
  catalog: ScoredStop[],
): Promise<{ stops: ScoredStop[]; searches: number }> {
  const config = appleMapsConfig(env);
  if (config === null) {
    logEvent("info", "date_plan_maps_unconfigured", {});
    return { stops: [], searches: 0 };
  }
  const fetchImpl = fetchUntil(signal);
  const token = await appleMapsAccessToken(config, fetchImpl);
  if (signal.aborted) return { stops: [], searches: 0 };
  if (token === null) {
    logEvent("warn", "date_plan_map_token_failed", {});
    return { stops: [], searches: 0 };
  }
  const targets = fillTargets(
    firstLocked ? scored.filter(({ stop }) => stop.slot === "first") : scored,
  );
  const replies = await Promise.all(
    targets.map(({ anchor, slot }) =>
      appleMapsSearchPlaces(
        token,
        SLOT_SEARCHES[kind][slot].query,
        {
          near: anchor,
          categories: SLOT_SEARCHES[kind][slot].categories,
          ...(lang !== undefined ? { lang } : {}),
        },
        fetchImpl,
      ),
    ),
  );
  const chains = chainNames(replies.flat());
  const visited = visitAtPin(visitMarks);
  const taken = [...scored, ...catalog].map((entry) => entry.stop);
  const stops: ScoredStop[] = [];
  targets.forEach(({ anchor, slot }, i) => {
    let kept = 0;
    for (const found of replies[i]) {
      if (kept >= SUGGESTIONS_PER_ANCHOR) break;
      if (
        visited(found) ||
        !keepDateSuggestion(found, {
          kind,
          slot,
          anchor,
          been,
          taken,
          chains,
          removed,
        })
      )
        continue;
      kept++;
      const stop = suggestedDateStop(found, slot);
      taken.push(stop);
      stops.push({ stop, score: 0 });
    }
  });
  return { stops, searches: targets.length };
}

function listCandidates(claim: ListClaim): DateCandidate[] {
  return claim.places.map(({ addedAt, ...place }) => ({
    ...place,
    ownTags: true,
    savedAt: addedAt,
  }));
}

async function catalogStops(
  ctx: ActionCtx,
  claim: SavesClaim,
  candidates: DateCandidate[],
  kinds: readonly DateKind[],
  when: DateWhen | undefined,
): Promise<ReadonlyMap<DateKind, ScoredStop[]> | null> {
  const catalog: { centre: LatLng; kinds: CatalogDateStops[] } | null =
    await orNoCatalog(() =>
      ctx.runQuery(internal.plannerCatalogData.dateStops, {
        city: claim.city,
        kinds: [...kinds],
        ...(when !== undefined ? { when } : {}),
      }),
    );
  if (catalog === null || !sameCity(catalog.centre, claim.pins)) return null;
  const isNew = newToPerson(claim);
  return new Map(
    catalog.kinds.map(({ kind, stops }) => [
      kind,
      stops.filter(
        ({ stop }) =>
          isNew(stop) && !candidates.some((saved) => sameVenue(saved, stop)),
      ),
    ]),
  );
}

type Chosen = KindOption & { catalog: ScoredStop[]; dependsOnTime?: true };

async function withCatalog(
  ctx: ActionCtx,
  claim: SavesClaim,
  candidates: DateCandidate[],
  own: KindOption,
  options: {
    anyKind: boolean;
    anchored: boolean;
    when?: DateWhen;
    now: number;
  },
): Promise<Chosen> {
  const evenings = rankEvenings(own.scored).evenings.length;
  if (evenings >= MIN_SAVED_EVENINGS) return { ...own, catalog: [] };
  const anyKind = options.anyKind && evenings === 0;
  const kinds = anyKind
    ? [own.kind, ...DATE_KINDS.filter((kind) => kind !== own.kind)]
    : [own.kind];
  const found = await catalogStops(ctx, claim, candidates, kinds, options.when);
  if (found === null) return { ...own, catalog: [] };
  const stopsOf = (kind: DateKind) => found.get(kind) ?? [];
  const chosen = anyKind
    ? (chooseCatalogKind(
        kinds.map((kind) => ({
          kind,
          scored: savedDateStops(kind, candidates, options.now),
        })),
        stopsOf,
      ) ?? own)
    : own;
  return {
    ...chosen,
    dependsOnTime: true,
    catalog: stopsOf(chosen.kind).filter(
      ({ stop }) => !options.anchored || stop.slot === "second",
    ),
  };
}

export const makeDatePlan = action({
  args: {
    city: v.string(),
    kind: dateAskValidator,
    locale: v.optional(v.string()),
    listId: v.optional(v.id("sharedLists")),
    firstSpot: v.optional(dateStartValidator),
    curated: v.optional(v.boolean()),
    when: v.optional(dateWhenValidator),
  },
  returns: datePlanResultValidator,
  // Annotated: inferring through `internal` is circular for an action.
  handler: async (ctx, args): Promise<DatePlanResult> => {
    const claim: Claim = await ctx.runMutation(
      internal.datePlanData.claimDatePlanInternal,
      {
        city: args.city,
        ...(args.listId !== undefined ? { listId: args.listId } : {}),
      },
    );
    const now = Date.now();
    const candidates =
      claim.from === "list" ? listCandidates(claim) : savedCandidates(claim);
    const anchored = args.firstSpot !== undefined;
    const own = args.firstSpot
      ? anchoredDateStops(args.firstSpot, candidates, now)
      : chooseKind(args.kind, candidates, now);
    const chosen: Chosen =
      args.curated === true &&
      claim.from === "saves" &&
      !(anchored && own.scored.length === 0)
        ? await withCatalog(ctx, claim, candidates, own, {
            anyKind: args.kind === "surprise" && !anchored,
            anchored,
            now,
            ...(args.when !== undefined ? { when: args.when } : {}),
          })
        : { ...own, catalog: [] };
    const { kind, scored, catalog } = chosen;
    const timed = chosen.dependsOnTime ? { dependsOnTime: true } : {};
    const fields = {
      kind,
      asked: args.kind,
      saved_stops: scored.length,
      catalog_stops: catalog.length,
      ai_allowed: claim.aiAllowed,
    };
    const catalogOnly = rankEvenings(catalog);
    if (scored.length === 0 && catalogOnly.evenings.length === 0) {
      logEvent("info", "date_plan_no_anchor", fields);
      return {
        status: "no_anchor",
        city: claim.city,
        kind,
        stops: [],
        evenings: [],
        ...timed,
      };
    }
    const rank = catalog.length > 0 ? rankOwnEvenings : rankEvenings;
    let plan = rank([...scored, ...catalog]);
    let suggested = 0;
    let searches = 0;
    // Saved places reach Apple only as points to search around, and only while AI is allowed,
    // as they do for trips. Whatever Apple does, the saves alone still plan.
    if (
      scored.length > 0 &&
      plan.evenings.length < MIN_SAVED_EVENINGS &&
      claim.aiAllowed
    ) {
      const been = new Set(claim.been.map(placeKey));
      const found = await withDeadline(
        (signal) =>
          suggestStops(
            kind,
            scored,
            been,
            appleLang(args.locale),
            signal,
            claim.removed,
            anchored,
            claim.visitMarks,
            catalog,
          ).catch((error: unknown) => {
            logEvent("warn", "date_plan_suggest_failed", {
              error_name: error instanceof Error ? error.name : "unknown",
            });
            return { stops: [], searches: 0 };
          }),
        FILL_DEADLINE_MS,
        { stops: [], searches: -1 },
      );
      searches = found.searches;
      if (found.stops.length > 0) {
        const withSuggestions = rank([...scored, ...catalog, ...found.stops]);
        if (withSuggestions.evenings.length > plan.evenings.length) {
          plan = withSuggestions;
          suggested = found.stops.length;
        }
      }
    }
    if (plan.evenings.length === 0 && catalogOnly.evenings.length > 0)
      plan = rankEvenings([...scored, ...catalog]);
    const status = plan.evenings.length > 0 ? "ready" : "no_pair";
    logEvent("info", "date_plan_made", {
      ...fields,
      status,
      evenings: plan.evenings.length,
      suggested,
      searches,
    });
    return {
      status,
      city: claim.city,
      kind,
      evenings: plan.evenings,
      stops:
        claim.from === "list"
          ? plan.stops.map((stop) =>
              stop.source === "save" ? { ...stop, source: "list" } : stop,
            )
          : plan.stops,
      ...timed,
    };
  },
});
