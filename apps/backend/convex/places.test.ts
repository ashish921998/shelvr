// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, components, internal } from "./_generated/api";
import { indexPlace } from "./model/placeIndex";
import { foldedSearchName } from "./model/placeName";
import { OVERTURE_RELEASE } from "./placeRefs.test.helpers";
import { searchCatalog } from "./places";
import { newConvexTest, signedInUser } from "./test.setup";

const fetchGoogleMapsList = vi.hoisted(() => vi.fn());

vi.mock("./model/readers/googleMaps", () => ({ fetchGoogleMapsList }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fetchGoogleMapsList.mockReset();
});

async function testKey(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", pair.privateKey),
  );
  return btoa(String.fromCharCode(...der));
}

const LISBON = { lat: 38.72, lng: -9.14 };
const PORTO = { lat: 41.15, lng: -8.61 };

async function withApple(
  found: Record<
    string,
    { lat: number; lng: number; label?: string; status?: number }
  >,
) {
  vi.stubEnv("APPLE_MAPS_PRIVATE_KEY", await testKey());
  vi.stubEnv("APPLE_MAPS_KEY_ID", "KEY1");
  vi.stubEnv("APPLE_MAPS_TEAM_ID", "TEAM1");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token")
        return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
      const q = url.searchParams.get("q") ?? "";
      const name = q.split(",")[0];
      if (url.pathname === "/v1/geocode")
        return Response.json({
          results: [
            {
              name: q,
              coordinate: { latitude: LISBON.lat, longitude: LISBON.lng },
            },
          ],
        });
      const at = found[name];
      if (at?.status) return new Response(null, { status: at.status });
      const label = at?.label ?? name;
      return Response.json({
        results: at
          ? [
              {
                name: label,
                id: `ID-${label}`,
                poiCategory: "Cafe",
                coordinate: { latitude: at.lat, longitude: at.lng },
              },
            ]
          : [],
      });
    }),
  );
}

const cafe = (appleId: string, name = appleId) => ({
  name,
  lat: 38.7,
  lng: -9.1,
  appleId,
});

async function rows(t: ReturnType<typeof newConvexTest>) {
  return await t.run((ctx) => ctx.db.query("places").collect());
}

async function refs(t: ReturnType<typeof newConvexTest>) {
  return await t.run((ctx) => ctx.db.query("placeProviderRefs").collect());
}

async function reviews(t: ReturnType<typeof newConvexTest>) {
  return await t.run((ctx) => ctx.db.query("placeMatchReviews").collect());
}

describe("places:store", () => {
  it("inserts live rows and dedupes by appleId within and across calls", async () => {
    const t = newConvexTest();
    const first = await t.mutation(internal.places.store, {
      city: "Lisbon",
      places: [cafe("A"), cafe("A"), cafe("B")],
    });
    expect(first).toEqual({ added: 2, existing: 1, conflicts: 0 });
    const again = await t.mutation(internal.places.store, {
      city: "Lisbon",
      places: [cafe("A"), cafe("B")],
    });
    expect(again).toEqual({ added: 0, existing: 2, conflicts: 0 });
    expect(await rows(t)).toMatchObject([
      { appleId: "A", status: "live", city: "Lisbon" },
      { appleId: "B", status: "live" },
    ]);
  });

  it("appends a new source once and stops at three", async () => {
    const t = newConvexTest();
    const call = (source: string) =>
      t.mutation(internal.places.store, {
        city: "Lisbon",
        places: [cafe("A")],
        source,
      });
    await call("s1");
    await call("s1");
    await call("s2");
    await call("s3");
    await call("s4");
    const [row] = await rows(t);
    expect(row.sources).toEqual([{ url: "s1" }, { url: "s2" }, { url: "s3" }]);
  });
});

const WORLD = { west: -180, south: -85, east: 180, north: 85 };
const LISBON_BOX = { west: -9.3, south: 38.6, east: -8.9, north: 38.8 };

function signedIn() {
  const base = newConvexTest();
  return base
    .run((ctx) => ctx.db.insert("users", {}))
    .then((userId) => ({
      base,
      user: base.withIdentity({ subject: `${userId}|session-1` }),
    }));
}

const venue = (appleId: string, lat: number, lng: number) => ({
  name: appleId,
  lat,
  lng,
  appleId,
});

async function storeAll(
  t: ReturnType<typeof newConvexTest>,
  places: ReturnType<typeof venue>[],
) {
  for (let i = 0; i < places.length; i += 50)
    await t.mutation(internal.places.store, {
      city: "Anywhere",
      places: places.slice(i, i + 50),
    });
}

async function names(
  user: ReturnType<ReturnType<typeof newConvexTest>["withIdentity"]>,
  box: typeof WORLD,
) {
  const result = await user.query(api.places.inArea, { box });
  return result.places.map((place) => place.name).sort();
}

async function allPlaces(
  user: ReturnType<ReturnType<typeof newConvexTest>["withIdentity"]>,
) {
  return (await user.query(api.places.inArea, { box: WORLD })).places;
}

async function indexed(t: ReturnType<typeof newConvexTest>, key: string) {
  return await t.run((ctx) =>
    ctx.runQuery(components.geospatial.document.get, { key }),
  );
}

const catalogCafe = (overtureId: string, name = "Juniper Café") => ({
  overtureId,
  name,
  city: "Lisbon",
  ...LISBON,
  kind: "coffee" as const,
});

