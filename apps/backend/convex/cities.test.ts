import { visibleSave } from "./model/placeRemovals";
// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

import { insertSave, newConvexTest, patchSave } from "./test.setup";
import { api } from "./_generated/api";
import { readyCitySaves } from "./items";
import { toPlanSource } from "./tripData";
import type { Id } from "./_generated/dataModel";

type Save = {
  title: string;
  cities?: string[];
  status?: "ready" | "processing" | "failed";
  heroImageUrl?: string;
  placePins?: {
    name: string;
    lat: number;
    lng: number;
    city?: string;
    appleId?: string;
  }[];
};

async function setup(
  options: { pro?: boolean; transactionLimits?: boolean } = {},
) {
  const base = newConvexTest({ transactionLimits: options.transactionLimits });
  const seeded = await base.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {});
    const otherId = await ctx.db.insert("users", {});
    if (options.pro !== false) {
      await ctx.db.insert("subscriptions", {
        userId,
        status: "pro",
        expiresAt: Date.now() + 60_000,
        updatedAt: Date.now(),
      });
    }
    return { userId, otherId };
  });
  const t = base.withIdentity({ subject: `${seeded.userId}|session-1` });
  const save = (userId: string, s: Save): Promise<Id<"items">> =>
    base.run(async (ctx) => {
      return await insertSave(ctx, {
        userId,
        type: "link",
        status: s.status ?? "ready",
        title: s.title,
        cities: s.cities,
        heroImageUrl: s.heroImageUrl,
        placePins: s.placePins ?? [{ name: s.title, lat: 38.7, lng: -9.1 }],
        tags: [],
        searchText: s.title,
      });
    });
  return { base, t, save, ...seeded };
}

