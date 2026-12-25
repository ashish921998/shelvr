// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import type { WithoutSystemFields } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  insertSave,
  newConvexTest,
  signedInUser,
  type TestBackend,
} from "./test.setup";
import { DELETE_BATCH } from "./users";

type Link = WithoutSystemFields<Doc<"savePlaceLinks">>;
type Owned = Pick<Link, "userId" | "itemId">;

const MAX_PASSES = 60;
const SAVED_AT = 1_766_016_000_000;

function bareLink(owned: Owned, key: string, fields: Partial<Link> = {}): Link {
  return {
    ...owned,
    savedAt: SAVED_AT,
    key,
    order: 0,
    name: key,
    corrected: false,
    sources: [{ kind: "name", index: 0 }],
    resolution: "name_only",
    mappingVersion: 1,
    resolvedAt: SAVED_AT,
    ...fields,
  };
}

async function insertPlaceSave(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<Id<"items">> {
  return await insertSave(ctx, {
    userId,
    type: "link",
    status: "ready",
    tags: [],
    searchText: "",
    cities: ["Lisbon"],
    places: ["Orchid"],
  });
}

async function insertVenue(
  ctx: MutationCtx,
  name: string,
  status: Doc<"places">["status"],
  state: Doc<"placeProviderRefs">["state"],
): Promise<Id<"places">> {
  const placeId = await ctx.db.insert("places", {
    name,
    city: "Lisbon",
    lat: 38.71,
    lng: -9.13,
    appleId: `apple-${name}`,
    status,
    addedAt: SAVED_AT,
  });
  await ctx.db.insert("placeProviderRefs", {
    placeId,
    provider: "apple",
    ref: `apple-${name}`,
    state,
    matchedBy: "editor",
    matchedAt: SAVED_AT,
  });
  return placeId;
}

type Venues = Record<"live" | "hidden" | "retired", Id<"places">>;

async function insertVenues(ctx: MutationCtx): Promise<Venues> {
  return {
    live: await insertVenue(ctx, "orchid", "live", "active"),
    hidden: await insertVenue(ctx, "tasca", "hidden", "active"),
    retired: await insertVenue(ctx, "ramiro", "catalog", "retired"),
  };
}

function matchedTo(name: string, placeId: Id<"places">): Partial<Link> {
  return {
    resolution: "matched",
    placeId,
    appleId: `apple-${name}`,
    matchedRef: { provider: "apple", ref: `apple-${name}` },
  };
}

function linksOfEveryKind(owned: Owned, venues: Venues): Link[] {
  const point = { lat: 38.71, lng: -9.13 };
  return [
    bareLink(owned, "orchid", {
      ...matchedTo("orchid", venues.live),
      aliases: ["Orchid Lisboa"],
      pinName: "Orchid Bar",
      city: "Lisbon",
      point,
      category: "Restaurant",
      cuisine: "sushi",
      corrected: true,
      sources: [
        { kind: "name", index: 0 },
        { kind: "pin", index: 0 },
        { kind: "intent", index: 2 },
      ],
    }),
    bareLink(owned, "orchid#2", {
      ...matchedTo("orchid", venues.live),
      order: 1,
    }),
    bareLink(owned, "tasca", matchedTo("tasca", venues.hidden)),
    bareLink(owned, "ramiro", matchedTo("ramiro", venues.retired)),
    bareLink(owned, "newbar", {
      resolution: "candidate",
      appleId: "apple-newbar",
      point,
    }),
    bareLink(owned, "twins", {
      resolution: "ambiguous",
      reason: "catalog_duplicate",
      appleId: "apple-twins",
    }),
    bareLink(owned, "kiosk", { resolution: "missing_id", point }),
    bareLink(owned, "~"),
    bareLink(owned, "gone", {
      resolution: "excluded",
      reason: "removed",
      corrected: true,
    }),
  ];
}

async function insertLinks(
  backend: TestBackend,
  owned: Owned,
  count: number,
): Promise<void> {
  await backend.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      await ctx.db.insert(
        "savePlaceLinks",
        bareLink(owned, `place${i}`, { order: i, savedAt: SAVED_AT + i }),
      );
    }
  });
}

async function accountWithLinks(backend: TestBackend, count: number) {
  const account = await signedInUser(backend, { aiConsent: "unset" });
  const { userId } = account;
  const itemId = await backend.run((ctx) => insertPlaceSave(ctx, userId));
  await insertLinks(backend, { userId, itemId }, count);
  return { ...account, itemId };
}

