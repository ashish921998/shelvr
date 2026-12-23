// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";

import type { FunctionArgs } from "convex/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MAX_CITY_NAME_ROWS } from "./model/cityResolution";
import { newConvexTest } from "./test.setup";

type Backend = ReturnType<typeof newConvexTest>;

const OREGON = {
  name: "Portland",
  regionCode: "US-OR",
  countryCode: "US",
  lat: 45.5152,
  lng: -122.6784,
  timezone: "America/Los_Angeles",
  slug: "portland-oregon",
  wikidataId: "Q900010",
};
const MAINE = {
  name: "Portland",
  regionCode: "US-ME",
  countryCode: "US",
  lat: 43.6591,
  lng: -70.2568,
  timezone: "America/New_York",
  slug: "portland-maine",
  wikidataId: "Q900011",
};
const LISBON = {
  name: "Lisbon",
  countryCode: "PT",
  lat: 38.7223,
  lng: -9.1393,
  timezone: "Europe/Lisbon",
  wikidataId: "Q900001",
  names: [
    { name: "Lisboa", locale: "pt" },
    { name: "Lissabon", locale: "de" },
  ],
};
const SAO_PAULO = {
  name: "São Paulo",
  regionCode: "BR-SP",
  countryCode: "BR",
  lat: -23.5505,
  lng: -46.6333,
  timezone: "America/Sao_Paulo",
  slug: "sao-paulo",
  wikidataId: "Q900012",
  names: [{ name: "Sao Paulo" }],
};
const TOKYO = {
  name: "Tokyo",
  countryCode: "JP",
  lat: 35.6762,
  lng: 139.6503,
  timezone: "Asia/Tokyo",
  slug: "tokyo",
  wikidataId: "Q900013",
  names: [{ name: "東京", locale: "ja" }],
};
const PARIS_FR = {
  name: "Paris",
  regionCode: "FR-IDF",
  countryCode: "FR",
  lat: 48.8566,
  lng: 2.3522,
  timezone: "Europe/Paris",
  slug: "paris-france",
  wikidataId: "Q900014",
};
const PARIS_TX = {
  name: "Paris",
  regionCode: "US-TX",
  countryCode: "US",
  lat: 33.6609,
  lng: -95.5555,
  timezone: "America/Chicago",
  slug: "paris-texas",
  wikidataId: "Q900015",
};
const KANSAS_CITY_MO = {
  name: "Kansas City",
  regionCode: "US-MO",
  countryCode: "US",
  lat: 39.0997,
  lng: -94.5786,
  timezone: "America/Chicago",
  wikidataId: "Q41819",
};
const KANSAS_CITY_KS = {
  ...KANSAS_CITY_MO,
  regionCode: "US-KS",
  lat: 39.1141,
  lng: -94.6275,
  wikidataId: "Q852654",
};

type Seed = FunctionArgs<typeof internal.cityIdentity.seedCity>;

const seed = (t: Backend, city: Seed) =>
  t.mutation(internal.cityIdentity.seedCity, city);

const resolve = (
  t: Backend,
  args: {
    name: string;
    countryCode?: string;
    region?: string;
    point?: { lat: number; lng: number };
  },
) => t.query(internal.cityIdentity.resolve, args);

async function counts(t: Backend) {
  return await t.run(async (ctx) => ({
    cities: (await ctx.db.query("cities").collect()).length,
    names: (await ctx.db.query("cityNames").collect()).length,
  }));
}