describe("places:searchCatalog", () => {
  it.each([false, true])(
    "returns one card for a reciprocal public match (Overture first: %s)",
    async (overtureFirst) => {
      const { base, user } = await signedIn();
      const venue = catalogCafe("overture-a");
      const importOverture = () =>
        base.mutation(internal.places.storeCatalog, {
          release: OVERTURE_RELEASE,
          places: [venue],
        });
      const curateApple = () =>
        base.mutation(internal.places.store, {
          city: venue.city,
          places: [
            {
              ...cafe("apple", venue.name),
              lat: venue.lat + 0.00005,
              lng: venue.lng,
              category: "Cafe",
            },
          ],
        });
      if (overtureFirst) {
        await importOverture();
        await curateApple();
      } else {
        await curateApple();
        await importOverture();
      }
      const before = await rows(base);
      const curated = before.find((row) => row.appleId === "apple");
      const catalog = before.find((row) => row.overtureId === "overture-a");
      expect(before).toHaveLength(2);
      expect(curated).not.toHaveProperty("overtureId");
      expect(catalog).toMatchObject({
        ...venue,
        source: "overture",
        status: "catalog",
      });
      expect(catalog).not.toHaveProperty("appleId");
      expect(
        await user.query(api.places.searchCatalog, { text: "Juniper" }),
      ).toMatchObject([{ _id: curated?._id, appleId: "apple" }]);
      expect(await names(user, LISBON_BOX)).toEqual([venue.name]);
      expect(await rows(base)).toEqual(before);
    },
  );

  it.each(["apple", "overture"] as const)(
    "keeps an ambiguous %s match separate",
    async (competingProvider) => {
      const { base, user } = await signedIn();
      const venue = catalogCafe("overture-a");
      const offsets = (provider: string) =>
        competingProvider === provider ? [-0.00013, 0.00013] : [0];
      await base.mutation(internal.places.store, {
        city: venue.city,
        places: offsets("apple").map((offset, index) => ({
          ...cafe(`apple-${index}`, venue.name),
          lat: venue.lat + offset,
          lng: venue.lng,
        })),
      });
      await base.mutation(internal.places.storeCatalog, {
        release: OVERTURE_RELEASE,
        places: offsets("overture").map((offset, index) => ({
          ...catalogCafe(`overture-${index}`),
          lat: venue.lat + offset,
        })),
      });
      const result = await user.query(api.places.searchCatalog, {
        text: "Juniper",
      });
      expect(result).toHaveLength(3);
      expect(new Set(result.map((row) => row._id)).size).toBe(3);
    },
  );

  it("deduplicates a local pair when a chain has many distant namesakes", async () => {
    const { base, user } = await signedIn();
    const venue = catalogCafe("overture-a");
    await base.mutation(internal.places.store, {
      city: venue.city,
      places: [
        { ...cafe("nearby", venue.name), ...LISBON },
        ...Array.from({ length: 17 }, (_, index) => ({
          ...cafe(`branch-${index}`, venue.name),
          lat: LISBON.lat + (index + 1) / 100,
          lng: LISBON.lng,
        })),
      ],
    });
    await base.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [venue],
    });
    const result = await user.query(api.places.searchCatalog, {
      text: "Juniper",
    });
    expect(result).toHaveLength(18);
    expect(result.every((row) => row.appleId !== undefined)).toBe(true);
  });

  it("keeps known distinct and distant venues separate", async () => {
    const { base, user } = await signedIn();
    const venue = catalogCafe("overture-a");
    await base.mutation(internal.places.store, {
      city: venue.city,
      places: [{ ...cafe("apple", venue.name), ...LISBON }],
    });
    await base.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [
        { ...venue, appleId: "different-apple" },
        { ...catalogCafe("far"), lat: LISBON.lat + 0.01 },
      ],
    });
    expect(
      await user.query(api.places.searchCatalog, { text: "Juniper" }),
    ).toHaveLength(3);
  });

  it("returns the same public place to independent accounts and keeps it out of Discover", async () => {
    const { base, user } = await signedIn();
    const otherId = await base.run((ctx) => ctx.db.insert("users", {}));
    const other = base.withIdentity({ subject: `${otherId}|session-2` });
    await base.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [catalogCafe("overture-a")],
    });
    await base.mutation(internal.places.store, {
      city: "Lisbon",
      places: [{ ...cafe("legacy", "Curated Café"), ...LISBON }],
      source: "https://example.com/source",
    });
    await base.run((ctx) =>
      ctx.db.insert("items", {
        userId: otherId,
        type: "link",
        status: "ready",
        title: "Private Juniper save",
        url: "https://example.com/private",
        placePins: [{ name: "Private Juniper pin", ...LISBON }],
        tags: [],
        searchText: "Private Juniper save",
      }),
    );

    const [shared] = await rows(base);
    const result = [
      {
        _id: shared._id,
        name: "Juniper Café",
        city: "Lisbon",
        ...LISBON,
        kinds: ["coffee"],
        source: "overture",
      },
    ];
    await expect(
      user.query(api.places.searchCatalog, { text: "Junip" }),
    ).resolves.toEqual(result);
    await expect(
      other.query(api.places.searchCatalog, { text: "Junip" }),
    ).resolves.toEqual(result);
    await expect(
      user.query(api.places.searchCatalog, { text: "Private" }),
    ).resolves.toEqual([]);
    const [curated] = await user.query(api.places.searchCatalog, {
      text: "Curated",
    });
    expect(curated).toMatchObject({ name: "Curated Café", appleId: "legacy" });
    expect(curated).not.toHaveProperty("sources");
    expect(curated).not.toHaveProperty("source");
    expect(await indexed(base, shared._id)).toBeNull();
    expect(await names(user, LISBON_BOX)).toEqual(["Curated Café"]);
    expect(await names(user, WORLD)).toEqual(["Curated Café"]);
  });

  it("excludes hidden rows and supports a one-character prefix", async () => {
    const { base, user } = await signedIn();
    await base.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [
        catalogCafe("hidden", "東京 Hidden"),
        catalogCafe("found", "東京本店"),
      ],
    });
    const [hidden] = await rows(base);
    await base.run((ctx) => ctx.db.patch(hidden._id, { status: "hidden" }));
    const result = await user.query(api.places.searchCatalog, { text: "東" });
    expect(result.map((row) => row.name)).toEqual(["東京本店"]);
    const args = { text: "..." };
    await expect(user.query(api.places.searchCatalog, args)).resolves.toEqual(
      [],
    );
    await expect(base.query(api.places.searchCatalog, args)).rejects.toThrow(
      "Not authenticated",
    );
  });

  it("requires every query word to match a venue name prefix", async () => {
    const { base, user } = await signedIn();
    await base.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [
        catalogCafe("exact", "Black Sugar"),
        catalogCafe("accented", "Bláck Sugar Coffee"),
        catalogCafe("unrelated", "White House Black Market"),
        catalogCafe("apostrophe", "L'Avenue"),
      ],
    });
    for (const text of ["BLACK sug", "Bláck sug"]) {
      const result = await user.query(api.places.searchCatalog, { text });
      expect(result.map((row) => row.name)).toEqual([
        "Black Sugar",
        "Bláck Sugar Coffee",
      ]);
    }
    const result = await user.query(api.places.searchCatalog, {
      text: "avenue",
    });
    expect(result.map((row) => row.name)).toEqual(["L'Avenue"]);
  });

  it("keeps the combining dot inside a lowercased Turkish venue token", async () => {
    const { base, user } = await signedIn();
    await base.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [catalogCafe("istanbul", "İstanbul Sweets")],
    });
    for (const text of ["istanbul", "istanbul sweets"]) {
      const result = await user.query(api.places.searchCatalog, { text });
      expect(result.map((row) => row.name)).toEqual(["İstanbul Sweets"]);
    }
    expect(
      await user.query(api.places.searchCatalog, { text: "\u0307" }),
    ).toEqual([]);
  });

  it("checks words beyond the full-text index term limit", async () => {
    const { base, user } = await signedIn();
    await base.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [
        catalogCafe("coffee", "Black Sugar Coffee"),
        catalogCafe("bakery", "Black Sugar Bakery"),
      ],
    });
    const text = ["Black", ...Array<string>(15).fill("Sugar"), "Coffee"].join(
      " ",
    );
    const result = await user.query(api.places.searchCatalog, { text });
    expect(result.map((row) => row.name)).toEqual(["Black Sugar Coffee"]);
  });

  it("caps results and puts an exact match first across the two indexed scopes", async () => {
    const { base, user } = await signedIn();
    await base.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: Array.from({ length: 21 }, (_, index) =>
        catalogCafe(`catalog-${index}`, `Juniper ${index}`),
      ),
    });
    await base.mutation(internal.places.store, {
      city: "Lisbon",
      places: [cafe("exact", "Juniper")],
    });
    const result = await user.query(api.places.searchCatalog, {
      text: "Juniper",
    });
    expect(result).toHaveLength(20);
    expect(result[0].name).toBe("Juniper");
  });

  it("reads each search index once, so that Convex refreshes a cached search", async () => {
    const base = newConvexTest();
    const { userId } = await signedInUser(base);
    await base.mutation(internal.places.store, {
      city: "Lisbon",
      places: [cafe("live", "Central Cafe")],
    });
    await base.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [catalogCafe("catalog", "Central Bakery")],
    });
    const { _handler: search } = searchCatalog as typeof searchCatalog & {
      _handler: (ctx: unknown, args: { text: string }) => Promise<unknown[]>;
    };
    await base.run(async (ctx) => {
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
      expect(found).toHaveLength(2);
      expect(read.length).toBeGreaterThan(1);
      expect(new Set(read).size).toBe(read.length);
    });
  });
});

