// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { insertSave, newConvexTest, patchSave } from "./test.setup";

const READING = "x".repeat(100_000);

async function setup() {
  const base = newConvexTest({ transactionLimits: true });
  const userId = await base.run(async (ctx) => {
    const id = await ctx.db.insert("users", {});
    await ctx.db.insert("subscriptions", {
      userId: id,
      status: "pro",
      expiresAt: Date.now() + 60_000,
      updatedAt: Date.now(),
    });
    return id;
  });
  const t = base.withIdentity({ subject: `${userId}|session-1` });
  const seed = async (
    city: string,
    count: number,
    lat: number,
    reading = READING,
  ) => {
    for (let start = 0; start < count; start += 10) {
      await base.run(async (ctx) => {
        for (let i = start; i < Math.min(count, start + 10); i += 1) {
          await insertSave(ctx, {
            userId,
            type: "link",
            status: "ready",
            title: `${city} ${i}`,
            cities: [city],
            content: reading,
            tags: [],
            searchText: `${city} ${i}`,
            placePins: [
              { name: `${city} spot ${i}`, lat: lat + i / 1000, lng: -9.1 },
            ],
          });
        }
      });
    }
  };
  return { base, t, userId, seed };
}

describe("a city of saves with long readings", () => {
  it("shows every place that Library counts on the city page", async () => {
    const { t, seed } = await setup();
    await seed("Lisbon", 60, 38.7);

    const cities = await t.query(api.items.listCities, {});
    expect(cities).toEqual([
      expect.objectContaining({ city: "Lisbon", placeCount: 60 }),
    ]);
    const items = await t.query(api.items.listCityItems, { city: "Lisbon" });
    expect(items).toHaveLength(60);
    expect(items[0].title).toBe("Lisbon 59");
  });

  it("files every save in the city space, past what one page can read", async () => {
    const { base, t, seed } = await setup();
    await seed("Lisbon", 100, 38.7);

    const spaceId = await t.mutation(api.spaces.ensureCitySpace, {
      city: "Lisbon",
    });
    const filed = await base.run(
      async (ctx) =>
        await ctx.db
          .query("spaceItems")
          .withIndex("by_space", (q) => q.eq("spaceId", spaceId))
          .collect(),
    );
    expect(filed).toHaveLength(100);
  });

  it("still reads every save of a space that fits in one read", async () => {
    const { t, seed } = await setup();
    await seed("Lisbon", 140, 38.7);
    const id = await t.mutation(api.spaces.ensureCitySpace, {
      city: "Lisbon",
    });

    const cards = await t.query(api.spaces.getSpaceCards, { id });
    expect(cards?.items).toHaveLength(140);
    const space = await t.query(api.spaces.getSpace, { id });
    expect(space?.items).toHaveLength(140);
  });

  it("reads a space's cards near the read limit for someone with many removed places", async () => {
    const { base, t, userId, seed } = await setup();
    await base.run(async (ctx) => {
      for (let i = 0; i < 1500; i += 1) {
        await ctx.db.insert("placeRemovals", {
          userId,
          name: `Gone ${i} ${"x".repeat(1000)}`,
          city: "Porto",
          lat: 41.1,
          lng: -8.6,
        });
      }
    });
    await seed("Lisbon", 170, 38.7);
    const id = await t.mutation(api.spaces.ensureCitySpace, {
      city: "Lisbon",
    });

    const cards = await t.query(api.spaces.getSpaceCards, { id });
    expect(cards?.items[0].title).toBe("Lisbon 169");
  });

  it("keeps a city space of long saves readable, newest first", async () => {
    const { t, seed } = await setup();
    await seed("Lisbon", 200, 38.7);
    const id = await t.mutation(api.spaces.ensureCitySpace, {
      city: "Lisbon",
    });

    const cards = await t.query(api.spaces.getSpaceCards, { id });
    expect(cards?.items.length).toBeGreaterThan(0);
    expect(cards?.items.length).toBeLessThan(200);
    expect(cards?.items[0].title).toBe("Lisbon 199");
    const space = await t.query(api.spaces.getSpace, { id });
    expect(space?.items.length).toBeGreaterThan(0);
    expect(space?.items[0].title).toBe("Lisbon 199");
  });
});