describe("cityIdentity:resolve", () => {
  it("keeps Portland, Oregon and Portland, Maine apart", async () => {
    const t = newConvexTest();
    const oregon = (await seed(t, OREGON)).cityId;
    const maine = (await seed(t, MAINE)).cityId;
    expect(oregon).not.toEqual(maine);
    const ask = { name: "Portland", countryCode: "us" };
    expect(await resolve(t, { ...ask, region: "OR" })).toEqual({
      cityId: oregon,
    });
    expect(await resolve(t, { ...ask, region: "Maine" })).toEqual({
      cityId: maine,
    });
    expect(
      await resolve(t, { ...ask, point: { lat: 43.66, lng: -70.25 } }),
    ).toEqual({ cityId: maine });
    expect(await resolve(t, ask)).toEqual({
      cityId: null,
      reason: "unconfirmed",
    });
    expect(
      await resolve(t, {
        ...ask,
        region: "Oregon",
        point: { lat: 43.66, lng: -70.25 },
      }),
    ).toEqual({ cityId: null, reason: "unconfirmed" });
  });

  it("does not put a Maine record on Portland, Oregon when only Oregon is seeded", async () => {
    const t = newConvexTest();
    await seed(t, OREGON);
    for (const evidence of [
      { region: "Maine" },
      { point: { lat: 43.66, lng: -70.25 } },
      {},
    ])
      expect(
        (await resolve(t, { name: "Portland", countryCode: "US", ...evidence }))
          .cityId,
      ).toBeNull();
  });

  it("tells same-named cities in different countries apart", async () => {
    const t = newConvexTest();
    const fr = (await seed(t, PARIS_FR)).cityId;
    const tx = (await seed(t, PARIS_TX)).cityId;
    expect(
      await resolve(t, {
        name: "Paris",
        countryCode: "FR",
        point: { lat: 48.86, lng: 2.35 },
      }),
    ).toEqual({ cityId: fr });
    expect(
      await resolve(t, { name: "Paris", countryCode: "US", region: "TX" }),
    ).toEqual({ cityId: tx });
    expect(
      await resolve(t, {
        name: "Paris",
        countryCode: "FR",
        point: { lat: 33.66, lng: -95.55 },
      }),
    ).toEqual({ cityId: null, reason: "unconfirmed" });
  });

  it("finds one city by any of its spellings", async () => {
    const t = newConvexTest();
    const lisbon = (await seed(t, LISBON)).cityId;
    for (const name of ["Lisbon", "Lisboa", "LISSABON", " lisboa "])
      expect(
        await resolve(t, {
          name,
          countryCode: "PT",
          point: { lat: 38.71, lng: -9.14 },
        }),
      ).toEqual({ cityId: lisbon });
  });

  it("groups accent spellings of one city into one candidate", async () => {
    const t = newConvexTest();
    const saoPaulo = (await seed(t, SAO_PAULO)).cityId;
    const folded = await t.run(async (ctx) =>
      (
        await ctx.db
          .query("cityNames")
          .withIndex("by_city_id", (q) => q.eq("cityId", saoPaulo))
          .collect()
      ).map((row) => row.folded),
    );
    expect(folded).toEqual(["saopaulo"]);
    for (const name of ["São Paulo", "Sao Paulo"])
      expect(
        await resolve(t, { name, countryCode: "BR", region: "SP" }),
      ).toEqual({ cityId: saoPaulo });
  });

  it("resolves a city written in a non-Latin script", async () => {
    const t = newConvexTest();
    const tokyo = (await seed(t, TOKYO)).cityId;
    expect(
      await resolve(t, {
        name: "東京",
        countryCode: "JP",
        point: { lat: 35.68, lng: 139.76 },
      }),
    ).toEqual({ cityId: tokyo });
  });

  it("uses only a point when the country is missing", async () => {
    const t = newConvexTest();
    const fr = (await seed(t, PARIS_FR)).cityId;
    await seed(t, PARIS_TX);
    expect(
      await resolve(t, { name: "Paris", point: { lat: 48.86, lng: 2.35 } }),
    ).toEqual({ cityId: fr });
    expect(
      await resolve(t, { name: "Paris", region: "Île-de-France" }),
    ).toEqual({ cityId: null, reason: "unconfirmed" });
  });

  it.each([
    [{ name: "", countryCode: "US" }, "no_name"],
    [{ name: "—", countryCode: "US" }, "no_name"],
    [{ name: "Portland", countryCode: "USA" }, "invalid_country"],
    [{ name: "Nowhere", countryCode: "US", region: "OR" }, "no_candidates"],
  ])("leaves %o unresolved as %s", async (args, reason) => {
    const t = newConvexTest();
    await seed(t, OREGON);
    expect(await resolve(t, args)).toEqual({ cityId: null, reason });
  });

  it("refuses a point off the globe instead of wrapping it", async () => {
    const t = newConvexTest();
    await seed(t, OREGON);
    expect(
      await resolve(t, {
        name: "Portland",
        countryCode: "US",
        point: { lat: 45.52, lng: 237.33 },
      }),
    ).toEqual({ cityId: null, reason: "invalid_point" });
  });

  it("follows a merged city to the city it was merged into", async () => {
    const t = newConvexTest();
    const lisbon = (await seed(t, LISBON)).cityId;
    await t.run(async (ctx) => {
      const loser = await ctx.db.insert("cities", {
        name: "Lisboa",
        countryCode: "PT",
        lat: 38.72,
        lng: -9.14,
        timezone: "Europe/Lisbon",
        mergedInto: lisbon,
        addedAt: 1,
      });
      await ctx.db.insert("cityNames", {
        cityId: loser,
        name: "Lisbonne",
        folded: "lisbonne",
        countryCode: "PT",
      });
    });
    expect(
      await resolve(t, {
        name: "Lisbonne",
        countryCode: "PT",
        point: { lat: 38.71, lng: -9.14 },
      }),
    ).toEqual({ cityId: lisbon });
  });

  it("drops a name whose city is missing or merged into a merged city", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      const base = {
        countryCode: "PT",
        lat: 38.72,
        lng: -9.14,
        timezone: "Europe/Lisbon",
        addedAt: 1,
      };
      const target = await ctx.db.insert("cities", { ...base, name: "A" });
      const middle = await ctx.db.insert("cities", {
        ...base,
        name: "B",
        mergedInto: target,
      });
      const loser = await ctx.db.insert("cities", {
        ...base,
        name: "C",
        mergedInto: middle,
      });
      await ctx.db.patch(target, { mergedInto: loser });
      await ctx.db.insert("cityNames", {
        cityId: loser,
        name: "Ring",
        folded: "ring",
        countryCode: "PT",
      });
      const gone = await ctx.db.insert("cities", { ...base, name: "Gone" });
      await ctx.db.insert("cityNames", {
        cityId: gone,
        name: "Gone",
        folded: "gone",
        countryCode: "PT",
      });
      await ctx.db.delete(gone);
    });
    for (const name of ["Ring", "Gone"])
      expect(
        await resolve(t, {
          name,
          countryCode: "PT",
          point: { lat: 38.72, lng: -9.14 },
        }),
      ).toEqual({ cityId: null, reason: "no_candidates" });
  });

  it("refuses to decide from a partial list of spellings", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      for (let i = 0; i <= MAX_CITY_NAME_ROWS; i++) {
        const cityId = await ctx.db.insert("cities", {
          name: "Springfield",
          countryCode: "US",
          lat: i,
          lng: i,
          timezone: "America/Chicago",
          addedAt: 1,
        });
        await ctx.db.insert("cityNames", {
          cityId,
          name: "Springfield",
          folded: "springfield",
          countryCode: "US",
        });
      }
    });
    expect(
      await resolve(t, {
        name: "Springfield",
        countryCode: "US",
        point: { lat: 0, lng: 0 },
      }),
    ).toEqual({ cityId: null, reason: "too_many_names" });
  });
});

