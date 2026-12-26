import { type Infer, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { CITY_CONFIRM_KM, MAX_CITY_NAME_ROWS } from "./cityResolution";
import {
  isGoogleMapsUrl,
  isTikTokUrl,
  normalizeExternalUrl,
} from "./externalUrl";
import type { GroupInput } from "./fieldProvenanceWrite";
import { cuisineValidator, placeKindValidator } from "./itemFields";
import { placeKey } from "./plan";
import { placeDetailValidators, validDetail } from "./placeDetailsFields";
import { foldedSearchName } from "./placeName";
import { classify, isExcluded } from "./placeVocab";
import { distanceKm } from "./trip";
import { validPoint } from "./tripPlace";
import { readHours } from "./venueHours";
import { attempt, isUnsafeText, tidySpaces } from "./venueObservation";

type Place = Doc<"places">;
type City = Doc<"cities">;

const MAX_TEXT = 200;
const MAX_ALIASES = 10;
const MAX_URL = 500;
const DAYS = [1, 2, 3, 4, 5, 6, 7];
const TYPE_ID = /^[a-z][a-z0-9_]{1,59}$/;
const PUBLIC_HOST = /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/;
const BORROWED_HOST =
  /(?:^|\.)(?:maps\.apple\.com|maps\.apple|openstreetmap\.[a-z.]+|osm\.org|mapbox\.com|goo\.gl|g\.co|g\.page|share\.google)$|^(?!sites\.)(?:[a-z0-9-]+\.)*google\.[a-z.]+$/;
const APPLE_MAPS =
  /^https?:\/\/(?:www\.)?apple\.com\/(?:[a-z-]+\/)?maps(?:[/?#]|$)/i;
const PROFILE_HOST =
  /(?:^|\.)(?:instagram\.com|instagr\.am|facebook\.com|fb\.com|x\.com|twitter\.com)$/;

const orNull = <T extends Parameters<typeof v.union>[0]>(value: T) =>
  v.union(value, v.null());

const text = orNull(v.string());

export const venueFactsValidator = v.object({
  identity: v.optional(
    v.object({ name: v.string(), aliases: v.array(v.string()) }),
  ),
  point: v.optional(v.object({ lat: v.number(), lng: v.number() })),
  address: v.optional(
    v.object({
      cityId: v.id("cities"),
      address: text,
      neighborhood: text,
      postalCode: text,
    }),
  ),
  type: v.optional(
    v.object({
      kind: placeKindValidator,
      type: text,
      cuisine: orNull(cuisineValidator),
    }),
  ),
  operatingStatus: v.optional(
    v.union(
      v.literal("open"),
      v.literal("temporarily_closed"),
      v.literal("closed"),
    ),
  ),
  hours: v.optional(orNull(placeDetailValidators.hours)),
  website: v.optional(
    orNull(v.object({ url: v.string(), checkedOfficial: v.boolean() })),
  ),
  price: v.optional(
    v.object({
      priceLevel: orNull(v.number()),
      costPerPerson: orNull(placeDetailValidators.costPerPerson),
    }),
  ),
  visitMinutes: v.optional(orNull(placeDetailValidators.visitMinutes)),
});

export type VenueFacts = Infer<typeof venueFactsValidator>;

type Part<K extends keyof VenueFacts> = NonNullable<VenueFacts[K]>;

export type FactProblem =
  | "nothing_to_save"
  | "invalid_source"
  | "borrowed_source"
  | "invalid_name"
  | "invalid_text"
  | "too_many_aliases"
  | "invalid_point"
  | "apple_point"
  | "outside_city"
  | "no_city"
  | "invalid_type"
  | "wrong_kind"
  | "invalid_hours"
  | "overlapping_hours"
  | "no_open_day"
  | "invalid_website"
  | "social_profile"
  | "website_not_checked"
  | "invalid_price"
  | "invalid_cost"
  | "invalid_visit";

type Read = { groups: GroupInput[]; problems: FactProblem[] };

const tidy = (value: string) => tidySpaces(value.normalize("NFC"));

const fits = (value: string) =>
  value !== "" && value.length <= MAX_TEXT && !isUnsafeText(value);

const problem = (...problems: FactProblem[]): Read => ({
  groups: [],
  problems,
});

const group = (field: string, values: GroupInput["values"]): Read => ({
  groups: [{ field, values }],
  problems: [],
});

function readUrl(url: string): { href: string; host: string } | null {
  try {
    const href = normalizeExternalUrl(url);
    const host = new URL(href).hostname;
    return PUBLIC_HOST.test(host) && href.length <= MAX_URL
      ? { href, host }
      : null;
  } catch {
    return null;
  }
}

const isBorrowed = ({ href, host }: { href: string; host: string }) =>
  BORROWED_HOST.test(host) || APPLE_MAPS.test(href) || isGoogleMapsUrl(href);

export function readSource(url: string): string | FactProblem[] {
  const source = readUrl(url);
  if (source === null) return ["invalid_source"];
  return isBorrowed(source) ? ["borrowed_source"] : source.href;
}

function readIdentity({ name, aliases }: Part<"identity">): Read {
  const chosen = tidy(name);
  if (!fits(chosen) || foldedSearchName(chosen) === "")
    return problem("invalid_name");
  const others = [...new Set(aliases.map(tidy))].filter(
    (alias) => alias !== chosen,
  );
  if (others.length > MAX_ALIASES) return problem("too_many_aliases");
  if (!others.every(fits)) return problem("invalid_text");
  return group("identity", {
    name: chosen,
    aliases: others.length > 0 ? others : null,
  });
}

export type Known = {
  place: Place | null;
  city: City | null;
  applePoint: boolean;
};

function readPoint(
  { lat, lng }: Part<"point">,
  { place, city, applePoint }: Known,
): Read {
  if (!validPoint(lat, lng)) return problem("invalid_point");
  if (applePoint && place?.lat === lat && place.lng === lng)
    return problem("apple_point");
  if (city !== null && distanceKm({ lat, lng }, city) > CITY_CONFIRM_KM)
    return problem("outside_city");
  return group("point", { lat, lng });
}

async function namesCity(
  ctx: QueryCtx,
  name: string,
  { _id, countryCode }: City,
): Promise<boolean> {
  const names = await ctx.db
    .query("cityNames")
    .withIndex("by_folded_and_country_code", (q) =>
      q.eq("folded", placeKey(name)).eq("countryCode", countryCode),
    )
    .take(MAX_CITY_NAME_ROWS);
  return names.some(({ cityId }) => cityId === _id);
}

async function readAddress(
  ctx: QueryCtx,
  sent: Part<"address">,
  point: { lat: number; lng: number },
  { place, city }: Known,
): Promise<Read> {
  if (city === null) return problem("no_city");
  if (distanceKm(point, city) > CITY_CONFIRM_KM) return problem("outside_city");
  const values: NonNullable<GroupInput["values"]> = {
    cityId: city._id,
    countryCode: city.countryCode,
    timezone: city.timezone,
    ...(city.region !== undefined
      ? { region: city.region }
      : place !== null && place.cityId !== city._id
        ? { region: null }
        : {}),
  };
  if (place === null || !(await namesCity(ctx, place.city, city)))
    values.city = city.name;
  for (const key of ["address", "neighborhood", "postalCode"] as const) {
    const line = tidy(sent[key] ?? "");
    if (line !== "" && !fits(line)) return problem("invalid_text");
    values[key] = line === "" ? null : line;
  }
  return group("address", values);
}

function readType(
  { kind, type, cuisine }: Part<"type">,
  { place }: Known,
): Read {
  const chosen = tidy(type ?? "");
  if (chosen !== "" && (!TYPE_ID.test(chosen) || isExcluded([chosen])))
    return problem("invalid_type");
  const known = classify([chosen]);
  if (known !== null && known.kind !== kind) return problem("wrong_kind");
  const others = place?.cuisines?.filter((other) => other !== cuisine);
  return group("type", {
    kind,
    type: chosen === "" ? null : chosen,
    cuisine,
    ...(others === undefined
      ? {}
      : { cuisines: cuisine === null ? null : [cuisine, ...others] }),
  });
}

function readWeek(hours: NonNullable<VenueFacts["hours"]>): Read {
  const spoken = (ranges: { opens: number; closes: number }[]) =>
    ranges.length > 0
      ? { state: "open" as const, ranges }
      : { state: "closed" as const };
  const given = new Set(hours.weekly.map(({ day }) => day));
  const rejections: Parameters<typeof attempt>[0] = [];
  const stored = attempt(rejections, () =>
    readHours({
      weekly: [
        ...hours.weekly.map(({ day, ranges }) => ({ day, ...spoken(ranges) })),
        ...DAYS.filter((day) => !given.has(day)).map((day) => ({
          day,
          state: "closed" as const,
        })),
      ],
      ...(hours.exceptions === undefined
        ? {}
        : {
            exceptions: hours.exceptions.map(({ ranges, ...rest }) => ({
              ...rest,
              ...spoken(ranges),
            })),
          }),
    }),
  );
  if (stored !== undefined) return group("hours", { hours: stored });
  switch (rejections[0]?.reason) {
    case "overlapping_ranges":
      return problem("overlapping_hours");
    case "no_open_day":
      return problem("no_open_day");
    default:
      return problem("invalid_hours");
  }
}

function readWebsite(sent: VenueFacts["website"]): Read {
  if (sent === undefined || sent === null)
    return group("contact", { website: null });
  const site = readUrl(sent.url);
  if (site === null || isBorrowed(site)) return problem("invalid_website");
  if (PROFILE_HOST.test(site.host) || isTikTokUrl(site.href))
    return problem("social_profile");
  if (!sent.checkedOfficial) return problem("website_not_checked");
  return group("contact", { website: site.href });
}

function readPrice({ priceLevel, costPerPerson }: Part<"price">): Read {
  if (priceLevel !== null && ![1, 2, 3, 4].includes(priceLevel))
    return problem("invalid_price");
  if (costPerPerson !== null && !validDetail("costPerPerson", costPerPerson))
    return problem("invalid_cost");
  return group("price", { priceLevel, costPerPerson });
}

const readVisit = (visitMinutes: VenueFacts["visitMinutes"]): Read =>
  visitMinutes && !validDetail("visitMinutes", visitMinutes)
    ? problem("invalid_visit")
    : group("attributes", { visitMinutes: visitMinutes ?? null });

export async function readFacts(
  ctx: QueryCtx,
  facts: VenueFacts,
  known: Known,
): Promise<Read> {
  const point = facts.point ?? known.place ?? { lat: NaN, lng: NaN };
  const reads: Read[] = [];
  if (facts.identity) reads.push(readIdentity(facts.identity));
  if (facts.point) reads.push(readPoint(facts.point, known));
  if (facts.address)
    reads.push(await readAddress(ctx, facts.address, point, known));
  if (facts.type) reads.push(readType(facts.type, known));
  if (facts.operatingStatus !== undefined)
    reads.push(
      group("operatingStatus", { operatingStatus: facts.operatingStatus }),
    );
  if (facts.hours !== undefined)
    reads.push(
      facts.hours === null
        ? group("hours", { hours: null })
        : readWeek(facts.hours),
    );
  if (facts.website !== undefined) reads.push(readWebsite(facts.website));
  if (facts.price) reads.push(readPrice(facts.price));
  if (facts.visitMinutes !== undefined)
    reads.push(readVisit(facts.visitMinutes));
  if (reads.length === 0) return problem("nothing_to_save");
  return {
    groups: reads.flatMap(({ groups }) => groups),
    problems: [...new Set(reads.flatMap(({ problems }) => problems))],
  };
}