async function linksOf(backend: TestBackend, userId: Id<"users">) {
  return await backend.run((ctx) =>
    ctx.db
      .query("savePlaceLinks")
      .withIndex("by_user_and_saved_at", (q) => q.eq("userId", userId))
      .collect(),
  );
}

async function exists(backend: TestBackend, id: Id<"users"> | Id<"items">) {
  return (await backend.run((ctx) => ctx.db.get(id))) !== null;
}

async function runPass(backend: TestBackend, userId: Id<"users">) {
  await backend.mutation(internal.users.processAccountDeletion, { userId });
}

async function drain(backend: TestBackend, userId: Id<"users">) {
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    if (!(await exists(backend, userId))) return;
    await runPass(backend, userId);
  }
  expect(await exists(backend, userId), "the drain never finished").toBe(false);
}

async function everythingButJobs(backend: TestBackend) {
  return await backend.run(async (ctx) => ({
    users: await ctx.db.query("users").collect(),
    items: await ctx.db.query("items").collect(),
    savePlaces: await ctx.db.query("savePlaces").collect(),
    savePlaceLinks: await ctx.db.query("savePlaceLinks").collect(),
    places: await ctx.db.query("places").collect(),
    placeProviderRefs: await ctx.db.query("placeProviderRefs").collect(),
  }));
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a stored save place link", () => {
  it("keeps every resolution and optional field, and is found through each index", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend, { aiConsent: "unset" });
    await backend.run(async (ctx) => {
      const venues = await insertVenues(ctx);
      const itemId = await insertPlaceSave(ctx, userId);
      const wanted = linksOfEveryKind({ userId, itemId }, venues);
      for (const link of wanted) await ctx.db.insert("savePlaceLinks", link);

      const mine = await ctx.db
        .query("savePlaceLinks")
        .withIndex("by_user_and_saved_at", (q) => q.eq("userId", userId))
        .collect();
      expect(
        mine.map(({ _id: _id, _creationTime: _time, ...link }) => link),
      ).toEqual(wanted);

      const repeated = await ctx.db
        .query("savePlaceLinks")
        .withIndex("by_item_and_key", (q) =>
          q.eq("itemId", itemId).eq("key", "orchid#2"),
        )
        .collect();
      expect(repeated.map((link) => link.order)).toEqual([1]);

      const atVenue = await ctx.db
        .query("savePlaceLinks")
        .withIndex("by_place_and_user", (q) =>
          q.eq("placeId", venues.live).eq("userId", userId),
        )
        .collect();
      expect(atVenue.map((link) => link.key)).toEqual(["orchid", "orchid#2"]);

      const waiting = await ctx.db
        .query("savePlaceLinks")
        .withIndex("by_apple_id_and_resolution", (q) =>
          q.eq("appleId", "apple-newbar").eq("resolution", "candidate"),
        )
        .collect();
      expect(waiting.map((link) => link.key)).toEqual(["newbar"]);
    });
  });
});