describe("cityIdentity:seedCity", () => {
  it("stores the city, its own name and its aliases", async () => {
    const t = newConvexTest();
    const result = await seed(t, LISBON);
    expect(result).toMatchObject({ created: true, namesAdded: 3 });
    const names = await t.run((ctx) =>
      ctx.db
        .query("cityNames")
        .withIndex("by_city_id", (q) => q.eq("cityId", result.cityId))
        .collect(),
    );
    expect(
      names.map(({ name, folded, countryCode, locale }) => ({
        name,
        folded,
        countryCode,
        locale,
      })),
    ).toEqual([
      {
        name: "Lisbon",
        folded: "lisbon",
        countryCode: "PT",
        locale: undefined,
      },
      { name: "Lisboa", folded: "lisboa", countryCode: "PT", locale: "pt" },
      { name: "Lissabon", folded: "lissabon", countryCode: "PT", locale: "de" },
    ]);
  });

  it.each([
    ["with a wikidata id", LISBON],
    ["with a slug as well", OREGON],
  ])("adds nothing when run again %s", async (_, city) => {
    const t = newConvexTest();
    const first = await seed(t, city);
    const before = await counts(t);
    const again = await seed(t, city);
    expect(again).toEqual({
      cityId: first.cityId,
      created: false,
      namesAdded: 0,
    });
    expect(await counts(t)).toEqual(before);
  });

  it("refuses a seed without a wikidata id", async () => {
    const t = newConvexTest();
    const { wikidataId: _w, ...unkeyed } = OREGON;
    await expect(seed(t, unkeyed as Seed)).rejects.toThrow(/wikidataId/);
    expect(await counts(t)).toEqual({ cities: 0, names: 0 });
  });

  it("adds new spellings to a city it already holds", async () => {
    const t = newConvexTest();
    const first = await seed(t, LISBON);
    const again = await seed(t, {
      ...LISBON,
      names: [...LISBON.names, { name: "Lisbonne", locale: "fr" }],
    });
    expect(again).toEqual({
      cityId: first.cityId,
      created: false,
      namesAdded: 1,
    });
  });

  it("finds the same city when a rerun moves the point a few km", async () => {
    const t = newConvexTest();
    const mo = await seed(t, KANSAS_CITY_MO);
    await seed(t, KANSAS_CITY_KS);
    const again = await seed(t, {
      ...KANSAS_CITY_MO,
      lat: 39.11,
      lng: -94.615,
    });
    expect(again).toMatchObject({ cityId: mo.cityId, created: false });
    expect((await counts(t)).cities).toBe(2);
  });

  it.each([
    ["US-OR", OREGON, "Oregon"],
    ["PT-11", { ...LISBON, regionCode: "PT-11" }, "Lisboa"],
    ["FR-IDF", PARIS_FR, "Île-de-France"],
  ])(
    "stores the ISO 3166-2 name of %s as the region",
    async (_, city, name) => {
      const t = newConvexTest();
      const { cityId } = await seed(t, city);
      expect(await t.run((ctx) => ctx.db.get(cityId))).toMatchObject({
        region: name,
      });
    },
  );

  it("refuses a region code below the first level", async () => {
    const t = newConvexTest();
    await expect(
      seed(t, { ...PARIS_FR, regionCode: "FR-75C" }),
    ).rejects.toThrow(/Invalid city/);
    expect(await counts(t)).toEqual({ cities: 0, names: 0 });
  });

  it("refuses a region name typed beside its code", async () => {
    const t = newConvexTest();
    await expect(
      seed(t, { ...OREGON, region: "Oregon", regionCode: "US-ME" } as Seed),
    ).rejects.toThrow(/region/);
    expect(await counts(t)).toEqual({ cities: 0, names: 0 });
  });

  it.each([
    ["drops the region", { regionCode: undefined }],
    ["names another region", { regionCode: "US-KS" }],
  ])("refuses a keyed rerun that %s", async (_, change) => {
    const t = newConvexTest();
    await seed(t, KANSAS_CITY_MO);
    await expect(seed(t, { ...KANSAS_CITY_MO, ...change })).rejects.toThrow(
      /different city/,
    );
    expect((await counts(t)).cities).toBe(1);
  });

  it("refuses a stored id given with a name the city does not hold", async () => {
    const t = newConvexTest();
    const { slug: _s, ...oregon } = OREGON;
    const { cityId } = await seed(t, oregon);
    await expect(
      seed(t, { ...oregon, name: "Beaverton", slug: "beaverton" }),
    ).rejects.toThrow(/different city/);
    expect(await t.run((ctx) => ctx.db.get(cityId))).not.toHaveProperty("slug");
    expect(await counts(t)).toEqual({ cities: 1, names: 1 });
  });

  it("refuses a neighbour that reuses a stored city's slug", async () => {
    const t = newConvexTest();
    const { cityId } = await seed(t, {
      ...KANSAS_CITY_MO,
      slug: "kansas-city",
    });
    await expect(
      seed(t, { ...KANSAS_CITY_KS, slug: "kansas-city" }),
    ).rejects.toThrow(/slug belongs to a different city/);
    expect(await t.run((ctx) => ctx.db.get(cityId))).toMatchObject({
      wikidataId: KANSAS_CITY_MO.wikidataId,
    });
    expect((await counts(t)).cities).toBe(1);
  });

  it("refuses a new key when any spelling it brings names a stored city", async () => {
    const t = newConvexTest();
    const { names: _n, ...lisbon } = LISBON;
    await seed(t, lisbon);
    await expect(
      seed(t, {
        ...lisbon,
        name: "Lisboa",
        wikidataId: "Q900020",
        names: [{ name: "Lisbon" }],
      }),
    ).rejects.toThrow(/stored under another key/);
    expect((await counts(t)).cities).toBe(1);
  });

  it("seeds Kansas City, Kansas beside Kansas City, Missouri", async () => {
    const t = newConvexTest();
    const mo = await seed(t, KANSAS_CITY_MO);
    const ks = await seed(t, KANSAS_CITY_KS);
    expect(ks.created).toBe(true);
    expect(ks.cityId).not.toEqual(mo.cityId);
    expect(
      await resolve(t, {
        name: "Kansas City",
        countryCode: "US",
        region: "KS",
      }),
    ).toEqual({ cityId: ks.cityId });
  });

  it("refuses a new key for a city already stored under another", async () => {
    const t = newConvexTest();
    await seed(t, KANSAS_CITY_MO);
    for (const change of [{}, { regionCode: undefined }])
      await expect(
        seed(t, { ...KANSAS_CITY_MO, wikidataId: "Q900021", ...change }),
      ).rejects.toThrow(/stored under another key/);
    expect((await counts(t)).cities).toBe(1);
  });

  it("refuses a new key it cannot check against every same-named city", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      for (let i = 0; i <= MAX_CITY_NAME_ROWS; i++) {
        const cityId = await ctx.db.insert("cities", {
          name: "Springfield",
          countryCode: "US",
          lat: 39.8,
          lng: -89.6,
          timezone: "America/Chicago",
          addedAt: 1,
        });
        await ctx.db.insert("cityNames", {
          cityId,
          name: "Springfield",
          folded: "springfield",
          countryCode: "US",
        });
      }
    });
    await expect(
      seed(t, {
        name: "Springfield",
        countryCode: "US",
        lat: 39.8,
        lng: -89.6,
        timezone: "America/Chicago",
        wikidataId: "Q28515",
      }),
    ).rejects.toThrow(/Cannot rule out/);
  });

  it("stores a slug a rerun brings, and refuses another", async () => {
    const t = newConvexTest();
    const { slug, ...unslugged } = MAINE;
    const { cityId } = await seed(t, unslugged);
    expect(await seed(t, MAINE)).toMatchObject({ cityId, created: false });
    expect(await t.run((ctx) => ctx.db.get(cityId))).toMatchObject({ slug });
    await expect(seed(t, { ...MAINE, slug: "portland-me" })).rejects.toThrow(
      /different city/,
    );
  });

  it("stores one row per spelling, however many languages share it", async () => {
    const t = newConvexTest();
    const { cityId } = await seed(t, PARIS_FR);
    for (const locale of ["fr", "de", "es", "it", "nl", "pt", "sv", "da"])
      await t.mutation(internal.cityIdentity.addCityName, {
        cityId,
        name: "Paris",
        locale,
      });
    expect((await counts(t)).names).toBe(1);
    expect((await seed(t, PARIS_FR)).created).toBe(false);
  });

  it.each([
    ["a point more than 50 km away", { lat: 43.6591, lng: -70.2568 }],
    ["another region code", { regionCode: "US-ME" }],
    ["another country", { countryCode: "CA", regionCode: undefined }],
  ])("refuses a keyed seed with %s", async (_, change) => {
    const t = newConvexTest();
    await seed(t, OREGON);
    await expect(seed(t, { ...OREGON, ...change })).rejects.toThrow(
      /different city/,
    );
    expect(await counts(t)).toEqual({ cities: 1, names: 1 });
  });

  it("seeds Portland, Maine beside Portland, Oregon", async () => {
    const t = newConvexTest();
    await seed(t, OREGON);
    expect((await seed(t, MAINE)).created).toBe(true);
    expect((await counts(t)).cities).toBe(2);
  });

  it("stores one city when two seeds run at once", async () => {
    const t = newConvexTest();
    const [a, b] = await Promise.all([seed(t, LISBON), seed(t, LISBON)]);
    expect(a.cityId).toEqual(b.cityId);
    expect(await counts(t)).toEqual({ cities: 1, names: 3 });
  });

  it.each([
    ["a country code that is not ISO", { countryCode: "PRT" }],
    ["a region code from another country", { regionCode: "ES-MD" }],
    ["a region code the ISO list lacks", { regionCode: "PT-99" }],
    ["a lower-case region code", { regionCode: "pt-11" }],
    ["a timezone that is not IANA", { timezone: "GMT+1" }],
    ["a timezone that does not exist", { timezone: "Europe/Lisbno" }],
    ["a fixed offset for a timezone", { timezone: "+05:30" }],
    ["a fixed offset without a colon", { timezone: "-0800" }],
    ["a fixed offset in hours", { timezone: "+05" }],
    ["a fixed offset with a minus sign", { timezone: "\u221205:30" }],
    ["a country code that does not exist", { countryCode: "QQ" }],
    ["the unknown country code", { countryCode: "ZZ" }],
    ["a code for a group of countries", { countryCode: "EU" }],
    ["a retired country code", { countryCode: "YU" }],
    ["an out-of-range point", { lat: 91 }],
    ["an untrimmed name", { name: " Lisbon" }],
    ["a malformed wikidata id", { wikidataId: "900001" }],
    ["a malformed slug", { slug: "Lisbon City" }],
    ["a blank alias", { names: [{ name: "  " }] }],
  ])("refuses %s", async (_, change) => {
    const t = newConvexTest();
    await expect(seed(t, { ...LISBON, ...change })).rejects.toThrow(
      /Invalid city/,
    );
    expect(await counts(t)).toEqual({ cities: 0, names: 0 });
  });

  it.each(["UTC", "Etc/GMT+5", "Asia/Calcutta"])(
    "accepts the IANA zone %s",
    async (timezone) => {
      const t = newConvexTest();
      expect((await seed(t, { ...LISBON, timezone })).created).toBe(true);
    },
  );

  it("refuses a seed whose keys name a different city", async () => {
    const t = newConvexTest();
    await seed(t, OREGON);
    await seed(t, LISBON);
    await expect(
      seed(t, { ...LISBON, slug: "portland-oregon" }),
    ).rejects.toThrow(/slug belongs to a different city/);
    await expect(
      seed(t, { ...PARIS_FR, wikidataId: LISBON.wikidataId }),
    ).rejects.toThrow(/different city/);
    expect(await counts(t)).toEqual({ cities: 2, names: 4 });
  });
});

