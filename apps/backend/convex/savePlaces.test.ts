// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FunctionArgs } from "convex/server";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { placeKey } from "./model/plan";
import {
  expectSavePlacesMatch,
  insertSave,
  newConvexTest,
  seedNotes,
  signedInUser,
  storeCurrentPins,
  type TestBackend,
} from "./test.setup";

type Classification = NonNullable<
  FunctionArgs<typeof internal.items.finalizeItem>["classification"]
>;

const LUNA = { name: "Luna Tacos", lat: 30.25, lng: -97.75, city: "Austin" };
const CAFE = { name: "Cafe Nuevo", lat: 30.26, lng: -97.74, city: "Austin" };

const AUSTIN: Classification = {
  description: "Where to eat tacos.",
  tags: ["tacos", "date night"],
  cities: ["Austin"],
  places: [LUNA.name],
  intents: [{ kind: "open_maps", label: "Map", value: LUNA.name }],
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function rowsOf(backend: TestBackend, userId: string) {
  return await backend.run((ctx) =>
    ctx.db
      .query("savePlaces")
      .withIndex("by_user_and_savedAt", (q) => q.eq("userId", userId))
      .collect(),
  );
}

const LARGE_INTENT = 800_000;

async function seedLargeSaves(
  backend: TestBackend,
  userId: string,
  count: number,
  stale: { rows: number },
) {
  for (let i = 0; i < count; i += 2) {
    await backend.run(async (ctx) => {
      for (const n of [i, i + 1].filter((m) => m < count)) {
        const itemId = await ctx.db.insert("items", {
          userId,
          type: "link",
          status: "ready",
          tags: [],
          cities: [`City ${n}`],
          intents: [
            {
              kind: "open_url",
              label: "Menu",
              value: "y".repeat(LARGE_INTENT),
            },
          ],
          searchText: "",
        });
        if (n >= stale.rows) continue;
        await ctx.db.insert("savePlaces", {
          userId,
          itemId,
          savedAt: 0,
          tags: [],
          cities: ["Lisbon"],
          intents: [
            {
              kind: "open_url",
              label: "Menu",
              value: "z".repeat(LARGE_INTENT),
            },
          ],
        });
      }
    });
  }
}

async function largeRowsOf(backend: TestBackend, userId: string) {
  const rows = await rowsOf(backend, userId);
  return rows
    .map((row) => ({
      cities: row.cities,
      value: row.intents?.[0]?.value.slice(0, 1),
      length: row.intents?.[0]?.value.length,
    }))
    .sort((a, b) => (a.cities?.[0] ?? "").localeCompare(b.cities?.[0] ?? ""));
}

async function runIdOf(backend: TestBackend, itemId: Id<"items">) {
  const item = await backend.run((ctx) => ctx.db.get(itemId));
  return item?.processingRunId;
}

async function settle(
  backend: TestBackend,
  itemId: Id<"items">,
  args: Omit<
    FunctionArgs<typeof internal.items.finalizeItem>,
    "itemId" | "runId"
  > = { reading: {}, classification: AUSTIN },
) {
  return await backend.mutation(internal.items.finalizeItem, {
    itemId,
    runId: await runIdOf(backend, itemId),
    ...args,
  });
}

async function settledLink(
  backend: TestBackend,
  t: Awaited<ReturnType<typeof signedInUser>>["t"],
  url = "https://example.com/tacos",
) {
  const itemId = await t.mutation(api.items.createLinkItem, { url });
  await settle(backend, itemId);
  return itemId;
}

describe("a link save", () => {
  it("creates its place row on settlement without rereading the article", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const itemId = await t.mutation(api.items.createLinkItem, {
      url: "https://example.com/tacos",
    });
    await t.mutation(api.items.createNoteItem, { text: "Luna Tacos" });
    await expectSavePlacesMatch(backend, userId);
    expect(await rowsOf(backend, userId)).toEqual([]);

    const poster = await backend.run((ctx) =>
      ctx.storage.store(new Blob(["poster"])),
    );
    const runId = await runIdOf(backend, itemId);
    await backend.run((ctx) =>
      ctx.runMutation(
        internal.items.finalizeItem,
        {
          itemId,
          runId,
          reading: {
            content: "a".repeat(8192),
            heroImageUrl: "https://example.com/hero.jpg",
            storageId: poster,
          },
          classification: AUSTIN,
        },
        { transactionLimits: { bytesRead: 4096 } },
      ),
    );

    const item = await backend.run((ctx) => ctx.db.get(itemId));
    expect(item?.content).toHaveLength(8192);
    await expectSavePlacesMatch(backend, userId);
    expect(await rowsOf(backend, userId)).toMatchObject([
      {
        itemId,
        tags: AUSTIN.tags,
        cities: ["Austin"],
        places: [LUNA.name],
        intents: AUSTIN.intents,
        storageId: poster,
        heroImageUrl: "https://example.com/hero.jpg",
      },
    ]);
  });

  it("loses its row on a retry and gets it back when the retried partial save fails", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const itemId = await t.mutation(api.items.createLinkItem, {
      url: "https://example.com/partial",
    });
    await settle(backend, itemId, {
      reading: { enrichment: "partial" },
      classification: AUSTIN,
    });
    await expectSavePlacesMatch(backend, userId);
    expect(await rowsOf(backend, userId)).toHaveLength(1);

    expect(await t.mutation(api.items.reprocessItem, { id: itemId })).toBe(
      true,
    );
    await expectSavePlacesMatch(backend, userId);
    expect(await rowsOf(backend, userId)).toEqual([]);

    await backend.mutation(internal.items.failItem, {
      itemId,
      reason: "error",
      runId: await runIdOf(backend, itemId),
    });
    await expectSavePlacesMatch(backend, userId);
    expect(await rowsOf(backend, userId)).toHaveLength(1);
  });

  it("fails stale saves too large to read twice in one sweep", async () => {
    const backend = newConvexTest({ transactionLimits: true });
    const { userId } = await signedInUser(backend);
    for (let chunk = 0; chunk < 3; chunk += 1) {
      await backend.run(async (ctx) => {
        for (let i = 0; i < 3; i += 1) {
          await ctx.db.insert("items", {
            userId,
            type: "note",
            status: "processing",
            processingRunId: `stale-${chunk}-${i}`,
            processingStartedAt: 0,
            note: "n".repeat(700_000),
            tags: [],
            searchText: "",
          });
        }
      });
    }

    const result = await backend.mutation(
      internal.items.failStaleProcessingItems,
      {},
    );

    expect(result).toEqual({ failed: 9, scanned: 9 });
    expect(await rowsOf(backend, userId)).toEqual([]);
  });

  it("has no row when its run fails", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const itemId = await t.mutation(api.items.createLinkItem, {
      url: "https://example.com/gone",
    });
    await backend.mutation(internal.items.failItem, {
      itemId,
      reason: "not_found",
      runId: await runIdOf(backend, itemId),
    });
    await expectSavePlacesMatch(backend, userId);
    expect(await rowsOf(backend, userId)).toEqual([]);
  });

  it("loses its row when it is deleted", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const kept = await settledLink(backend, t, "https://example.com/kept");
    const gone = await settledLink(backend, t, "https://example.com/gone");
    expect(await rowsOf(backend, userId)).toHaveLength(2);

    await t.mutation(api.items.deleteItem, { id: gone });

    await expectSavePlacesMatch(backend, userId);
    expect((await rowsOf(backend, userId)).map((row) => row.itemId)).toEqual([
      kept,
    ]);
  });
});