describe("deleting an account with save place links", () => {
  it("removes every kind of link and leaves the shared venues and another account's links alone", async () => {
    const backend = newConvexTest();
    const doomed = await signedInUser(backend, { aiConsent: "unset" });
    const other = await signedInUser(backend, { aiConsent: "unset" });
    await backend.run(async (ctx) => {
      const venues = await insertVenues(ctx);
      for (const { userId } of [doomed, other, doomed, other]) {
        const itemId = await insertPlaceSave(ctx, userId);
        for (const link of linksOfEveryKind({ userId, itemId }, venues)) {
          await ctx.db.insert("savePlaceLinks", link);
        }
      }
    });
    const before = await everythingButJobs(backend);
    const notDoomed = (row: { userId: string }) => row.userId !== doomed.userId;

    await doomed.t.mutation(api.users.deleteCurrentUserAccount, {});
    await drain(backend, doomed.userId);

    expect(await linksOf(backend, doomed.userId)).toEqual([]);
    expect(await linksOf(backend, other.userId)).toHaveLength(18);
    expect(await everythingButJobs(backend)).toEqual({
      users: before.users.filter((user) => user._id !== doomed.userId),
      items: before.items.filter(notDoomed),
      savePlaces: before.savePlaces.filter(notDoomed),
      savePlaceLinks: before.savePlaceLinks.filter(notDoomed),
      places: before.places,
      placeProviderRefs: before.placeProviderRefs,
    });
  });

  it.each([
    { count: 0, passes: 1 },
    { count: 1, passes: 2 },
    { count: DELETE_BATCH - 1, passes: 2 },
    { count: DELETE_BATCH, passes: 2 },
    { count: DELETE_BATCH + 1, passes: 3 },
    { count: 25 * DELETE_BATCH + 7, passes: 27 },
  ])(
    "removes $count links in $passes passes of at most one batch",
    async ({ count, passes }) => {
      const backend = newConvexTest({ transactionLimits: true });
      const { t, userId, itemId } = await accountWithLinks(backend, count);

      await t.mutation(api.users.deleteCurrentUserAccount, {});
      for (let pass = 1; pass < passes; pass++) {
        expect(await linksOf(backend, userId)).toHaveLength(
          Math.max(0, count - pass * DELETE_BATCH),
        );
        expect(await exists(backend, userId)).toBe(true);
        expect(await exists(backend, itemId)).toBe(true);
        await runPass(backend, userId);
      }

      expect(await linksOf(backend, userId)).toEqual([]);
      expect(await exists(backend, userId)).toBe(false);
    },
  );

  it("stops on bytes before a batch of large links passes the transaction limit", async () => {
    const backend = newConvexTest({ transactionLimits: true });
    const { t, userId, itemId } = await accountWithLinks(backend, 0);
    for (let i = 0; i < 24; i++) {
      await backend.run((ctx) =>
        ctx.db.insert(
          "savePlaceLinks",
          bareLink({ userId, itemId }, `large${i}`, {
            aliases: ["n".repeat(900_000)],
          }),
        ),
      );
    }

    await t.mutation(api.users.deleteCurrentUserAccount, {});
    expect(await exists(backend, userId)).toBe(true);
    await drain(backend, userId);

    const left = await backend.run((ctx) =>
      ctx.db.query("savePlaceLinks").first(),
    );
    expect(left).toBeNull();
  });

  it("leaves the saves and their copies the room they already used in one pass", async () => {
    const backend = newConvexTest({ transactionLimits: true });
    const { userId, t } = await signedInUser(backend, { aiConsent: "unset" });
    const large = "n".repeat(980_000);
    for (let i = 0; i < 4; i++) {
      await backend.run(async (ctx) => {
        const itemId = await ctx.db.insert("items", {
          userId,
          type: "note",
          status: "ready",
          tags: [],
          searchText: "",
          note: large,
        });
        await ctx.db.insert("savePlaces", {
          userId,
          itemId,
          savedAt: SAVED_AT,
          tags: [large],
        });
        await ctx.db.insert(
          "savePlaceLinks",
          bareLink({ userId, itemId }, "large", { aliases: [large] }),
        );
      });
    }

    await t.mutation(api.users.deleteCurrentUserAccount, {});
    await drain(backend, userId);

    expect(await linksOf(backend, userId)).toEqual([]);
  });

  it.each([{ linked: false }, { linked: true }])(
    "drains saves and copies that nearly fill one pass, with links: $linked",
    async ({ linked }) => {
      const backend = newConvexTest({ transactionLimits: true });
      const doomed = await signedInUser(backend, { aiConsent: "unset" });
      const other = await signedInUser(backend, { aiConsent: "unset" });
      await backend.run(async (ctx) => {
        const venues = await insertVenues(ctx);
        const itemId = await insertPlaceSave(ctx, other.userId);
        const owned = { userId: other.userId, itemId };
        for (const link of linksOfEveryKind(owned, venues)) {
          await ctx.db.insert("savePlaceLinks", link);
        }
      });
      const kept = await everythingButJobs(backend);
      for (let i = 0; i < 98; i++) {
        await backend.run(async (ctx) => {
          const itemId = await insertSave(ctx, {
            userId: doomed.userId,
            type: "link",
            status: "ready",
            tags: [],
            places: ["Test"],
            searchText: "test",
            intents: [
              { kind: "copy", label: "Caption", value: "x".repeat(42_500) },
            ],
          });
          if (linked) {
            await ctx.db.insert(
              "savePlaceLinks",
              bareLink({ userId: doomed.userId, itemId }, "test"),
            );
          }
        });
      }

      await doomed.t.mutation(api.users.deleteCurrentUserAccount, {});
      await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

      expect(await everythingButJobs(backend)).toEqual({
        ...kept,
        users: kept.users.filter((user) => user._id !== doomed.userId),
      });
    },
  );

  it.each(["memberships", "trips"] as const)(
    "drains links beside saves and %s that nearly fill one pass",
    async (heavy) => {
      const backend = newConvexTest({ transactionLimits: true });
      const { t, userId } = await signedInUser(backend, { aiConsent: "unset" });
      const memberships = heavy === "memberships";
      const copied = (chars: number) => [
        { kind: "copy" as const, label: "Caption", value: "x".repeat(chars) },
      ];
      for (let i = 0; i < DELETE_BATCH - 1; i++) {
        await backend.run(async (ctx) => {
          const itemId = await insertSave(ctx, {
            userId,
            type: "link",
            status: i < (memberships ? 90 : 39) ? "ready" : "failed",
            tags: [],
            searchText: "",
            ...(memberships && i < 90 ? { intents: copied(42_500) } : {}),
            ...(!memberships && i < 39 ? { content: "x".repeat(100_000) } : {}),
          });
          await ctx.db.insert(
            "savePlaceLinks",
            bareLink({ userId, itemId }, "test", {
              aliases: ["x".repeat(2_100)],
            }),
          );
          if (memberships) {
            const spaceId = await ctx.db.insert("spaces", {
              userId,
              name: "Trip",
            });
            await ctx.db.insert("spaceItems", {
              userId,
              spaceId,
              itemId,
              intents: copied(4_400),
            });
          } else if (i < 46) {
            await ctx.db.insert("tripPlans", {
              userId,
              city: "Lisbon",
              cover: "x".repeat(96_000),
              dayCount: 1,
              pace: "balanced",
              interests: [],
              stopCount: 0,
              savedCount: 0,
            });
          }
        });
      }

      await t.mutation(api.users.deleteCurrentUserAccount, {});
      await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

      expect(await exists(backend, userId)).toBe(false);
      expect(await linksOf(backend, userId)).toEqual([]);
    },
  );

  it("finishes on its own through the scheduled passes", async () => {
    const backend = newConvexTest();
    const { t, userId } = await accountWithLinks(backend, 3 * DELETE_BATCH);

    await t.mutation(api.users.deleteCurrentUserAccount, {});
    expect(await linksOf(backend, userId)).toHaveLength(2 * DELETE_BATCH);
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

    expect(await linksOf(backend, userId)).toEqual([]);
    expect(await exists(backend, userId)).toBe(false);
  });

  it("picks up links in a job that already passed the saves", async () => {
    const backend = newConvexTest();
    const { userId, itemId } = await accountWithLinks(
      backend,
      DELETE_BATCH + 1,
    );
    await backend.run(async (ctx) => {
      await ctx.db.patch(userId, { deleting: true });
      await ctx.db.delete(itemId);
      const rows = await ctx.db
        .query("savePlaces")
        .withIndex("by_user_and_savedAt", (q) => q.eq("userId", userId))
        .collect();
      for (const row of rows) await ctx.db.delete(row._id);
    });

    await runPass(backend, userId);
    expect(await linksOf(backend, userId)).toHaveLength(1);
    expect(await exists(backend, userId)).toBe(true);

    await runPass(backend, userId);
    expect(await linksOf(backend, userId)).toEqual([]);
    expect(await exists(backend, userId)).toBe(true);

    await runPass(backend, userId);
    expect(await exists(backend, userId)).toBe(false);
  });

  it("survives repeated requests and a job delivered again after the account is gone", async () => {
    const backend = newConvexTest();
    const doomed = await accountWithLinks(backend, 2 * DELETE_BATCH + 1);
    const other = await accountWithLinks(backend, 3);
    const kept = await linksOf(backend, other.userId);

    await doomed.t.mutation(api.users.deleteCurrentUserAccount, {});
    await doomed.t.mutation(api.users.deleteCurrentUserAccount, {});
    await drain(backend, doomed.userId);
    const after = await everythingButJobs(backend);
    await runPass(backend, doomed.userId);
    await runPass(backend, doomed.userId);

    expect(await everythingButJobs(backend)).toEqual(after);
    expect(await linksOf(backend, doomed.userId)).toEqual([]);
    expect(await linksOf(backend, other.userId)).toEqual(kept);
  });
});
