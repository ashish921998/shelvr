// @vitest-environment edge-runtime
import { expect, it } from "vitest";
import type { WithoutSystemFields } from "convex/server";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { searchCatalog } from "./places";
import { newConvexTest, signedInUser } from "./test.setup";

const MAX_SEARCH_LENGTH = 160;
const MAX_SEARCH_TERMS = 16;
const MAX_CANDIDATES = 80;
const MAX_RESULTS = 20;
const ADDED = 1_700_000_000_000;

type Place = WithoutSystemFields<Doc<"places">>;
type FoldedIndex = "search_folded_name" | "search_folded_name_by_city";

const searchTerms = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) ?? [];

const foldTerm = (term: string) =>
  term.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");

const foldedName = (name: string) => searchTerms(name).map(foldTerm).join(" ");

const rankOf = (name: string, terms: string[], phrase: string) => {
  const words = searchTerms(name).map(foldTerm);
  if (!terms.every((term) => words.some((word) => word.startsWith(term))))
    return null;
  const candidate = words.join(" ");
  if (candidate === phrase) return 0;
  return candidate.startsWith(phrase) ? 1 : 2;
};

async function candidates(
  ctx: MutationCtx,
  index: FoldedIndex,
  rawSearch: string,
  foldedSearch: string,
) {
  const groups = await Promise.all(
    (["live", "catalog"] as const).flatMap((status) => [
      ctx.db
        .query("places")
        .withSearchIndex(index, (q) =>
          q.search("searchName", foldedSearch).eq("status", status),
        )
        .take(MAX_CANDIDATES),
      ctx.db
        .query("places")
        .withSearchIndex("search_name", (q) =>
          q
            .search("name", rawSearch)
            .eq("status", status)
            .eq("searchName", undefined),
        )
        .take(MAX_CANDIDATES),
    ]),
  );
  return [...new Map(groups.flat().map((row) => [row._id, row])).values()];
}