describe("places:storeCatalog", () => {
  it.each([false, true])(
    "reconciles a verified ID pair despite metadata drift (Overture first: %s)",
    async (overtureFirst) => {
      const { base, user } = await signedIn();
      const venue = catalogCafe("overture-a");
      const importOverture = () =>
        base.mutation(internal.places.storeCatalog, {
          release: OVERTURE_RELEASE,
          places: [venue],
        });
      const curateApple = () =>
        base.mutation(internal.places.store, {
          city: "Porto",
          places: [
            {
              ...cafe("curated", "Verified Bakery"),
              ...PORTO,
              category: "Bakery",
            },
          ],
        });
      if (overtureFirst) {
        await importOverture();
        await curateApple();
      } else {
        await curateApple();
        await importOverture();
      }
      const before = await rows(base);
      expect(before).toHaveLength(2);
      const curated = before.find((row) => row.appleId === "curated");
      expect(curated).toBeDefined();
      await expect(
        base.mutation(internal.places.storeCatalog, {
          release: OVERTURE_RELEASE,
          places: [
            { ...venue, appleId: "curated" },
            catalogCafe("overture-b", "Another Café"),
          ],
        }),
      ).resolves.toEqual({ added: 1, existing: 1, conflicts: 0 });
      const after = await rows(base);
      const merged = after.find((row) => row.mergedInto !== undefined);
      expect(after).toHaveLength(3);
      expect(after).toEqual(
        expect.arrayContaining([
          { ...curated, overtureId: venue.overtureId },
          expect.objectContaining({
            name: venue.name,
            status: "hidden",
            mergedInto: curated?._id,
          }),
          expect.objectContaining({
            overtureId: "overture-b",
            status: "catalog",
          }),
        ]),
      );
      expect(merged).not.toHaveProperty("overtureId");
      const owned = (await refs(base)).map(
        ({ placeId, provider, ref, state }) => ({
          placeId,
          provider,
          ref,
          state,
        }),
      );
      const other = after.find((row) => row.overtureId === "overture-b");
      expect(owned).toHaveLength(3);
      expect(owned).toEqual(
        expect.arrayContaining([
          {
            placeId: curated?._id,
            provider: "apple",
            ref: "curated",
            state: "active",
          },
          {
            placeId: curated?._id,
            provider: "overture",
            ref: "overture-a",
            state: "active",
          },
          {
            placeId: other?._id,
            provider: "overture",
            ref: "overture-b",
            state: "active",
          },
        ]),
      );
      expect(
        await user.query(api.places.searchCatalog, { text: "Verified" }),
      ).toMatchObject([{ _id: curated?._id, ...PORTO, kinds: ["dessert"] }]);
      expect(
        await user.query(api.places.searchCatalog, { text: "Juniper" }),
      ).toEqual([]);
      expect(await names(user, LISBON_BOX)).toEqual([]);
      expect(
        await names(user, { west: -8.7, south: 41.1, east: -8.5, north: 41.2 }),
      ).toEqual(["Verified Bakery"]);
    },
  );

  it("refreshes catalog metadata at the same ID and retains its verified Apple ID", async () => {
    const { base, user } = await signedIn();
    const place = catalogCafe("overture-a");
    await base.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [{ ...place, appleId: "apple-a" }],
    });
    const [before] = await rows(base);
    const refreshed = {
      ...place,
      name: "Cedar Bakery",
      city: "Porto",
      ...PORTO,
      kind: "dessert" as const,
    };
    await expect(
      base.mutation(internal.places.storeCatalog, {
        release: OVERTURE_RELEASE,
        places: [refreshed],
      }),
    ).resolves.toEqual({ added: 0, existing: 1, conflicts: 0 });
    expect(await rows(base)).toEqual([
      {
        ...before,
        ...refreshed,
        searchName: "cedar bakery",
        updatedAt: expect.any(Number),
      },
    ]);
    await expect(
      user.query(api.places.searchCatalog, { text: "Juniper" }),
    ).resolves.toEqual([]);
    const result = await user.query(api.places.searchCatalog, {
      text: "Cedar",
    });
    expect(result).toMatchObject([
      { _id: before._id, kinds: ["dessert"], ...PORTO },
    ]);
  });

  it("reuses a curated place and preserves its curated data and visibility", async () => {
    const { base, user } = await signedIn();
    await base.mutation(internal.places.store, {
      city: "Lisbon",
      places: [
        { ...cafe("curated", "Curated Café"), ...LISBON, category: "Cafe" },
      ],
      source: "https://example.com/source",
    });
    const [curated] = await rows(base);
    const places = [{ ...catalogCafe("overture-a"), appleId: "curated" }];
    await expect(
      base.mutation(internal.places.storeCatalog, {
        release: OVERTURE_RELEASE,
        places,
      }),
    ).resolves.toEqual({ added: 0, existing: 1, conflicts: 0 });
    await expect(
      base.mutation(internal.places.storeCatalog, {
        release: OVERTURE_RELEASE,
        places,
      }),
    ).resolves.toEqual({ added: 0, existing: 1, conflicts: 0 });
    expect(await rows(base)).toEqual([
      { ...curated, overtureId: "overture-a" },
    ]);
    expect(await names(user, LISBON_BOX)).toEqual(["Curated Café"]);
  });

  it("promotes a catalog venue to live without letting Apple replace its facts", async () => {
    const { base, user } = await signedIn();
    const place = catalogCafe("overture-a");
    await expect(
      base.mutation(internal.places.storeCatalog, {
        release: OVERTURE_RELEASE,
        places: [place, { ...place, appleId: "apple-a" }],
      }),
    ).resolves.toEqual({ added: 1, existing: 1, conflicts: 0 });
    const [catalog] = await rows(base);
    expect(catalog).toMatchObject({
      overtureId: "overture-a",
      appleId: "apple-a",
    });
    await base.mutation(internal.places.store, {
      city: "Porto",
      places: [
        {
          ...cafe("apple-a", "Verified Bakery"),
          ...PORTO,
          category: "Bakery",
        },
      ],
    });
    const [live] = await rows(base);
    expect(live).toMatchObject({
      _id: catalog._id,
      name: place.name,
      city: "Lisbon",
      ...LISBON,
      kind: "coffee",
      status: "live",
      appleId: "apple-a",
      overtureId: "overture-a",
      source: "overture",
    });
    expect(live).not.toHaveProperty("category");
    expect(
      await user.query(api.places.searchCatalog, { text: "Verified" }),
    ).toEqual([]);
    expect(
      await user.query(api.places.searchCatalog, { text: "Juniper" }),
    ).toMatchObject([{ _id: catalog._id, kinds: ["coffee"], ...LISBON }]);
    expect(await names(user, LISBON_BOX)).toEqual([place.name]);
    expect(
      await names(user, { west: -8.7, south: 41.1, east: -8.5, north: 41.2 }),
    ).toEqual([]);
  });

  it.each([undefined, "UnmappedCategory"])(
    "retains the catalog category on promotion when Apple category is %s",
    async (category) => {
      const { base, user } = await signedIn();
      const place = catalogCafe("overture-a");
      await base.mutation(internal.places.storeCatalog, {
        release: OVERTURE_RELEASE,
        places: [{ ...place, appleId: "apple-a" }],
      });
      await base.mutation(internal.places.store, {
        city: place.city,
        places: [{ ...cafe("apple-a", place.name), ...LISBON, category }],
      });
      expect(await allPlaces(user)).toMatchObject([
        { appleId: "apple-a", kinds: ["coffee"] },
      ]);
    },
  );

  it("records a conflicting identity for review, changes neither venue and stores the rest of the batch", async () => {
    const t = newConvexTest();
    const a = { ...catalogCafe("overture-a"), appleId: "apple-a" };
    const b = { ...catalogCafe("overture-b"), appleId: "apple-b" };
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [a, b],
    });
    const existing = await rows(t);
    const existingRefs = await refs(t);
    const batch = {
      release: OVERTURE_RELEASE,
      places: [catalogCafe("overture-c"), { ...a, appleId: "apple-b" }],
    };
    await expect(
      t.mutation(internal.places.storeCatalog, batch),
    ).resolves.toEqual({ added: 1, existing: 0, conflicts: 1 });
    await expect(
      t.mutation(internal.places.storeCatalog, batch),
    ).resolves.toEqual({ added: 0, existing: 1, conflicts: 1 });
    const after = await rows(t);
    expect(after.slice(0, 2)).toEqual(existing);
    expect(after[2]).toMatchObject({ overtureId: "overture-c" });
    expect((await refs(t)).slice(0, 4)).toEqual(existingRefs);
    expect(await reviews(t)).toMatchObject([
      {
        reason: "provider_conflict",
        provider: "overture",
        ref: "overture-a",
        placeIds: [existing[1]._id, existing[0]._id],
        name: a.name,
        city: a.city,
        status: "open",
      },
    ]);
  });

  it("rejects an oversized batch or malformed rows", async () => {
    const t = newConvexTest();
    const place = catalogCafe("overture-a");
    await expect(
      t.mutation(internal.places.storeCatalog, {
        release: OVERTURE_RELEASE,
        places: Array.from({ length: 101 }, () => place),
      }),
    ).rejects.toThrow("Catalog batch is too large");
    for (const invalid of [
      { ...place, lat: 91 },
      { ...place, lng: NaN },
      { ...place, name: " " },
    ]) {
      await expect(
        t.mutation(internal.places.storeCatalog, {
          release: OVERTURE_RELEASE,
          places: [invalid],
        }),
      ).rejects.toThrow("Invalid catalog place");
    }
    expect(await rows(t)).toEqual([]);
  });
});