describe("the slim city page", () => {
  it("lists every save that Library counts, with titles and pins", async () => {
    const { t, seed } = await setup();
    await seed("Lisbon", 90, 38.7);

    const cities = await t.query(api.items.listCities, {});
    expect(cities).toEqual([
      expect.objectContaining({ city: "Lisbon", placeCount: 90 }),
    ]);
    const saves = await t.query(api.items.listCitySaves, { city: "Lisbon" });
    expect(saves).toHaveLength(90);
    expect(saves[0]).toMatchObject({
      title: "Lisbon 89",
      type: "link",
      status: "ready",
      placePins: [expect.objectContaining({ name: "Lisbon spot 89" })],
    });
    expect(saves.at(-1)?.title).toBe("Lisbon 0");
    expect(
      new Set(saves.flatMap(({ placePins }) => placePins ?? [])).size,
    ).toBe(90);
  });

  it("lists a city of 200 long saves within one read", async () => {
    const { t, seed } = await setup();
    await seed("Lisbon", 200, 38.7);

    const saves = await t.query(api.items.listCitySaves, { city: "lisbon" });
    expect(saves).toHaveLength(200);
  });

  it("stops where Library's count stops, at 200 saves", async () => {
    const { t, seed } = await setup();
    await seed("Lisbon", 210, 38.7, "x");

    const cities = await t.query(api.items.listCities, {});
    const saves = await t.query(api.items.listCitySaves, { city: "Lisbon" });
    expect(cities[0].placeCount).toBe(200);
    expect(saves).toHaveLength(200);
    expect(saves[0].title).toBe("Lisbon 209");
  });

  it("keeps an article's site and author for its source line", async () => {
    const { base, t, userId } = await setup();
    await base.run(async (ctx) => {
      await insertSave(ctx, {
        userId,
        type: "link",
        status: "ready",
        title: "Article",
        url: "https://blog.example.com/a",
        siteName: "Example Blog",
        author: "Jane Doe",
        cities: ["Lisbon"],
        tags: [],
        searchText: "Article",
      });
    });

    const saves = await t.query(api.items.listCitySaves, { city: "Lisbon" });
    expect(saves).toEqual([
      expect.objectContaining({
        url: "https://blog.example.com/a",
        siteName: "Example Blog",
        author: "Jane Doe",
      }),
    ]);
  });

  it("keeps a generated title, site and author short in the slim rows", async () => {
    const { base, t, userId } = await setup();
    await base.run(async (ctx) => {
      await insertSave(ctx, {
        userId,
        type: "link",
        status: "ready",
        title: "T".repeat(10_000),
        url: "https://blog.example.com/a",
        siteName: "S".repeat(10_000),
        author: "A".repeat(10_000),
        cities: ["Lisbon"],
        tags: [],
        searchText: "Article",
      });
    });

    const [save] = await t.query(api.items.listCitySaves, { city: "Lisbon" });
    expect(save.title).toBe("T".repeat(200));
    expect(save.siteName).toBe("S".repeat(200));
    expect(save.author).toBe("A".repeat(200));
  });

  it("clips a long title without splitting an emoji", async () => {
    const { base, t, userId } = await setup();
    await base.run(async (ctx) => {
      await insertSave(ctx, {
        userId,
        type: "link",
        status: "ready",
        title: `${"T".repeat(199)}🍷 and more`,
        cities: ["Lisbon"],
        tags: [],
        searchText: "Wine",
      });
    });

    const [save] = await t.query(api.items.listCitySaves, { city: "Lisbon" });
    expect(save.title).toBe("T".repeat(199));
  });

  it("shows a note's new title once it is renamed", async () => {
    const { base, t, userId } = await setup();
    const id = await base.run(
      async (ctx) =>
        await insertSave(ctx, {
          userId,
          type: "note",
          status: "ready",
          title: "Old name",
          note: "Pastéis in Belém",
          cities: ["Lisbon"],
          tags: [],
          searchText: "Old name",
        }),
    );

    await base.run((ctx) => patchSave(ctx, id, { title: "New name" }));

    const saves = await t.query(api.items.listCitySaves, { city: "Lisbon" });
    expect(saves.map(({ title }) => title)).toEqual(["New name"]);
  });

  it("leaves out a save whose only place in the city was removed", async () => {
    const { base, t, userId, seed } = await setup();
    await seed("Lisbon", 2, 38.7);
    await base.run(async (ctx) => {
      await ctx.db.insert("placeRemovals", {
        userId,
        name: "Lisbon spot 1",
        city: "Lisbon",
        lat: 38.701,
        lng: -9.1,
      });
    });

    const saves = await t.query(api.items.listCitySaves, { city: "Lisbon" });
    expect(saves.map(({ title }) => title)).toEqual(["Lisbon 0"]);
  });
});

