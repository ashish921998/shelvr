import { z } from "zod";
import { signEs256Jwt } from "./appleSigning";
import { logEvent } from "./log";
import type { AppleVenue } from "./itemFields";
import { placeKey, squash } from "./plan";
import { sameValue } from "./sameValue";
import {
  distanceKm,
  keepNearby,
  MAX_CITY_CHARS,
  tidyCity,
  type LatLng,
} from "./trip";
import type { StatedArea } from "./tripCountries";
import { SAME_SPOT_KM } from "./placeList";
import { clipText } from "./clipText";

const API = "https://maps-api.apple.com/v1";
const TOKEN_TIMEOUT_MS = 8_000;
const SEARCH_TIMEOUT_MS = 8_000;

export const UNAVAILABLE = "unavailable";

function isTemporary(status: number): boolean {
  return status === 429 || status >= 500;
}

type ApplePath =
  | "token"
  | "search"
  | "geocode"
  | "searchAutocomplete"
  | "place";

function reportRefusal(path: ApplePath, status: number): void {
  if (isTemporary(status)) reportUnavailable(path, { status });
}

function reportUnavailable(
  path: ApplePath,
  failure: { status: number } | { error: unknown },
): void {
  const name =
    "error" in failure &&
    typeof failure.error === "object" &&
    failure.error !== null &&
    "name" in failure.error
      ? String(failure.error.name)
      : undefined;
  const category =
    "status" in failure
      ? failure.status === 429
        ? "rate_limited"
        : "server_error"
      : name === "TimeoutError"
        ? "timeout"
        : "network";
  logEvent("warn", "apple_maps_unavailable", {
    path,
    category,
    status: "status" in failure ? failure.status : null,
    error: name,
  });
}

export type AppleMapsConfig = {
  privateKey: string;
  keyId: string;
  teamId: string;
};

export function appleMapsConfig(env: {
  APPLE_MAPS_PRIVATE_KEY?: string;
  APPLE_MAPS_KEY_ID?: string;
  APPLE_MAPS_TEAM_ID?: string;
}): AppleMapsConfig | null {
  const privateKey = env.APPLE_MAPS_PRIVATE_KEY?.trim();
  const keyId = env.APPLE_MAPS_KEY_ID?.trim();
  const teamId = env.APPLE_MAPS_TEAM_ID?.trim();
  if (!privateKey || !keyId || !teamId) return null;
  return { privateKey, keyId, teamId };
}

export async function appleMapsAccessToken(
  config: AppleMapsConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  try {
    const issuedAt = Math.floor(Date.now() / 1000);
    const authToken = await signEs256Jwt(
      config.privateKey,
      { kid: config.keyId, typ: "JWT" },
      {
        iss: config.teamId,
        iat: issuedAt,
        exp: issuedAt + 300,
        scope: "server_api",
      },
    );
    const response = await fetchImpl(`${API}/token`, {
      headers: { Authorization: `Bearer ${authToken}` },
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
    if (!response.ok) {
      reportRefusal("token", response.status);
      return null;
    }
    const body: unknown = await response.json().catch(() => null);
    const token =
      typeof body === "object" && body !== null && "accessToken" in body
        ? body.accessToken
        : undefined;
    return typeof token === "string" && token !== "" ? token : null;
  } catch (error) {
    reportUnavailable("token", { error });
    return null;
  }
}

const replySchema = z.object({
  results: z.array(z.unknown()),
});
const placeSchema = z.object({
  name: z.string().optional(),
  structuredAddress: z
    .object({
      locality: z.string().optional(),
      subLocality: z.string().optional(),
      thoroughfare: z.string().optional(),
      administrativeArea: z.string().optional().catch(undefined),
      administrativeAreaCode: z.string().optional().catch(undefined),
    })
    .optional(),
  countryCode: z.string().optional().catch(undefined),
  id: z.string().min(1).optional(),
  poiCategory: z.string().min(1).optional(),
  coordinate: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }),
});

const text = z.string().regex(/\S/);
const labelSchema = z.object({ name: text, id: z.unknown() });
const venueSchema = placeSchema.extend({
  id: text,
  poiCategory: text,
  country: z.string().optional(),
  structuredAddress: z.object({
    locality: text,
    subLocality: z.string().optional(),
    administrativeArea: z.string().optional(),
    thoroughfare: z.string().optional(),
    fullThoroughfare: z.string().optional(),
  }),
});

/** Apple's `poiCategory` (Restaurant, Cafe, Bakery...) rides along when the result is a point of interest. */
type FoundPlace = LatLng & {
  city?: string;
  appleId?: string;
  category?: string;
  onlyVenue?: AppleVenue;
};