describe("places:inArea live rows", () => {
  it("returns live rows with kinds", async () => {
    const { base, user } = await signedIn();
    await base.mutation(internal.places.store, {
      city: "Lisbon",
      places: [{ ...cafe("A", "Live Cafe"), category: "Cafe" }],
    });
    const result = await allPlaces(user);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      name: "Live Cafe",
      city: "Lisbon",
      appleId: "A",
    });
    expect(result[0].kinds.length).toBeGreaterThan(0);
  });

  it("returns only the places inside the box", async () => {
    const { base, user } = await signedIn();
    await storeAll(base, [
      venue("Lisbon", 38.72, -9.14),
      venue("Porto", 41.15, -8.61),
      venue("Tokyo", 35.68, 139.69),
    ]);
    expect(
      await names(user, { west: -10, south: 38, east: -9, north: 39 }),
    ).toEqual(["Lisbon"]);
    expect(
      await names(user, { west: -10, south: 38, east: -8, north: 42 }),
    ).toEqual(["Lisbon", "Porto"]);
    expect(
      await names(user, { west: 20, south: -10, east: 30, north: 10 }),
    ).toEqual([]);
    expect(
      await names(user, { west: -100, south: 0, east: 0, north: 60 }),
    ).toEqual(["Lisbon", "Porto"]);
    expect(
      await names(user, { west: 100, south: 0, east: 200, north: 60 }),
    ).toEqual(["Tokyo"]);
  });

  it("leaves out a hidden place", async () => {
    const { base, user } = await signedIn();
    await storeAll(base, [
      venue("Keep", 38.7, -9.1),
      venue("Hide", 35.68, 139.69),
    ]);
    const hidden = (await rows(base)).find((r) => r.appleId === "Hide")!;
    await base.run((ctx) => ctx.db.patch(hidden._id, { status: "hidden" }));
    const result = await allPlaces(user);
    expect(result.map((place) => place.name)).toEqual(["Keep"]);
  });

  it("caps the answer", async () => {
    const { base, user } = await signedIn();
    await storeAll(
      base,
      Array.from({ length: 320 }, (_, i) =>
        venue(
          `P${i}`,
          38.7 + (i % 20) / 1000,
          -9.2 + Math.floor(i / 20) / 1000,
        ),
      ),
    );
    const result = await user.query(api.places.inArea, { box: WORLD });
    expect(result.places).toHaveLength(300);
    expect(new Set(result.places.map((place) => place._id)).size).toBe(300);
    expect(result.complete).toBe(false);
    const narrow = await user.query(api.places.inArea, {
      box: { west: -9.3, south: 38.6, east: -9.1, north: 38.8 },
    });
    expect(narrow.places).toHaveLength(300);
    expect(narrow.complete).toBe(false);
  }, 60_000);

  it("says the answer is complete only when it read the whole area", async () => {
    const { base, user } = await signedIn();
    await storeAll(base, [venue("Lisbon", 38.72, -9.14)]);
    const small = await user.query(api.places.inArea, {
      box: { west: -10, south: 38, east: -9, north: 39 },
    });
    expect(small).toMatchObject({
      complete: true,
      places: [{ name: "Lisbon" }],
    });
    await base.run(async (ctx) => {
      for (let i = 0; i < 2000; i++)
        await ctx.db.insert("places", {
          name: `South${i}`,
          city: "South",
          lat: -40,
          lng: i / 100,
          appleId: `South${i}`,
          status: "live",
          addedAt: i,
        });
    });
    const wide = await user.query(api.places.inArea, {
      box: { west: -180, south: 0, east: 180, north: 60 },
    });
    expect(wide.places.map((place) => place.name)).toEqual(["Lisbon"]);
    expect(wide.complete).toBe(false);
  }, 60_000);

  it("leaves out a row hidden after it was indexed", async () => {
    const { base, user } = await signedIn();
    await storeAll(base, [
      venue("Keep", 38.7, -9.1),
      venue("Hide", 38.71, -9.1),
    ]);
    const hidden = (await rows(base)).find((r) => r.appleId === "Hide")!;
    await base.run((ctx) => ctx.db.patch(hidden._id, { status: "hidden" }));
    expect(await names(user, LISBON_BOX)).toEqual(["Keep"]);
    expect(await names(user, WORLD)).toEqual(["Keep"]);
  });

  it("leaves out a row moved out of the area before it was reindexed", async () => {
    const { base, user } = await signedIn();
    await storeAll(base, [
      venue("Keep", 38.7, -9.1),
      venue("Moved", 38.71, -9.1),
    ]);
    const moved = (await rows(base)).find((r) => r.appleId === "Moved")!;
    await base.run((ctx) => ctx.db.patch(moved._id, { lat: 48.85, lng: 2.35 }));
    expect(await names(user, LISBON_BOX)).toEqual(["Keep"]);
  });

  it("finds places on both sides of the antimeridian", async () => {
    const { base, user } = await signedIn();
    await storeAll(base, [
      venue("East", 0, 179.9),
      venue("West", 0, -179.9),
      venue("Middle", 0, 0),
      venue("Wide", 0, 150),
      venue("Pacific", 0, -160),
    ]);
    expect(
      await names(user, { west: 170, south: -5, east: -170, north: 5 }),
    ).toEqual(["East", "West"]);
    expect(
      await names(user, { west: 170, south: -5, east: 190, north: 5 }),
    ).toEqual(["East", "West"]);
    expect(
      await names(user, { west: 190, south: -5, east: 210, north: 5 }),
    ).toEqual(["Pacific"]);
    expect(
      await names(user, { west: -190, south: -5, east: -170, north: 5 }),
    ).toEqual(["East", "West"]);
  });

  it("follows the index cursor past rows outside the box", async () => {
    const { base, user } = await signedIn();
    await base.run(async (ctx) => {
      const add = async (
        appleId: string,
        lat: number,
        lng: number,
        at: number,
      ) => {
        const row = {
          name: appleId,
          city: "Lisbon",
          lat,
          lng,
          appleId,
          status: "live" as const,
          addedAt: at,
        };
        await indexPlace(ctx, {
          _id: await ctx.db.insert("places", row),
          ...row,
        });
      };
      for (let i = 0; i < 1200; i++)
        await add(
          `D${i}`,
          38.700503 + (i % 40) / 10000000,
          -9.0996 + Math.floor(i / 40) / 10000000,
          i,
        );
      for (const n of [1, 2, 3])
        await add(`Target${n}`, 38.7005, -9.0996 + n / 100000000, -5000 - n);
    });
    expect(
      await names(user, {
        west: -9.099601,
        south: 38.700499,
        east: -9.099599,
        north: 38.700501,
      }),
    ).toEqual(["Target1", "Target2", "Target3"]);
  }, 60_000);

  it("answers the world box with every continent", async () => {
    const { base, user } = await signedIn();
    await storeAll(base, [
      venue("A", -33.9, 151.2),
      venue("B", 40.7, -74),
      venue("C", 51.5, -0.1),
      venue("D", 35.7, 139.7),
      venue("E", -22.9, -43.2),
    ]);
    expect(await names(user, WORLD)).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("rejects a box that is not degrees", async () => {
    const { user } = await signedIn();
    await expect(
      user.query(api.places.inArea, { box: { ...WORLD, west: Number.NaN } }),
    ).rejects.toThrow("finite");
    await expect(
      user.query(api.places.inArea, { box: { ...WORLD, south: 10, north: 5 } }),
    ).rejects.toThrow("south");
  });
});

