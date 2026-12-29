// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

import type { TestConvexForDataModel } from "convex-test";
import { newConvexTest, signedInUser } from "./test.setup";

import { api, internal } from "./_generated/api";
import type { DataModel, Id } from "./_generated/dataModel";

type TestCtx = TestConvexForDataModel<DataModel>;

async function as(): Promise<{ t: TestCtx; userId: string }> {
  return await signedInUser(newConvexTest(), { pro: true });
}

async function seedItem(
  t: TestCtx,
  userId: string,
  overrides: Record<string, unknown> = {},
): Promise<Id<"items">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("items", {
      userId,
      type: "link" as const,
      status: "ready" as const,
      title: "A save",
      url: "https://example.com/a",
      tags: ["tag"],
      searchText: "a save",
      ...overrides,
    }),
  );
}

describe("the article body reaches the full-text index", () => {
  it("matches a word that appears only in the extracted body", async () => {
    const { t, userId } = await as();
    const itemId = await seedItem(t, userId, { status: "processing" });

    await t.mutation(internal.items.finalizeItem, {
      itemId,
      reading: {
        content: "Deep in the third paragraph sits the word pangolin.",
      },
      classification: {
        title: "An article",
        description: "A summary that never says the word",
        tags: ["reading"],
      },
    });

    const results = await t.query(api.items.searchItems, {
      query: "pangolin",
    });
    expect(results.map((r) => r._id)).toEqual([itemId]);
  });
});

describe("place history in Library and search", () => {
  const paginationOpts = { cursor: null, numItems: 10 };
  const pin = { name: "Cafe", city: "Lisbon", lat: 38.7, lng: -9.1 };

  it("reads only the account and saves when nothing can be hidden", async () => {
    const { t, userId } = await as();
    const limit = { transactionLimits: { databaseQueries: 2 } };
    const plain = await seedItem(t, userId);
    const library = await t.run((ctx) =>
      ctx.runQuery(api.items.listItemsPage, { paginationOpts }, limit),
    );
    expect(library.page.map((item) => item._id)).toEqual([plain]);
    await seedItem(t, userId, { cities: [pin.city], placePins: [pin] });
    const city = await t.run((ctx) =>
      ctx.runQuery(
        api.items.searchCityItemsPage,
        { query: "save", city: "Porto", paginationOpts },
        limit,
      ),
    );
    expect(city.page).toEqual([]);
    expect(
      await t.run((ctx) =>
        ctx.runQuery(api.items.searchItems, { query: "missing" }, limit),
      ),
    ).toEqual([]);
  });

  it("hides older saves' map intents and keeps later pins for the same place", async () => {
    const base = newConvexTest({ transactionLimits: { bytesRead: 2048 } });
    const { t, userId } = await signedInUser(base);
    const other = await signedInUser(base);
    await seedItem(t, userId);
    await t.run((ctx) =>
      ctx.db.insert("placeRemovals", {
        ...pin,
        userId,
        name: "x".repeat(2500),
      }),
    );
    const older = await seedItem(t, userId, {
      cities: [pin.city],
      intents: [{ kind: "open_maps", label: pin.name, value: pin.name }],
    });
    await t.run((ctx) => ctx.db.insert("placeRemovals", { ...pin, userId }));
    const newer = await seedItem(t, userId, {
      cities: [pin.city],
      placePins: [pin],
    });
    await t.run((ctx) =>
      ctx.db.insert("placeRemovals", { ...pin, userId: other.userId }),
    );

    const library = await t.query(api.items.listItemsPage, { paginationOpts });
    const city = await t.query(api.items.searchCityItemsPage, {
      query: "save",
      city: pin.city,
      paginationOpts,
    });
    const search = await t.query(api.items.searchItems, { query: "save" });
    for (const rows of [library.page, city.page, search]) {
      expect(rows.find((item) => item._id === older)?.intents).toEqual([]);
      expect(rows.find((item) => item._id === newer)?.placePins).toEqual([pin]);
    }
  });
});
