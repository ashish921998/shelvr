// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { describe, expect, it, vi } from "vitest";

import type { TestConvexForDataModel } from "convex-test";
import {
  insertSave,
  newConvexTest,
  seedNotes,
  signedInUser,
} from "./test.setup";

import { api } from "./_generated/api";
import type { DataModel, Id } from "./_generated/dataModel";
import { DELETE_BATCH } from "./users";

type TestCtx = TestConvexForDataModel<DataModel>;
type Backend = ReturnType<typeof newConvexTest>;

async function as(
  backend: Backend,
): Promise<{ t: TestCtx; userId: Id<"users"> }> {
  return await signedInUser(backend, { pro: true });
}

async function storeBlob(t: TestCtx): Promise<Id<"_storage">> {
  return await t.run(async (ctx) => {
    return await ctx.storage.store(
      new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])]),
    );
  });
}

async function seedOwnedData(t: TestCtx, userId: string) {
  const storageId = await storeBlob(t);
  const pendingStorageId = await storeBlob(t);

  return await t.run(async (ctx) => {
    const noteId = await ctx.db.insert("items", {
      userId,
      type: "note",
      status: "ready",
      tags: [],
      searchText: "grocery list",
      note: "milk",
      title: "Grocery",
    });
    const imageId = await ctx.db.insert("items", {
      userId,
      type: "image",
      status: "ready",
      tags: ["photo"],
      searchText: "photo",
      storageId,
      title: "Shot",
    });
    const spaceId = await ctx.db.insert("spaces", {
      userId,
      name: "Kitchen",
      dynamic: false,
    });
    const membershipId = await ctx.db.insert("spaceItems", {
      userId,
      spaceId,
      itemId: noteId,
      status: "saved",
    });
    const opId = await ctx.db.insert("itemOperations", {
      userId,
      operationId: "image:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      kind: "image",
      status: "pending",
      storageId: pendingStorageId,
      updatedAt: Date.now(),
    });
    return {
      noteId,
      imageId,
      spaceId,
      membershipId,
      opId,
      storageId,
      pendingStorageId,
    };
  });
}

async function deleteAndDrain(backend: Backend, t: TestCtx) {
  vi.useFakeTimers();
  try {
    await t.mutation(api.users.deleteCurrentUserAccount, {});
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
  } finally {
    vi.useRealTimers();
  }
}