async function seedIndexedPlaces(
  base: ReturnType<typeof newConvexTest>,
  places: ReturnType<typeof venue>[],
) {
  for (let i = 0; i < places.length; i += 50) {
    await base.run(async (ctx) => {
      for (const place of places.slice(i, i + 50)) {
        const row = {
          ...place,
          searchName: foldedSearchName(place.name),
          city: "Anywhere",
          status: "live" as const,
          addedAt: Date.now(),
        };
        const _id = await ctx.db.insert("places", row);
        await indexPlace(ctx, { _id, ...row });
      }
    });
  }
}

describe("places:inArea read limits", () => {
  it("answers wide and narrow boxes over a dense city and many cells", async () => {
    const base = newConvexTest({ transactionLimits: true });
    const userId = await base.run((ctx) => ctx.db.insert("users", {}));
    const user = base.withIdentity({ subject: `${userId}|session-1` });
    await seedIndexedPlaces(base, [
      ...Array.from({ length: 260 }, (_, i) =>
        venue(
          `SF${i}`,
          37.7 + (i % 20) / 200,
          -122.5 + Math.floor(i / 20) / 200,
        ),
      ),
      ...Array.from({ length: 1600 }, (_, i) => {
        const cell = Math.floor(i / 20);
        return venue(
          `E${i}`,
          -40 + (cell % 10) * 10 + (i % 5) / 50,
          2 + Math.floor(cell / 10) * 11 + Math.floor((i % 20) / 5) / 50,
        );
      }),
    ]);
    const count = async (box: typeof WORLD) =>
      (await user.query(api.places.inArea, { box })).places.length;
    expect(await count(WORLD)).toBe(300);
    expect(await count({ west: -45, south: -40, east: 45, north: 70 })).toBe(
      300,
    );
    expect(await count({ west: 0, south: -45, east: 80, north: 60 })).toBe(300);
    expect(
      await count({ west: -122.3, south: 37, east: -100, north: 50 }),
    ).toBe(0);
    expect(
      await count({ west: -123, south: 37.5, east: -122, north: 38 }),
    ).toBe(260);
  }, 180_000);
});

