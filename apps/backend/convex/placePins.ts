import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { aiAllowed } from "./aiConsent";
import {
  appleMapsAccessToken,
  appleMapsConfig,
  appleMapsFind,
  appleMapsLookup,
  UNAVAILABLE,
} from "./model/appleMaps";
import {
  appleVenueValidator,
  MAX_ITEM_PLACES,
  normalizePlaceName,
  savedPlaceKey,
  normalizePlaces,
  normalizePlaceLocations,
  placeLocationsValidator,
  placePinsValidator,
  withoutCitySuffix,
} from "./model/itemFields";
import { logEvent } from "./model/log";
import {
  type Confirmation,
  type Membership,
  provenPlaces,
  withSpaceLabels,
} from "./model/placeEvidence";
import { takeWithinBytes } from "./model/readBudget";
import { sameValue } from "./model/sameValue";
import { buildSearchText } from "./model/searchText";
import { syncSavePlaceOf } from "./model/savePlaces";
import { effectiveStatus } from "./model/memberships";
import type { Cuisine } from "./model/placeKinds";
import { isStreetAddress, placeKey, splitSavedPlace } from "./model/plan";
import { SAME_SPOT_KM } from "./model/placeList";
import {
  cityKey,
  distanceKm,
  dropStrays,
  keepNearby,
  middleOf,
  type LatLng,
} from "./model/trip";

const MAX_PINS = MAX_ITEM_PLACES;
const BACKFILL_PAGE = 100;
const BACKFILL_STAGGER_MS = 250;
const MAX_LOOKUP_ATTEMPTS = 3;
const LOOKUP_RETRY_MS = 10 * 60_000;

type Pin = {
  name: string;
  lat: number;
  lng: number;
  city?: string;
  appleId?: string;
  category?: string;
  cuisine?: Cuisine;
};

function cuisinesByPlace(item: Doc<"items">): Map<string, Cuisine> {
  const cuisines = new Map<string, Cuisine>();
  for (const entry of item.placeCuisines ?? []) {
    const key = savedPlaceKey(entry.name, item.cities);
    if (!cuisines.has(key)) cuisines.set(key, entry.cuisine);
  }
  return cuisines;
}

function withCuisine(
  pin: Pin,
  cuisines: Map<string, Cuisine>,
  cities: string[] | undefined,
): Pin {
  const { cuisine: _stored, ...rest } = pin;
  const cuisine = cuisines.get(savedPlaceKey(pin.name, cities));
  return cuisine ? { ...rest, cuisine } : rest;
}

function withCuisines(item: Doc<"items">, pins: Pin[]): Pin[] {
  const cuisines = cuisinesByPlace(item);
  return pins.map((pin) => withCuisine(pin, cuisines, item.cities));
}

function sameCuisines(a: Pin[], b: Pin[]): boolean {
  return (
    a.length === b.length && a.every((pin, i) => pin.cuisine === b[i].cuisine)
  );
}

/** Source cities establish the scope; lookup results cannot bypass outlier rejection. */
function lookupCity(cities: string[]): string | undefined {
  return cities.length === 1 ? cities[0] : undefined;
}

/** In a single-city save, a pin far from most of the others is a wrong match for a same-named place elsewhere. */
function nearEachOther(pins: Pin[], city: string | undefined): Pin[] {
  if (city === undefined) return pins;
  return dropStrays(pins).filter((pin) => pin !== null);
}

/** Keep the source's city scope: a suburb cannot create a new city or disable later outlier checks. */
function inSourceCity(pin: Pin, cities: string[]): Pin {
  const city =
    cities.length === 1
      ? cities[0]
      : (cities.find((source) => cityKey(source) === cityKey(pin.city ?? "")) ??
        cities.find((source) => withoutCitySuffix(pin.name, source) !== null));
  return {
    name: normalizePlaceName(pin.name, cities),
    lat: pin.lat,
    lng: pin.lng,
    ...(city ? { city } : {}),
    ...(pin.appleId ? { appleId: pin.appleId } : {}),
    ...(pin.category ? { category: pin.category } : {}),
  };
}