describe("Library's city scan over slim rows with titles and links", () => {
  it(
    "counts every save it counted before the rows carried titles and links",
    { timeout: 60_000 },
    async () => {
      const { base, t, userId } = await setup();
      const places = ["p".repeat(3_700)];
      for (let start = 0; start < 1_000; start += 50) {
        await base.run(async (ctx) => {
          for (let i = start; i < start + 50; i += 1) {
            await insertSave(ctx, {
              userId,
              type: "link",
              status: "ready",
              title: `Lisbon ${i} ${"t".repeat(300)}`,
              url: `https://example.com/${i}/${"u".repeat(300)}`,
              cities: ["Lisbon"],
              places,
              tags: [],
              searchText: `Lisbon ${i}`,
            });
          }
        });
      }

      const cities = await t.query(api.items.listCities, {});
      expect(cities).toEqual([
        expect.objectContaining({ city: "Lisbon", count: 1_000 }),
      ]);
    },
  );
});

describe("a city space filed before every save fit", () => {
  it("reads its newest saves first once the older ones are filed", async () => {
    const { base, t, userId, seed } = await setup();
    await seed("Lisbon", 200, 38.7);
    await base.run(async (ctx) => {
      const spaceId = await ctx.db.insert("spaces", {
        userId,
        name: "Lisbon",
        dynamic: false,
        autoFile: false,
      });
      const newest = await ctx.db
        .query("savePlaces")
        .withIndex("by_user_and_savedAt", (q) => q.eq("userId", userId))
        .order("desc")
        .take(42);
      for (const save of newest.reverse()) {
        await ctx.db.insert("spaceItems", {
          userId,
          spaceId,
          itemId: save.itemId,
          status: "saved",
        });
      }
    });
    const id = await t.mutation(api.spaces.ensureCitySpace, {
      city: "Lisbon",
    });
    const newestTitles = Array.from(
      { length: 42 },
      (_, i) => `Lisbon ${199 - i}`,
    );

    const cards = await t.query(api.spaces.getSpaceCards, { id });
    expect(cards?.items.slice(0, 42).map(({ title }) => title)).toEqual(
      newestTitles,
    );
    const space = await t.query(api.spaces.getSpace, { id });
    expect(space?.items.slice(0, 42).map(({ title }) => title)).toEqual(
      newestTitles,
    );
  });
});