type OnDistant = (isDistant: boolean) => void;

type SavedLookup = {
  target: "place" | "address" | "locality";
  name: string;
  hasBranchClue?: boolean;
  strict?: boolean;
  context?: StatedArea & { cities: string[] };
};

const ADDRESS_ABBREVIATIONS = new Map([
  ["n", "north"],
  ["s", "south"],
  ["e", "east"],
  ["w", "west"],
  ["ave", "avenue"],
  ["blvd", "boulevard"],
  ["dr", "drive"],
  ["ln", "lane"],
  ["rd", "road"],
  ["st", "street"],
]);

const spellStreet = (value: string) =>
  value
    .toLowerCase()
    .replace(/\b\p{L}+\b/gu, (word) => ADDRESS_ABBREVIATIONS.get(word) ?? word);

const streetKey = (value: string) => placeKey(spellStreet(value));

const fullStreetKey = (value: string) => squash(spellStreet(value));

export const roadKey = (road: string) =>
  [fullStreetKey(road), ...(road.match(/\p{N}+/gu) ?? [])].join(" ");

function matchesSavedPlace(
  place: z.infer<typeof placeSchema>,
  lookup: SavedLookup,
  filter: string,
): boolean {
  const { name, structuredAddress: address, poiCategory } = place;
  const expected = placeKey(lookup.name);
  const labelMatches = !!name && placeKey(name) === expected;
  if (filter === "Poi") return labelMatches;
  if (filter === "Address" && poiCategory) return false;
  if (filter === "Address" && lookup.target === "address") {
    const [street] = lookup.name.split(",", 1);
    return (
      labelMatches ||
      (!!address?.thoroughfare &&
        !!name &&
        streetKey(name) === streetKey(street))
    );
  }
  return (
    labelMatches ||
    (!poiCategory &&
      !address?.thoroughfare &&
      [address?.subLocality, address?.locality].some(
        (area) => area && placeKey(area) === expected,
      ))
  );
}

function isRankedPoi(place: z.infer<typeof placeSchema>): boolean {
  return (
    !!place.poiCategory ||
    (!!place.id && !place.structuredAddress?.thoroughfare) ||
    (!place.name && !place.structuredAddress)
  );
}