describe("listCities", () => {
  it("counts five mapped places in one reel, deduplicates repeat saves, and excludes unlocated saves", async () => {
    const { t, save, userId } = await setup();
    const placePins = ["PNY", "Blend", "Bomaye", "Micho", "El Nopal"].map(
      (name, i) => ({ name, lat: 48.86 + i / 1000, lng: 2.35 }),
    );
    await save(userId, {
      title: "Five restaurants",
      cities: ["Paris"],
      placePins,
    });
    await save(userId, {
      title: "Another reel",
      cities: ["Paris"],
      placePins: [placePins[0]],
    });
    await save(userId, {
      title: "No coordinates yet",
      cities: ["Paris"],
      placePins: [],
    });
    expect(await t.query(api.items.listCities, {})).toEqual([
      { city: "Paris", count: 3, placeCount: 5, cover: null },
    ]);
  });
  it("counts the city's places marked We went", async () => {
    const { base, t, save, userId } = await setup();
    const itemId = await save(userId, {
      title: "Three spots",
      cities: ["Paris"],
      placePins: ["Café Kitsuné", "Blend", "Micho"].map((name, i) => ({
        name,
        lat: 48.86 + i / 1000,
        lng: 2.35,
      })),
    });
    await save(userId, { title: "Porto", cities: ["Porto"] });
    await base.run(async (ctx) => {
      for (const [key, name] of [
        ["cafekitsune", "Café Kitsuné"],
        ["blend", "Blend"],
        ["elsewhere", "Elsewhere"],
      ]) {
        await ctx.db.insert("placeVisits", {
          userId,
          key,
          name,
          itemId,
          visitedAt: 1,
        });
      }
    });
    expect(await t.query(api.items.listCities, {})).toEqual([
      { city: "Paris", count: 1, placeCount: 3, visitedCount: 2, cover: null },
      { city: "Porto", count: 1, placeCount: 1, cover: null },
    ]);
  });

  it("counts a mark only in the city where it was made", async () => {
    const { t, save, userId } = await setup();
    const parisId = await save(userId, {
      title: "Paris burgers",
      cities: ["Paris"],
      placePins: [
        { name: "Shake Shack", lat: 48.8738, lng: 2.295, appleId: "P-1" },
      ],
    });
    await save(userId, {
      title: "London eats",
      cities: ["London"],
      placePins: [
        { name: "Shake Shack", lat: 51.5117, lng: -0.1233, appleId: "L-1" },
        { name: "Dishoom", lat: 51.5124, lng: -0.1269 },
      ],
    });

    await t.mutation(api.placeVisits.setVisited, {
      itemId: parisId,
      name: "Shake Shack",
      visited: true,
      spot: { lat: 48.8738, lng: 2.295, appleId: "P-1" },
    });

    expect(await t.query(api.items.listCities, {})).toEqual([
      { city: "London", count: 1, placeCount: 2, cover: null },
      { city: "Paris", count: 1, placeCount: 1, visitedCount: 1, cover: null },
    ]);
  });

  it("counts one branch of a chain, not its namesake across town", async () => {
    const { t, save, userId } = await setup();
    const itemId = await save(userId, {
      title: "Tokyo coffee",
      cities: ["Tokyo"],
      placePins: [
        { name: "Blue Bottle Coffee", lat: 35.6467, lng: 139.71, appleId: "A" },
        { name: "Blue Bottle Coffee", lat: 35.6737, lng: 139.71, appleId: "B" },
      ],
    });

    await t.mutation(api.placeVisits.setVisited, {
      itemId,
      name: "Blue Bottle Coffee",
      visited: true,
      spot: { lat: 35.6467, lng: 139.71, appleId: "A" },
    });

    expect(await t.query(api.items.listCities, {})).toEqual([
      { city: "Tokyo", count: 1, placeCount: 2, visitedCount: 1, cover: null },
    ]);
  });

  it("keeps a venue visited when a newer save names it differently, and takes it back from there", async () => {
    const { t, save, userId } = await setup();
    const olderId = await save(userId, {
      title: "Austin BBQ",
      cities: ["Austin"],
      placePins: [
        { name: "Franklin BBQ", lat: 30.2701, lng: -97.7313, appleId: "X" },
      ],
    });
    await t.mutation(api.placeVisits.setVisited, {
      itemId: olderId,
      name: "Franklin BBQ",
      visited: true,
      spot: { lat: 30.2701, lng: -97.7313, appleId: "X" },
    });
    const newerId = await save(userId, {
      title: "Austin brisket",
      cities: ["Austin"],
      placePins: [
        {
          name: "Franklin Barbecue",
          lat: 30.2702,
          lng: -97.7312,
          appleId: "X",
        },
      ],
    });
    expect(await t.query(api.items.listCities, {})).toEqual([
      { city: "Austin", count: 2, placeCount: 1, visitedCount: 1, cover: null },
    ]);

    await t.mutation(api.placeVisits.setVisited, {
      itemId: newerId,
      name: "Franklin Barbecue",
      visited: false,
      spot: { lat: 30.2702, lng: -97.7312, appleId: "X" },
    });
    expect(await t.query(api.items.listCities, {})).toEqual([
      { city: "Austin", count: 2, placeCount: 1, cover: null },
    ]);
  });

  it("groups spellings, orders by count then name, and picks the newest cover", async () => {
    const { t, save, userId, otherId } = await setup();
    await save(userId, {
      title: "a",
      cities: ["Lisbon"],
      heroImageUrl: "https://img/old.jpg",
    });
    await save(userId, { title: "b", cities: [" lisbon "] });
    await save(userId, {
      title: "c",
      cities: ["Lisbon"],
      heroImageUrl: "https://img/new.jpg",
    });
    await save(userId, { title: "d", cities: ["Porto"] });
    await save(userId, { title: "e", cities: ["Faro"] });
    await save(userId, {
      title: "f",
      cities: ["Lisbon"],
      status: "processing",
    });
    await save(userId, { title: "g", cities: ["Lisbon"], status: "failed" });
    await save(userId, { title: "h", cities: ["Madrid", "Madrid"] });
    await save(otherId, { title: "x", cities: ["Rome", "Rome", "Lisbon"] });

    expect(await t.query(api.items.listCities, {})).toEqual([
      { city: "Lisbon", count: 3, placeCount: 3, cover: "https://img/new.jpg" },
      { city: "Faro", count: 1, placeCount: 1, cover: null },
      { city: "Madrid", count: 1, placeCount: 1, cover: null },
      { city: "Porto", count: 1, placeCount: 1, cover: null },
    ]);
  });

  it("gives two cities from one reel different covers when another photo exists", async () => {
    const { t, save, userId } = await setup();
    await save(userId, {
      title: "Sintra palace",
      cities: ["Sintra"],
      heroImageUrl: "https://img/sintra.jpg",
    });
    await save(userId, {
      title: "Lisbon and a day in Sintra",
      cities: ["Lisbon", "Sintra"],
      heroImageUrl: "https://img/both.jpg",
    });
    await save(userId, { title: "Alfama", cities: ["Lisbon"] });

    const covers = Object.fromEntries(
      (await t.query(api.items.listCities, {})).map((c) => [c.city, c.cover]),
    );
    expect(covers).toEqual({
      Lisbon: "https://img/both.jpg",
      Sintra: "https://img/sintra.jpg",
    });
  });

  it("prefers a photo no earlier city shows, and repeats one only when a city has no other", async () => {
    const { t, save, userId } = await setup();
    await save(userId, {
      title: "Day trip",
      cities: ["Lisbon", "Sintra"],
      heroImageUrl: "https://img/both.jpg",
    });
    await save(userId, {
      title: "Lisbon only",
      cities: ["Lisbon"],
      heroImageUrl: "https://img/lisbon.jpg",
      placePins: [
        { name: "A", lat: 38.7, lng: -9.1 },
        { name: "B", lat: 38.71, lng: -9.1 },
      ],
    });

    const covers = Object.fromEntries(
      (await t.query(api.items.listCities, {})).map((c) => [c.city, c.cover]),
    );
    expect(covers).toEqual({
      Lisbon: "https://img/lisbon.jpg",
      Sintra: "https://img/both.jpg",
    });
  });

  it("prefers a photo from a save naming only that city over a newer shared one", async () => {
    const { t, save, userId } = await setup();
    await save(userId, {
      title: "Sintra palace",
      cities: ["Sintra"],
      heroImageUrl: "https://img/sintra.jpg",
    });
    await save(userId, {
      title: "Day trip",
      cities: ["Lisbon", "Sintra"],
      heroImageUrl: "https://img/both.jpg",
    });
    await save(userId, {
      title: "Lisbon only",
      cities: ["Lisbon"],
      heroImageUrl: "https://img/lisbon.jpg",
    });

    const covers = Object.fromEntries(
      (await t.query(api.items.listCities, {})).map((c) => [c.city, c.cover]),
    );
    // Newest first alone would hand Sintra the unshown, newer both.jpg.
    expect(covers).toEqual({
      Lisbon: "https://img/lisbon.jpg",
      Sintra: "https://img/sintra.jpg",
    });
  });

  it("moves a later city to the next photo when an earlier city already shows the first", async () => {
    const { t, save, userId } = await setup();
    await save(userId, {
      title: "Older trip",
      cities: ["Lisbon", "Sintra", "Tomar"],
      heroImageUrl: "https://img/older.jpg",
    });
    await save(userId, {
      title: "Newer trip",
      cities: ["Lisbon", "Sintra"],
      heroImageUrl: "https://img/newer.jpg",
    });

    const covers = Object.fromEntries(
      (await t.query(api.items.listCities, {})).map((c) => [c.city, c.cover]),
    );
    // No pin carries a city, so all three tie and sort by name. Lisbon takes
    // the newer photo; Sintra, with the same two to choose from,
    // takes the one Lisbon doesn't show; Tomar has only an already-shown photo
    // and repeats it rather than go blank.
    expect(covers).toEqual({
      Lisbon: "https://img/newer.jpg",
      Sintra: "https://img/older.jpg",
      Tomar: "https://img/older.jpg",
    });
  });

  it("covers cities from stored photos, skipping one whose file is gone", async () => {
    const { base, t, userId } = await setup();
    const photoSave = (title: string, cities: string[], gone = false) =>
      base.run(async (ctx) => {
        const storageId = await ctx.storage.store(new Blob([title]));
        const url = await ctx.storage.getUrl(storageId);
        if (gone) await ctx.storage.delete(storageId);
        await insertSave(ctx, {
          userId,
          type: "link",
          status: "ready",
          title,
          cities,
          storageId,
          placePins: [{ name: title, lat: 38.7, lng: -9.1 }],
          tags: [],
          searchText: title,
        });
        return url;
      });
    const coast = await photoSave("Coast", ["Faro", "Lagos"]);
    const trip = await photoSave("Trip", ["Lisbon", "Sintra"]);
    const older = await photoSave("Older Lisbon", ["Lisbon"]);
    await photoSave("Newest Lisbon", ["Lisbon"], true);

    const covers = Object.fromEntries(
      (await t.query(api.items.listCities, {})).map((c) => [c.city, c.cover]),
    );
    expect(new Set([coast, trip, older]).size).toBe(3);
    expect(covers).toEqual({
      Faro: coast,
      Lagos: coast,
      Lisbon: older,
      Sintra: trip,
    });
  });

  it("creates separate city entries for one reel and counts only each city's places", async () => {
    const { base, t, save, userId } = await setup();
    const lisbon = { name: "Cafe", lat: 38.72, lng: -9.1, city: "Lisbon" };
    const porto = { name: "Tower", lat: 41.15, lng: -8.6, city: "Porto" };
    const id = await save(userId, {
      title: "Portugal reel",
      cities: ["Lisbon", "Porto"],
      placePins: [lisbon, porto],
    });
    expect(await t.query(api.items.listCities, {})).toEqual([
      { city: "Lisbon", count: 1, placeCount: 1, cover: null },
      { city: "Porto", count: 1, placeCount: 1, cover: null },
    ]);
    for (const [city, pin] of [
      ["Lisbon", lisbon],
      ["Porto", porto],
    ] as const) {
      const items = await t.query(api.items.listCityItems, { city });
      expect(items).toHaveLength(1);
      expect(items[0].placePins).toEqual([pin]);
      const source = await base.run(async (ctx) => {
        const item = await ctx.db.get(id);
        if (!item) throw new Error("Missing fixture");
        return toPlanSource(await visibleSave(ctx, item), city);
      });
      expect(source.pins).toEqual([
        { name: pin.name, lat: pin.lat, lng: pin.lng },
      ]);
      expect(source.places).toEqual([pin.name]);
    }
  });

  it("takes from a multi-city save only the places labelled with the planned city", async () => {
    const { base, userId } = await setup();
    const source = await base.run(async (ctx) => {
      const id = await insertSave(ctx, {
        userId,
        type: "link",
        status: "ready",
        title: "Two cities",
        cities: ["Paris", "Lisbon"],
        places: ["Micho, Paris", "Taberna, Lisbon", "Unassigned Cafe"],
        tags: [],
        searchText: "Two cities",
      });
      return toPlanSource((await ctx.db.get(id))!, "Lisbon");
    });
    expect(source.places).toEqual(["Taberna, Lisbon"]);
  });

  it("keeps legacy multi-city saves reachable without putting unknown-city pins in both cities", async () => {
    const { t, save, userId } = await setup({ transactionLimits: true });
    const itemId = await save(userId, {
      title: "Old reel",
      cities: ["Lisbon", "Porto"],
      placePins: [{ name: "Unknown city", lat: 38.7, lng: -9.1 }],
    });
    await t.run((ctx) =>
      ctx.db.insert("placeVisits", {
        userId,
        key: "unknowncity",
        name: "Unknown city",
        itemId,
        visitedAt: 1,
      }),
    );
    const cities = await t.run((ctx) =>
      ctx.runQuery(
        api.items.listCities,
        {},
        {
          transactionLimits: { documentsRead: 2 },
        },
      ),
    );
    expect(cities).toEqual([
      { city: "Lisbon", count: 1, placeCount: 0, cover: null },
      { city: "Porto", count: 1, placeCount: 0, cover: null },
    ]);
    expect(
      (await t.query(api.items.listCityItems, { city: "Porto" }))[0].placePins,
    ).toEqual([]);
  });

  it("refuses unauthenticated callers", async () => {
    const { base } = await setup();
    await expect(base.query(api.items.listCities, {})).rejects.toThrow();
  });

  it("keeps the legacy save count positive before pins arrive and reports pins separately", async () => {
    const { base, t, save, userId } = await setup();
    const id = await save(userId, {
      title: "Paris reel",
      cities: ["Paris"],
      placePins: [],
    });
    expect(await t.query(api.items.listCities, {})).toEqual([
      { city: "Paris", count: 1, placeCount: 0, cover: null },
    ]);
    await base.run(async (ctx) => {
      await patchSave(ctx, id, {
        placePins: [
          { name: "Micho", lat: 48.866, lng: 2.337 },
          { name: "PNY", lat: 48.864, lng: 2.363 },
        ],
      });
    });
    expect(await t.query(api.items.listCities, {})).toEqual([
      { city: "Paris", count: 1, placeCount: 2, cover: null },
    ]);
  });
});