describe("a space whose saves fill most of one read", () => {
  it(
    "still opens when it also holds many suggestions with long place lists",
    { timeout: 60_000 },
    async () => {
      const { base, t, userId, seed } = await setup();
      await seed("Lisbon", 150, 38.7);
      const spaceId = await t.mutation(api.spaces.ensureCitySpace, {
        city: "Lisbon",
      });
      const places = Array.from(
        { length: 300 },
        (_, i) => `A long place name number ${i} on a long street`,
      );
      for (let start = 0; start < 300; start += 50) {
        await base.run(async (ctx) => {
          for (let i = start; i < start + 50; i += 1) {
            const itemId = await insertSave(ctx, {
              userId,
              type: "link",
              status: "ready",
              title: `Suggestion ${i}`,
              cities: ["Porto"],
              places,
              tags: [],
              searchText: `Suggestion ${i}`,
            });
            await ctx.db.insert("spaceItems", {
              userId,
              spaceId,
              itemId,
              status: "suggested",
            });
          }
        });
      }

      const space = await t.query(api.spaces.getSpace, { id: spaceId });
      expect(space?.items[0].title).toBe("Lisbon 149");
    },
  );

  it(
    "still plans from it when its older saves have long place lists",
    { timeout: 60_000 },
    async () => {
      const { base, t, userId, seed } = await setup();
      await seed("Lisbon", 1, 38.7);
      const spaceId = await t.mutation(api.spaces.ensureCitySpace, {
        city: "Lisbon",
      });
      const places = Array.from(
        { length: 400 },
        (_, i) => `A long place name number ${i} on a long street`,
      );
      const file = async (
        count: number,
        save: (i: number) => Parameters<typeof insertSave>[1],
      ) => {
        for (let start = 0; start < count; start += 50) {
          await base.run(async (ctx) => {
            for (let i = start; i < Math.min(count, start + 50); i += 1) {
              const itemId = await insertSave(ctx, save(i));
              await ctx.db.insert("spaceItems", {
                userId,
                spaceId,
                itemId,
                status: "saved",
              });
            }
          });
        }
      };
      await file(940, (i) => ({
        userId,
        type: "link",
        status: "ready",
        title: `Porto ${i}`,
        cities: ["Porto"],
        places,
        tags: [],
        searchText: `Porto ${i}`,
      }));
      await file(60, (i) => ({
        userId,
        type: "link",
        status: "ready",
        title: `Lisbon ${i}`,
        cities: ["Lisbon"],
        content: "€".repeat(100_000),
        tags: [],
        searchText: `Lisbon ${i}`,
        placePins: [{ name: `Lisbon spot ${i}`, lat: 38.7, lng: -9.1 }],
      }));

      const plan = await t.mutation(internal.spaces.claimPlanInternal, {
        spaceId,
      });
      expect(plan.sources.length).toBeGreaterThan(0);
      expect(plan.sources[0].title).toBe("Lisbon 59");
    },
  );
});

describe("a city space of saves with wide-character readings", () => {
  it("counts its cities and plans from it within the read limit", async () => {
    const { t, seed } = await setup();
    await seed("Lisbon", 60, 38.7, "€".repeat(100_000));
    const spaceId = await t.mutation(api.spaces.ensureCitySpace, {
      city: "Lisbon",
    });

    const cities = await t.query(api.tripData.tripCities, { spaceId });
    expect(cities).toEqual([{ city: "Lisbon", count: 60 }]);
    const plan = await t.mutation(internal.spaces.claimPlanInternal, {
      spaceId,
    });
    expect(plan.sources.length).toBeGreaterThan(0);
    expect(plan.sources[0].title).toBe("Lisbon 59");
  });
});