function lookupCentre(points: LatLng[]): LatLng | null {
  if (points.length < 2) return null;
  const centre = middleOf(points);
  const nearby = keepNearby(points, centre).filter((point) => point !== null);
  return nearby.length > points.length / 2 ? middleOf(nearby) : null;
}

function mapsNames(intents: Doc<"items">["intents"]): string[] {
  return (intents ?? [])
    .filter((intent) => intent.kind === "open_maps")
    .map((intent) => intent.value.trim());
}

const MAX_LOOKUP_READ = { maxRows: 1_000, maxBytes: 8 * 1024 * 1024 };

const membershipsOf = (ctx: QueryCtx, item: Doc<"items">) =>
  ctx.db
    .query("spaceItems")
    .withIndex("by_item", (q) => q.eq("itemId", item._id));

export const placesFromAnySource = async (ctx: QueryCtx, item: Doc<"items">) =>
  placesNamedBy(item, await membershipsOf(ctx, item).collect());

function placesNamedBy(
  item: Doc<"items">,
  joins: readonly Membership[],
): string[] {
  return [
    ...(item.places ?? []),
    ...mapsNames(item.intents),
    ...joins
      .filter((join) => effectiveStatus(join) !== "dismissed")
      .flatMap((join) => mapsNames(join.intents)),
  ];
}

/** Distinct place names by key: an edited save's own list, otherwise what `placesFromAnySource` finds. */
async function wantedPlaces(
  ctx: QueryCtx,
  item: Doc<"items">,
): Promise<{
  wanted: Map<string, string>;
  memberships?: Membership[];
  isCut: boolean;
}> {
  const read = item.placesEdited
    ? undefined
    : await takeWithinBytes(membershipsOf(ctx, item), MAX_LOOKUP_READ);
  const names = read ? placesNamedBy(item, read.rows) : (item.places ?? []);
  const wanted = new Map<string, string>();
  for (const raw of names) {
    const name = normalizePlaceName(raw, item.cities);
    const key = placeKey(name);
    if (key !== "" && !wanted.has(key)) wanted.set(key, name);
  }
  return { wanted, memberships: read?.rows, isCut: read?.isCut ?? false };
}

/** Like lookupQuery in model/trip.ts: the city narrows a bare name, unless the name already says it. */
function lookupQuery(name: string, city: string | undefined): string {
  if (
    city &&
    withoutCitySuffix(name, city) === null &&
    !name
      .split(",")
      .some((part) => part.trim().toLowerCase() === city.trim().toLowerCase())
  ) {
    return `${name}, ${city.trim()}`;
  }
  return name;
}

async function namesToLocate(
  ctx: QueryCtx,
  item: Doc<"items">,
  refresh: boolean | undefined,
): Promise<string[]> {
  const pinned = new Set(
    (item.placePins ?? []).map((p) => savedPlaceKey(p.name, item.cities)),
  );
  const wanted = [...(await wantedPlaces(ctx, item)).wanted];
  const kept = wanted.filter(([key]) => pinned.has(key)).length;
  return (
    wanted
      .filter(([key]) => (refresh && !item.placesEdited) || !pinned.has(key))
      .map(([, name]) => name)
      // Look past the free slots: a stray match storePins drops must not keep the next place from a pin.
      .slice(0, !refresh && kept >= MAX_PINS ? 0 : MAX_PINS)
  );
}

function lookupVersion(item: Doc<"items">): string {
  return JSON.stringify([item.processingRunId ?? null, item.cities ?? []]);
}

function pinsVersion(item: Doc<"items">): string {
  return JSON.stringify(
    (item.placePins ?? []).map(
      ({ name, lat, lng, city, appleId, category }) => [
        name,
        lat,
        lng,
        city ?? null,
        appleId ?? null,
        category ?? null,
      ],
    ),
  );
}