async function previousSearchIds(ctx: MutationCtx, text: string) {
  if (text.length > MAX_SEARCH_LENGTH) return [];
  const queryTerms = searchTerms(text);
  if (!queryTerms.length) return [];
  const terms = queryTerms.map(foldTerm);
  const rows = await candidates(
    ctx,
    "search_folded_name",
    queryTerms.slice(0, MAX_SEARCH_TERMS).join(" "),
    terms.slice(0, MAX_SEARCH_TERMS).join(" "),
  );
  return rows
    .filter((row) => row.mergedInto === undefined)
    .flatMap((row) => {
      const rank = rankOf(row.name, terms, terms.join(" "));
      return rank === null ? [] : [{ id: row._id, rank }];
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MAX_RESULTS)
    .map((row) => row.id);
}

const city = (
  name: string,
  countryCode: string,
  lat: number,
  lng: number,
  timezone: string,
  slug: string,
  region?: string,
  regionCode?: string,
): WithoutSystemFields<Doc<"cities">> => ({
  name,
  countryCode,
  lat,
  lng,
  timezone,
  slug,
  addedAt: ADDED,
  ...(region ? { region } : {}),
  ...(regionCode ? { regionCode } : {}),
});

const venue = (
  name: string,
  cityName: string,
  lat: number,
  status: Place["status"],
  extra: Partial<Place> = {},
): Place => ({
  name,
  city: cityName,
  lat,
  lng: 0,
  status,
  addedAt: ADDED,
  ...extra,
});

async function seed(ctx: MutationCtx) {
  const portlandOregon = await ctx.db.insert(
    "cities",
    city(
      "Portland",
      "US",
      45.5152,
      -122.6784,
      "America/Los_Angeles",
      "portland-oregon",
      "Oregon",
      "US-OR",
    ),
  );
  const portlandMaine = await ctx.db.insert(
    "cities",
    city(
      "Portland",
      "US",
      43.6591,
      -70.2568,
      "America/New_York",
      "portland-maine",
      "Maine",
      "US-ME",
    ),
  );
  const parisFrance = await ctx.db.insert(
    "cities",
    city(
      "Paris",
      "FR",
      48.8566,
      2.3522,
      "Europe/Paris",
      "paris-france",
      "Île-de-France",
    ),
  );
  const parisTexas = await ctx.db.insert(
    "cities",
    city(
      "Paris",
      "US",
      33.6609,
      -95.5555,
      "America/Chicago",
      "paris-texas",
      "Texas",
      "US-TX",
    ),
  );
  const live = (
    name: string,
    cityName: string,
    lat: number,
    extra: Partial<Place> = {},
  ) =>
    venue(name, cityName, lat, "live", {
      searchName: foldedName(name),
      ...extra,
    });
  const central = await ctx.db.insert(
    "places",
    live("Central Cafe", "Portland", 45.52, {
      cityId: portlandOregon,
      appleId: "apple-central-or",
      slug: "central-cafe-portland-oregon",
      type: "cafe",
      pickedAt: 50,
      brandKey: "central",
      features: ["rooftop", "counter seating"],
    }),
  );
  await ctx.db.insert(
    "places",
    live("Central Cafe", "Portland", 43.66, {
      cityId: portlandMaine,
      appleId: "apple-central-me",
      type: "cafe",
      brandKey: "central",
    }),
  );
  const paris = await ctx.db.insert(
    "places",
    live("Central Cafe", "Paris", 48.86, {
      cityId: parisFrance,
      appleId: "apple-central-fr",
      overtureId: "overture-central-fr",
      source: "overture",
    }),
  );
  await ctx.db.insert(
    "places",
    live("Central Cafe", "Paris", 33.66, {
      cityId: parisTexas,
      overtureId: "overture-central-tx",
      source: "overture",
    }),
  );
  await ctx.db.insert(
    "places",
    live("Central Cafe", "Somewhere", 10, { appleId: "apple-central-none" }),
  );
  await ctx.db.insert(
    "places",
    venue("Central Cafe", "Portland", 45.53, "hidden", {
      searchName: "central cafe",
      cityId: portlandOregon,
      appleId: "apple-central-hidden",
    }),
  );
  const merged = await ctx.db.insert(
    "places",
    venue("Central Cafe", "Paris", 41, "catalog", {
      searchName: "central cafe",
      cityId: parisFrance,
      mergedInto: paris,
    }),
  );
  await ctx.db.insert(
    "places",
    live("Blue Bottle", "Portland", 45.51, {
      cityId: portlandOregon,
      slug: "blue-bottle-portland",
      brandKey: "blue-bottle",
      type: "coffee_shop",
      appleId: "apple-blue-bottle",
    }),
  );
  await ctx.db.insert(
    "places",
    live("Blue Bottle Ferry", "Portland", 43.65, {
      cityId: portlandMaine,
      brandKey: "blue-bottle",
      appleId: "apple-blue-bottle-ferry",
    }),
  );
  await ctx.db.insert(
    "places",
    venue("Legacy Bistro", "Lisbon", 38.7, "live", {
      appleId: "apple-legacy",
      category: "Cafe",
    }),
  );
  await ctx.db.insert(
    "places",
    live("Café Luna", "Lisbon", 38.71, { appleId: "apple-luna" }),
  );
  await ctx.db.insert(
    "places",
    live("東京本店", "Tokyo", 35.6, { appleId: "apple-tokyo" }),
  );
  await ctx.db.insert(
    "places",
    live("Joe's Diner", "Austin", 30.2, { appleId: "apple-joes" }),
  );
  await ctx.db.insert(
    "places",
    venue("Overture Only", "Lyon", 45.7, "catalog", {
      searchName: foldedName("Overture Only"),
      overtureId: "overture-only",
      source: "overture",
    }),
  );
  await ctx.db.insert(
    "places",
    live("Both Providers", "Lyon", 45.8, {
      appleId: "apple-both",
      overtureId: "overture-both",
      source: "overture",
    }),
  );
  await ctx.db.insert(
    "places",
    venue("No Provider", "Lyon", 45.9, "catalog", {
      searchName: foldedName("No Provider"),
    }),
  );
  return {
    portlandOregon,
    portlandMaine,
    parisFrance,
    parisTexas,
    central,
    paris,
    merged,
  };
}

const queries = [
  "Central Cafe",
  "central",
  "CENTRAL CAFE",
  "Blue Bottle",
  "blue bottle ferry",
  "Legacy",
  "legacy bistro",
  "Café Luna",
  "cafe luna",
  "東京",
  "東京本店",
  "Joe's",
  "Joe's Diner",
  "Overture Only",
  "Both Providers",
  "No Provider",
  "",
  "   ",
  "!!!",
  "x".repeat(MAX_SEARCH_LENGTH + 1),
  ["blue", ...Array<string>(15).fill("bottle"), "ferry"].join(" "),
];

it("reads each search index once, so that Convex refreshes a cached search", async () => {
  const backend = newConvexTest();
  const { userId } = await signedInUser(backend);
  const { _handler: search } = searchCatalog as typeof searchCatalog & {
    _handler: (ctx: unknown, args: { text: string }) => Promise<unknown[]>;
  };
  await backend.run(async (ctx) => {
    await seed(ctx);
    const read: string[] = [];
    const db = new Proxy(ctx.db, {
      get: (target, key) =>
        key === "query"
          ? (table: "places") => {
              const query = target.query(table);
              const searched = query.withSearchIndex.bind(query);
              return Object.assign(query, {
                withSearchIndex: (...args: Parameters<typeof searched>) => {
                  read.push(args[0]);
                  return searched(...args);
                },
              });
            }
          : Reflect.get(target, key),
    });
    const auth = {
      getUserIdentity: async () => ({ subject: `${userId}|session` }),
    };
    const found = await search({ db, auth }, { text: "central" });
    expect(found.length).toBeGreaterThan(1);
    expect(read.length).toBeGreaterThan(1);
    expect(new Set(read).size).toBe(read.length);
  });
});

it("searches through the city index the same way the folded-name index did", async () => {
  const backend = newConvexTest();
  const { t } = await signedInUser(backend);
  await backend.run(seed);
  for (const text of queries) {
    const expected = await backend.run((ctx) => previousSearchIds(ctx, text));
    const actual = await t.query(api.places.searchCatalog, { text });
    const folded = await backend.run(async (ctx) => {
      if (text.length > MAX_SEARCH_LENGTH || !searchTerms(text).length)
        return [[], []] as const;
      const queryTerms = searchTerms(text);
      const rawSearch = queryTerms.slice(0, MAX_SEARCH_TERMS).join(" ");
      const foldedSearch = queryTerms
        .map(foldTerm)
        .slice(0, MAX_SEARCH_TERMS)
        .join(" ");
      const [previous, next] = await Promise.all([
        candidates(ctx, "search_folded_name", rawSearch, foldedSearch),
        candidates(ctx, "search_folded_name_by_city", rawSearch, foldedSearch),
      ]);
      return [
        previous.map((row) => row._id),
        next.map((row) => row._id),
      ] as const;
    });
    expect(actual.map((row) => row._id)).toEqual(expected);
    expect(folded[1]).toEqual(folded[0]);
  }
  const cards = await t.query(api.places.searchCatalog, { text: "Central" });
  const byApple = new Map(
    cards.flatMap((row) => (row.appleId ? [[row.appleId, row] as const] : [])),
  );
  expect(byApple.get("apple-central-or")?.features).toEqual(["rooftop"]);
  expect(byApple.get("apple-central-or")?.city).toBe("Portland");
  expect(cards.some((row) => row.city === "Somewhere")).toBe(true);
  expect(cards.some((row) => row.appleId === "apple-central-hidden")).toBe(
    false,
  );
  const overture = await t.query(api.places.searchCatalog, {
    text: "Overture Only",
  });
  expect(overture).toMatchObject([{ source: "overture" }]);
  expect(overture[0]).not.toHaveProperty("appleId");
  const both = await t.query(api.places.searchCatalog, {
    text: "Both Providers",
  });
  expect(both[0]).toMatchObject({
    appleId: "apple-both",
    source: "overture",
  });
  const none = await t.query(api.places.searchCatalog, { text: "No Provider" });
  expect(none[0]).not.toHaveProperty("appleId");
  expect(none[0]).not.toHaveProperty("source");
});

it("keeps a venue written before the optional fields on both search indexes", async () => {
  const backend = newConvexTest();
  const { t } = await signedInUser(backend);
  const legacy: Place = {
    name: "Old Spot",
    city: "Lisbon",
    lat: 38.7,
    lng: -9.1,
    appleId: "legacy-old",
    category: "Cafe",
    status: "live",
    addedAt: ADDED,
  };
  const id = await backend.run((ctx) => ctx.db.insert("places", legacy));
  expect(await backend.run((ctx) => ctx.db.get(id))).toMatchObject(legacy);
  const found = await t.query(api.places.searchCatalog, { text: "Old Spot" });
  expect(found.map((row) => row._id)).toEqual([id]);
  const indexed = await backend.run(async (ctx) => {
    const raw = await ctx.db
      .query("places")
      .withSearchIndex("search_name", (q) =>
        q
          .search("name", "old spot")
          .eq("status", "live")
          .eq("searchName", undefined),
      )
      .take(5);
    const folded = await ctx.db
      .query("places")
      .withSearchIndex("search_folded_name_by_city", (q) =>
        q.search("searchName", "old spot").eq("status", "live"),
      )
      .take(5);
    return {
      raw: raw.map((row) => row._id),
      folded: folded.map((row) => row._id),
    };
  });
  expect(indexed.raw).toEqual([id]);
  expect(indexed.folded).toEqual([]);
});

it("reads the six enabled places indexes and leaves cities.by_slug alone", async () => {
  const backend = newConvexTest();
  const ids = await backend.run(seed);
  const found = await backend.run(async (ctx) => ({
    slug: await ctx.db
      .query("places")
      .withIndex("by_slug", (q) => q.eq("slug", "blue-bottle-portland"))
      .unique(),
    citySlug: await ctx.db
      .query("cities")
      .withIndex("by_slug", (q) => q.eq("slug", "portland-oregon"))
      .unique(),
    placeSlugOnCity: await ctx.db
      .query("places")
      .withIndex("by_slug", (q) => q.eq("slug", "portland-oregon"))
      .unique(),
    types: await ctx.db
      .query("places")
      .withIndex("by_city_id_and_type", (q) =>
        q.eq("cityId", ids.portlandOregon).eq("type", "cafe"),
      )
      .take(10),
    picked: await ctx.db
      .query("places")
      .withIndex("by_city_id_and_picked_at", (q) =>
        q.eq("cityId", ids.portlandOregon).eq("pickedAt", 50),
      )
      .take(5),
    brand: await ctx.db
      .query("places")
      .withIndex("by_brand_key", (q) => q.eq("brandKey", "blue-bottle"))
      .take(5),
    merged: await ctx.db
      .query("places")
      .withIndex("by_merged_into", (q) => q.eq("mergedInto", ids.paris))
      .take(5),
    missingSlug: await ctx.db
      .query("places")
      .withIndex("by_slug", (q) => q.eq("slug", "legacy-bistro"))
      .unique(),
  }));
  expect(found.slug?.appleId).toBe("apple-blue-bottle");
  expect(found.citySlug?._id).toBe(ids.portlandOregon);
  expect(found.placeSlugOnCity).toBeNull();
  expect(found.types.map((row) => row.appleId)).toEqual(["apple-central-or"]);
  expect(found.picked.map((row) => row._id)).toEqual([ids.central]);
  expect(found.brand.map((row) => row.appleId).sort()).toEqual([
    "apple-blue-bottle",
    "apple-blue-bottle-ferry",
  ]);
  expect(found.merged.map((row) => row._id)).toEqual([ids.merged]);
  expect(found.missingSlug).toBeNull();
});

it("filters folded search by city id and still finds every city without one", async () => {
  const backend = newConvexTest();
  const { t } = await signedInUser(backend);
  const ids = await backend.run(seed);
  const filtered = await backend.run(async (ctx) => {
    const read = (cityId?: Id<"cities">) =>
      ctx.db
        .query("places")
        .withSearchIndex("search_folded_name_by_city", (q) => {
          const matched = q
            .search("searchName", "central cafe")
            .eq("status", "live");
          return cityId === undefined ? matched : matched.eq("cityId", cityId);
        })
        .take(MAX_RESULTS);
    const [oregon, maine, france, texas, anywhere] = await Promise.all([
      read(ids.portlandOregon),
      read(ids.portlandMaine),
      read(ids.parisFrance),
      read(ids.parisTexas),
      read(),
    ]);
    return { oregon, maine, france, texas, anywhere };
  });
  expect(filtered.oregon.map((row) => row.cityId)).toEqual([
    ids.portlandOregon,
  ]);
  expect(filtered.maine.map((row) => row.cityId)).toEqual([ids.portlandMaine]);
  expect(filtered.france.map((row) => row.cityId)).toEqual([ids.parisFrance]);
  expect(filtered.texas.map((row) => row.cityId)).toEqual([ids.parisTexas]);
  expect(new Set(filtered.anywhere.map((row) => row.cityId ?? "none"))).toEqual(
    new Set([
      ids.portlandOregon,
      ids.portlandMaine,
      ids.parisFrance,
      ids.parisTexas,
      "none",
    ]),
  );
  const names = (
    await t.query(api.places.searchCatalog, { text: "Central Cafe" })
  ).map((row) => row.city);
  expect(names.filter((name) => name === "Portland")).toHaveLength(2);
  expect(names.filter((name) => name === "Paris")).toHaveLength(2);
  expect(names).toContain("Somewhere");
});

it("caps tied catalog matches and keeps one exact name ahead of them", async () => {
  const backend = newConvexTest();
  const { t } = await signedInUser(backend);
  await backend.run(async (ctx) => {
    for (let index = 0; index < 24; index += 1) {
      const name = `Juniper ${index}`;
      await ctx.db.insert(
        "places",
        venue(name, index % 2 === 0 ? "Portland" : "Paris", index, "catalog", {
          searchName: foldedName(name),
          city: index % 2 === 0 ? "Portland" : "Paris",
        }),
      );
    }
    await ctx.db.insert(
      "places",
      venue("Juniper", "Lisbon", 38, "live", {
        searchName: "juniper",
        appleId: "apple-juniper",
      }),
    );
    await ctx.db.insert(
      "places",
      venue("Juniper", "Porto", 41, "live", {
        searchName: "juniper",
        appleId: "apple-juniper-porto",
      }),
    );
  });
  const result = await t.query(api.places.searchCatalog, { text: "Juniper" });
  const expected = await backend.run((ctx) =>
    previousSearchIds(ctx, "Juniper"),
  );
  expect(result.map((row) => row._id)).toEqual(expected);
  expect(result).toHaveLength(MAX_RESULTS);
  expect(result.slice(0, 2).map((row) => row.name)).toEqual([
    "Juniper",
    "Juniper",
  ]);
});