describe("an older city behind newer saves with long readings", () => {
  async function lisbonBehindParis() {
    const context = await setup();
    await context.seed("Lisbon", 1, 38.7);
    await context.seed("Paris", 59, 48.8);
    return context;
  }

  it("puts the older city's place on a new shared list", async () => {
    const { base, t } = await lisbonBehindParis();
    const cities = await t.query(api.items.listCities, {});
    expect(cities.map(({ city }) => city)).toContain("Lisbon");
    const { listId } = await t.mutation(api.sharedLists.createSharedList, {
      name: "Lisbon",
      cities: ["Lisbon"],
    });
    const places = await base.run(
      async (ctx) =>
        await ctx.db
          .query("sharedListPlaces")
          .withIndex("by_list_and_added", (q) => q.eq("listId", listId))
          .collect(),
    );
    expect(places.map(({ name, city }) => ({ name, city }))).toEqual([
      { name: "Lisbon spot 0", city: "Lisbon" },
    ]);
  });

  it("offers the older city's place to stamp, with its save's title", async () => {
    const { t } = await lisbonBehindParis();
    const inCity = await t.query(api.placeVisits.listUnstampedPlacesInCity, {
      city: "Lisbon",
    });
    expect(inCity).toEqual([
      expect.objectContaining({
        name: "Lisbon spot 0",
        city: "Lisbon",
        title: "Lisbon 0",
      }),
    ]);
    const everywhere = await t.query(api.placeVisits.listUnstampedPlaces, {});
    expect(everywhere).toHaveLength(60);
    expect(everywhere).toContainEqual(
      expect.objectContaining({ name: "Lisbon spot 0", city: "Lisbon" }),
    );
  });

  it("plans a date and a trip in the older city", async () => {
    const { t } = await lisbonBehindParis();
    const spaceId = await t.mutation(api.spaces.ensureCitySpace, {
      city: "Lisbon",
    });

    const plan = await t.mutation(internal.spaces.claimPlanInternal, {
      spaceId,
      city: "Lisbon",
    });
    expect(plan.sources.map(({ title }) => title)).toEqual(["Lisbon 0"]);
    const trip = await t.mutation(internal.tripData.claimTripInternal, {
      spaceId,
      city: "Lisbon",
    });
    expect(trip.sources.map(({ title }) => title)).toEqual(["Lisbon 0"]);
    expect(trip.pins).toEqual([
      expect.objectContaining({ name: "Lisbon spot 0" }),
    ]);
  });

  it("counts the older city in Passport progress", async () => {
    const { t } = await lisbonBehindParis();
    const completion = await t.query(api.placeVisits.cityCompletion, {});
    expect(completion).toContainEqual(
      expect.objectContaining({ city: "Lisbon", stamped: 0, total: 1 }),
    );
  });
});