describe("readyCitySaves", () => {
  it("finds an older city's saves behind newer saves with long readings", async () => {
    const { base, save, userId } = await setup();
    const lisbon = await save(userId, {
      title: "Old Lisbon",
      cities: ["Lisbon"],
    });
    const content = "x".repeat(100_000);
    for (let batch = 0; batch < 5; batch += 1) {
      await base.run(async (ctx) => {
        for (let i = 0; i < 20; i += 1) {
          await insertSave(ctx, {
            userId,
            type: "link",
            status: "ready",
            title: "Paris",
            cities: ["Paris"],
            content,
            tags: [],
            searchText: "Paris",
          });
        }
      });
    }

    const saves = await base.run((ctx) =>
      readyCitySaves(ctx, userId, "Lisbon"),
    );
    expect(saves.map((item) => item._id)).toEqual([lisbon]);
  });
});

describe("listCityItems", () => {
  it("stops reading a city's saves at the read budget, newest first", async () => {
    const { base, t, userId } = await setup({ transactionLimits: true });
    const content = "x".repeat(100_000);
    for (let batch = 0; batch < 10; batch += 1) {
      await base.run(async (ctx) => {
        for (let i = 0; i < 20; i += 1) {
          const title = `Long ${batch * 20 + i}`;
          await insertSave(ctx, {
            userId,
            type: "link",
            status: "ready",
            title,
            cities: ["Lisbon"],
            content,
            tags: [],
            searchText: title,
          });
        }
      });
    }

    const items = await t.query(api.items.listCityItems, { city: "Lisbon" });
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThan(200);
    expect(items[0].title).toBe("Long 199");
  });

  it("returns only the caller's ready saves in that city, newest first", async () => {
    const { t, save, userId, otherId } = await setup();
    const first = await save(userId, { title: "first", cities: ["Lisbon"] });
    const second = await save(userId, { title: "second", cities: ["lisbon"] });
    await save(userId, { title: "porto", cities: ["Porto"] });
    await save(userId, {
      title: "busy",
      cities: ["Lisbon"],
      status: "processing",
    });
    await save(otherId, { title: "theirs", cities: ["Lisbon"] });

    const items = await t.query(api.items.listCityItems, { city: "Lisbon" });
    expect(items.map((item) => item._id)).toEqual([second, first]);
  });
});