describe("cityIdentity limits", () => {
  const aliases = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ name: `Lisbon ${i + 1}` }));

  async function fillNames(t: Backend, cityId: Id<"cities">, total: number) {
    await t.run(async (ctx) => {
      const stored = await ctx.db
        .query("cityNames")
        .withIndex("by_city_id", (q) => q.eq("cityId", cityId))
        .collect();
      for (let i = stored.length; i < total; i++)
        await ctx.db.insert("cityNames", {
          cityId,
          name: `Name ${i}`,
          folded: `name${i}`,
          countryCode: "PT",
        });
    });
  }

  it("accepts 20 aliases in one seed and refuses 21", async () => {
    const t = newConvexTest();
    const { names: _n, ...lisbon } = LISBON;
    await expect(seed(t, { ...lisbon, names: aliases(21) })).rejects.toThrow(
      /Invalid city/,
    );
    expect(await counts(t)).toEqual({ cities: 0, names: 0 });
    expect(await seed(t, { ...lisbon, names: aliases(20) })).toMatchObject({
      created: true,
      namesAdded: 21,
    });
  });

  it("reruns a city holding 200 names and refuses a 201st, writing nothing", async () => {
    const t = newConvexTest();
    const { names: _n, ...lisbon } = LISBON;
    const { cityId } = await seed(t, lisbon);
    await fillNames(t, cityId, 200);
    expect(await seed(t, lisbon)).toMatchObject({ cityId, namesAdded: 0 });
    await expect(
      seed(t, { ...lisbon, slug: "lisbon", names: [{ name: "Lisbonne" }] }),
    ).rejects.toThrow(/too many names/);
    await expect(
      t.mutation(internal.cityIdentity.addCityName, {
        cityId,
        name: "Lisbonne",
      }),
    ).rejects.toThrow(/too many names/);
    expect(await counts(t)).toEqual({ cities: 1, names: 200 });
    expect(await t.run((ctx) => ctx.db.get(cityId))).not.toHaveProperty("slug");
  });
});