describe("pins and places", () => {
  it.each([false, true])(
    "keeps the map in sync within a large save's read budget (edited: %s)",
    async (placesEdited) => {
      const backend = newConvexTest({
        transactionLimits: { bytesRead: 100_000 },
      });
      const { userId } = await signedInUser(backend);
      const itemId = await backend.run((ctx) =>
        insertSave(ctx, {
          userId,
          type: "link",
          status: "ready",
          tags: [],
          cities: [LUNA.city],
          places: [LUNA.name, placesEdited ? CAFE.name : "Cafe Nuevo, Austin"],
          placesEdited,
          placePins: [LUNA],
          content: "x".repeat(40_000),
          searchText: "",
        }),
      );

      await storeCurrentPins(backend, { itemId, found: [CAFE] });

      await expectSavePlacesMatch(backend, userId);
      expect((await rowsOf(backend, userId))[0]).toMatchObject({
        places: [LUNA.name, CAFE.name],
        placePins: [LUNA, CAFE],
      });
    },
  );

  it("follows Apple pins, an edit of the places and the pins found after it", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const itemId = await settledLink(backend, t);

    await storeCurrentPins(backend, { itemId, found: [LUNA] });
    await expectSavePlacesMatch(backend, userId);
    expect((await rowsOf(backend, userId))[0].placePins).toEqual([LUNA]);

    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data!.version,
      places: [LUNA, { name: CAFE.name, city: CAFE.city }],
    });
    await expectSavePlacesMatch(backend, userId);
    expect((await rowsOf(backend, userId))[0]).toMatchObject({
      places: [LUNA.name, CAFE.name],
      intents: [],
    });

    await storeCurrentPins(backend, { itemId, found: [CAFE] });
    await expectSavePlacesMatch(backend, userId);
    expect((await rowsOf(backend, userId))[0].placePins).toEqual([LUNA, CAFE]);
  });

  it("follows the list pins a rerun puts on a ready save, even if the run then fails", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const itemId = await settledLink(backend, t);
    const runId = await runIdOf(backend, itemId);

    expect(
      await backend.mutation(internal.items.pinListPlaces, {
        itemId,
        runId,
        cities: ["Austin"],
        pins: [{ name: LUNA.name, lat: LUNA.lat, lng: LUNA.lng }],
      }),
    ).toBe(true);
    expect(
      await backend.mutation(internal.items.failItem, {
        itemId,
        reason: "error",
        runId,
      }),
    ).toBe("settled");

    await expectSavePlacesMatch(backend, userId);
    expect((await rowsOf(backend, userId))[0].placePins).toEqual([LUNA]);
  });

  it("follows the cuisine the pin backfill adds", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const itemId = await settledLink(backend, t);
    await storeCurrentPins(backend, { itemId, found: [LUNA] });
    await settle(backend, itemId, {
      reading: {},
      classification: {
        ...AUSTIN,
        placeCuisines: [{ name: LUNA.name, cuisine: "tacos" }],
      },
    });
    expect((await rowsOf(backend, userId))[0].placePins).toEqual([LUNA]);

    await backend.mutation(internal.placePins.backfillPage, { cursor: null });

    await expectSavePlacesMatch(backend, userId);
    expect((await rowsOf(backend, userId))[0].placePins).toEqual([
      { ...LUNA, cuisine: "tacos" },
    ]);
  });

  it("keeps a removed place in the row, since removals apply when it is read", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const itemId = await settledLink(backend, t);
    await storeCurrentPins(backend, { itemId, found: [LUNA] });

    await backend.run((ctx) =>
      ctx.db.insert("placeRemovals", {
        userId,
        name: LUNA.name,
        city: "austin",
        lat: LUNA.lat,
        lng: LUNA.lng,
      }),
    );

    await expectSavePlacesMatch(backend, userId);
    expect((await rowsOf(backend, userId))[0]).toMatchObject({
      places: [LUNA.name],
      placePins: [LUNA],
    });
  });
});

