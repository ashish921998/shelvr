// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import { insertSave, newConvexTest, signedInUser } from "./test.setup";

const SPELLINGS = ["Lisbon", " LISBON ", "lisbon", "Paris", "Porto"];

describe("searchCityItemsPage", () => {
  it("returns every one of the account's matches in the city, across pages, and nothing from another account", async () => {
    let multiPage = 0;
    let foreign = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            mine: fc.boolean(),
            city: fc.constantFrom(...SPELLINGS),
            matches: fc.boolean(),
          }),
          { minLength: 1, maxLength: 14 },
        ),
        async (rows) => {
          const base = newConvexTest();
          const me = await signedInUser(base);
          const other = await signedInUser(base);
          const created = await base.run(async (ctx) => {
            const ids = [];
            for (const row of rows) {
              ids.push(
                await ctx.db.insert("items", {
                  userId: row.mine ? me.userId : other.userId,
                  type: "link",
                  status: "ready",
                  tags: [],
                  searchText: row.matches ? "coffee" : "tea",
                  cities: [row.city],
                }),
              );
            }
            return ids;
          });
          const expected = created.filter(
            (_, i) =>
              rows[i].mine &&
              rows[i].matches &&
              rows[i].city.trim().toLowerCase() === "lisbon",
          );
          if (rows.some((row) => !row.mine && row.matches)) foreign++;
          const got: string[] = [];
          let cursor: string | null = null;
          let pages = 0;
          let done = false;
          const cursors = new Set<string>();
          for (let i = 0; i < 30; i++) {
            const page: {
              page: { _id: string }[];
              isDone: boolean;
              continueCursor: string;
            } = await me.t.query(api.items.searchCityItemsPage, {
              query: "coffee",
              city: "Lisbon",
              paginationOpts: { cursor, numItems: 2 },
            });
            pages++;
            got.push(...page.page.map((item) => item._id));
            if (page.isDone) {
              done = true;
              break;
            }
            expect(cursors.has(page.continueCursor)).toBe(false);
            cursors.add(page.continueCursor);
            cursor = page.continueCursor;
          }
          expect(done).toBe(true);
          if (pages > 1) multiPage++;
          expect(got.sort()).toEqual([...expected].sort());
        },
      ),
      { numRuns: 40 },
    );
    expect(multiPage).toBeGreaterThan(0);
    expect(foreign).toBeGreaterThan(0);
  });
});

const VENUES = [
  { name: "Cafe Alba", lat: 38.7, lng: -9.14, appleId: "A1" },
  { name: "Cafe Alba", lat: 38.7009, lng: -9.14, appleId: "B2" },
  { name: "Bar Beta", lat: 38.71, lng: -9.15 },
  { name: "Gamma Hotel", lat: 38.72, lng: -9.16, appleId: "C3" },
];

const venueFields = (save: { city: string; venues: number[] }) => ({
  places: save.venues.map((i) => VENUES[i].name),
  placePins: save.venues.map((i) => ({ ...VENUES[i], city: save.city })),
});

describe("listCities", () => {
  it("counts a city's places as its distinct map pins, however many saves repeat them", async () => {
    let repeated = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            city: fc.constantFrom("Lisbon", "Porto"),
            venues: fc.uniqueArray(fc.constantFrom(0, 1, 2, 3), {
              minLength: 1,
            }),
          }),
          { minLength: 1, maxLength: 5 },
        ),
        async (saves) => {
          const base = newConvexTest();
          const me = await signedInUser(base);
          await base.run(async (ctx) => {
            for (const save of saves) {
              await insertSave(ctx, {
                userId: me.userId,
                type: "link",
                status: "ready",
                tags: [],
                searchText: "x",
                cities: [save.city],
                ...venueFields(save),
              });
            }
          });
          const cities = await me.t.query(api.items.listCities, {});
          for (const city of ["Lisbon", "Porto"]) {
            const wanted = new Set(
              saves
                .filter((save) => save.city === city)
                .flatMap((save) => save.venues),
            );
            const listed = cities.find((row) => row.city === city);
            expect(listed?.placeCount).toBe(
              wanted.size === 0 ? undefined : wanted.size,
            );
            const copies = saves
              .filter((save) => save.city === city)
              .reduce((sum, save) => sum + save.venues.length, 0);
            if (copies > wanted.size) repeated++;
          }
        },
      ),
      { numRuns: 40 },
    );
    expect(repeated).toBeGreaterThan(0);
  });
});