export const toLocate = internalQuery({
  args: { itemId: v.id("items"), refresh: v.optional(v.boolean()) },
  returns: v.union(
    v.null(),
    v.object({
      version: v.string(),
      pinsVersion: v.string(),
      names: v.array(v.string()),
      locations: placeLocationsValidator,
      cities: v.array(v.string()),
      city: v.optional(v.string()),
      singleCity: v.boolean(),
      centre: v.union(v.null(), v.object({ lat: v.number(), lng: v.number() })),
    }),
  ),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (item === null || item.status !== "ready") return null;
    if (!(await aiAllowed(ctx, item.userId))) return null;
    const names = await namesToLocate(ctx, item, args.refresh);
    const city = lookupCity(item.cities ?? []);
    const singleCity = city !== undefined;
    const pins = nearEachOther(item.placePins ?? [], city);
    return {
      version: lookupVersion(item),
      pinsVersion: pinsVersion(item),
      names,
      cities: item.cities ?? [],
      locations: normalizePlaceLocations(
        item.placeLocations,
        names,
        item.cities,
      ),
      city,
      singleCity,
      centre: singleCity ? lookupCentre(pins) : null,
    };
  },
});

/** A lookup that finds the same spot without an id or category keeps the stored one; a moved pin does not. */
function keepAppleId(stored: Pin | undefined, found: Pin): Pin {
  if (
    stored === undefined ||
    stored.lat !== found.lat ||
    stored.lng !== found.lng
  )
    return found;
  return {
    ...found,
    ...(found.appleId === undefined && stored.appleId !== undefined
      ? { appleId: stored.appleId }
      : {}),
    ...(found.category === undefined && stored.category !== undefined
      ? { category: stored.category }
      : {}),
  };
}

function isSameName(a: Pin, b: Pin, cities: string[]): boolean {
  return savedPlaceKey(a.name, cities) === savedPlaceKey(b.name, cities);
}

function distinctBranches(stored: Pin[], cities: string[]): Pin[] {
  const branches: { spelling: string; first: number; pin: Pin }[] = [];
  for (const [first, pin] of [...stored.entries()].reverse()) {
    const kept = branches.find(
      (branch) =>
        isSameName(branch.pin, pin, cities) &&
        (branch.spelling !== pin.name ||
          (branch.pin.lat === pin.lat && branch.pin.lng === pin.lng)),
    );
    if (kept) {
      kept.first = first;
      kept.pin = keepAppleId(pin, kept.pin);
    } else {
      const placed = inSourceCity(pin, cities);
      branches.push({ spelling: pin.name, first, pin: placed });
    }
  }
  return branches.sort((a, b) => a.first - b.first).map(({ pin }) => pin);
}

function dropStraySingles(pins: Pin[], cities: string[]): Pin[] {
  const city = lookupCity(cities);
  const byName = new Map<string, Pin[]>();
  for (const pin of pins) {
    const key = savedPlaceKey(pin.name, cities);
    byName.set(key, [...(byName.get(key) ?? []), pin]);
  }
  const names = [...byName.values()];
  const strays = names.flatMap(([pin, ...branches]) => {
    if (branches.length > 0) return [];
    const votes = names.map((named) => nearest(named, pin));
    return nearEachOther(votes, city).includes(pin) ? [] : [pin];
  });
  return pins.filter((pin) => !strays.includes(pin));
}

function addAnswers(stored: Pin[], found: Pin[], cities: string[]): Pin[] {
  const pins = [...stored];
  for (const answer of found) {
    const branches = pins.filter((pin) => isSameName(pin, answer, cities));
    const branch =
      branches.length > 1 ? nearestAtSpot(branches, answer) : branches[0];
    const placed = keepAppleId(branch, inSourceCity(answer, cities));
    if (branches.length === 0) pins.push(placed);
    else if (branch) pins[pins.indexOf(branch)] = placed;
  }
  return pins;
}

function nearest(pins: Pin[], to: Pin): Pin {
  return pins.reduce((best, pin) =>
    distanceKm(pin, to) < distanceKm(best, to) ? pin : best,
  );
}

function nearestAtSpot(pins: Pin[], to: Pin): Pin | undefined {
  const near = pins.filter((pin) => distanceKm(pin, to) <= SAME_SPOT_KM);
  return near.length > 0 ? nearest(near, to) : undefined;
}

