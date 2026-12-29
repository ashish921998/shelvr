// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { CITY_SCAN_ROWS } from "./items";
import { insertSave, newConvexTest, signedInUser } from "./test.setup";

const CITIES = ["Austin", "Chicago", "Lisbon", "Tokyo", "Paris"];
// About 1.5 KB, the size of a long reel caption.
const CAPTION =
  "Best tacos in town, go early, order the al pastor and the horchata. ".repeat(
    22,
  );

type Backend = Awaited<ReturnType<typeof signedInUser>>;

/** `count` ready reel saves, oldest first; every third names three mapped places. */
async function seedShelf(
  { t, userId }: Backend,
  count: number,
  content = CAPTION,
) {
  let pins = 0;
  for (let start = 0; start < count; start += 50) {
    await t.run(async (ctx) => {
      for (let i = start; i < Math.min(count, start + 50); i++) {
        const city = CITIES[i % CITIES.length];
        const placePins =
          i % 3 === 0
            ? [0, 1, 2].map((k) => ({
                name: `Spot ${i}-${k}`,
                lat: 30 + i * 0.001 + k * 0.0001,
                lng: -97 - i * 0.001 - k * 0.0001,
                city,
                category: "Restaurant",
              }))
            : undefined;
        pins += placePins?.length ?? 0;
        await insertSave(ctx, {
          userId: userId as Id<"users">,
          type: "link",
          status: "ready",
          title: `Reel ${i}`,
          url: `https://www.instagram.com/reel/${i}`,
          description: "A short description of the reel.",
          tags: ["food", "tacos"],
          cities: [city],
          places: placePins?.map((pin) => pin.name),
          placePins,
          content,
          searchText: `reel ${i} ${city}`,
        });
      }
    });
  }
  return pins;
}

async function savesCounted(t: Backend["t"]) {
  const cities = await t.query(api.items.listCities, {});
  return cities.reduce((sum, city) => sum + city.count, 0);
}

describe("Home and Map at 1,000 saves", () => {
  it("show every city and place", { timeout: 120_000 }, async () => {
    const backend = await signedInUser(newConvexTest(), { pro: true });
    const { t } = backend;
    const pins = await seedShelf(backend, CITY_SCAN_ROWS);

    const cities = await t.query(api.items.listCities, {});
    expect(cities.map(({ city, count }) => [city, count]).sort()).toEqual(
      CITIES.map((city) => [city, 200]).sort(),
    );
    expect(await t.query(api.mapPlaces.listMapPlaces, {})).toHaveLength(pins);
    for (const city of CITIES) {
      expect(await t.query(api.items.listCityItems, { city })).toHaveLength(
        200,
      );
    }
  });

  it(
    "show the newest 1,000 when there are more",
    { timeout: 120_000 },
    async () => {
      const backend = await signedInUser(newConvexTest(), { pro: true });
      const { t, userId } = backend;
      await seedShelf(backend, CITY_SCAN_ROWS);
      await t.run(async (ctx) => {
        await insertSave(ctx, {
          userId: userId as Id<"users">,
          type: "link",
          status: "ready",
          title: "Newest reel",
          tags: [],
          cities: ["Oslo"],
          searchText: "newest reel oslo",
        });
      });

      const cities = await t.query(api.items.listCities, {});
      expect(await savesCounted(t)).toBe(CITY_SCAN_ROWS);
      expect(cities.find((city) => city.city === "Oslo")?.count).toBe(1);
      // The oldest save (an Austin reel) is the one left out.
      expect(cities.find((city) => city.city === "Austin")?.count).toBe(199);
      expect(
        await t.query(api.items.listCitySaves, { city: "Austin" }),
      ).toHaveLength(199);
    },
  );

  it(
    "show every save when each one carries a long page reading",
    { timeout: 120_000 },
    async () => {
      const backend = await signedInUser(newConvexTest(), { pro: true });
      const { t } = backend;
      const pins = await seedShelf(backend, CITY_SCAN_ROWS, CAPTION.repeat(6));

      expect(await savesCounted(t)).toBe(CITY_SCAN_ROWS);
      expect(await t.query(api.mapPlaces.listMapPlaces, {})).toHaveLength(pins);
    },
  );
});

it("counts other cities toward the scan budget and includes the row crossing it", async () => {
  const { t, userId } = await signedInUser(
    newConvexTest({ transactionLimits: true }),
    { pro: true },
  );
  await t.run(async (ctx) => {
    const places = ["x".repeat(500_000)];
    for (let i = 0; i < 10; i++) {
      await insertSave(ctx, {
        userId,
        type: "note",
        status: "ready",
        title: String(i),
        cities: [i < 2 ? "Lisbon" : "Paris"],
        tags: [],
        searchText: "",
        places,
      });
    }
  });
  const rows = await t.query(api.items.listCitySaves, { city: "Lisbon" });
  expect(rows.map((row) => row.title)).toEqual(["1"]);
});

it("stops the vote lookup after the first visible save in the requested city", async () => {
  const { t, userId } = await signedInUser(
    newConvexTest({ transactionLimits: true }),
    { pro: true },
  );
  await t.run(async (ctx) => {
    const pin = { name: "Hidden", lat: 38.7, lng: -9.1, city: "Lisbon" };
    for (const name of ["Old", "Visible", "Hidden", "Other"]) {
      await insertSave(ctx, {
        userId,
        type: "note",
        status: "ready",
        title: name,
        tags: [],
        searchText: name,
        cities: [name === "Other" ? "Porto" : "Lisbon"],
        placePins: name === "Hidden" ? [pin] : [],
      });
    }
    await ctx.db.insert("placeRemovals", { userId, ...pin });
  });
  const rows = await t.query(api.items.listCitySaves, { city: "Lisbon" });
  expect(rows.map((row) => row.title)).toEqual(["Visible", "Old"]);
  await t.run((ctx) =>
    ctx.runMutation(
      api.spaces.ensureCitySpace,
      { city: " LISBON " },
      { transactionLimits: { documentsRead: 6 } },
    ),
  );
});