describe("deleteCurrentUserAccount", () => {
  it("rejects unauthenticated callers", async () => {
    const t = newConvexTest();
    await expect(
      t.mutation(api.users.deleteCurrentUserAccount, {}),
    ).rejects.toThrow(/Not authenticated/);
  });

  it("removes items, spaces, memberships, operations, storage, and subscription", async () => {
    const backend = newConvexTest();
    const { t, userId } = await as(backend);
    const seeded = await seedOwnedData(t, userId);

    await t.run(async (ctx) => {
      expect(
        (
          await ctx.db
            .query("items")
            .withIndex("by_user", (q) => q.eq("userId", userId))
            .collect()
        ).length,
      ).toBe(2);
      expect(
        await ctx.db.system.get("_storage", seeded.storageId),
      ).not.toBeNull();
      expect(
        await ctx.db.system.get("_storage", seeded.pendingStorageId),
      ).not.toBeNull();
    });

    await t.run(async (ctx) => {
      await ctx.db.insert("cancelSurveys", {
        userId,
        askedAt: 1700000000000,
        outcome: "submitted",
        reason: "too_expensive",
        respondedAt: 1700000000001,
      });
      await ctx.db.insert("feedbackSubmissions", {
        userId,
        message: "Loved the app, sad to go",
        surface: "profile",
        status: "delivered",
        attempts: 1,
      });
      await ctx.db.insert("placeVisits", {
        userId,
        key: "tigre",
        name: "Tigre",
        itemId: seeded.noteId,
        visitedAt: 1700000000002,
      });
      await ctx.db.insert("trips", {
        userId,
        spaceId: seeded.spaceId,
        pace: "easy",
        days: [],
        wishlist: [],
      });
    });

    await deleteAndDrain(backend, t);

    await t.run(async (ctx) => {
      expect(
        await ctx.db
          .query("items")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect(),
      ).toHaveLength(0);
      expect(
        await ctx.db
          .query("spaces")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect(),
      ).toHaveLength(0);
      expect(
        await ctx.db
          .query("spaceItems")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect(),
      ).toHaveLength(0);
      expect(
        await ctx.db
          .query("itemOperations")
          .withIndex("by_user_operation", (q) => q.eq("userId", userId))
          .collect(),
      ).toHaveLength(0);
      expect(
        await ctx.db
          .query("subscriptions")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .unique(),
      ).toBeNull();
      expect(
        await ctx.db
          .query("feedbackSubmissions")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect(),
      ).toHaveLength(0);
      expect(
        await ctx.db
          .query("placeVisits")
          .withIndex("by_user_and_visited", (q) => q.eq("userId", userId))
          .collect(),
      ).toHaveLength(0);
      expect(
        await ctx.db
          .query("trips")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect(),
      ).toHaveLength(0);
      expect(await ctx.db.system.get("_storage", seeded.storageId)).toBeNull();
      expect(
        await ctx.db.system.get("_storage", seeded.pendingStorageId),
      ).toBeNull();
    });
  });

  it("ends a pass on bytes read, so a batch of long articles stays under the read limit", async () => {
    vi.useFakeTimers();
    try {
      const backend = newConvexTest();
      const { userId, t } = await signedInUser(backend, { pro: true });
      const article = "x".repeat(100_000);
      const count = 60;
      await backend.run(async (ctx) => {
        for (let i = 0; i < count; i++) {
          await ctx.db.insert("items", {
            userId,
            type: "link",
            status: "ready",
            url: `https://example.com/${i}`,
            tags: [],
            content: article,
            searchText: article,
          });
        }
      });
      const remaining = () =>
        backend.run(
          async (ctx) =>
            (
              await ctx.db
                .query("items")
                .withIndex("by_user", (q) => q.eq("userId", userId as string))
                .collect()
            ).length,
        );

      await t.mutation(api.users.deleteCurrentUserAccount, {});
      expect(await remaining()).toBeGreaterThan(0);
      expect(await remaining()).toBeLessThan(count);

      await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
      expect(await remaining()).toBe(0);
      expect(await backend.run((ctx) => ctx.db.get(userId))).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("drains accounts larger than one batch via scheduled continuations", async () => {
    vi.useFakeTimers();
    try {
      const backend = newConvexTest();
      const { userId, t } = await signedInUser(backend, {
        email: "big@example.com",
        pro: true,
        session: true,
      });
      await seedNotes(backend, userId, DELETE_BATCH + 1);

      await t.mutation(api.users.deleteCurrentUserAccount, {});
      await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

      await backend.run(async (ctx) => {
        expect(
          await ctx.db
            .query("items")
            .withIndex("by_user", (q) => q.eq("userId", userId as string))
            .collect(),
        ).toHaveLength(0);
        expect(
          await ctx.db
            .query("subscriptions")
            .withIndex("by_user", (q) => q.eq("userId", userId as string))
            .unique(),
        ).toBeNull();
        expect(await ctx.db.get(userId)).toBeNull();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not delete another user's data", async () => {
    const backend = newConvexTest();
    const { t: ta, userId: userA } = await as(backend);
    const { t: tb, userId: userB } = await as(backend);

    await seedOwnedData(ta, userA);
    const bSeeded = await seedOwnedData(tb, userB);

    await deleteAndDrain(backend, ta);

    await tb.run(async (ctx) => {
      const items = await ctx.db
        .query("items")
        .withIndex("by_user", (q) => q.eq("userId", userB))
        .collect();
      expect(items).toHaveLength(2);
      const spaces = await ctx.db
        .query("spaces")
        .withIndex("by_user", (q) => q.eq("userId", userB))
        .collect();
      expect(spaces).toHaveLength(1);
      expect(
        await ctx.db.system.get("_storage", bSeeded.storageId),
      ).not.toBeNull();
      const sub = await ctx.db
        .query("subscriptions")
        .withIndex("by_user", (q) => q.eq("userId", userB))
        .unique();
      expect(sub).not.toBeNull();
    });

    await expect(tb.query(api.spaces.listSpaces, {})).resolves.toHaveLength(1);
    await expect(ta.query(api.spaces.listSpaces, {})).rejects.toThrow(
      /Not authenticated/,
    );

    await ta.run(async (ctx) => {
      expect(
        await ctx.db
          .query("items")
          .withIndex("by_user", (q) => q.eq("userId", userA))
          .collect(),
      ).toHaveLength(0);
    });
  });

  it("removes auth sessions, accounts, and the users document", async () => {
    const backend = newConvexTest();

    const { userId, sessionId, t } = await signedInUser(backend, {
      email: "delete-me@example.com",
      pro: true,
      session: true,
    });
    const accountId = await backend.run(async (ctx) => {
      await ctx.db.insert("authRefreshTokens", {
        sessionId: sessionId!,
        expirationTime: Date.now() + 60_000,
      });
      const accountId = await ctx.db.insert("authAccounts", {
        userId,
        provider: "apple",
        providerAccountId: "apple-sub-1",
      });
      await ctx.db.insert("items", {
        userId: userId as string,
        type: "note",
        status: "ready",
        tags: [],
        searchText: "x",
        note: "x",
      });
      return accountId;
    });

    await t.mutation(api.users.deleteCurrentUserAccount, {});

    await backend.run(async (ctx) => {
      expect(await ctx.db.get(userId)).toBeNull();
      expect(await ctx.db.get(sessionId!)).toBeNull();
      expect(await ctx.db.get(accountId)).toBeNull();
      const tokens = await ctx.db
        .query("authRefreshTokens")
        .withIndex("sessionId", (q) => q.eq("sessionId", sessionId!))
        .collect();
      expect(tokens).toHaveLength(0);
      expect(
        await ctx.db
          .query("items")
          .withIndex("by_user", (q) => q.eq("userId", userId as string))
          .collect(),
      ).toHaveLength(0);
    });
  });

  it("drains more than one batch of feedback rows via scheduled continuations", async () => {
    vi.useFakeTimers();
    try {
      const backend = newConvexTest();
      const { userId, t } = await signedInUser(backend, {
        email: "chatty@example.com",
        pro: true,
        session: true,
      });
      await backend.run(async (ctx) => {
        for (let i = 0; i < DELETE_BATCH + 1; i++) {
          await ctx.db.insert("feedbackSubmissions", {
            userId: userId as string,
            message: `feedback ${i}`,
            surface: "home",
            status: "delivered",
            attempts: 1,
          });
        }
      });

      await t.mutation(api.users.deleteCurrentUserAccount, {});
      await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

      await backend.run(async (ctx) => {
        expect(
          await ctx.db
            .query("feedbackSubmissions")
            .withIndex("by_user", (q) => q.eq("userId", userId as string))
            .collect(),
        ).toHaveLength(0);
        expect(await ctx.db.get(userId)).toBeNull();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes the onboarding demo allowance with the account", async () => {
    const backend = newConvexTest();
    const { userId, t } = await signedInUser(backend, {
      email: "demo-delete@example.com",
      pro: true,
      session: true,
    });
    await backend.run(async (ctx) => {
      const itemId = await ctx.db.insert("items", {
        userId: userId as string,
        type: "link",
        status: "processing",
        url: "https://example.com",
        tags: [],
        searchText: "",
      });
      await ctx.db.insert("onboardingDemos", {
        userId: userId as string,
        itemId,
        createdAt: Date.now(),
      });
    });

    await t.mutation(api.users.deleteCurrentUserAccount, {});

    await backend.run(async (ctx) => {
      expect(
        await ctx.db
          .query("onboardingDemos")
          .withIndex("by_user", (q) => q.eq("userId", userId as string))
          .collect(),
      ).toHaveLength(0);
    });
  });
});

const copied = (chars: number) => [
  { kind: "copy" as const, label: "Caption", value: "x".repeat(chars) },
];

async function insertTrip(
  backend: Backend,
  userId: Id<"users">,
  coverChars: number,
) {
  await backend.run(async (ctx) => {
    const tripId = await ctx.db.insert("tripPlans", {
      userId,
      city: "Lisbon",
      cover: "x".repeat(coverChars),
      dayCount: 1,
      pace: "balanced",
      interests: [],
      stopCount: 1,
      savedCount: 0,
    });
    await ctx.db.insert("tripStops", {
      tripId,
      userId,
      day: 0,
      order: 0,
      source: "added",
      name: "Orchid",
      lat: 38.71,
      lng: -9.13,
    });
  });
}

async function insertFiledSave(
  backend: Backend,
  userId: Id<"users">,
  chars: { save: number; membership: number },
) {
  await backend.run(async (ctx) => {
    const itemId = await insertSave(ctx, {
      userId,
      type: "link",
      status: "ready",
      tags: [],
      searchText: "",
      intents: copied(chars.save),
    });
    const spaceId = await ctx.db.insert("spaces", { userId, name: "Trip" });
    await ctx.db.insert("spaceItems", {
      userId,
      spaceId,
      itemId,
      intents: copied(chars.membership),
    });
  });
}

async function largeRows(backend: Backend) {
  return await backend.run(async (ctx) => ({
    users: await ctx.db.query("users").collect(),
    items: await ctx.db.query("items").collect(),
    savePlaces: await ctx.db.query("savePlaces").collect(),
    spaces: await ctx.db.query("spaces").collect(),
    spaceItems: await ctx.db.query("spaceItems").collect(),
    tripPlans: await ctx.db.query("tripPlans").collect(),
    tripStops: await ctx.db.query("tripStops").collect(),
  }));
}

describe("deleting an account whose rows are large", () => {
  it.each([
    { rows: "trip covers", trips: 90, saves: 0, save: 0, membership: 0 },
    {
      rows: "trip covers beside saves and copies that nearly fill a pass",
      trips: 90,
      saves: 98,
      save: 42_500,
      membership: 10,
    },
    {
      rows: "space memberships",
      trips: 0,
      saves: DELETE_BATCH - 1,
      save: 10,
      membership: 96_000,
    },
    {
      rows: "space memberships beside saves and copies that nearly fill a pass",
      trips: 0,
      saves: 98,
      save: 42_500,
      membership: 20_000,
    },
    {
      rows: "copies that end just past the budget the saves left",
      trips: 0,
      saves: 89,
      save: 95_000,
      membership: 10,
    },
  ])(
    "finishes through the scheduled passes with large $rows",
    async ({ trips, saves, save, membership }) => {
      vi.useFakeTimers();
      try {
        const backend = newConvexTest({ transactionLimits: true });
        const other = await signedInUser(backend, { aiConsent: "unset" });
        await insertTrip(backend, other.userId, 96_000);
        await insertFiledSave(backend, other.userId, {
          save: 100,
          membership: 100,
        });
        const kept = await largeRows(backend);
        const { userId, t } = await signedInUser(backend, {
          aiConsent: "unset",
        });
        for (let i = 0; i < trips; i++) {
          await insertTrip(backend, userId, 96_000);
        }
        for (let i = 0; i < saves; i++) {
          await insertFiledSave(backend, userId, { save, membership });
        }

        await t.mutation(api.users.deleteCurrentUserAccount, {});
        await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

        expect(await largeRows(backend)).toEqual(kept);
      } finally {
        vi.useRealTimers();
      }
    },
  );
});

async function fencedUser(backend: Backend, itemCount: number) {
  const { userId, t } = await signedInUser(backend, {
    email: "fence@example.com",
    pro: true,
    session: true,
  });
  await seedNotes(backend, userId, itemCount);
  return { userId, t };
}

async function remainingItems(backend: TestCtx, userId: Id<"users">) {
  return await backend.run(
    async (ctx) =>
      (
        await ctx.db
          .query("items")
          .withIndex("by_user", (q) => q.eq("userId", userId as string))
          .collect()
      ).length,
  );
}

async function expectRetainedIdentityRejected(t: TestCtx) {
  await expect(t.query(api.spaces.listSpaces, {})).rejects.toThrow(
    /Not authenticated/,
  );
  await expect(
    t.mutation(api.items.createNoteItem, { text: "after deletion" }),
  ).rejects.toThrow(/Not authenticated/);
  await expect(t.action(api.appIntents.issueCaptureToken, {})).rejects.toThrow(
    /Not authenticated/,
  );
}

describe("account deletion fence", () => {
  it("marks the owner deleting in the first transaction and keeps the marker between batches", async () => {
    vi.useFakeTimers();
    try {
      const backend = newConvexTest();
      const { userId, t } = await fencedUser(backend, DELETE_BATCH + 1);

      await t.mutation(api.users.deleteCurrentUserAccount, {});

      expect(await remainingItems(backend, userId)).toBe(1);
      expect(await backend.run((ctx) => ctx.db.get(userId))).toMatchObject({
        deleting: true,
      });

      await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
      expect(await remainingItems(backend, userId)).toBe(0);
      expect(await backend.run((ctx) => ctx.db.get(userId))).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("resumes safely when deletion is requested again mid-cleanup and schedules the Apple revoke once", async () => {
    vi.useFakeTimers();
    try {
      const backend = newConvexTest();
      const { userId, t } = await fencedUser(backend, DELETE_BATCH + 1);
      await backend.run((ctx) =>
        ctx.db.insert("appleTokens", {
          userId,
          refreshToken: "r.token",
          updatedAt: Date.now(),
        }),
      );

      await t.mutation(api.users.deleteCurrentUserAccount, {});
      expect(await remainingItems(backend, userId)).toBe(1);
      await expect(
        t.mutation(api.users.deleteCurrentUserAccount, {}),
      ).resolves.toBeNull();
      expect(await remainingItems(backend, userId)).toBe(0);

      const revokes = await backend.run(async (ctx) =>
        (await ctx.db.system.query("_scheduled_functions").collect()).filter(
          (job) => job.name === "appleRevoke:revoke",
        ),
      );
      expect(revokes).toHaveLength(1);

      await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
      expect(await backend.run((ctx) => ctx.db.get(userId))).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("is a safe no-op once the account is gone", async () => {
    const backend = newConvexTest();
    const { userId, t } = await fencedUser(backend, 1);

    await t.mutation(api.users.deleteCurrentUserAccount, {});
    expect(await backend.run((ctx) => ctx.db.get(userId))).toBeNull();

    await expect(
      t.mutation(api.users.deleteCurrentUserAccount, {}),
    ).resolves.toBeNull();
    expect(await backend.run((ctx) => ctx.db.get(userId))).toBeNull();
  });

  it("rejects the retained identity in query, mutation and action while deleting and after removal", async () => {
    vi.useFakeTimers();
    try {
      const backend = newConvexTest();
      const { userId, t } = await fencedUser(backend, DELETE_BATCH + 1);

      await expect(t.query(api.spaces.listSpaces, {})).resolves.toEqual([]);
      await expect(
        t.action(api.appIntents.issueCaptureToken, {}),
      ).resolves.toEqual(expect.any(String));

      await t.mutation(api.users.deleteCurrentUserAccount, {});
      expect(await backend.run((ctx) => ctx.db.get(userId))).toMatchObject({
        deleting: true,
      });
      await expectRetainedIdentityRejected(t);
      expect(await remainingItems(backend, userId)).toBe(1);

      await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
      expect(await backend.run((ctx) => ctx.db.get(userId))).toBeNull();
      await expectRetainedIdentityRejected(t);
      expect(
        await backend.run((ctx) => ctx.db.query("captureTokens").collect()),
      ).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers null from getCurrentUser for a deleting owner", async () => {
    vi.useFakeTimers();
    try {
      const backend = newConvexTest();
      const { userId, t } = await fencedUser(backend, DELETE_BATCH + 1);
      await expect(t.query(api.users.getCurrentUser, {})).resolves.toEqual({
        _id: userId,
        email: "fence@example.com",
      });

      await t.mutation(api.users.deleteCurrentUserAccount, {});
      await expect(t.query(api.users.getCurrentUser, {})).resolves.toBeNull();

      await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
      await expect(t.query(api.users.getCurrentUser, {})).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("still rejects a signed-out deletion request", async () => {
    const backend = newConvexTest();
    await expect(
      backend.mutation(api.users.deleteCurrentUserAccount, {}),
    ).rejects.toThrow(/Not authenticated/);
  });
});

describe("setMyName", () => {
  it("names a nameless account for lists and invites, and keeps the full name", async () => {
    const backend = newConvexTest();
    const { t, userId } = await as(backend);
    expect(await t.query(api.users.getMyFirstName, {})).toBeNull();

    expect(
      await t.mutation(api.users.setMyName, { name: "  Maya   Lee " }),
    ).toBe("Maya");

    expect(await t.query(api.users.getMyFirstName, {})).toBe("Maya");
    const user = await t.run(async (ctx) => await ctx.db.get(userId));
    expect(user?.name).toBe("Maya Lee");
  });

  it("refuses a name nobody could be shown as", async () => {
    const backend = newConvexTest();
    const { t } = await as(backend);
    for (const name of ["   ", "maya@example.com", "x".repeat(41)]) {
      await expect(t.mutation(api.users.setMyName, { name })).rejects.toThrow(
        "Invalid name",
      );
    }
    expect(await t.query(api.users.getMyFirstName, {})).toBeNull();
  });
});