function enrichStoredPin(stored: Pin, found: Pin): Pin {
  if (stored.appleId && found.appleId && stored.appleId !== found.appleId)
    return stored;
  if (
    (stored.city || !found.city) &&
    (stored.appleId || !found.appleId) &&
    (stored.category || !found.category)
  )
    return stored;
  return {
    ...found,
    ...stored,
  };
}

function cluesByPlace(
  locations: { name: string; location: string }[],
  cities: string[] | undefined,
): Map<string, string> {
  return new Map(
    locations.map(({ name, location }) => [
      savedPlaceKey(name, cities),
      location,
    ]),
  );
}

function dropPinsFoundUnderOldClues<P extends { name: string }>(
  found: P[],
  cluesSearched: { name: string; location: string }[] | undefined,
  item: Doc<"items">,
): P[] {
  if (cluesSearched === undefined) return found;
  const now = cluesByPlace(item.placeLocations ?? [], item.cities);
  const then = cluesByPlace(cluesSearched, item.cities);
  return found.filter((pin) => {
    const key = savedPlaceKey(pin.name, item.cities);
    return now.get(key) === then.get(key);
  });
}

type Answer = {
  found: Pin[];
  confirmed: Confirmation[];
  memberships?: Membership[];
};

async function newlyConfirmed(
  ctx: QueryCtx,
  item: Doc<"items">,
  { found, confirmed, memberships }: Answer,
): Promise<Pick<Doc<"items">, "confirmedPlaces"> | undefined> {
  if (confirmed.length === 0 && !item.confirmedPlaces?.length) return undefined;
  const save = await withSpaceLabels(ctx, item, memberships);
  const kept = provenPlaces(save, found, confirmed);
  return sameValue(kept, item.confirmedPlaces ?? [])
    ? undefined
    : { confirmedPlaces: kept };
}

async function addPinsBesideOwnerPins(
  ctx: MutationCtx,
  item: Doc<"items">,
  wanted: Map<string, string>,
  found: Pin[],
  enrich: boolean,
  answer: Answer,
): Promise<void> {
  const ownerPins = item.placePins ?? [];
  const cities = item.cities ?? [];
  const stored = [...ownerPins];
  for (const answer of enrich ? found : []) {
    const pin = nearestAtSpot(
      stored.filter((owned) => isSameName(owned, answer, cities)),
      answer,
    );
    if (pin)
      stored[stored.indexOf(pin)] = enrichStoredPin(
        pin,
        inSourceCity(answer, cities),
      );
  }
  const pinned = new Set(stored.map((pin) => savedPlaceKey(pin.name, cities)));
  const fresh = found
    .filter((pin) => {
      const key = savedPlaceKey(pin.name, cities);
      return wanted.has(key) && !pinned.has(key);
    })
    .map((pin) => inSourceCity(pin, cities));
  const city = lookupCity(cities);
  const anchor =
    enrich && city ? (lookupCentre(stored) ?? stored[0]) : undefined;
  const near = anchor
    ? keepNearby(fresh, anchor)
    : nearEachOther([...stored, ...fresh], city);
  const added = fresh
    .filter((pin) => near.includes(pin))
    .slice(0, Math.max(0, MAX_PINS - stored.length));
  const placePins = withCuisines(item, [...stored, ...added]);
  const evidence = await newlyConfirmed(ctx, { ...item, placePins }, answer);
  if (
    !evidence &&
    added.length === 0 &&
    stored.every((pin, index) => pin === ownerPins[index]) &&
    sameCuisines(placePins, ownerPins)
  )
    return;
  const patch = {
    placePins,
    searchText: buildSearchText({ ...item, placePins }),
    ...evidence,
  };
  await ctx.db.patch(item._id, patch);
  await syncSavePlaceOf(ctx, { ...item, ...patch });
}