describe("saves made ready at once", () => {
  it("adds a row for each place saved from a friend's passport", async () => {
    const backend = newConvexTest();
    const maya = await signedInUser(backend, { pro: true });
    await backend.run(async (ctx) => {
      const itemId = await ctx.db.insert("items", {
        userId: maya.userId,
        type: "link",
        status: "ready",
        tags: [],
        cities: ["Lisbon"],
        places: ["Bar Alto"],
        searchText: "bar alto",
      });
      await ctx.db.insert("placeVisits", {
        userId: maya.userId,
        key: placeKey("Bar Alto"),
        name: "Bar Alto",
        itemId,
        visitedAt: 1_700_000_000_000,
        spots: [{ lat: 38.72, lng: -9.14 }],
        stampPlaces: [{ lat: 38.72, lng: -9.14, city: "Lisbon" }],
      });
    });
    const token = await maya.t.mutation(api.passportShares.sharePassport, {});
    const sam = await signedInUser(backend, { pro: true });

    const result = await sam.t.mutation(api.passportShares.saveFriendPlaces, {
      token,
      note: "From Maya",
    });

    expect(result).toEqual({ saved: 1, remaining: 0 });
    await expectSavePlacesMatch(backend, sam.userId);
    expect(await rowsOf(backend, sam.userId)).toMatchObject([
      { cities: ["Lisbon"], places: ["Bar Alto"], intents: [] },
    ]);
  });

  it("follows the onboarding demo through a failed run, its retry and its settling", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const itemId = await backend.run(async (ctx) => {
      const id = await insertSave(ctx, {
        userId,
        type: "link",
        status: "processing",
        processingRunId: "seed-run",
        processingStartedAt: Date.now(),
        url: "https://example.com/demo",
        tags: [],
        searchText: "",
      });
      await ctx.db.insert("onboardingDemos", {
        userId,
        itemId: id,
        createdAt: Date.now(),
      });
      return id;
    });
    await expectSavePlacesMatch(backend, userId);

    await backend.mutation(internal.items.failItem, {
      itemId,
      reason: "error",
      runId: await runIdOf(backend, itemId),
    });
    await expectSavePlacesMatch(backend, userId);

    expect(await t.mutation(api.items.reprocessItem, { id: itemId })).toBe(
      true,
    );
    await expectSavePlacesMatch(backend, userId);
    expect(await rowsOf(backend, userId)).toEqual([]);

    await settle(backend, itemId);
    await expectSavePlacesMatch(backend, userId);
    expect(await rowsOf(backend, userId)).toHaveLength(1);
  });
});