function hasExtendedVenueName(
  name: string | undefined,
  savedName: string,
): boolean {
  if (!name) return false;
  const expected = placeKey(savedName);
  if (expected === "" || placeKey(name) === expected) return false;
  for (const word of name.matchAll(/[\p{L}\p{M}\p{N}'’]+/gu)) {
    const end = word.index + word[0].length;
    if (placeKey(name.slice(0, end)) === expected) return true;
  }
  return false;
}

function preferredSavedPlace(
  place: z.infer<typeof placeSchema>,
  lookup: SavedLookup,
  filter: string,
): boolean {
  const mixed = filter === "Poi,Address";
  const venue = !!place.poiCategory || (!!place.id && !place.structuredAddress);
  if (mixed && !venue) return false;
  return (
    matchesSavedPlace(place, lookup, filter) ||
    (lookup.hasBranchClue === true &&
      venue &&
      (mixed || filter === "Poi") &&
      hasExtendedVenueName(place.name, lookup.name))
  );
}

function namesSavedPlace(
  place: z.infer<typeof placeSchema>,
  lookup: SavedLookup,
  filter: string,
): boolean {
  return (
    matchesSavedPlace(place, lookup, filter) ||
    (filter !== "Address" &&
      isRankedPoi(place) &&
      hasExtendedVenueName(place.name, lookup.name))
  );
}

export function firstPlace(
  body: unknown,
  near?: LatLng,
  skipCityOnly = false,
  includeCity = false,
  accepts?: (place: z.infer<typeof placeSchema>) => boolean,
): FoundPlace | null {
  const reply = replySchema.safeParse(body);
  if (!reply.success) return null;
  for (const result of reply.data.results) {
    const place = placeSchema.safeParse(result);
    if (place.success) {
      const { name, structuredAddress: address } = place.data;
      if (accepts && !accepts(place.data)) continue;
      if (
        skipCityOnly &&
        address?.locality &&
        !address.thoroughfare &&
        name?.trim().toLowerCase() === address.locality.trim().toLowerCase()
      )
        continue;
      const { latitude, longitude } = place.data.coordinate;
      const point = { lat: latitude, lng: longitude };
      if (near && keepNearby([point], near)[0] === null) continue;
      return {
        ...point,
        ...(includeCity && address?.locality?.trim()
          ? { city: address.locality.trim() }
          : {}),
        ...(place.data.id ? { appleId: place.data.id } : {}),
        ...(place.data.poiCategory ? { category: place.data.poiCategory } : {}),
      };
    }
  }
  return null;
}

type MapsPlace = z.infer<typeof placeSchema>;

const COUNTRIES_WITH_STATES = ["US", "CA", "AU"];

function hasStates({ countryCode = "" }: MapsPlace): boolean {
  return COUNTRIES_WITH_STATES.includes(countryCode.toUpperCase());
}

function regionKeys(place: MapsPlace): string[] {
  const { administrativeArea, administrativeAreaCode } =
    place.structuredAddress ?? {};
  return [
    administrativeArea,
    ...(hasStates(place) ? [administrativeAreaCode] : []),
  ].flatMap((region) => (region ? [placeKey(region)] : []));
}

function isInAnotherState(place: MapsPlace, towns: string[]): boolean {
  const regions = regionKeys(place);
  const state = towns.at(-1);
  return (
    hasStates(place) &&
    towns.length > 1 &&
    state !== undefined &&
    regions.length > 0 &&
    ![...regions, placeKey(place.structuredAddress?.locality ?? "")].includes(
      state,
    )
  );
}

function bestIn(
  places: MapsPlace[],
  areas: string[],
  regionAlone: boolean,
): MapsPlace[] {
  const isIn = (key: string) => areas.includes(key);
  const inRegion = places.filter((place) => regionKeys(place).some(isIn));
  const inTown = places.filter((place) =>
    isIn(placeKey(place.structuredAddress?.locality ?? "")),
  );
  if (inTown.length === 0) return regionAlone ? inRegion : [];
  const both = inTown.filter((place) => inRegion.includes(place));
  return !regionAlone && both.length > 0 ? both : inTown;
}

function isFrom({ countryCode }: MapsPlace, country: string): boolean {
  return countryCode?.toUpperCase() === country;
}

function isNear(place: MapsPlace, others: MapsPlace[]): boolean {
  const [centre, ...points] = [place, ...others].map(({ coordinate }) => ({
    lat: coordinate.latitude,
    lng: coordinate.longitude,
  }));
  return keepNearby(points, centre).some((point) => point !== null);
}

function farApart([first, ...others]: MapsPlace[]): boolean {
  return others.some((place) => !isNear(first, [place]));
}

function readPlaces(body: unknown): MapsPlace[] {
  const reply = replySchema.safeParse(body);
  return (reply.success ? reply.data.results : []).flatMap((result) => {
    const place = placeSchema.safeParse(result);
    return place.success ? [place.data] : [];
  });
}

type Choice = {
  places: MapsPlace[];
  isEven: boolean;
  ruledOut?: MapsPlace[];
};

function bothOr(places: MapsPlace[], preferred: MapsPlace[]): MapsPlace[] {
  const both = places.filter((place) => preferred.includes(place));
  return both.length > 0 ? both : places;
}

function localityKey({ structuredAddress }: MapsPlace): string {
  return placeKey(structuredAddress?.locality ?? "");
}

function chooseStated(
  named: MapsPlace[],
  context: NonNullable<SavedLookup["context"]>,
): Choice {
  const { country, towns } = context;
  const cityKeys = context.cities.map(placeKey);
  const matches = cityKeys.map((city) => {
    const found = bestIn(named, [city], true);
    return found.some((place) => localityKey(place) === city)
      ? found
      : found.slice(0, 1);
  });
  const inCities = named.filter((place) => matches.flat().includes(place));
  if (towns.some((town) => cityKeys.includes(town)))
    return chooseInStatedCity(named, inCities, towns, cityKeys);
  const inCountry = named.filter(
    (place) =>
      country === undefined ||
      place.countryCode === undefined ||
      isFrom(place, country),
  );
  if (towns.length > 0) return chooseInTowns(named, inCountry, inCities, towns);
  if (inCities.some((place) => !inCountry.includes(place)))
    return { places: named, isEven: false };
  const possible = inCountry.length > 0 ? inCountry : named;
  const areAllFound = matches.every((found) => found.length > 0);
  return {
    places:
      inCities.length > 0 && (areAllFound || isNear(possible[0], inCities))
        ? inCities
        : possible,
    isEven: true,
  };
}

function chooseInStatedCity(
  named: MapsPlace[],
  inCities: MapsPlace[],
  towns: string[],
  cityKeys: string[],
): Choice {
  const inStatedCity = bestIn(
    named,
    towns.filter((town) => cityKeys.includes(town)),
    true,
  );
  const ruledOut = named.filter(
    (place) => isNear(place, inCities) && !isNear(place, inStatedCity),
  );
  const inTowns = bestIn(named, towns, false);
  const left = named.filter((place) => !ruledOut.includes(place));
  const places =
    inStatedCity.length > 0
      ? bothOr(inStatedCity, inTowns)
      : ruledOut.includes(named[0])
        ? left.filter((place) => inTowns.includes(place))
        : bothOr(left, inTowns);
  return {
    places,
    isEven: places.every((place) => towns.includes(localityKey(place))),
    ruledOut,
  };
}

function chooseInTowns(
  named: MapsPlace[],
  inCountry: MapsPlace[],
  inCities: MapsPlace[],
  towns: string[],
): Choice {
  const inTowns = bestIn(inCountry, towns, towns.length === 1);
  const inArea = inCountry.filter(
    ({ structuredAddress }, index) =>
      inTowns.includes(inCountry[index]) ||
      (towns.length === 1 &&
        placeKey(structuredAddress?.subLocality ?? "") === towns[0]),
  );
  const rivals = inCities.filter((place) => inCountry.includes(place));
  const both = rivals.filter((place) => inArea.includes(place));
  if (inArea.length === 0 || (rivals.length > 0 && both.length === 0))
    return { places: named, isEven: false };
  const places = both.length > 0 ? both : inArea;
  return {
    places,
    isEven: places.every((place) => towns.includes(localityKey(place))),
  };
}

function comparable(
  named: MapsPlace[],
  lookup: SavedLookup,
  filter: string,
): MapsPlace[] {
  const exact = named.filter((place) =>
    matchesSavedPlace(place, lookup, filter),
  );
  return exact.length > 0 && (!lookup.hasBranchClue || exact.includes(named[0]))
    ? exact
    : named;
}

function inStatedContext(
  body: unknown,
  near: LatLng | undefined,
  saved: SavedLookup | null,
  filter: string,
): { body: unknown; unsure: boolean } {
  if (near || !saved?.context) return { body, unsure: false };
  const { context, ...lookup } = saved;
  const all = readPlaces(body);
  const named = comparable(
    all.filter((place) => namesSavedPlace(place, lookup, filter)),
    lookup,
    filter,
  );
  const { places, isEven, ruledOut = [] } = chooseStated(named, context);
  const isOutside = (place: MapsPlace) =>
    ruledOut.includes(place) ||
    (context.cities.length === 0 &&
      context.country !== undefined &&
      place.countryCode !== undefined &&
      !isFrom(place, context.country));
  const sameVenue = places.filter(
    ({ name, poiCategory }) =>
      !!poiCategory && !!name && placeKey(name) === placeKey(lookup.name),
  );
  const left = all.filter((place) => !isOutside(place));
  const [first] = named.filter((place) => left.includes(place));
  const chosen =
    first && isNear(first, places)
      ? [first]
      : places.filter((p) => left.includes(p));
  return {
    body: {
      results: [...chosen, ...left.filter((place) => !chosen.includes(place))],
    },
    unsure:
      context.cities.length !== 1 &&
      ((named.length > 0 && places.length === 0) ||
        (isEven && farApart(sameVenue))),
  };
}

function foundNearby(
  body: unknown,
  near: LatLng | undefined,
  saved: SavedLookup | null,
  filter: string,
  onDistant: OnDistant | undefined,
): boolean {
  if (!near || !saved || !onDistant) return false;
  const match = (
    centre?: LatLng,
    names = (place: MapsPlace) => namesSavedPlace(place, saved, filter),
  ) => firstPlace(body, centre, false, false, names) !== null;
  if (
    match(near, ({ name }) => placeKey(name ?? "") === placeKey(saved.name))
  ) {
    onDistant(false);
    return true;
  }
  if (!match(near) && match()) onDistant(true);
  return false;
}

function firstSavedPlace(
  body: unknown,
  near: LatLng | undefined,
  includeCity: boolean,
  saved: SavedLookup,
  filter: string,
): [FoundPlace | null, FoundPlace | null] {
  const pick = (lookup: SavedLookup) =>
    firstPlace(body, near, false, includeCity, (place) =>
      preferredSavedPlace(place, lookup, filter),
    );
  return saved.strict
    ? [pick({ ...saved, hasBranchClue: false }), pick(saved)]
    : [pick(saved), null];
}

const countrySchema = z.object({
  results: z.array(
    z
      .object({ countryCode: z.string().regex(/^[A-Za-z]{2}$/) })
      .partial()
      .catch({}),
  ),
});

export async function appleMapsCountry(
  ...args: Parameters<typeof appleMapsFindCountry>
): Promise<string | null> {
  const found = await appleMapsFindCountry(...args);
  return found === UNAVAILABLE ? null : found;
}

export async function appleMapsFindCountry(
  accessToken: string,
  point: LatLng,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null | typeof UNAVAILABLE> {
  try {
    const response = await appleGet(
      accessToken,
      "reverseGeocode",
      new URLSearchParams({ loc: `${point.lat},${point.lng}` }),
      fetchImpl,
    );
    if (!response.ok) return isTemporary(response.status) ? UNAVAILABLE : null;
    const reply = countrySchema.safeParse(await response.json());
    const code = reply.success
      ? reply.data.results.find((place) => place.countryCode)?.countryCode
      : undefined;
    return code?.toUpperCase() ?? null;
  } catch {
    return UNAVAILABLE;
  }
}

function appleGet(
  accessToken: string,
  path:
    | "search"
    | "geocode"
    | "searchAutocomplete"
    | "reverseGeocode"
    | `place/${string}`,
  params: URLSearchParams,
  fetchImpl: typeof fetch,
): Promise<Response> {
  return fetchImpl(`${API}/${path}?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
}

function foundNothing(
  kind: "search" | "geocode" | SavedLookup,
  status: number,
): boolean {
  return kind !== "geocode" && !isTemporary(status);
}

function needsReply(kind: "search" | "geocode" | SavedLookup): boolean {
  return kind === "geocode" || (typeof kind === "object" && !!kind.strict);
}

function readVenue(result: unknown): AppleVenue | null {
  const { data } = venueSchema.safeParse(result);
  if (data === undefined) return null;
  const { id, poiCategory, coordinate, country, structuredAddress } = data;
  const { locality, subLocality, administrativeArea } = structuredAddress;
  const { thoroughfare, fullThoroughfare } = structuredAddress;
  const known = (values: (string | undefined)[]) =>
    values.flatMap((value) => (value?.trim() ? [value] : []));
  return {
    appleId: id,
    category: poiCategory,
    lat: coordinate.latitude,
    lng: coordinate.longitude,
    city: locality,
    ...(subLocality?.trim() ? { district: subLocality } : {}),
    regions: known([administrativeArea, country]),
    streets: known([thoroughfare, fullThoroughfare]),
  };
}

function venueNamed(
  key: string,
  appleId: string,
  body: unknown,
): AppleVenue[] | null {
  const reply = replySchema.safeParse(body);
  if (!reply.success) return null;
  const labels = z.array(labelSchema).safeParse(reply.data.results);
  if (!labels.success) return null;
  const about = labels.data.flatMap(({ name, id }, at) => {
    const hasName = squash(name) === key;
    return hasName || id === appleId
      ? [{ at, isBoth: hasName && id === appleId }]
      : [];
  });
  if (about.length === 0) return [];
  const [{ at, isBoth }] = about;
  const venue = readVenue(reply.data.results[at]);
  return about.length === 1 && isBoth && venue ? [venue] : null;
}

function onlyVenueNamed(
  name: string,
  appleId: string,
  replies: unknown[],
): AppleVenue | undefined {
  const key = squash(name);
  if (key === "") return undefined;
  const venues = replies.map((body) => venueNamed(key, appleId, body));
  const [first, ...others] = venues.flat();
  return first && others.every((other) => sameValue(other, first))
    ? first
    : undefined;
}

function lookupParams(
  query: string,
  near: LatLng | undefined,
  saved: SavedLookup | null,
): URLSearchParams {
  const country =
    saved?.context?.cities.length === 0 ? saved.context.country : undefined;
  return new URLSearchParams({
    q: query.slice(0, 200),
    ...(near ? { searchLocation: `${near.lat},${near.lng}` } : {}),
    ...(country ? { limitToCountries: country } : {}),
  });
}

function resultFilters(kind: "search" | "geocode" | SavedLookup): string[] {
  if (kind === "geocode") return [""];
  if (kind === "search") return ["Poi,Address", "Poi"];
  return {
    place: ["Poi,Address", "Poi"],
    address: ["Address", "Poi,Address", "Poi"],
    locality: ["Address"],
  }[kind.target];
}

export async function appleMapsFind(
  accessToken: string,
  kind: "search" | "geocode" | SavedLookup,
  query: string,
  near?: LatLng,
  fetchImpl: typeof fetch = fetch,
  includeCity = false,
  onDistant?: OnDistant,
): Promise<FoundPlace | null | typeof UNAVAILABLE> {
  const replies: unknown[] = [];
  const found = await findPlace(
    accessToken,
    kind,
    query,
    near,
    fetchImpl,
    includeCity,
    replies,
    onDistant,
  );
  if (found === null || found === UNAVAILABLE || !found.appleId) return found;
  const name = typeof kind === "object" ? kind.name : query;
  const onlyVenue = onlyVenueNamed(name, found.appleId, replies);
  return onlyVenue ? { ...found, onlyVenue } : found;
}

async function findPlace(
  accessToken: string,
  kind: "search" | "geocode" | SavedLookup,
  query: string,
  near: LatLng | undefined,
  fetchImpl: typeof fetch,
  includeCity: boolean,
  replies: unknown[],
  onDistant: OnDistant | undefined,
): Promise<FoundPlace | null | typeof UNAVAILABLE> {
  const path = kind === "geocode" ? "geocode" : "search";
  const saved = typeof kind === "object" ? kind : null;
  const params = lookupParams(query, near, saved);
  const filters = resultFilters(kind);
  let ranked: FoundPlace | null = null;
  let branch: FoundPlace | null = null;
  let geographic: FoundPlace | null = null;
  let nearby = false;
  for (const filter of filters) {
    if (filter) params.set("resultTypeFilter", filter);
    let body: unknown;
    try {
      const response = await appleGet(accessToken, path, params, fetchImpl);
      if (!response.ok) {
        reportRefusal(path, response.status);
        return (
          geographic ??
          (foundNothing(kind, response.status) ? ranked : UNAVAILABLE)
        );
      }
      body = await response.json().catch((error: unknown) => {
        if (error instanceof SyntaxError && !needsReply(kind)) return null;
        throw error;
      });
    } catch (error) {
      reportUnavailable(path, { error });
      return geographic ?? UNAVAILABLE;
    }
    replies.push(body);
    const context = inStatedContext(body, near, saved, filter);
    if (context.unsure) return null;
    body = context.body;
    const mixed = filter === "Poi,Address";
    const matches = saved
      ? (place: z.infer<typeof placeSchema>) =>
          matchesSavedPlace(place, saved, filter)
      : undefined;
    const [found, longerName] = saved
      ? firstSavedPlace(body, near, includeCity, saved, filter)
      : [firstPlace(body, near, path === "search", includeCity), null];
    nearby ||= foundNearby(body, near, saved, filter, onDistant);
    if (found) return found;
    branch ??= longerName;
    if (saved && mixed && !saved.strict) {
      geographic = firstPlace(body, near, false, includeCity, matches);
      if (saved.target === "place")
        ranked = firstPlace(body, near, true, includeCity, isRankedPoi);
    }
    if (saved?.target === "address" && filter === "Poi") {
      const extended = firstPlace(
        body,
        near,
        true,
        includeCity,
        (place) =>
          !!place.poiCategory && hasExtendedVenueName(place.name, saved.name),
      );
      return geographic ?? extended;
    }
  }
  return geographic ?? ranked ?? branch;
}

export async function appleMapsFindInArea(
  accessToken: string,
  place: { names: string[]; area: string; stated: StatedArea },
  homeCountry: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<FoundPlace | null | typeof UNAVAILABLE> {
  const { country = homeCountry, towns } = place.stated;
  const countryAlone = towns.length === 0;
  if (
    country === null ||
    (countryAlone && (homeCountry === null || country === homeCountry))
  )
    return null;
  const params = new URLSearchParams({
    q: `${place.names[0]}, ${place.area}`.slice(0, 200),
    limitToCountries: country,
    resultTypeFilter: "Poi,Address",
  });
  let body: unknown;
  try {
    const response = await appleGet(accessToken, "search", params, fetchImpl);
    if (!response.ok) {
      reportRefusal("search", response.status);
      return isTemporary(response.status) ? UNAVAILABLE : null;
    }
    body = await response.json();
  } catch (error) {
    reportUnavailable("search", { error });
    return UNAVAILABLE;
  }
  const names = place.names.map(placeKey);
  const named = readPlaces(body).filter(
    (found) =>
      !!found.name &&
      names.includes(placeKey(found.name)) &&
      isFrom(found, country) &&
      !isInAnotherState(found, towns),
  );
  const matches = countryAlone
    ? named
    : bestIn(named, towns, towns.length === 1);
  if (matches.length === 0 || farApart(matches)) return null;
  const [{ structuredAddress: address, ...match }] = matches;
  const { locality, administrativeArea, administrativeAreaCode } =
    address ?? {};
  const city = (
    countryAlone
      ? (locality ?? administrativeArea)
      : [locality, administrativeArea, administrativeAreaCode].find(
          (area) => area && towns.includes(placeKey(area)),
        )
  )?.trim();
  if (!city) return null;
  return {
    lat: match.coordinate.latitude,
    lng: match.coordinate.longitude,
    city,
    ...(match.id ? { appleId: match.id } : {}),
    ...(match.poiCategory ? { category: match.poiCategory } : {}),
  };
}

export async function appleMapsLookup(
  ...args: Parameters<typeof appleMapsFind>
): Promise<FoundPlace | null> {
  const found = await appleMapsFind(...args);
  return found === UNAVAILABLE ? null : found;
}

const identitySchema = z.object({
  id: text,
  name: text,
  coordinate: placeSchema.shape.coordinate,
  poiCategory: text.optional(),
  structuredAddress: venueSchema.shape.structuredAddress,
});

export const ID_CALLS = 3;

export type IdFailure =
  | "refused"
  | "unavailable"
  | "id_not_found"
  | "id_changed"
  | "answer_incomplete"
  | "name_differs"
  | "answers_differ"
  | "not_unique"
  | "changed";

export type IdAnswer = { name: string; venue: AppleVenue };

function troubleOf(status: number): "refused" | "unavailable" | null {
  if (isTemporary(status)) return "unavailable";
  return status === 401 || status === 403 ? "refused" : null;
}

async function identityOf(
  accessToken: string,
  appleId: string,
  fetchImpl: typeof fetch,
): Promise<z.infer<typeof identitySchema> | IdFailure> {
  try {
    const response = await appleGet(
      accessToken,
      `place/${encodeURIComponent(appleId)}`,
      new URLSearchParams(),
      fetchImpl,
    );
    if (!response.ok) {
      reportRefusal("place", response.status);
      return troubleOf(response.status) ?? "id_not_found";
    }
    const reply = identitySchema.safeParse(await response.json());
    return reply.success ? reply.data : "answer_incomplete";
  } catch (error) {
    reportUnavailable("place", { error });
    return "unavailable";
  }
}

export async function appleMapsConfirmId(
  accessToken: string,
  { appleId, nameKey }: { appleId: string; nameKey: string },
  mayGoOn: () => Promise<boolean>,
  fetchImpl: typeof fetch,
): Promise<IdAnswer | IdFailure> {
  if (!(await mayGoOn())) return "changed";
  const known = await identityOf(accessToken, appleId, fetchImpl);
  if (typeof known === "string") return known;
  if (known.id !== appleId) return "id_changed";
  if (squash(known.name) !== nameKey) return "name_differs";
  let changed = false;
  const { name, structuredAddress, coordinate } = known;
  const point = { lat: coordinate.latitude, lng: coordinate.longitude };
  let trouble: "refused" | "unavailable" | null = null;
  const watched = async (...args: Parameters<typeof fetch>) => {
    if (!(await mayGoOn())) {
      changed = true;
      return Response.json({ results: [] });
    }
    const response = await fetchImpl(...args);
    trouble ??= troubleOf(response.status);
    return response;
  };
  const found = await appleMapsFind(
    accessToken,
    { target: "place", name },
    `${name}, ${structuredAddress.locality}`,
    point,
    watched,
  );
  if (changed) return "changed";
  if (trouble !== null) return trouble;
  if (found === UNAVAILABLE) return "unavailable";
  const venue = found?.onlyVenue;
  if (venue?.appleId !== appleId) return "not_unique";
  if (known.poiCategory !== undefined && known.poiCategory !== venue.category)
    return "answers_differ";
  for (const street of [
    structuredAddress.thoroughfare,
    structuredAddress.fullThoroughfare,
  ]) {
    if (
      street?.trim() &&
      !venue.streets.some((value) => roadKey(value) === roadKey(street))
    )
      return "answers_differ";
  }
  return squash(venue.city) === squash(structuredAddress.locality) &&
    distanceKm(point, venue) <= SAME_SPOT_KM
    ? { name, venue }
    : "answers_differ";
}

const cityCompletionSchema = z.object({
  displayLines: z.array(z.string()),
  structuredAddress: z.object({ locality: z.string().optional() }).optional(),
  location: z
    .object({
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
    })
    .optional(),
});

export type AppleCity = {
  label: string;
  locality: string;
  location?: LatLng;
};

export async function appleMapsSearchCities(
  accessToken: string,
  query: string,
  lang?: string,
): Promise<AppleCity[]> {
  const path = "searchAutocomplete";
  const params = new URLSearchParams({
    q: query,
    resultTypeFilter: "address",
    includeAddressCategories: "Locality",
  });
  if (lang !== undefined) params.set("lang", lang);
  try {
    const response = await appleGet(accessToken, path, params, fetch);
    if (!response.ok) {
      reportRefusal(path, response.status);
      return [];
    }
    const body: unknown = await response.json();
    const reply = replySchema.safeParse(body);
    if (!reply.success) return [];
    const cities = new Map<string, AppleCity>();
    for (const entry of reply.data.results) {
      const result = cityCompletionSchema.safeParse(entry);
      if (!result.success) continue;
      const { displayLines, structuredAddress, location } = result.data;
      const label = tidyCity(displayLines.join(", "));
      const locality = tidyCity(
        structuredAddress?.locality ?? displayLines[0]?.split(",")[0] ?? "",
      );
      if (
        label &&
        locality &&
        label.length <= MAX_CITY_CHARS &&
        !cities.has(label)
      ) {
        cities.set(label, {
          label,
          locality,
          ...(location
            ? { location: { lat: location.latitude, lng: location.longitude } }
            : {}),
        });
      }
      if (cities.size === 5) break;
    }
    return [...cities.values()];
  } catch (error) {
    reportUnavailable(path, { error });
    return [];
  }
}

const poiSchema = placeSchema.extend({
  name: z.string().trim().min(1),
  structuredAddress: z
    .object({
      locality: z.string().optional(),
      subLocality: z.string().optional(),
      dependentLocalities: z.array(z.string()).optional(),
    })
    .optional(),
});

const MAX_POI_NAME_CHARS = 80;
const MAX_POI_AREA_CHARS = 60;
/** Apple answers at most about ten results a search; more than this is not trusted. */
const MAX_POI_RESULTS = 15;

export type ApplePoi = LatLng & {
  name: string;
  appleId?: string;
  category?: string;
  /** The neighbourhood, else the town, from Apple's structured address. */
  area?: string;
};

/** Every usable point of interest in an Apple `/v1/search` reply, in Apple's order. */
export function placesOf(body: unknown): ApplePoi[] {
  const reply = replySchema.safeParse(body);
  if (!reply.success) return [];
  const places: ApplePoi[] = [];
  for (const result of reply.data.results.slice(0, MAX_POI_RESULTS)) {
    const place = poiSchema.safeParse(result);
    if (!place.success) continue;
    const { name, structuredAddress: address, id, poiCategory } = place.data;
    const area = (
      address?.subLocality ??
      address?.dependentLocalities?.[0] ??
      address?.locality
    )?.trim();
    places.push({
      name: clipText(name, MAX_POI_NAME_CHARS),
      lat: place.data.coordinate.latitude,
      lng: place.data.coordinate.longitude,
      ...(id ? { appleId: id } : {}),
      ...(poiCategory ? { category: poiCategory } : {}),
      ...(area ? { area: clipText(area, MAX_POI_AREA_CHARS) } : {}),
    });
  }
  return places;
}

export async function appleMapsFindPlaces(
  accessToken: string,
  query: string,
  options: {
    near?: LatLng;
    categories?: readonly string[];
    lang?: string;
    countries?: readonly string[];
  },
  fetchImpl: typeof fetch = fetch,
): Promise<ApplePoi[] | typeof UNAVAILABLE> {
  const params = new URLSearchParams({
    q: query.slice(0, 200),
    resultTypeFilter: "Poi",
  });
  if (options.near !== undefined)
    params.set("searchLocation", `${options.near.lat},${options.near.lng}`);
  if (options.countries?.length)
    params.set("limitToCountries", options.countries.join(","));
  if (options.categories !== undefined && options.categories.length > 0) {
    params.set("includePoiCategories", options.categories.join(","));
  }
  if (options.lang !== undefined) params.set("lang", options.lang);
  try {
    const response = await appleGet(accessToken, "search", params, fetchImpl);
    if (!response.ok) {
      reportRefusal("search", response.status);
      return UNAVAILABLE;
    }
    return placesOf(await response.json());
  } catch (error) {
    reportUnavailable("search", { error });
    return UNAVAILABLE;
  }
}

export async function appleMapsSearchPlaces(
  ...args: Parameters<typeof appleMapsFindPlaces>
): Promise<ApplePoi[]> {
  const found = await appleMapsFindPlaces(...args);
  return found === UNAVAILABLE ? [] : found;
}