export const storePins = internalMutation({
  args: {
    itemId: v.id("items"),
    version: v.string(),
    pinsVersion: v.optional(v.string()),
    found: placePinsValidator,
    confirmed: v.optional(
      v.array(v.object({ name: v.string(), venue: appleVenueValidator })),
    ),
    cluesSearched: v.optional(placeLocationsValidator),
    keepPins: v.optional(v.boolean()),
    preserveCoordinates: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (
      item === null ||
      item.status !== "ready" ||
      args.version !== lookupVersion(item) ||
      !(await aiAllowed(ctx, item.userId))
    )
      return null;
    const { wanted, memberships, isCut } = await wantedPlaces(ctx, item);
    const found = dropPinsFoundUnderOldClues(
      args.found,
      args.cluesSearched,
      item,
    );
    const isCorrected =
      item.placesEdited && args.pinsVersion !== pinsVersion(item);
    const answer = isCorrected
      ? { found: [], confirmed: [], memberships }
      : { found, confirmed: args.confirmed ?? [], memberships };
    const keepsPins =
      item.placesEdited || args.keepPins || args.preserveCoordinates || isCut;
    if (keepsPins) {
      await addPinsBesideOwnerPins(
        ctx,
        item,
        wanted,
        found,
        args.preserveCoordinates ?? false,
        answer,
      );
      return null;
    }
    const cities = item.cities ?? [];
    const isWanted = (pin: Pin) => wanted.has(savedPlaceKey(pin.name, cities));
    const next = addAnswers(
      distinctBranches((item.placePins ?? []).filter(isWanted), cities),
      found.filter(isWanted),
      cities,
    );
    const cuisines = cuisinesByPlace(item);
    const pins = dropStraySingles(next, cities)
      .slice(0, MAX_PINS)
      .map((pin) => withCuisine(pin, cuisines, item.cities));
    const before = item.placePins ?? [];
    const same =
      pins.length === before.length &&
      pins.every(
        (pin, i) =>
          pin.name === before[i].name &&
          pin.lat === before[i].lat &&
          pin.lng === before[i].lng &&
          pin.city === before[i].city &&
          pin.appleId === before[i].appleId &&
          pin.category === before[i].category &&
          pin.cuisine === before[i].cuisine,
      );
    const places =
      item.places === undefined
        ? undefined
        : normalizePlaces(item.places, item.cities);
    const evidence = await newlyConfirmed(
      ctx,
      { ...item, places, placePins: pins },
      answer,
    );
    const samePlaces = JSON.stringify(places) === JSON.stringify(item.places);
    const searchText = buildSearchText({ ...item, places, placePins: pins });
    if (
      evidence ||
      !same ||
      !samePlaces ||
      (pins.length > 0 && searchText !== item.searchText)
    ) {
      const patch = {
        placePins: pins,
        searchText,
        ...(places === undefined ? {} : { places }),
        ...evidence,
      };
      await ctx.db.patch(item._id, patch);
      await syncSavePlaceOf(ctx, { ...item, ...patch });
    }
    return null;
  },
});

