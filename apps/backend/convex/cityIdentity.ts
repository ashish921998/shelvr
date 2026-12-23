import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import { cityResolutionValidator, resolveCity } from "./model/cityResolution";
import {
  MAX_NAMES_PER_CITY,
  regionName,
  sameFacts,
  seedCityValidator,
  validateName,
  validateSeed,
  type CityName,
  type SeedCity,
} from "./model/citySeed";
import { logEvent } from "./model/log";
import { placeKey } from "./model/plan";

type StoredName = Doc<"cityNames">;

async function cityByWikidataId(ctx: MutationCtx, wikidataId: string) {
  return await ctx.db
    .query("cities")
    .withIndex("by_wikidata_id", (q) => q.eq("wikidataId", wikidataId))
    .unique();
}

async function refuseSlugOfAnotherCity(
  ctx: MutationCtx,
  slug: string | undefined,
  cityId: Id<"cities"> | undefined,
) {
  if (!slug) return;
  const holder = await ctx.db
    .query("cities")
    .withIndex("by_slug", (q) => q.eq("slug", slug))
    .unique();
  if (holder && holder._id !== cityId)
    throw new Error("City slug belongs to a different city");
}

async function refuseStoredTwin(ctx: MutationCtx, seed: SeedCity) {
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

async function storedNames(ctx: MutationCtx, cityId: Id<"cities">) {
  return await ctx.db
    .query("cityNames")
    .withIndex("by_city_id", (q) => q.eq("cityId", cityId))
    .take(MAX_NAMES_PER_CITY + 1);
}

const holdsName = (stored: StoredName[], name: string) =>
  stored
    .slice(0, MAX_NAMES_PER_CITY)
    .some((row) => row.folded === placeKey(name));

function refuseOtherCity(
  city: Doc<"cities">,
  stored: StoredName[],
  seed: SeedCity,
) {
  if (!sameFacts(city, seed) || !holdsName(stored, seed.name))
    throw new Error("A different city already holds this identity");
}

async function addNames(
  ctx: MutationCtx,
  city: Pick<Doc<"cities">, "_id" | "countryCode">,
  stored: StoredName[],
  names: CityName[],
) {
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
      folded: key,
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
    const existing = await cityByWikidataId(ctx, seed.wikidataId);
    await refuseSlugOfAnotherCity(ctx, seed.slug, existing?._id);
    const stored = existing ? await storedNames(ctx, existing._id) : [];
    if (existing) refuseOtherCity(existing, stored, seed);
    else await refuseStoredTwin(ctx, seed);
    const { names = [], ...fields } = seed;
    const cityId =
      existing?._id ??
      (await ctx.db.insert("cities", {
        ...fields,
        ...(seed.regionCode && { region: regionName(seed.regionCode) }),
        addedAt: Date.now(),
      }));
    if (seed.slug && existing && !existing.slug)
      await ctx.db.patch(cityId, { slug: seed.slug });
    const namesAdded = await addNames(
      ctx,
      { _id: cityId, countryCode: seed.countryCode },
      stored,
      [{ name: existing?.name ?? seed.name }, { name: seed.name }, ...names],
    );
    logEvent("info", "city_seeded", { created: !existing, namesAdded });
    return { cityId, created: !existing, namesAdded };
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
    const stored = await storedNames(ctx, cityId);
    const added = await addNames(ctx, city, stored, [name]);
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
  returns: cityResolutionValidator,
  handler: async (ctx, evidence) => await resolveCity(ctx, evidence),
});
