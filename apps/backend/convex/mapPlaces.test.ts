// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

import { insertSave, newConvexTest } from "./test.setup";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

type Pin = {
  name: string;
  lat: number;
  lng: number;
  city?: string;
  appleId?: string;
  category?: string;
  cuisine?: "coffee" | "burger";
};

async function setup() {
  const base = newConvexTest();
  const { userId, otherId } = await base.run(async (ctx) => ({
    userId: await ctx.db.insert("users", {}),
    otherId: await ctx.db.insert("users", {}),
  }));
  const t = base.withIdentity({ subject: `${userId}|session-1` });
  const save = (
    owner: string,
    placePins: Pin[],
    options: {
      tags?: string[];
      status?: "ready" | "processing";
      photo?: boolean;
      heroImageUrl?: string;
      cities?: string[];
    } = {},
  ) =>
    base.run(async (ctx) => {
      return await insertSave(ctx, {
        userId: owner,
        type: options.photo ? "image" : "link",
        status: options.status ?? "ready",
        title: "A reel",
        placePins,
        tags: options.tags ?? [],
        searchText: "A reel",
        ...(options.photo
          ? { storageId: await ctx.storage.store(new Blob(["photo"])) }
          : {}),
        ...(options.heroImageUrl ? { heroImageUrl: options.heroImageUrl } : {}),
        ...(options.cities ? { cities: options.cities } : {}),
      });
    });
  const photoUrl = (itemId: Id<"items">) =>
    base.run(async (ctx) => {
      const item = await ctx.db.get(itemId);
      return item?.storageId ? await ctx.storage.getUrl(item.storageId) : null;
    });
  return { t, save, photoUrl, userId, otherId };
}