describe("removing a person's saves", () => {
  it("leaves no row once the account is deleted", async () => {
    const backend = newConvexTest();
    const { t, userId } = await signedInUser(backend, { pro: true });
    const other = await signedInUser(backend, { pro: true });
    await settledLink(backend, t, "https://example.com/one");
    await settledLink(backend, t, "https://example.com/two");
    await settledLink(backend, other.t, "https://example.com/theirs");

    await t.mutation(api.users.deleteCurrentUserAccount, {});
    while ((await backend.run((ctx) => ctx.db.get(userId))) !== null) {
      await backend.mutation(internal.users.processAccountDeletion, {
        userId,
      });
    }

    expect(await rowsOf(backend, userId)).toEqual([]);
    await expectSavePlacesMatch(backend, other.userId);
    expect(await rowsOf(backend, other.userId)).toHaveLength(1);
  });

  it("drains rows too large to delete in one pass", async () => {
    const backend = newConvexTest({ transactionLimits: true });
    const { t, userId } = await signedInUser(backend);
    await seedLargeSaves(backend, userId, 24, { rows: 24 });

    await t.mutation(api.users.deleteCurrentUserAccount, {});
    let passes = 0;
    while ((await backend.run((ctx) => ctx.db.get(userId))) !== null) {
      await backend.mutation(internal.users.processAccountDeletion, {
        userId,
      });
      passes += 1;
    }

    expect(await rowsOf(backend, userId)).toEqual([]);
    expect(passes).toBeGreaterThan(1);
  });

  it("matches the fixtures after each development reset", async () => {
    vi.stubEnv("AUTH_ENABLE_ANONYMOUS", "true");
    const backend = newConvexTest();
    const userId = await backend.run(async (ctx) => {
      const id = await ctx.db.insert("users", {});
      await ctx.db.insert("authAccounts", {
        userId: id,
        provider: "anonymous",
        providerAccountId: `anonymous:${id}`,
      });
      return id;
    });
    const client = backend.withIdentity({ subject: `${userId}|session-1` });

    await client.mutation(api.devFixtures.resetCurrentUser, {});
    await expectSavePlacesMatch(backend, userId);
    const first = await rowsOf(backend, userId);
    expect(first).toHaveLength(7);

    await client.mutation(api.devFixtures.resetCurrentUser, {});
    await expectSavePlacesMatch(backend, userId);
    const second = await rowsOf(backend, userId);
    expect(second).toHaveLength(7);
    expect(
      second.some((row) => first.some((old) => old.itemId === row.itemId)),
    ).toBe(false);
  });
});

