import { v, type Infer } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import {
  CITY_CONFIRM_KM,
  isCountryCode,
  resolveCity,
} from "./model/cityResolution";
import { logEvent } from "./model/log";
import { placeKey } from "./model/plan";
import { distanceKm } from "./model/trip";

const MAX_NAME_LENGTH = 100;
const MAX_NAMES_PER_SEED = 20;
const MAX_NAMES_PER_CITY = 200;

const REGION_CODE = /^[A-Z]{2}-[A-Z0-9]{1,3}$/;
const TIMEZONE = /^(?:UTC|[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+)$/;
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
  wikidataId: v.optional(v.string()),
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
    isCountryCode(seed.countryCode),
    matches(REGION_CODE, seed.regionCode),
    !seed.regionCode || seed.regionCode.startsWith(`${seed.countryCode}-`),
    Number.isFinite(seed.lat) && Math.abs(seed.lat) <= 90,
    Number.isFinite(seed.lng) && Math.abs(seed.lng) <= 180,
    TIMEZONE.test(seed.timezone),
    matches(SLUG, seed.slug),
    matches(WIKIDATA_ID, seed.wikidataId),
    (seed.names?.length ?? 0) <= MAX_NAMES_PER_SEED,
  ];
  if (checks.includes(false)) throw new Error("Invalid city");
  seed.names?.forEach(validateName);
}

async function cityByKey(
  ctx: MutationCtx,
  { wikidataId, slug }: SeedCity,
): Promise<Doc<"cities"> | null> {
  const byWikidata = wikidataId
    ? await ctx.db
        .query("cities")
        .withIndex("by_wikidata_id", (q) => q.eq("wikidataId", wikidataId))
        .unique()
    : null;
  const bySlug = slug
    ? await ctx.db
        .query("cities")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique()
    : null;
  if (byWikidata && bySlug && byWikidata._id !== bySlug._id)
    throw new Error("City wikidataId and slug name different cities");
  return byWikidata ?? bySlug;
}

type Region = Pick<Doc<"cities">, "region" | "regionCode">;

function regionRelation(city: Region, seed: Region) {
  if (city.regionCode && seed.regionCode)
    return city.regionCode === seed.regionCode ? "same" : "different";
  if (city.region && seed.region)
    return placeKey(city.region) === placeKey(seed.region)
      ? "same"
      : "different";
  const cityHas = Boolean(city.region || city.regionCode);
  const seedHas = Boolean(seed.region || seed.regionCode);
  return cityHas && seedHas ? "unknown" : "same";
}

async function cityByName(ctx: MutationCtx, seed: SeedCity) {
  const found = await resolveCity(ctx, {
    name: seed.name,
    countryCode: seed.countryCode,
    point: { lat: seed.lat, lng: seed.lng },
  });
  if (found.cityId === null) {
    if (found.reason === "ambiguous" || found.reason === "too_many_names")
      throw new Error(
        "Too many cities share this name to rule out a duplicate; seed it by hand",
      );
    return null;
  }
  const city = await ctx.db.get(found.cityId);
  const relation = city ? regionRelation(city, seed) : "different";
  if (relation === "unknown")
    throw new Error(
      "Seed and nearby city give their regions in different forms; pass regionCode",
    );
  return relation === "same" ? city : null;
}

const disagree = (a: string | undefined, b: string | undefined) =>
  Boolean(a && b && a !== b);

async function sameCity(ctx: MutationCtx, seed: SeedCity) {
  const keyed = await cityByKey(ctx, seed);
  const city = keyed ?? (await cityByName(ctx, seed));
  if (!city) return null;
  const conflicts = [
    city.countryCode !== seed.countryCode,
    city.mergedInto !== undefined,
    distanceKm(city, seed) > CITY_CONFIRM_KM,
    !keyed && placeKey(city.name) !== placeKey(seed.name),
    regionRelation(city, seed) === "different",
    disagree(city.slug, seed.slug),
    disagree(city.wikidataId, seed.wikidataId),
  ];
  if (conflicts.includes(true))
    throw new Error("A different city already holds this identity");
  return city;
}

async function storeMissingKeys(
  ctx: MutationCtx,
  city: Doc<"cities">,
  { slug, wikidataId }: SeedCity,
) {
  const keys = {
    ...(slug && !city.slug ? { slug } : {}),
    ...(wikidataId && !city.wikidataId ? { wikidataId } : {}),
  };
  if (Object.keys(keys).length) await ctx.db.patch(city._id, keys);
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
    if (existing) await storeMissingKeys(ctx, existing, seed);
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