describe("places:curate", () => {
  it("refuses to edit catalog-only places", async () => {
    const base = newConvexTest();
    await base.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [catalogCafe("overture-a")],
    });
    const [row] = await rows(base);
    await expect(
      base.mutation(internal.places.curate, {
        id: row._id,
        kind: "drinks",
        features: ["rooftop"],
      }),
    ).rejects.toThrow("Only Discover places can be curated");
    expect(await rows(base)).toEqual([row]);
  });

  it("shows a bar inside a hotel as a bar with its features", async () => {
    const { base, user } = await signedIn();
    await base.mutation(internal.places.store, {
      city: "Lisbon",
      places: [{ ...cafe("H", "Hotel Rooftop"), category: "Hotel" }],
    });
    const [row] = await rows(base);
    await base.mutation(internal.places.curate, {
      id: row._id,
      kind: "drinks",
      features: ["rooftop", "in hotel", "rooftop"],
    });
    const [place] = await allPlaces(user);
    expect(place).not.toHaveProperty("category");
    expect(place.kinds).toEqual(["drinks"]);
    expect(place.features).toEqual(["rooftop", "in hotel"]);
    expect((await rows(base))[0].category).toBe("Hotel");

    await base.mutation(internal.places.curate, { id: row._id, kind: null });
    const [restored] = await allPlaces(user);
    expect(restored).toMatchObject({ category: "Hotel", kinds: ["stay"] });
  });

  it("leaves fields it is not given alone", async () => {
    const { base, user } = await signedIn();
    await base.mutation(internal.places.store, {
      city: "Lisbon",
      places: [{ ...cafe("C", "Corner Cafe"), category: "Cafe" }],
    });
    const [row] = await rows(base);
    await base.mutation(internal.places.curate, {
      id: row._id,
      features: ["terrace"],
    });
    await base.mutation(internal.places.curate, {
      id: row._id,
      cuisine: "coffee",
    });
    const [place] = await allPlaces(user);
    expect(place).toMatchObject({
      category: "Cafe",
      cuisine: "coffee",
      features: ["terrace"],
    });

    await base.mutation(internal.places.curate, { id: row._id, features: [] });
    expect((await rows(base))[0]).not.toHaveProperty("features");
  });

  it("rejects a place that no longer exists", async () => {
    const { base } = await signedIn();
    await base.mutation(internal.places.store, {
      city: "Lisbon",
      places: [cafe("G", "Gone Cafe")],
    });
    const [row] = await rows(base);
    await base.run((ctx) => ctx.db.delete(row._id));
    await expect(
      base.mutation(internal.places.curate, { id: row._id, kind: "drinks" }),
    ).rejects.toThrow();
  });
});