describe("backfillPage", () => {
  it("fills, corrects and removes rows for saves written without them, page by page", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend);
    const { userId: otherId } = await signedInUser(backend);
    await seedNotes(backend, userId, 150);
    await seedNotes(backend, otherId, 3);
    await backend.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["photo"]));
      const placed = await ctx.db.insert("items", {
        userId,
        type: "image",
        status: "ready",
        storageId,
        heroImageUrl: "https://example.com/hero.jpg",
        tags: ["coffee"],
        cities: ["Austin"],
        places: [LUNA.name],
        intents: [{ kind: "open_maps", label: "Map", value: LUNA.name }],
        placePins: [LUNA],
        searchText: "luna tacos",
      });
      const failed = await ctx.db.insert("items", {
        userId,
        type: "link",
        status: "failed",
        failureReason: "error",
        tags: [],
        searchText: "",
      });
      await ctx.db.insert("items", {
        userId,
        type: "link",
        status: "processing",
        tags: [],
        searchText: "",
      });
      await ctx.db.insert("savePlaces", {
        userId,
        itemId: placed,
        savedAt: 0,
        tags: [],
        cities: ["Lisbon"],
      });
      await ctx.db.insert("savePlaces", {
        userId,
        itemId: failed,
        savedAt: 0,
        tags: [],
      });
    });

    await backend.mutation(internal.savePlaces.backfillPage, { cursor: null });
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

    await expectSavePlacesMatch(backend, userId);
    await expectSavePlacesMatch(backend, otherId);
    const rows = await rowsOf(backend, userId);
    expect(rows).toHaveLength(151);

    await backend.mutation(internal.savePlaces.backfillPage, { cursor: null });
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect(await rowsOf(backend, userId)).toEqual(rows);
  });

  it("fills and corrects rows for saves too large to read twice in one page", async () => {
    const backend = newConvexTest({ transactionLimits: true });
    const { userId } = await signedInUser(backend);
    await seedLargeSaves(backend, userId, 10, { rows: 6 });

    await backend.mutation(internal.savePlaces.backfillPage, { cursor: null });
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

    const expected = Array.from({ length: 10 }, (_, n) => ({
      cities: [`City ${n}`],
      value: "y",
      length: LARGE_INTENT,
    })).sort((a, b) => a.cities[0].localeCompare(b.cities[0]));
    expect(await largeRowsOf(backend, userId)).toEqual(expected);
  });

  it("adds no row for an account that is deleting", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend);
    await seedNotes(backend, userId, 2);
    await backend.run((ctx) => ctx.db.patch(userId, { deleting: true }));

    await backend.mutation(internal.savePlaces.backfillPage, { cursor: null });

    expect(await rowsOf(backend, userId)).toEqual([]);
  });

  it("removes the rows of an account that started deleting, and never rewrites them", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend);
    await seedNotes(backend, userId, 2);
    await backend.mutation(internal.savePlaces.backfillPage, { cursor: null });
    expect(await rowsOf(backend, userId)).toHaveLength(2);
    await backend.run(async (ctx) => {
      await ctx.db.patch(userId, { deleting: true });
      const item = await ctx.db
        .query("items")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first();
      await ctx.db.patch(item!._id, { tags: ["changed"] });
    });

    await backend.mutation(internal.savePlaces.backfillPage, { cursor: null });

    expect(await rowsOf(backend, userId)).toEqual([]);
  });
});