async function lookUp(
  names: string[],
  city: string | undefined,
  cities: string[],
  centre: LatLng | null,
  locations: { name: string; location: string }[],
): Promise<{
  pins: Pin[];
  confirmed: Confirmation[];
  unavailable: boolean;
}> {
  const config = appleMapsConfig(env);
  if (config === null) {
    logEvent("info", "place_pins_unconfigured", {});
    return { pins: [], confirmed: [], unavailable: false };
  }
  const token = await appleMapsAccessToken(config);
  if (token === null) {
    logEvent("warn", "place_pins_token_failed", {});
    return { pins: [], confirmed: [], unavailable: true };
  }
  const queries = new Map(
    locations.map(({ name, location }) => [name, `${name}, ${location}`]),
  );
  const cityKeys = new Set(
    cities.map((source) => placeKey(splitSavedPlace(source).name)),
  );
  const unavailable = new Set<string>();
  const lookupOf = (name: string) =>
    savedLookup(name, cities, cityKeys, queries.has(name));
  const find = async (name: string, near: LatLng | undefined) => {
    const query = lookupQuery(queries.get(name) ?? name, city);
    const at = await appleMapsFind(
      token,
      lookupOf(name),
      query,
      near,
      undefined,
      true,
    );
    if (at !== UNAVAILABLE) return at;
    unavailable.add(name);
    return null;
  };
  const looked = await Promise.all(
    names.map(async (name) => ({
      name,
      at: await find(name, centre ?? undefined),
    })),
  );
  // A first import can establish its city from agreeing results, then retry an ambiguous name nearby.
  const points = looked.map(({ at }) => at);
  const kept = dropStrays(points).filter((point) => point !== null);
  const anchor =
    centre ?? (city && kept.length >= 3 ? lookupCentre(kept) : null);
  const lookedTwice = new Set<string>();
  if (anchor && !centre && unavailable.size === 0) {
    await Promise.all(
      looked.map(async (place) => {
        if (place.at && keepNearby([place.at], anchor)[0] !== null) return;
        lookedTwice.add(place.name);
        place.at = await find(place.name, anchor);
      }),
    );
  }
  const pins = looked.flatMap(({ name, at }) =>
    at === null
      ? []
      : [
          {
            name,
            lat: at.lat,
            lng: at.lng,
            ...(city ? { city } : at.city ? { city: at.city } : {}),
            ...(at.appleId ? { appleId: at.appleId } : {}),
            ...(at.category ? { category: at.category } : {}),
          },
        ],
  );
  const confirmed = looked.flatMap(({ name, at }) =>
    at?.onlyVenue && !lookedTwice.has(name) && lookupOf(name).target === "place"
      ? [{ name, venue: at.onlyVenue }]
      : [],
  );
  return { pins, confirmed, unavailable: unavailable.size > 0 };
}