describe("places:store indexing", () => {
  it("indexes a row it inserts and leaves an existing row's point alone", async () => {
    const t = newConvexTest();
    await storeAll(t, [venue("A", 38.7, -9.1)]);
    const first = await indexed(t, (await rows(t))[0]._id);
    expect(first).toMatchObject({ coordinates: { latitude: 38.7 } });
    await storeAll(t, [venue("A", 10, 10)]);
    expect(await indexed(t, (await rows(t))[0]._id)).toEqual(first);
  });
});

describe("places:backfillSearchName", () => {
  it("keeps raw legacy results visible and folds curated names across bounded pages", async () => {
    vi.useFakeTimers();
    const { base, user } = await signedIn();
    const legacyId = await base.run(async (ctx) => {
      for (let i = 0; i < 55; i++) {
        await ctx.db.insert("places", {
          ...cafe(`legacy-${i}`, `Legacy Café ${i}`),
          city: "Lisbon",
          status: "live",
          addedAt: i,
        });
      }
      return await ctx.db.insert("places", {
        ...cafe("legacy-istanbul", "İstanbul Modern"),
        city: "Istanbul",
        status: "live",
        addedAt: 55,
      });
    });
    expect(
      await user.query(api.places.searchCatalog, { text: "Legacy" }),
    ).toHaveLength(20);
    await base.mutation(internal.places.backfillSearchName, { cursor: null });
    await base.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    const results = await user.query(api.places.searchCatalog, {
      text: "istanbul",
    });
    expect(results).toMatchObject([{ _id: legacyId, name: "İstanbul Modern" }]);
    expect(results[0]).not.toHaveProperty("searchName");
    const indexed = await rows(base);
    expect(indexed.every((row) => row.searchName !== undefined)).toBe(true);
    await base.mutation(internal.places.backfillSearchName, { cursor: null });
    await base.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect(await rows(base)).toEqual(indexed);
  });
});

describe("places:reindexPage", () => {
  it("finishes bounded status passes without paging through catalog rows", async () => {
    vi.useFakeTimers();
    const { base, user } = await signedIn();
    await base.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: Array.from({ length: 60 }, (_, i) => catalogCafe(`catalog-${i}`)),
    });
    await storeAll(base, [venue("Live", LISBON.lat, LISBON.lng)]);
    await base.mutation(internal.places.reindexPage, { cursor: null });
    await base.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    const reindexJobs = await base.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(reindexJobs).toHaveLength(1);
    expect(await names(user, LISBON_BOX)).toEqual(["Live"]);
  });

  it("indexes rows stored without it, across pages, and twice changes nothing", async () => {
    vi.useFakeTimers();
    const { base, user } = await signedIn();
    await base.run(async (ctx) => {
      for (let i = 0; i < 120; i++)
        await ctx.db.insert("places", {
          name: `R${i}`,
          city: "Lisbon",
          lat: 38.7,
          lng: -9.1 + i / 1000,
          appleId: `R${i}`,
          status: "live",
          addedAt: i,
        });
    });
    expect(await names(user, LISBON_BOX)).toEqual([]);
    await base.mutation(internal.places.reindexPage, { cursor: null });
    await base.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect(await names(user, LISBON_BOX)).toHaveLength(120);
    const before = await Promise.all(
      (await rows(base)).map((row) => indexed(base, row._id)),
    );
    await base.mutation(internal.places.reindexPage, { cursor: null });
    await base.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    const after = await Promise.all(
      (await rows(base)).map((row) => indexed(base, row._id)),
    );
    expect(after).toEqual(before);
    expect(await names(user, LISBON_BOX)).toHaveLength(120);
  }, 60_000);

  it("removes a hidden row from the index", async () => {
    const t = newConvexTest();
    await storeAll(t, [venue("A", 38.7, -9.1)]);
    const [row] = await rows(t);
    expect(await indexed(t, row._id)).not.toBeNull();
    await t.run((ctx) => ctx.db.patch(row._id, { status: "hidden" }));
    await t.mutation(internal.places.reindexPage, { cursor: null });
    expect(await indexed(t, row._id)).toBeNull();
  });
});

