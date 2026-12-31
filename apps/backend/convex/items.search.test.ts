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
    const cards = await t.query(api.items.searchItemCards, {
      query: "pangolin",
    });
    expect(cards.map((r) => r._id)).toEqual([itemId]);
    expect(cards[0]).not.toHaveProperty("content");
    const detail = await t.query(api.items.getItem, { id: cards[0]._id });
    expect(detail?.content).toBe(results[0].content);
  });
});

describe("place history in Library and search", () => {
  const paginationOpts = { cursor: null, numItems: 10 };
  const pin = { name: "Cafe", city: "Lisbon", lat: 38.7, lng: -9.1 };

  it("reads only the account and saves when nothing can be hidden", async () => {
    const { t, userId } = await as();
    const limit = { transactionLimits: { databaseQueries: 2 } };
    const plain = await seedItem(t, userId);
    const intent = { kind: "open_maps", label: pin.name, value: pin.name };
    const linked = await seedItem(t, userId, { intents: [intent] });
    const named = await seedItem(t, userId, { places: [pin.name] });
    const library = await t.run((ctx) =>
      ctx.runQuery(api.items.listItemsPage, { paginationOpts }, limit),
    );
    expect(library.page.map((item) => item._id)).toEqual([
      named,
      linked,
      plain,
    ]);
    expect(library.page.find((item) => item._id === linked)?.intents).toEqual([
      intent,
    ]);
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
        ctx.runQuery(api.items.searchItemCards, { query: "missing" }, limit),
      ),
    ).toEqual([]);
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
    const cards = await t.query(api.items.searchItemCards, { query: "save" });
    for (const rows of [library.page, city.page, search, cards]) {
      expect(rows.find((item) => item._id === older)?.intents).toEqual([]);
      expect(rows.find((item) => item._id === newer)?.placePins).toEqual([pin]);
    }
  });
});

it("preserves search order and visible places without sending detail fields", async () => {
  const backend = newConvexTest();
  const { t, userId } = await signedInUser(backend);
  const other = await signedInUser(backend);
  const hidden = { name: "Market", city: "Lisbon", lat: 38.7, lng: -9.1 };
  const kept = { ...hidden, name: "Garden", lat: 38.8 };
  const id = await seedItem(t, userId, {
    cities: ["Lisbon"],
    places: [hidden.name, kept.name],
    placePins: [hidden, kept],
    content: "Article body",
    articleMedia: [
      { kind: "photo", imageUrl: "cover", aspectRatio: 1, paragraph: 1 },
    ],
    products: [{ title: "Book", url: "book" }],
    productsStatus: "ready",
  });
  const failed = await seedItem(t, userId, { status: "failed" });
  await seedItem(t, other.userId);
  await t.run((ctx) => ctx.db.insert("placeRemovals", { userId, ...hidden }));

  const args = { query: "  SAVE! " };
  const full = await t.query(api.items.searchItems, args);
  const cards = await t.query(api.items.searchItemCards, args);
  expect(cards.map((row) => row._id).sort()).toEqual([id, failed].sort());
  expect(cards).toEqual(
    full.map(
      ({
        userId: _owner,
        content: _content,
        searchText: _index,
        articleMedia: _articleMedia,
        products: _products,
        productsStatus: _status,
        ...card
      }) => card,
    ),
  );
  expect(cards.find((row) => row._id === id)).toMatchObject({
    places: [kept.name],
    placePins: [kept],
  });
  expect(await t.query(api.items.searchItemCards, { query: "!?" })).toEqual([]);
});
