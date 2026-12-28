import { type Infer, v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { env, type QueryCtx } from "../_generated/server";
import { sha256Hex } from "./captureTokens";
import { isPinterestHost, normalizeExternalUrl } from "./externalUrl";
import {
  decide,
  DETAIL_FIELD_KEYS,
  fieldsFor,
  type FieldGroup,
  type FieldValue,
  outcomeName,
  PLACE_FIELD_KEYS,
} from "./fieldProvenance";
import { openValueConflicts, provenanceRow } from "./fieldProvenanceWrite";
import { isValidTimezone } from "./notificationSchedule";
import type { KnownVenue } from "./officialVenue";
import { stableJson } from "./stableJson";
import { reviewCategory } from "./venueCategory";
import { normalizeVenueFacts } from "./venueFacts";

const MAX_PREVIEW_AGE_MS = 30 * 60 * 1000;
const CONFIRMATION = /^(\d{1,15})-[0-9a-f]{64}$/;
const DISPUTABLE = [
  "identity",
  "point",
  "address",
  "operatingStatus",
  "contact",
];

const SHARED_BRANDS =
  /(?:^|\.)(?:booking|facebook|google|instagram|linkedin|opentable|quandoo|resy|sevenrooms|thefork|tiktok|tripadvisor|twitter|yelp|youtube)(?:\.com?)?\.[a-z]{2,3}$/;
const SHARED_HOSTS = [
  "beacons.ai",
  "bio.link",
  "fb.com",
  "fb.me",
  "goo.gl",
  "instagr.am",
  "linkin.bio",
  "linktr.ee",
  "lnk.bio",
  "maps.apple.com",
  "threads.com",
  "threads.net",
  "wa.me",
  "whatsapp.com",
  "x.com",
  "youtu.be",
];

const venueTarget = v.object({
  url: v.string(),
  timezone: v.optional(v.string()),
  venue: v.object({
    name: v.string(),
    aliases: v.optional(v.array(v.string())),
    lat: v.number(),
    lng: v.number(),
    city: v.string(),
    address: v.optional(v.string()),
    postalCode: v.optional(v.string()),
    countryCode: v.optional(v.string()),
  }),
});

export const targetValidator = venueTarget.extend({
  approvalId: v.id("placeFieldSources"),
  approvedAt: v.number(),
});

export const problemValidator = v.object({
  problem: v.string(),
  retryAfterMs: v.optional(v.number()),
});

export const plannedGroupValidator = v.object({
  field: v.string(),
  outcome: v.string(),
  observedAt: v.union(v.number(), v.null()),
  current: v.record(v.string(), v.any()),
  proposed: v.record(v.string(), v.any()),
});

export const planValidator = v.object({
  groups: v.array(plannedGroupValidator),
  rejections: v.array(v.object({ field: v.string(), reason: v.string() })),
  confirmation: v.optional(v.string()),
  category: v.optional(
    v.object({
      stated: v.array(v.string()),
      current: v.optional(v.string()),
      suggested: v.optional(v.string()),
    }),
  ),
});

type Values = Record<string, FieldValue>;
type PlannedGroup = Omit<
  Infer<typeof plannedGroupValidator>,
  "field" | "current" | "proposed"
> & { field: FieldGroup; current: Values; proposed: Values };

export type Plan = Omit<Infer<typeof planValidator>, "groups"> & {
  groups: PlannedGroup[];
};

type Target = Infer<typeof venueTarget> & {
  place: Doc<"places">;
  details: Doc<"placeDetails">;
  approval: Doc<"placeFieldSources">;
};

const canWrite = () => env.PLACE_ENRICHMENT_MODE === "write";
export const canRead = () =>
  env.PLACE_ENRICHMENT_MODE === "preview" || canWrite();

export const isWritable = ({ outcome }: { outcome: string }) =>
  outcome === "change" || outcome === "confirm";

export function openPreview(
  confirmation: string,
  now: number,
): { previewedAt: number } | { problem: string } {
  if (!canWrite()) return { problem: "disabled" };
  const time = Number(CONFIRMATION.exec(confirmation)?.[1] ?? NaN);
  if (Number.isNaN(time)) return { problem: "invalid_confirmation" };
  return time > now || now - time > MAX_PREVIEW_AGE_MS
    ? { problem: "stale_preview" }
    : { previewedAt: time };
}

export function localDate(time: number, timezone: string | undefined): string {
  const zone =
    timezone !== undefined && isValidTimezone(timezone) ? timezone : "UTC";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(time);
  return ["year", "month", "day"]
    .map((type) => parts.find((part) => part.type === type)?.value)
    .join("-");
}

export async function readTarget(
  ctx: QueryCtx,
  placeId: Id<"places">,
): Promise<Target | { problem: string }> {
  const place = await ctx.db.get(placeId);
  if (place === null) return { problem: "not_found" };
  if (place.mergedInto !== undefined) return { problem: "merged" };
  if (place.status === "hidden" || place.hiddenBy !== undefined)
    return { problem: "hidden" };
  if ((place.operatingStatus ?? "open") !== "open")
    return { problem: "not_operating" };
  const details = await ctx.db
    .query("placeDetails")
    .withIndex("by_place", (q) => q.eq("placeId", placeId))
    .unique();
  if (details?.website === undefined) return { problem: "no_website" };
  const approval = await provenanceRow(ctx, placeId, "contact");
  if (approval === null || !approves(approval, details.website))
    return { problem: "website_not_approved" };
  if (!isOwnSite(details.website)) return { problem: "website_not_supported" };
  for (const field of DISPUTABLE)
    if ((await openValueConflicts(ctx, placeId, field)).length > 0)
      return { problem: "venue_in_dispute" };
  const timezone = await timezoneOf(ctx, place);
  return {
    place,
    details,
    approval,
    url: details.website,
    ...(timezone === undefined ? {} : { timezone }),
    venue: venueOf(place),
  };
}

export function targetOf({
  url,
  venue,
  timezone,
  approval,
}: Target): Infer<typeof targetValidator> {
  return {
    url,
    venue,
    ...(timezone === undefined ? {} : { timezone }),
    approvalId: approval._id,
    approvedAt: approval.observedAt,
  };
}

function approves(row: Doc<"placeFieldSources">, website: string): boolean {
  return (
    row.source === "editor" &&
    row.locked === true &&
    row.sourceUrl === website &&
    row.expiresAt === undefined
  );
}

function isOwnSite(website: string): boolean {
  try {
    const url = new URL(normalizeExternalUrl(website));
    const hostname = url.hostname.replace(/\.+$/, "");
    return (
      url.protocol === "https:" &&
      !isPinterestHost(hostname) &&
      !SHARED_BRANDS.test(hostname) &&
      !SHARED_HOSTS.some(
        (shared) => hostname === shared || hostname.endsWith(`.${shared}`),
      )
    );
  } catch {
    return false;
  }
}

export const siteKey = (url: string) =>
  new URL(url).hostname.replace(/\.+$/, "").replace(/^www\./, "");

async function timezoneOf(
  ctx: QueryCtx,
  place: Doc<"places">,
): Promise<string | undefined> {
  if (place.timezone !== undefined) return place.timezone;
  const city = place.cityId ? await ctx.db.get(place.cityId) : null;
  if (!city?.mergedInto) return city?.timezone;
  const target = await ctx.db.get(city.mergedInto);
  return target?.mergedInto === undefined ? target?.timezone : undefined;
}

function venueOf(place: Doc<"places">): KnownVenue {
  const { name, aliases, lat, lng, city } = place;
  const { address, postalCode, countryCode } = place;
  return {
    name,
    lat,
    lng,
    city,
    ...(aliases === undefined ? {} : { aliases }),
    ...(address === undefined ? {} : { address }),
    ...(postalCode === undefined ? {} : { postalCode }),
    ...(countryCode === undefined ? {} : { countryCode }),
  };
}

export async function planWrite(
  ctx: QueryCtx,
  target: Target,
  request: { observedAt: number; facts: unknown; previewedAt: number },
): Promise<Plan> {
  const { place, approval, url, timezone, venue } = target;
  const { observedAt, facts } = request;
  const { proposal, rejections } = normalizeVenueFacts(
    { source: "official", sourceUrl: url, observedAt, facts },
    timezone === undefined ? {} : { timezone },
  );
  const planned = [];
  for (const group of proposal?.groups ?? [])
    planned.push(await planGroup(ctx, target, observedAt, group));
  const groups = planned.map(({ group }) => group);
  const digest = await sha256Hex(
    stableJson({
      placeId: place._id,
      previewedAt: request.previewedAt,
      url,
      timezone,
      venue,
      approval: [approval._id, approval.observedAt],
      planned,
    }),
  );
  return {
    groups,
    rejections,
    ...(groups.some(isWritable)
      ? { confirmation: `${request.previewedAt}-${digest}` }
      : {}),
  };
}

async function planGroup(
  ctx: QueryCtx,
  { place, details, url, timezone }: Target,
  observedAt: number,
  { field, values }: { field: FieldGroup; values: Values },
) {
  const row = await provenanceRow(ctx, place._id, field);
  const conflicts = await openValueConflicts(ctx, place._id, field);
  const expired = await ctx.db
    .query("placeFieldExpirations")
    .withIndex("by_place_and_field_and_source", (q) =>
      q.eq("placeId", place._id).eq("field", field).eq("source", "official"),
    )
    .unique();
  const stored = storedValues(place, details);
  const current = known(stored, fieldsFor(field) ?? []);
  const decided = decide(
    { source: "official", field, values, observedAt, sourceUrl: url },
    row,
    stored,
    conflicts.length > 0,
    expired?.observedAt,
  );
  const outcome = (): string => {
    if (row?.locked) return "refuse_locked";
    if (conflicts.length > 0) return "refuse_open_conflict";
    if (row?.source === "official" && row.observedAt >= observedAt)
      return "refuse_stale_observation";
    if (decided.kind !== "apply") return outcomeName(decided);
    if (!keepsKnown(current, values, localDate(observedAt, timezone)))
      return "refuse_partial_group";
    return Object.keys(decided.patch).length > 0 ? "change" : "confirm";
  };
  return {
    group: {
      field,
      outcome: outcome(),
      observedAt: row?.observedAt ?? null,
      current,
      proposed: values,
    },
    source: row && [row._id, row.source, row.observedAt],
  };
}

export const storedValues = (
  place: Doc<"places">,
  details: Doc<"placeDetails"> | null,
): Values => ({
  ...known(place, PLACE_FIELD_KEYS),
  ...known(details ?? {}, DETAIL_FIELD_KEYS),
});

export async function planCategory(
  ctx: QueryCtx,
  { place }: Target,
  types: readonly string[],
): Promise<Pick<Plan, "category">> {
  const category = reviewCategory(types, place.kind);
  if (category === undefined) return {};
  const row = await provenanceRow(ctx, place._id, "type");
  return row?.locked ? {} : { category };
}

export function known(
  row: Record<string, unknown>,
  keys: readonly string[],
): Values {
  return Object.fromEntries(
    keys.flatMap((key) =>
      row[key] === undefined ? [] : [[key, row[key] as FieldValue]],
    ),
  );
}

export function keepsKnown(
  current: Values,
  proposed: Values,
  today: string,
): boolean {
  return Object.entries(current).every(([key, value]) => {
    const next = proposed[key];
    if (next === undefined) return false;
    if (Array.isArray(value))
      return Array.isArray(next) && value.every((word) => next.includes(word));
    if (typeof value !== "object") return true;
    if (typeof next !== "object" || Array.isArray(next)) return false;
    if (key === "hours") return keepsExceptions(value, next, today);
    return Object.keys(value).every(
      (part) => value[part] === undefined || next[part] !== undefined,
    );
  });
}

type Exceptions = NonNullable<Doc<"placeDetails">["hours"]>["exceptions"];

function keepsExceptions(
  current: Record<string, unknown>,
  proposed: Record<string, unknown>,
  today: string,
): boolean {
  const next = (proposed.exceptions ?? []) as NonNullable<Exceptions>;
  return ((current.exceptions ?? []) as NonNullable<Exceptions>).every(
    ({ date, note }) =>
      date < today ||
      next.some(
        (exception) =>
          exception.date === date &&
          (note === undefined || exception.note !== undefined),
      ),
  );
}
