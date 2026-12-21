import { v, type Infer } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import { CITY_CONFIRM_KM, resolveCity } from "./model/cityResolution";
import { logEvent } from "./model/log";
import { isValidTimezone } from "./model/notificationSchedule";
import { placeKey } from "./model/plan";
import { distanceKm } from "./model/trip";

const MAX_NAME_LENGTH = 100;
const MAX_NAMES_PER_SEED = 20;
const MAX_NAMES_PER_CITY = 200;

const REGION_CODE = /^[A-Z]{2}-[A-Z0-9]{1,3}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const WIKIDATA_ID = /^Q[1-9][0-9]*$/;
const LOCALE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

const cityNameValidator = v.object({
  name: v.string(),
  locale: v.optional(v.string()),
});

const seedCityFields = {
  name: v.string(),
  region: v.optional(v.string()),
  regionCode: v.optional(v.string()),
  countryCode: v.string(),
  lat: v.number(),
  lng: v.number(),
  timezone: v.string(),
  slug: v.optional(v.string()),
  wikidataId: v.string(),
  names: v.optional(v.array(cityNameValidator)),
};

const seedCityValidator = v.object(seedCityFields);

type SeedCity = Infer<typeof seedCityValidator>;
type CityName = Infer<typeof cityNameValidator>;

const unresolvedReasonValidator = v.union(
  v.literal("no_name"),
  v.literal("invalid_country"),
  v.literal("too_many_names"),
  v.literal("no_candidates"),
  v.literal("unconfirmed"),
  v.literal("ambiguous"),
);

const COUNTRY_CODES = new Set(
  `
  AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ
  BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR
  CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
  GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU
  ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ
  LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ
  MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF
  PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI
  SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR
  TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW XK
`
    .trim()
    .split(/\s+/),
);

const isText = (text: string | undefined) =>
  text === undefined ||
  (text.length > 0 && text.length <= MAX_NAME_LENGTH && text === text.trim());

const matches = (pattern: RegExp, text: string | undefined) =>
  text === undefined || pattern.test(text);

function validateName({ name, locale }: CityName) {
  if (!isText(name) || !placeKey(name) || !matches(LOCALE, locale))
    throw new Error("Invalid city name");
}

function validateSeed(seed: SeedCity) {
  const checks = [
    isText(seed.name) && placeKey(seed.name) !== "",
    isText(seed.region),
    COUNTRY_CODES.has(seed.countryCode),
    matches(REGION_CODE, seed.regionCode),
    Boolean(seed.region) === Boolean(seed.regionCode),
    !seed.regionCode || seed.regionCode.startsWith(`${seed.countryCode}-`),
    Number.isFinite(seed.lat) && Math.abs(seed.lat) <= 90,
    Number.isFinite(seed.lng) && Math.abs(seed.lng) <= 180,
    isValidTimezone(seed.timezone),
    matches(SLUG, seed.slug),
    WIKIDATA_ID.test(seed.wikidataId),
    (seed.names?.length ?? 0) <= MAX_NAMES_PER_SEED,
  ];
  if (checks.includes(false)) throw new Error("Invalid city");
  seed.names?.forEach(validateName);
}

async function cityByKey(
  ctx: MutationCtx,
  { wikidataId, slug }: SeedCity,
): Promise<Doc<"cities"> | null> {
  const byWikidata = await ctx.db
    .query("cities")
    .withIndex("by_wikidata_id", (q) => q.eq("wikidataId", wikidataId))
    .unique();
  const bySlug = slug
    ? await ctx.db
        .query("cities")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique()
    : null;
  if (bySlug && bySlug._id !== byWikidata?._id)
    throw new Error("City slug belongs to a different city");
  return byWikidata;
}

const disagree = (a: string | undefined, b: string | undefined) =>
  Boolean(a && b && a !== b);

async function refuseUnkeyedTwin(ctx: MutationCtx, seed: SeedCity) {
  for (const { name } of [seed, ...(seed.names ?? [])]) {
    const found = await resolveCity(ctx, {
      name,
      countryCode: seed.countryCode,
      region: seed.regionCode,
      point: { lat: seed.lat, lng: seed.lng },
    });
    if (found.cityId !== null)
      throw new Error(
        "Another city with this name and place is stored under another key",
      );
    if (found.reason === "ambiguous" || found.reason === "too_many_names")
      throw new Error("Cannot rule out a stored copy of this city");
  }
}