describe("a space ordered by save time", () => {
  async function fileSaves(
    base: Awaited<ReturnType<typeof setup>>["base"],
    userId: Id<"users">,
    spaceId: Id<"spaces">,
    count: number,
    save: (i: number) => Parameters<typeof insertSave>[1],
  ) {
    for (let start = 0; start < count; start += 20) {
      await base.run(async (ctx) => {
        for (let i = start; i < Math.min(count, start + 20); i += 1) {
          const itemId = await insertSave(ctx, save(i));
          await ctx.db.insert("spaceItems", {
            userId,
            spaceId,
            itemId,
            status: "saved",
          });
        }
      });
    }
  }

  it(
    "lists every save whose full text fits, however long its place list",
    {
      timeout: 60_000,
    },
    async () => {
      const { base, t, userId, seed } = await setup();
      await seed("Lisbon", 1, 38.7, "short");
      const spaceId = await t.mutation(api.spaces.ensureCitySpace, {
        city: "Lisbon",
      });
      const places = Array.from(
        { length: 2_200 },
        (_, i) => `A long place name number ${i} on a long street`,
      );
      await fileSaves(base, userId, spaceId, 39, (i) => ({
        userId,
        type: "link",
        status: "ready",
        title: `Porto ${i}`,
        cities: ["Porto"],
        places,
        content: "x".repeat(200_000),
        tags: [],
        searchText: `Porto ${i}`,
      }));

      const space = await t.query(api.spaces.getSpace, { id: spaceId });
      expect(space?.items).toHaveLength(40);
      expect(space?.items[0].title).toBe("Porto 38");
    },
  );

  it(
    "plans a trip in the city most of its saves are in, past long newer saves",
    {
      timeout: 60_000,
    },
    async () => {
      const { base, t, userId, seed } = await setup();
      await seed("Lisbon", 45, 38.7, "short");
      const spaceId = await t.mutation(api.spaces.ensureCitySpace, {
        city: "Lisbon",
      });
      await fileSaves(base, userId, spaceId, 15, (i) => ({
        userId,
        type: "link",
        status: "ready",
        title: `Paris ${i}`,
        cities: ["Paris"],
        content: "x".repeat(300_000),
        tags: [],
        searchText: `Paris ${i}`,
        placePins: [{ name: `Paris spot ${i}`, lat: 48.8, lng: 2.3 }],
      }));

      const cities = await t.query(api.tripData.tripCities, { spaceId });
      expect(cities[0]).toEqual({ city: "Lisbon", count: 45 });
      const trip = await t.mutation(internal.tripData.claimTripInternal, {
        spaceId,
      });
      expect(trip.city).toBe("Lisbon");
      expect(trip.sources).toHaveLength(45);
    },
  );

  it(
    "plans from it with many places to check against the person's visits",
    {
      timeout: 60_000,
    },
    async () => {
      const { base, t, userId, seed } = await setup();
      await seed("Lisbon", 1, 38.7, "short");
      const spaceId = await t.mutation(api.spaces.ensureCitySpace, {
        city: "Lisbon",
      });
      await fileSaves(base, userId, spaceId, 940, (i) => ({
        userId,
        type: "link",
        status: "ready",
        title: `Porto ${i}`,
        cities: ["Porto"],
        tags: [],
        searchText: `Porto ${i}`,
      }));
      await fileSaves(base, userId, spaceId, 60, (i) => ({
        userId,
        type: "link",
        status: "ready",
        title: `Lisbon ${i}`,
        cities: ["Lisbon"],
        places: Array.from(
          { length: 30 },
          (_, k) => `Spot ${k} of save ${i}, Lisbon`,
        ),
        tags: [],
        searchText: `Lisbon ${i}`,
      }));

      const plan = await t.mutation(internal.spaces.claimPlanInternal, {
        spaceId,
      });
      expect(plan.sources).toHaveLength(60);
      expect(plan.sources[0].title).toBe("Lisbon 59");
    },
  );

  it("files each save with its save time, and the backfill adds it to older rows", async () => {
    const { base, t, userId, seed } = await setup();
    await seed("Lisbon", 3, 38.7, "short");
    const spaceId = await t.mutation(api.spaces.ensureCitySpace, {
      city: "Lisbon",
    });
    const pending = await base.run(async (ctx) => {
      const itemId = await ctx.db.insert("items", {
        userId,
        type: "link",
        status: "processing",
        url: "https://example.com/pending",
        tags: [],
        searchText: "",
      });
      await ctx.db.insert("spaceItems", {
        userId,
        spaceId,
        itemId,
        status: "saved",
      });
      const filed = await ctx.db
        .query("spaceItems")
        .withIndex("by_space", (q) => q.eq("spaceId", spaceId))
        .collect();
      for (const join of filed.slice(0, 1)) {
        await ctx.db.patch(join._id, { savedAt: undefined });
      }
      return itemId;
    });

    await t.mutation(internal.spaces.backfillMembershipSavedAt, {
      cursor: null,
    });

    const rows = await base.run(async (ctx) => {
      const joins = await ctx.db
        .query("spaceItems")
        .withIndex("by_space", (q) => q.eq("spaceId", spaceId))
        .collect();
      return await Promise.all(
        joins.map(async (join) => ({
          savedAt: join.savedAt,
          created: (await ctx.db.get(join.itemId))?._creationTime,
          pending: join.itemId === pending,
        })),
      );
    });
    expect(rows).toHaveLength(4);
    for (const row of rows) expect(row.savedAt).toBe(row.created);
  });
});