describe("cityIdentity:addCityName", () => {
  it("adds a spelling once", async () => {
    const t = newConvexTest();
    const { cityId } = await seed(t, TOKYO);
    const add = () =>
      t.mutation(internal.cityIdentity.addCityName, {
        cityId,
        name: "Tokio",
        locale: "es",
      });
    expect(await add()).toEqual({ added: true });
    expect(await add()).toEqual({ added: false });
    expect(
      await t.mutation(internal.cityIdentity.addCityName, {
        cityId,
        name: "Tōkyō",
        locale: "ja-Latn",
      }),
    ).toEqual({ added: false });
    expect(
      await resolve(t, {
        name: "Tokyo",
        countryCode: "JP",
        point: { lat: 35.68, lng: 139.65 },
      }),
    ).toEqual({ cityId });
  });

  it("refuses a merged city", async () => {
    const t = newConvexTest();
    const { cityId } = await seed(t, LISBON);
    const target = (
      await seed(t, {
        ...LISBON,
        wikidataId: "Q900002",
        name: "Lisbon City",
        names: [],
      })
    ).cityId;
    await t.run((ctx) => ctx.db.patch(cityId, { mergedInto: target }));
    await expect(
      t.mutation(internal.cityIdentity.addCityName, {
        cityId,
        name: "Olisipo",
      }),
    ).rejects.toThrow(/City not found/);
  });
});