describe("listMapPlaces", () => {
  it("returns every pin across cities with its kinds, and only the caller's ready saves", async () => {
    const { t, save, userId, otherId } = await setup();
    const austin = await save(
      userId,
      [
        {
          name: "Tiny Pies",
          lat: 30.26,
          lng: -97.74,
          city: "Austin",
          appleId: "I1",
          category: "Bakery",
        },
        { name: "Zilker Park", lat: 30.27, lng: -97.77, category: "Park" },
      ],
      { tags: ["date night"] },
    );
    const paris = await save(userId, [
      { name: "Le Bar", lat: 48.86, lng: 2.35, category: "Nightlife" },
    ]);
    await save(userId, [{ name: "Unread", lat: 1, lng: 1 }], {
      status: "processing",
    });
    await save(otherId, [{ name: "Not mine", lat: 2, lng: 2 }]);

    const places = await t.query(api.mapPlaces.listMapPlaces, {});
    expect(places).toEqual([
      {
        itemId: paris,
        name: "Le Bar",
        lat: 48.86,
        lng: 2.35,
        category: "Nightlife",
        kinds: ["drinks"],
      },
      {
        itemId: austin,
        name: "Tiny Pies",
        lat: 30.26,
        lng: -97.74,
        city: "Austin",
        appleId: "I1",
        category: "Bakery",
        kinds: ["dessert", "dateNight"],
      },
      {
        itemId: austin,
        name: "Zilker Park",
        lat: 30.27,
        lng: -97.77,
        category: "Park",
        kinds: ["dateNight", "activities"],
      },
    ]);
  });

  it("gives a pin with no city the only city its save names", async () => {
    const { t, save, userId } = await setup();
    await save(
      userId,
      [
        { name: "Zilker Park", lat: 30.27, lng: -97.77 },
        { name: "Salt Lick", lat: 30.13, lng: -98.01, city: "Driftwood" },
      ],
      { cities: ["Austin"] },
    );
    const places = await t.query(api.mapPlaces.listMapPlaces, {});
    expect(places.map((place) => [place.name, place.city])).toEqual([
      ["Zilker Park", "Austin"],
      ["Salt Lick", "Driftwood"],
    ]);
  });

  it.each([{ cities: ["Lisbon", "Porto"] }, { cities: [] }, {}])(
    "leaves a pin with no city alone when its save names $cities",
    async (options) => {
      const { t, save, userId } = await setup();
      await save(userId, [{ name: "Time Out", lat: 38.7, lng: -9.1 }], options);
      const places = await t.query(api.mapPlaces.listMapPlaces, {});
      expect(places).toHaveLength(1);
      expect(places[0]).not.toHaveProperty("city");
    },
  );

  it("names no city for a venue whose saves put it in different ones", async () => {
    const { t, save, userId } = await setup();
    const pin = { name: "Time Out Market", lat: 40.7033, lng: -73.9917 };
    await save(userId, [pin], { cities: ["Brooklyn"] });
    await save(userId, [pin], { cities: ["New York"] });
    await save(userId, [pin], { cities: ["New York"] });
    const places = await t.query(api.mapPlaces.listMapPlaces, {});
    expect(places).toHaveLength(1);
    expect(places[0]).not.toHaveProperty("city");
  });

  it.each([{ cities: ["Austin", "Dallas"] }, {}])(
    "leaves a venue with no city when its newest save names $cities, even if an older save gave it one",
    async (options) => {
      const { t, save, userId } = await setup();
      const pin = { name: "Zilker Park", lat: 30.27, lng: -97.77 };
      await save(userId, [{ ...pin, city: "Austin" }]);
      const newer = await save(userId, [pin], options);
      const places = await t.query(api.mapPlaces.listMapPlaces, {});
      expect(places.map((place) => place.itemId)).toEqual([newer]);
      expect(places[0]).not.toHaveProperty("city");
    },
  );

  it("keeps the city of a venue saved twice when its saves agree or the pin has its own", async () => {
    const { t, save, userId } = await setup();
    const pool = { name: "Barton Springs", lat: 30.2641, lng: -97.7713 };
    const lick = { name: "Salt Lick", lat: 30.13, lng: -98.01 };
    await save(userId, [pool, lick], { cities: ["Austin"] });
    await save(userId, [pool, { ...lick, city: "Driftwood" }], {
      cities: ["austin"],
    });
    const places = await t.query(api.mapPlaces.listMapPlaces, {});
    expect(places.map((place) => [place.name, place.city])).toEqual([
      ["Barton Springs", "austin"],
      ["Salt Lick", "Driftwood"],
    ]);
  });

  it("shows a spot saved twice once, with the newest save and both saves' kinds", async () => {
    const { t, save, userId } = await setup();
    const pin = { name: "Café Uno", lat: 40.7, lng: -74 };
    await save(userId, [pin], { tags: ["coffee"] });
    const newer = await save(userId, [pin], { tags: ["dessert"] });
    expect(await t.query(api.mapPlaces.listMapPlaces, {})).toEqual([
      { ...pin, itemId: newer, kinds: ["coffee", "dessert"] },
    ]);
  });

  it("groups nearby branches at the identified pin without changing other saves or map order", async () => {
    const { t, save, photoUrl, userId, otherId } = await setup();
    const pin = { name: "Cafe Uno", lat: 38.7, lng: -9.14 };
    const branch = {
      ...pin,
      name: "Café Uno",
      lat: 38.702,
      appleId: "B",
      category: "Cafe",
    };
    const park = { name: "Park", lat: 38.71, lng: -9.12 };
    await save(userId, [{ ...park, appleId: "P", category: "Park" }]);
    const newer = await save(userId, [pin, park, branch], {
      photo: true,
      cities: ["Lisbon"],
    });
    await save(otherId, [{ ...branch, city: "Private" }]);
    const imageUrl = await photoUrl(newer);
    expect(imageUrl).toMatch(/^https?:\/\//);
    expect(await t.query(api.mapPlaces.listMapPlaces, {})).toEqual([
      { ...branch, itemId: newer, imageUrl, city: "Lisbon", kinds: ["coffee"] },
      {
        ...park,
        appleId: "P",
        category: "Park",
        itemId: newer,
        imageUrl,
        city: "Lisbon",
        kinds: ["activities"],
      },
    ]);
  });

  it("keeps a category an older save found when the newest one has none", async () => {
    const { t, save, userId } = await setup();
    const pin = { name: "Le Bar", lat: 48.86, lng: 2.35 };
    await save(userId, [{ ...pin, category: "Nightlife" }]);
    const newer = await save(userId, [pin]);
    expect(await t.query(api.mapPlaces.listMapPlaces, {})).toEqual([
      { ...pin, itemId: newer, category: "Nightlife", kinds: ["drinks"] },
    ]);
  });

  it.each([false, true])(
    "keeps the city count when only the middle branch has an ID (reversed: %s)",
    async (reverse) => {
      const { t, save, userId } = await setup();
      const first = { name: "Cafe Uno", lat: 38.7, lng: -9.14 };
      const middle = { ...first, lat: 38.702, appleId: "B", category: "Cafe" };
      const last = { ...first, lat: 38.704 };
      const pins = reverse ? [last, middle, first] : [first, middle, last];
      const itemId = await save(userId, pins, {
        cities: ["Lisbon"],
        tags: ["dessert"],
      });
      expect(await t.query(api.items.listCities, {})).toMatchObject([
        { city: "Lisbon", placeCount: 2 },
      ]);
      expect(await t.query(api.mapPlaces.listMapPlaces, {})).toEqual([
        { ...middle, itemId, city: "Lisbon", kinds: ["coffee", "dessert"] },
        { ...pins[2], itemId, city: "Lisbon", kinds: ["dessert"] },
      ]);
    },
  );

  it("merges one venue saved under two names, and keeps two branches of one name apart", async () => {
    const { t, save, userId } = await setup();
    await save(userId, [
      { name: "Cloud Gate", lat: 41.8827, lng: -87.6233, appleId: "BEAN" },
      { name: "Joe's", lat: 41.89, lng: -87.63, appleId: "JOE1" },
    ]);
    const newer = await save(
      userId,
      [
        { name: "The Bean", lat: 41.8829, lng: -87.6235, appleId: "BEAN" },
        { name: "Joe's", lat: 41.8902, lng: -87.6302, appleId: "JOE2" },
      ],
      { tags: ["date night"] },
    );
    const places = await t.query(api.mapPlaces.listMapPlaces, {});
    expect(places.map((place) => [place.name, place.itemId])).toEqual([
      ["The Bean", newer],
      ["Joe's", newer],
      ["Joe's", expect.any(String)],
    ]);
    expect(places[0].kinds).toEqual(["dateNight"]);
  });

  it("joins a later pin under a venue's other name even without an Apple id", async () => {
    const { t, save, userId } = await setup();
    await save(userId, [{ name: "The Bean", lat: 41.8829, lng: -87.6235 }]);
    await save(userId, [
      { name: "The Bean", lat: 41.8827, lng: -87.6233, appleId: "BEAN" },
    ]);
    await save(userId, [
      { name: "Cloud Gate", lat: 41.8827, lng: -87.6233, appleId: "BEAN" },
    ]);
    const places = await t.query(api.mapPlaces.listMapPlaces, {});
    expect(places.map((place) => place.name)).toEqual(["Cloud Gate"]);
  });

  it("returns a pin's cuisine and lets it pick the kind", async () => {
    const { t, save, userId } = await setup();
    await save(
      userId,
      [
        {
          name: "Lucy's",
          lat: 30.26,
          lng: -97.74,
          category: "Restaurant",
          cuisine: "coffee",
        },
      ],
      { tags: ["food"] },
    );
    expect(await t.query(api.mapPlaces.listMapPlaces, {})).toMatchObject([
      { name: "Lucy's", cuisine: "coffee", kinds: ["coffee"] },
    ]);
  });

  it("fills a venue's cuisine from the newest older save that has one, with every save's kinds", async () => {
    const { t, save, userId } = await setup();
    const pin = { name: "Lucy's", lat: 30.26, lng: -97.74 };
    await save(userId, [{ ...pin, cuisine: "burger" }]);
    await save(userId, [{ ...pin, cuisine: "coffee" }]);
    const newest = await save(userId, [pin]);
    expect(await t.query(api.mapPlaces.listMapPlaces, {})).toMatchObject([
      { itemId: newest, cuisine: "coffee", kinds: ["food", "coffee"] },
    ]);
  });

  it("returns each save's stored photo, never a page-controlled cover URL", async () => {
    const { t, save, photoUrl, userId } = await setup();
    const plain = await save(userId, [{ name: "Plain", lat: 3, lng: 3 }]);
    const cover = await save(userId, [{ name: "Cover", lat: 2, lng: 2 }], {
      heroImageUrl: "http://127.0.0.1/private",
    });
    const photo = await save(userId, [{ name: "Photo", lat: 1, lng: 1 }], {
      photo: true,
    });
    const stored = await photoUrl(photo);
    expect(stored).toMatch(/^https?:\/\//);
    const places = await t.query(api.mapPlaces.listMapPlaces, {});
    expect(places.map((place) => [place.itemId, place.imageUrl])).toEqual([
      [photo, stored],
      [cover, undefined],
      [plain, undefined],
    ]);
    expect(places[1]).not.toHaveProperty("imageUrl");
    expect(places[2]).not.toHaveProperty("imageUrl");
  });

  it("shows a spot saved twice with the photo of the save it opens", async () => {
    const { t, save, photoUrl, userId } = await setup();
    const pin = { name: "Café Uno", lat: 40.7, lng: -74 };
    await save(userId, [pin], { photo: true });
    const newer = await save(userId, [pin], { photo: true });
    expect(await t.query(api.mapPlaces.listMapPlaces, {})).toEqual([
      expect.objectContaining({
        itemId: newer,
        imageUrl: await photoUrl(newer),
      }),
    ]);
  });
});
