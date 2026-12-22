import { foldedSearchName, foldTerm, searchTerms } from "./model/placeName";
import { type Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { authedQuery } from "./model/auth";
import {
  cuisineValidator,
  placeFeatureValidator,
  placeKindValidator,
} from "./model/itemFields";
import { logEvent } from "./model/log";
import { boxValidator, discoverPlaces, indexPlace } from "./model/placeIndex";
import {
  cityCentre,
  findVenue,
  inCity,
  reportValidator,
  storedPlaceValidator,
  type StoredPlace,
} from "./model/placeImport";
import { PLACE_FEATURES, placeKinds } from "./model/placeKinds";
import { PROVIDERS, type Provider } from "./model/placeRefFields";
import {
  acceptRelease,
  applyRefPlan,
  MAX_REFS_PER_PROVIDER,
  type ImportRecord,
  mirrorOf,
  ownership,
  placeRefs,
  type ImportId,
  type ImportTarget,
  planProviderRef,
  recordReview,
  type RefPlan,
  requireProviderRef,
  resolveImport,
  targetPlaces,
  setProviderRef,
} from "./model/providerRefs";
import { isOutdated } from "./model/catalogRelease";
import { carryFieldHistory, proposeGroups } from "./model/fieldProvenanceWrite";
import { releaseTime } from "./model/openRelease";
import { distanceKm } from "./model/trip";

const MAX_SOURCES = 3;
const MAX_NAMES = 100;
const REINDEX_PAGE = 50;
const MAX_CATALOG_IMPORT = 100;
const MAX_CATALOG_RESULTS = 20;
const MAX_CATALOG_CANDIDATES = 80;
const MAX_IDENTITY_CANDIDATES = 16;
const MAX_PEER_ROWS = 4 * MAX_IDENTITY_CANDIDATES;
const IDENTITY_DISTANCE_KM = 0.02;
const RECIPROCAL_LATITUDE_RANGE = (2 * IDENTITY_DISTANCE_KM) / 110;
const MAX_SEARCH_LENGTH = 160;
const MAX_SEARCH_TERMS = 16;

const mapPlaceValidator = v.object({
  _id: v.id("places"),
  name: v.string(),
  lat: v.number(),
  lng: v.number(),
  city: v.string(),
  appleId: v.string(),
  category: v.optional(v.string()),
  cuisine: v.optional(cuisineValidator),
  kinds: v.array(v.string()),
  features: v.optional(v.array(placeFeatureValidator)),
});

const catalogPlaceValidator = mapPlaceValidator.omit("appleId").extend({
  appleId: v.optional(v.string()),
  source: v.optional(v.literal("overture")),
});

type PlaceFeature = (typeof PLACE_FEATURES)[number];

const isPlaceFeature = (feature: string): feature is PlaceFeature =>
  (PLACE_FEATURES as readonly string[]).includes(feature);

const placeCard = (row: Doc<"places">) => {
  const category = row.kind ? undefined : row.category;
  const features = row.features?.filter(isPlaceFeature);
  return {
    _id: row._id,
    name: row.name,
    lat: row.lat,
    lng: row.lng,
    city: row.city,
    ...(category ? { category } : {}),
    ...(row.cuisine ? { cuisine: row.cuisine } : {}),
    kinds: row.kind ? [row.kind] : placeKinds(category, [], row.cuisine),
    ...(features?.length ? { features } : {}),
  };
};

const discoverCards = (rows: Doc<"places">[]) =>
  rows.flatMap((row) =>
    row.status === "live" && row.appleId && row.mergedInto === undefined
      ? [{ ...placeCard(row), appleId: row.appleId }]
      : [],
  );

const matchingNameRank = (name: string, terms: string[], phrase: string) => {
  const words = searchTerms(name).map(foldTerm);
  if (!terms.every((term) => words.some((word) => word.startsWith(term))))
    return null;
  const candidate = words.join(" ");
  if (candidate === phrase) return 0;
  return candidate.startsWith(phrase) ? 1 : 2;
};

type VenueLocation = Pick<Doc<"places">, "city" | "name" | "lat" | "lng">;

const sameNearbyVenue = (a: VenueLocation, b: VenueLocation) =>
  a.city === b.city &&
  a.name === b.name &&
  distanceKm(a, b) <= IDENTITY_DISTANCE_KM;

const unlinkedAppleVenue = (row: Doc<"places">) =>
  row.status === "live" && row.appleId && !row.overtureId;

const unlinkedOvertureVenue = (row: Doc<"places">) =>
  row.status === "catalog" &&
  row.source === "overture" &&
  row.overtureId &&
  !row.appleId;

function soleNearbyPeer(row: Doc<"places">, peers: Doc<"places">[]) {
  const nearby = peers.filter(
    (peer) => peer._id !== row._id && sameNearbyVenue(peer, row),
  );
  return nearby.length === 1 ? nearby[0] : null;
}

async function deduplicateCatalogResults(ctx: QueryCtx, rows: Doc<"places">[]) {
  const candidates = rows.slice(0, MAX_CATALOG_RESULTS * 2);
  const buckets = new Map<string, Doc<"places">[]>();
  for (const row of candidates) {
    const key = JSON.stringify([row.city, row.name]);
    const group = buckets.get(key) ?? [];
    group.push(row);
    buckets.set(key, group);
  }

  const duplicates = new Set<string>();
  for (const group of buckets.values()) {
    const apple = group.filter(unlinkedAppleVenue);
    const overture = group.filter(unlinkedOvertureVenue);
    if (!apple.length || !overture.length) continue;
    for (const open of overture) {
      if (!apple.some((candidate) => sameNearbyVenue(open, candidate)))
        continue;
      const rows = await ctx.db
        .query("places")
        .withIndex("by_city_and_name_and_lat", (q) =>
          q
            .eq("city", open.city)
            .eq("name", open.name)
            .gte("lat", open.lat - RECIPROCAL_LATITUDE_RANGE)
            .lte("lat", open.lat + RECIPROCAL_LATITUDE_RANGE),
        )
        .take(MAX_PEER_ROWS);
      const peers = rows.filter((row) => row.mergedInto === undefined);
      if (
        rows.length === MAX_PEER_ROWS ||
        peers.length > MAX_IDENTITY_CANDIDATES
      )
        continue;
      const match = soleNearbyPeer(open, peers);
      if (
        match &&
        apple.some((candidate) => candidate._id === match._id) &&
        soleNearbyPeer(match, peers)?._id === open._id
      ) {
        duplicates.add(open._id);
      }
    }
  }
  return candidates.filter((row) => !duplicates.has(row._id));
}

export const searchCatalog = authedQuery({
  args: { text: v.string() },
  returns: v.array(catalogPlaceValidator),
  handler: async (ctx, { text }) => {
    if (text.length > MAX_SEARCH_LENGTH) return [];
    const queryTerms = searchTerms(text);
    if (!queryTerms.length) return [];
    const rawSearch = queryTerms.slice(0, MAX_SEARCH_TERMS).join(" ");
    const terms = queryTerms.map(foldTerm);
    const foldedSearch = terms.slice(0, MAX_SEARCH_TERMS).join(" ");
    const phrase = terms.join(" ");

    const groups = await Promise.all(
      (["live", "catalog"] as const).flatMap((status) => [
        ctx.db
          .query("places")
          .withSearchIndex("search_folded_name_by_city", (q) =>
            q.search("searchName", foldedSearch).eq("status", status),
          )
          .take(MAX_CATALOG_CANDIDATES),
        ctx.db
          .query("places")
          .withSearchIndex("search_name", (q) =>
            q
              .search("name", rawSearch)
              .eq("status", status)
              .eq("searchName", undefined),
          )
          .take(MAX_CATALOG_CANDIDATES),
      ]),
    );
    const candidates = new Map(groups.flat().map((row) => [row._id, row]));
    const ranked = [...candidates.values()]
      .filter((row) => row.mergedInto === undefined)
      .flatMap((row) => {
        const rank = matchingNameRank(row.name, terms, phrase);
        return rank === null ? [] : [{ row, rank }];
      })
      .sort((a, b) => a.rank - b.rank)
      .map(({ row }) => row);
    const matched = await deduplicateCatalogResults(ctx, ranked);
    return matched.slice(0, MAX_CATALOG_RESULTS).map((row) => ({
      ...placeCard(row),
      ...(row.appleId ? { appleId: row.appleId } : {}),
      ...(row.source ? { source: row.source } : {}),
    }));
  },
});

export const inArea = authedQuery({
  args: { box: boxValidator },
  returns: v.object({
    places: v.array(mapPlaceValidator),
    complete: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const { rows, complete } = await discoverPlaces(ctx, args.box);
    return { places: discoverCards(rows), complete };
  },
});

const catalogImportValidator = v.object({
  overtureId: v.string(),
  name: v.string(),
  city: v.string(),
  lat: v.number(),
  lng: v.number(),
  kind: placeKindValidator,
  appleId: v.optional(v.string()),
});

type CatalogImport = Infer<typeof catalogImportValidator>;

function validateCatalogImport(place: CatalogImport) {
  const bounds = [
    [place.lat, 90],
    [place.lng, 180],
  ] as const;
  const fields = [place.overtureId, place.name, place.city, place.appleId];
  if (
    fields.some(
      (value) =>
        value !== undefined &&
        (!value || value.length > 200 || value !== value.trim()),
    ) ||
    bounds.some(
      ([value, limit]) => !Number.isFinite(value) || Math.abs(value) > limit,
    )
  ) {
    throw new Error("Invalid catalog place");
  }
}

const importRecord = (place: {
  name: string;
  city: string;
  lat: number;
  lng: number;
}): ImportRecord => ({
  name: place.name,
  city: place.city,
  searchName: foldedSearchName(place.name),
  lat: place.lat,
  lng: place.lng,
});

type Stored = "added" | "existing" | "conflict";

async function refusePair(
  ctx: MutationCtx,
  places: Doc<"places">[],
  { provider, ref }: { provider: Provider; ref: string },
  record: ImportRecord,
): Promise<Stored> {
  await recordReview(ctx, {
    reason: "provider_conflict",
    provider,
    ref,
    placeIds: places.map((place) => place._id),
    record,
  });
  return "conflict";
}

async function heldRefs(
  ctx: MutationCtx,
  place: Doc<"places">,
  held: { provider: Provider; ref: string }[],
) {
  for (const provider of PROVIDERS) {
    const refs = (await placeRefs(ctx, place._id, provider)).map(
      (row) => row.ref,
    );
    const mirror = mirrorOf(place, provider);
    for (const ref of mirror === undefined ? refs : [...refs, mirror])
      if (!held.some((row) => row.provider === provider && row.ref === ref))
        held.push({ provider, ref });
  }
  return held;
}

async function reconcileVerifiedPair(
  ctx: MutationCtx,
  curated: Doc<"places">,
  catalog: Doc<"places">,
  { overtureId, appleId }: { overtureId: string; appleId: string },
  record: ImportRecord,
): Promise<Stored> {
  if (
    curated.status === "catalog" ||
    curated.overtureId ||
    catalog.status !== "catalog" ||
    catalog.source !== "overture" ||
    catalog.appleId
  )
    return await refusePair(
      ctx,
      [curated, catalog],
      { provider: "overture", ref: overtureId },
      record,
    );
  const moving = await heldRefs(ctx, catalog, [
    { provider: "apple", ref: appleId },
  ]);
  const alias = { from: catalog._id, to: curated };
  for (const { provider, ref } of moving) {
    const own = await ownership(ctx, provider, ref, { alias });
    if (own.kind === "shared" || own.kind === "broken")
      return await refusePair(
        ctx,
        [curated, catalog],
        { provider: "overture", ref: overtureId },
        record,
      );
  }
  for (const provider of PROVIDERS) {
    const held = new Set(
      (await placeRefs(ctx, curated._id, provider)).map((row) => row.ref),
    );
    const gained = moving.filter(
      (row) => row.provider === provider && !held.has(row.ref),
    ).length;
    if (gained && held.size + gained > MAX_REFS_PER_PROVIDER)
      return await refusePair(
        ctx,
        [curated, catalog],
        { provider: "overture", ref: overtureId },
        record,
      );
  }
  await ctx.db.patch(catalog._id, {
    mergedInto: curated._id,
    status: "hidden",
  });
  const plans: RefPlan[] = [];
  for (const { provider, ref } of moving)
    plans.push(
      await planProviderRef(ctx, {
        placeId: curated._id,
        provider,
        ref,
        mode: "attach",
        matchedBy: "import",
        record,
      }),
    );
  const active = plans.flatMap((plan) =>
    plan.kind === "apply" && plan.state === "active"
      ? [plan.request.provider]
      : [],
  );
  const refused = plans.find((plan) => plan.kind === "conflict");
  if (refused || new Set(active).size < active.length) {
    await ctx.db.patch(catalog._id, {
      mergedInto: undefined,
      status: catalog.status,
    });
    if (refused === undefined)
      return await refusePair(
        ctx,
        [curated, catalog],
        { provider: "overture", ref: overtureId },
        record,
      );
    await recordReview(ctx, {
      ...refused.review,
      placeIds: [...refused.review.placeIds, catalog._id],
    });
    return "conflict";
  }
  for (const plan of plans) await applyRefPlan(ctx, plan);
  await carryFieldHistory(ctx, catalog._id, curated._id);
  return "existing";
}

function catalogGroups({
  name,
  lat,
  lng,
  city,
  kind,
}: Pick<Doc<"places">, "name" | "lat" | "lng" | "city" | "kind">) {
  return [
    { field: "identity", values: { name } },
    { field: "point", values: { lat, lng } },
    { field: "address", values: { city } },
    { field: "type", values: { kind } },
  ];
}

async function insertCatalogPlace(
  ctx: MutationCtx,
  place: CatalogImport,
  observedAt: number,
): Promise<Stored> {
  const { overtureId, appleId, name, city, lat, lng, kind } = place;
  const id = await ctx.db.insert("places", {
    name,
    searchName: foldedSearchName(name),
    city,
    lat,
    lng,
    kind,
    source: "overture",
    status: "catalog",
    addedAt: Date.now(),
  });
  const refs: [Provider, string | undefined][] = [
    ["overture", overtureId],
    ["apple", appleId],
  ];
  for (const [provider, ref] of refs) {
    if (ref === undefined) continue;
    await requireProviderRef(ctx, {
      placeId: id,
      provider,
      ref,
      mode: "attach",
      matchedBy: "import",
    });
  }
  const created = await ctx.db.get(id);
  if (created)
    await proposeGroups(ctx, created, {
      source: "overture",
      observedAt,
      ref: overtureId,
      release: true,
      groups: catalogGroups(place),
    });
  return "added";
}

async function refreshCatalogPlace(
  ctx: MutationCtx,
  row: Doc<"places">,
  place: CatalogImport,
  record: ImportRecord,
  observedAt: number,
): Promise<Stored> {
  const { overtureId, appleId } = place;
  const plans: RefPlan[] = [];
  for (const [provider, ref] of [
    ["overture", overtureId],
    ["apple", appleId],
  ] as const)
    if (ref !== undefined)
      plans.push(
        await planProviderRef(ctx, {
          placeId: row._id,
          provider,
          ref,
          mode: "attach",
          matchedBy: "import",
          record,
        }),
      );
  const refused = plans.find((plan) => plan.kind === "conflict");
  if (refused) {
    await applyRefPlan(ctx, refused);
    return "conflict";
  }
  for (const plan of plans) await applyRefPlan(ctx, plan);
  const fresh = await ctx.db.get(row._id);
  if (fresh?.status === "catalog")
    await proposeGroups(ctx, fresh, {
      source: "overture",
      observedAt,
      ref: overtureId,
      release: true,
      groups: catalogGroups(place),
    });
  return "existing";
}

async function storeCatalogPlace(
  ctx: MutationCtx,
  place: CatalogImport,
  observedAt: number,
): Promise<Stored | "stale"> {
  validateCatalogImport(place);
  const { overtureId, appleId } = place;
  const record = importRecord(place);
  const ids: ImportId[] = [{ provider: "overture", ref: overtureId }];
  if (appleId !== undefined) ids.push({ provider: "apple", ref: appleId });
  const target = await resolveImport(ctx, ids, record);
  if (await isOutdated(ctx, targetPlaces(target), "overture", observedAt))
    return "stale";
  const stored = await writeCatalogPlace(
    ctx,
    place,
    target,
    record,
    observedAt,
  );
  if (stored !== "conflict" && target.kind !== "lookup")
    await acceptRelease(ctx, "overture", overtureId, observedAt);
  return stored;
}

async function writeCatalogPlace(
  ctx: MutationCtx,
  place: CatalogImport,
  target: ImportTarget,
  record: ImportRecord,
  observedAt: number,
): Promise<Stored> {
  const { overtureId, appleId } = place;
  if (target.kind === "conflict") {
    for (const review of target.reviews) await recordReview(ctx, review);
    return "conflict";
  }
  if (target.kind === "insert")
    return await insertCatalogPlace(ctx, place, observedAt);
  if (target.kind === "write")
    return await refreshCatalogPlace(
      ctx,
      target.place,
      place,
      record,
      observedAt,
    );
  if (target.kind !== "pair" || appleId === undefined) return "existing";
  const [catalog, curated] = target.places;
  return await reconcileVerifiedPair(
    ctx,
    curated,
    catalog,
    { overtureId, appleId },
    record,
  );
}

const storeReportValidator = v.object({
  added: v.number(),
  existing: v.number(),
  conflicts: v.number(),
});

export const storeCatalog = internalMutation({
  args: { release: v.string(), places: v.array(catalogImportValidator) },
  returns: storeReportValidator.extend({ stale: v.optional(v.number()) }),
  handler: async (ctx, { release, places }) => {
    const withAppleId = places.filter((place) => place.appleId !== undefined);
    if (places.length + withAppleId.length > MAX_CATALOG_IMPORT)
      throw new Error("Catalog batch is too large");
    const observedAt = releaseTime("overture", release, Date.now());
    const report = { added: 0, existing: 0, conflicts: 0 };
    let stale = 0;
    for (const place of places) {
      const stored = await storeCatalogPlace(ctx, place, observedAt);
      if (stored === "stale") stale++;
      else report[stored === "conflict" ? "conflicts" : stored]++;
    }
    if (report.conflicts) logEvent("warn", "catalog_ref_conflicts", report);
    if (stale) logEvent("warn", "catalog_release_stale", { stale });
    return { ...report, ...(stale ? { stale } : {}) };
  },
});

async function appendSource(
  ctx: MutationCtx,
  row: Doc<"places">,
  url: string | undefined,
) {
  const sources = row.sources ?? [];
  const source =
    url && sources.length < MAX_SOURCES && !sources.some((s) => s.url === url)
      ? [...sources, { url }]
      : undefined;
  if (row.status === "catalog") {
    const fresh = await ctx.db.get(row._id);
    if (!fresh) return;
    await ctx.db.patch(fresh._id, {
      status: "live",
      ...(source ? { sources: source } : {}),
    });
    await indexPlace(ctx, { ...fresh, status: "live" });
  } else if (source) {
    await ctx.db.patch(row._id, { sources: source });
  }
}

async function insertLivePlace(
  ctx: MutationCtx,
  place: StoredPlace,
  city: string,
  url: string | undefined,
) {
  const fresh = {
    name: place.name,
    searchName: foldedSearchName(place.name),
    city,
    lat: place.lat,
    lng: place.lng,
    ...(place.category ? { category: place.category } : {}),
    ...(url ? { sources: [{ url }] } : {}),
    status: "live" as const,
    addedAt: Date.now(),
  };
  const _id = await ctx.db.insert("places", fresh);
  await requireProviderRef(ctx, {
    placeId: _id,
    provider: "apple",
    ref: place.appleId,
    mode: "attach",
    matchedBy: "import",
  });
  await indexPlace(ctx, { _id, ...fresh });
}

async function storePlace(
  ctx: MutationCtx,
  place: StoredPlace,
  city: string,
  url: string | undefined,
): Promise<Stored> {
  const record = importRecord({ ...place, city });
  const target = await resolveImport(
    ctx,
    [{ provider: "apple", ref: place.appleId }],
    record,
  );
  if (target.kind === "conflict") {
    for (const review of target.reviews) await recordReview(ctx, review);
    return "conflict";
  }
  if (target.kind === "insert") {
    await insertLivePlace(ctx, place, city, url);
    return "added";
  }
  if (target.kind !== "write") return "existing";
  const row = target.place;
  const outcome = await setProviderRef(ctx, {
    placeId: row._id,
    provider: "apple",
    ref: place.appleId,
    mode: "attach",
    matchedBy: "import",
    record,
  });
  if (outcome.kind === "conflict") return "conflict";
  await appendSource(ctx, row, url);
  return "existing";
}

export const store = internalMutation({
  args: {
    city: v.string(),
    places: v.array(storedPlaceValidator),
    source: v.optional(v.string()),
  },
  returns: storeReportValidator,
  handler: async (ctx, args) => {
    const report = { added: 0, existing: 0, conflicts: 0 };
    for (const place of args.places) {
      const stored = await storePlace(ctx, place, args.city, args.source);
      report[stored === "conflict" ? "conflicts" : stored]++;
    }
    if (report.conflicts) logEvent("warn", "place_ref_conflicts", report);
    return report;
  },
});

export const curate = internalMutation({
  args: {
    id: v.id("places"),
    kind: v.optional(v.union(placeKindValidator, v.null())),
    cuisine: v.optional(v.union(cuisineValidator, v.null())),
    features: v.optional(v.array(placeFeatureValidator)),
  },
  returns: v.null(),
  handler: async (ctx, { id, kind, cuisine, features }) => {
    const row = await ctx.db.get(id);
    if (!row) throw new Error("Place not found");
    if (row.status === "catalog")
      throw new Error("Only Discover places can be curated");
    const groups = [];
    if (kind !== undefined || cuisine !== undefined)
      groups.push({
        field: "type",
        values: {
          ...(kind !== undefined ? { kind } : {}),
          ...(cuisine !== undefined ? { cuisine } : {}),
        },
      });
    if (features !== undefined)
      groups.push({
        field: "attributes",
        values: {
          features: features.length ? [...new Set(features)] : null,
        },
      });
    if (groups.length > 0)
      await proposeGroups(ctx, row, {
        source: "editor",
        observedAt: Date.now(),
        groups,
      });
    return null;
  },
});

export const addByName = internalAction({
  args: {
    city: v.string(),
    names: v.array(v.string()),
    source: v.optional(v.string()),
  },
  returns: reportValidator,
  handler: async (ctx, args) => {
    const names = [
      ...new Set(args.names.map((name) => name.trim()).filter(Boolean)),
    ];
    if (names.length > MAX_NAMES)
      throw new Error(`at most ${MAX_NAMES} names at a time`);
    const { name: city, token, centre } = await cityCentre(args.city);
    const found: StoredPlace[] = [];
    const missed: string[] = [];
    for (const name of names) {
      const at = await findVenue(token, name, `${name}, ${city}`, centre);
      if (!at?.appleId || !inCity(at, centre)) {
        missed.push(name);
        continue;
      }
      found.push({
        name,
        lat: at.lat,
        lng: at.lng,
        appleId: at.appleId,
        ...(at.category ? { category: at.category } : {}),
      });
    }
    const stored: { added: number; existing: number; conflicts: number } =
      await ctx.runMutation(internal.places.store, {
        city,
        places: found,
        ...(args.source ? { source: args.source } : {}),
      });
    logEvent("info", "places_imported", { ...stored, missed: missed.length });
    return { ...stored, missed };
  },
});

export const backfillSearchName = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("places")
      .paginate({ numItems: REINDEX_PAGE, cursor });
    for (const row of page) {
      const searchName = foldedSearchName(row.name);
      if (row.searchName !== searchName)
        await ctx.db.patch(row._id, { searchName });
    }
    logEvent("info", "places_search_names_backfilled", {
      count: page.length,
      done: isDone,
    });
    if (!isDone)
      await ctx.scheduler.runAfter(0, internal.places.backfillSearchName, {
        cursor: continueCursor,
      });
    return null;
  },
});

export const reindexPage = internalMutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    status: v.optional(v.union(v.literal("hidden"), v.literal("live"))),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const status = args.status ?? (args.cursor === null ? "hidden" : undefined);
    const table = ctx.db.query("places");
    const places = status
      ? table.withIndex("by_status", (q) => q.eq("status", status))
      : table;
    const { page, isDone, continueCursor } = await places.paginate({
      numItems: REINDEX_PAGE,
      cursor: args.cursor,
    });
    const rows = page.filter((row) => row.status !== "catalog");
    for (const row of rows) await indexPlace(ctx, row);
    const next = !isDone
      ? { cursor: continueCursor, status }
      : status === "hidden"
        ? { cursor: null, status: "live" as const }
        : null;
    logEvent("info", "places_reindexed", {
      count: rows.length,
      done: next === null,
    });
    if (next)
      await ctx.scheduler.runAfter(0, internal.places.reindexPage, next);
    return null;
  },
});