describe("ensureCitySpace", () => {
  it("creates the space once and files nothing into it", async () => {
    const { base, t, save, userId } = await setup();
    await save(userId, { title: "a", cities: ["Lisbon"] });

    const spaceId = await t.mutation(api.spaces.ensureCitySpace, {
      city: "Lisbon",
    });
    const again = await t.mutation(api.spaces.ensureCitySpace, {
      city: "Lisbon",
    });
    expect(again).toBe(spaceId);

    const { spaces, filed } = await base.run(async (ctx) => ({
      spaces: await ctx.db.query("spaces").collect(),
      filed: await ctx.db.query("spaceItems").collect(),
    }));
    expect(spaces).toMatchObject([{ userId, name: "Lisbon", dynamic: false }]);
    expect(filed).toEqual([]);
  });

  it("reuses the city's space whatever its spelling", async () => {
    const { base, t, save, userId } = await setup();
    await save(userId, { title: "a", cities: ["Lisbon"] });
    const spaceId = await base.run((ctx) =>
      ctx.db.insert("spaces", { userId, name: "lisbon", dynamic: false }),
    );
    expect(
      await t.mutation(api.spaces.ensureCitySpace, { city: " LISBON " }),
    ).toBe(spaceId);
    const spaces = await base.run((ctx) =>
      ctx.db
        .query("spaces")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
    );
    expect(spaces).toHaveLength(1);
  });

  it("creates no space for a city with no ready saves", async () => {
    const { base, t, save, userId } = await setup();
    await save(userId, {
      title: "a",
      cities: ["Lisbon"],
      status: "processing",
    });
    await expect(
      t.mutation(api.spaces.ensureCitySpace, { city: "Lisbon" }),
    ).rejects.toThrow(/city_empty/);
    const spaces = await base.run((ctx) =>
      ctx.db
        .query("spaces")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
    );
    expect(spaces).toHaveLength(0);
  });

  it("refuses a non-Pro caller", async () => {
    const { t, save, userId } = await setup({ pro: false });
    await save(userId, { title: "a", cities: ["Lisbon"] });
    await expect(
      t.mutation(api.spaces.ensureCitySpace, { city: "Lisbon" }),
    ).rejects.toThrow();
  });

  it("refuses unauthenticated callers", async () => {
    const { base } = await setup();
    await expect(
      base.mutation(api.spaces.ensureCitySpace, { city: "Lisbon" }),
    ).rejects.toThrow();
  });
});