describe("places:addByName", () => {
  it("stores a name found in the city, skips one found far away, and is idempotent", async () => {
    await withApple({
      "Pastel Cafe": { lat: 38.71, lng: -9.13 },
      "Far Cafe": PORTO,
    });
    const t = newConvexTest();
    const args = {
      city: "Lisbon",
      names: ["Pastel Cafe", "Far Cafe", "Nowhere"],
      source: "https://example.com/reel",
    };
    const first = await t.action(internal.places.addByName, args);
    expect(first).toEqual({
      added: 1,
      existing: 0,
      conflicts: 0,
      missed: ["Far Cafe", "Nowhere"],
    });
    const second = await t.action(internal.places.addByName, args);
    expect(second).toEqual({
      added: 0,
      existing: 1,
      conflicts: 0,
      missed: ["Far Cafe", "Nowhere"],
    });
    expect(await rows(t)).toMatchObject([
      {
        name: "Pastel Cafe",
        city: "Lisbon",
        appleId: "ID-Pastel Cafe",
        sources: [{ url: "https://example.com/reel" }],
      },
    ]);
  });

  it("keeps a branch of the named venue, skips another venue Apple offers instead, and drops blank lines", async () => {
    await withApple({
      "Pastl Cafe": { lat: 38.71, lng: -9.13, label: "Other Bar" },
      "Time Out Market": {
        lat: 38.707,
        lng: -9.146,
        label: "Time Out Market Lisboa",
      },
    });
    const t = newConvexTest();
    const report = await t.action(internal.places.addByName, {
      city: "Lisbon",
      names: ["Pastl Cafe", "  ", " Time Out Market "],
    });
    expect(report).toEqual({
      added: 1,
      existing: 0,
      conflicts: 0,
      missed: ["Pastl Cafe"],
    });
    expect(await rows(t)).toMatchObject([
      { name: "Time Out Market", appleId: "ID-Time Out Market Lisboa" },
    ]);
  });

  it("rejects an empty city and more than 100 names", async () => {
    await withApple({});
    const t = newConvexTest();
    await expect(
      t.action(internal.places.addByName, { city: " ", names: ["x"] }),
    ).rejects.toThrow("city is empty");
    await expect(
      t.action(internal.places.addByName, {
        city: "Lisbon",
        names: Array.from({ length: 101 }, (_, i) => `n${i}`),
      }),
    ).rejects.toThrow("at most 100");
  });

  it("fails rather than reporting misses when Apple is unavailable", async () => {
    await withApple({ Busy: { lat: 38.71, lng: -9.13, status: 429 } });
    const t = newConvexTest();
    await expect(
      t.action(internal.places.addByName, { city: "Lisbon", names: ["Busy"] }),
    ).rejects.toThrow("Apple Maps is unavailable");
    expect(await rows(t)).toEqual([]);
  });
});

describe("places:importGoogleMapsList", () => {
  it("throws when the link is not a list", async () => {
    await withApple({});
    fetchGoogleMapsList.mockResolvedValue(undefined);
    await expect(
      newConvexTest().action(internal.placesImport.importGoogleMapsList, {
        city: "Lisbon",
        url: "https://example.com",
      }),
    ).rejects.toThrow("not a Google Maps list");
  });

  it("lists an Apple miss, a place without a point, a far match and another venue as missed", async () => {
    await withApple({
      Found: { lat: 38.71, lng: -9.13 },
      Drifted: { lat: 38.75, lng: -9.13 },
      Renamed: { lat: 38.7101, lng: -9.1301, label: "Other Bar" },
    });
    fetchGoogleMapsList.mockResolvedValue({
      placeList: [
        { name: "Found", lat: 38.71, lng: -9.13 },
        { name: "Unknown", lat: 38.7, lng: -9.1 },
        { name: "No point" },
        { name: "Drifted", lat: 38.71, lng: -9.13 },
        { name: "Renamed", lat: 38.71, lng: -9.13 },
      ],
    });
    const t = newConvexTest();
    const report = await t.action(internal.placesImport.importGoogleMapsList, {
      city: "Lisbon",
      url: "https://maps.app.goo.gl/x",
    });
    expect(report).toEqual({
      added: 1,
      existing: 0,
      conflicts: 0,
      missed: ["Unknown", "No point", "Drifted", "Renamed"],
    });
    expect(await rows(t)).toMatchObject([
      { name: "Found", sources: [{ url: "https://maps.app.goo.gl/x" }] },
    ]);
  });

  it("fails rather than reporting misses when Apple is unavailable", async () => {
    await withApple({ Busy: { lat: 38.71, lng: -9.13, status: 503 } });
    fetchGoogleMapsList.mockResolvedValue({
      placeList: [{ name: "Busy", lat: 38.71, lng: -9.13 }],
    });
    await expect(
      newConvexTest().action(internal.placesImport.importGoogleMapsList, {
        city: "Lisbon",
        url: "https://maps.app.goo.gl/x",
      }),
    ).rejects.toThrow("Apple Maps is unavailable");
  });
});