async function holdsName(ctx: MutationCtx, city: Doc<"cities">, name: string) {
  const names = await ctx.db
    .query("cityNames")
    .withIndex("by_city_id", (q) => q.eq("cityId", city._id))
    .take(MAX_NAMES_PER_CITY);
  return names.some((row) => row.folded === placeKey(name));
}

async function sameCity(ctx: MutationCtx, seed: SeedCity) {
  const city = await cityByKey(ctx, seed);
  if (!city) {
    await refuseUnkeyedTwin(ctx, seed);
    return null;
  }
  const conflicts = [
    city.countryCode !== seed.countryCode,
    city.mergedInto !== undefined,
    distanceKm(city, seed) > CITY_CONFIRM_KM,
    city.regionCode !== seed.regionCode,
    placeKey(city.region ?? "") !== placeKey(seed.region ?? ""),
    disagree(city.slug, seed.slug),
  ];
  if (conflicts.includes(true) || !(await holdsName(ctx, city, seed.name)))
    throw new Error("A different city already holds this identity");
  return city;
}

async function storeMissingSlug(
  ctx: MutationCtx,
  city: Doc<"cities">,
  { slug }: SeedCity,
) {
  if (slug && !city.slug) await ctx.db.patch(city._id, { slug });
}

async function addNames(
  ctx: MutationCtx,
  city: Doc<"cities">,
  names: CityName[],
) {
  const stored = await ctx.db
    .query("cityNames")
    .withIndex("by_city_id", (q) => q.eq("cityId", city._id))
    .take(MAX_NAMES_PER_CITY + 1);
  const seen = new Set(stored.map((row) => row.folded));
  let added = 0;
  for (const { name, locale } of names) {
    const key = placeKey(name);
    if (seen.has(key)) continue;
    if (seen.size >= MAX_NAMES_PER_CITY)
      throw new Error("City has too many names");
    seen.add(key);
    await ctx.db.insert("cityNames", {
      cityId: city._id,
      name,
      folded: placeKey(name),
      countryCode: city.countryCode,
      ...(locale ? { locale } : {}),
    });
    added++;
  }
  return added;
}

export const seedCity = internalMutation({
  args: seedCityValidator,
  returns: v.object({
    cityId: v.id("cities"),
    created: v.boolean(),
    namesAdded: v.number(),
  }),
  handler: async (ctx, seed) => {
    validateSeed(seed);
    const existing = await sameCity(ctx, seed);
    const { names = [], ...fields } = seed;
    const city =
      existing ??
      (await ctx.db.get(
        await ctx.db.insert("cities", { ...fields, addedAt: Date.now() }),
      ));
    if (!city) throw new Error("City was not stored");
    if (existing) await storeMissingSlug(ctx, existing, seed);
    const namesAdded = await addNames(ctx, city, [
      { name: city.name },
      { name: seed.name },
      ...names,
    ]);
    logEvent("info", "city_seeded", { created: !existing, namesAdded });
    return { cityId: city._id, created: !existing, namesAdded };
  },
});

export const addCityName = internalMutation({
  args: {
    cityId: v.id("cities"),
    name: v.string(),
    locale: v.optional(v.string()),
  },
  returns: v.object({ added: v.boolean() }),
  handler: async (ctx, { cityId, ...name }) => {
    validateName(name);
    const city = await ctx.db.get(cityId);
    if (!city || city.mergedInto) throw new Error("City not found");
    const added = await addNames(ctx, city, [name]);
    return { added: added > 0 };
  },
});

export const resolve = internalQuery({
  args: {
    name: v.string(),
    countryCode: v.optional(v.string()),
    region: v.optional(v.string()),
    point: v.optional(v.object({ lat: v.number(), lng: v.number() })),
  },
  returns: v.union(
    v.object({ cityId: v.id("cities") }),
    v.object({ cityId: v.null(), reason: unresolvedReasonValidator }),
  ),
  handler: async (ctx, evidence) => await resolveCity(ctx, evidence),
});