function savedLookup(
  name: string,
  cities: string[],
  cityKeys: ReadonlySet<string>,
  hasBranchClue: boolean,
) {
  const { name: label } = splitSavedPlace(name);
  if (cityKeys.has(placeKey(label)))
    return { target: "locality" as const, name: label };
  const matchName =
    cities
      .map((city) => withoutCitySuffix(name, city))
      .find((value) => value !== null) ?? name;
  if (
    isStreetAddress(label) ||
    /^(?:#?\d+[a-z]?\s)|(?:\s\d+[a-z]?$)/i.test(label)
  )
    return { target: "address" as const, name: matchName, hasBranchClue };
  return { target: "place" as const, name: matchName, hasBranchClue };
}

export const locateItem = internalAction({
  args: {
    itemId: v.id("items"),
    refresh: v.optional(v.boolean()),
    keepPins: v.optional(v.boolean()),
    preserveCoordinates: v.optional(v.boolean()),
    attempt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const todo = await ctx.runQuery(internal.placePins.toLocate, {
      itemId: args.itemId,
      refresh: args.refresh,
    });
    if (todo === null) return null;
    const {
      pins: found,
      confirmed,
      unavailable,
    } = todo.names.length === 0
      ? { pins: [], confirmed: [], unavailable: false }
      : await lookUp(
          todo.names,
          todo.city,
          todo.cities,
          todo.centre,
          todo.locations,
        );
    await ctx.runMutation(internal.placePins.storePins, {
      itemId: args.itemId,
      version: todo.version,
      pinsVersion: todo.pinsVersion,
      found,
      confirmed,
      cluesSearched: todo.locations,
      keepPins: args.keepPins,
      preserveCoordinates: args.preserveCoordinates,
    });
    if (!unavailable) return null;
    const attempt = args.attempt ?? 1;
    const willRetry = attempt < MAX_LOOKUP_ATTEMPTS;
    logEvent(willRetry ? "warn" : "error", "place_pins_lookup_unavailable", {
      attempt,
      will_retry: willRetry,
    });
    if (willRetry) {
      await ctx.scheduler.runAfter(
        LOOKUP_RETRY_MS * attempt,
        internal.placePins.locateItem,
        {
          itemId: args.itemId,
          refresh: args.refresh,
          keepPins: args.keepPins,
          preserveCoordinates: args.preserveCoordinates,
          attempt: attempt + 1,
        },
      );
    }
    return null;
  },
});

export const toIdentify = internalQuery({
  args: { itemId: v.id("items") },
  returns: v.union(
    v.null(),
    v.object({
      version: v.string(),
      pinsVersion: v.string(),
      pins: v.array(
        v.object({ name: v.string(), lat: v.number(), lng: v.number() }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    // Before the save settles its places are not set yet, and storePins would drop every pin.
    if (item === null || item.status !== "ready") return null;
    if (!(await aiAllowed(ctx, item.userId))) return null;
    return {
      version: lookupVersion(item),
      pinsVersion: pinsVersion(item),
      pins: (item.placePins ?? [])
        .filter((pin) => pin.appleId === undefined)
        .map(({ name, lat, lng }) => ({ name, lat, lng })),
    };
  },
});

/**
 * Names the places a shared list or the person pinned at their own points: Apple's place id and category, taken
 * only from a match at that spot, so the pin itself never moves.
 */
export const identifyPins = internalAction({
  args: { itemId: v.id("items") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const todo = await ctx.runQuery(internal.placePins.toIdentify, args);
    if (todo === null || todo.pins.length === 0) return null;
    const { pins, version, pinsVersion } = todo;
    const config = appleMapsConfig(env);
    if (config === null) {
      logEvent("info", "place_pins_unconfigured", {});
      return null;
    }
    const token = await appleMapsAccessToken(config);
    if (token === null) {
      logEvent("warn", "place_pins_token_failed", {});
      return null;
    }
    const found = await Promise.all(
      pins.map(async (pin) => {
        const at = await appleMapsLookup(token, "search", pin.name, pin);
        return at?.appleId !== undefined && distanceKm(at, pin) <= SAME_SPOT_KM
          ? [
              {
                pin: {
                  ...pin,
                  appleId: at.appleId,
                  ...(at.category ? { category: at.category } : {}),
                },
                confirmed: at.onlyVenue
                  ? [{ name: pin.name, venue: at.onlyVenue }]
                  : [],
              },
            ]
          : [];
      }),
    );
    logEvent("info", "place_pins_identified", {
      item_id: args.itemId,
      pins: pins.length,
      identified: found.flat().length,
    });
    await ctx.runMutation(internal.placePins.storePins, {
      itemId: args.itemId,
      found: found.flat().map(({ pin }) => pin),
      confirmed: found.flat().flatMap(({ confirmed }) => confirmed),
      version,
      pinsVersion,
      preserveCoordinates: true,
    });
    return null;
  },
});

/** Run by hand: `convex run placePins:backfillPage '{"cursor":null}'`. */
export const backfillPage = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("items")
      .paginate({ numItems: BACKFILL_PAGE, cursor: args.cursor });
    const todo: {
      itemId: Id<"items">;
      refresh?: true;
      preserveCoordinates?: true;
    }[] = [];
    for (const item of page) {
      if (item.status !== "ready") continue;
      const pins = item.placePins ?? [];
      const cuisined = withCuisines(item, pins);
      if (
        !sameCuisines(cuisined, pins) &&
        (await aiAllowed(ctx, item.userId))
      ) {
        await ctx.db.patch(item._id, { placePins: cuisined });
        await syncSavePlaceOf(ctx, { ...item, placePins: cuisined });
      }
      const named =
        mapsNames(item.intents).length > 0 || (item.places?.length ?? 0) > 0;
      // A pin without a category predates the Map tab's filters.
      const stale = (item.placePins ?? []).some(
        (pin) => !pin.city || !pin.category,
      );
      if (named && stale)
        todo.push({
          itemId: item._id,
          refresh: true,
          preserveCoordinates: true,
        });
      else if ((await namesToLocate(ctx, item, false)).length > 0)
        todo.push({ itemId: item._id });
    }
    for (const [i, job] of todo.entries()) {
      await ctx.scheduler.runAfter(
        i * BACKFILL_STAGGER_MS,
        internal.placePins.locateItem,
        job,
      );
    }
    if (!isDone) {
      await ctx.scheduler.runAfter(
        todo.length * BACKFILL_STAGGER_MS,
        internal.placePins.backfillPage,
        { cursor: continueCursor },
      );
    }
    return null;
  },
});
