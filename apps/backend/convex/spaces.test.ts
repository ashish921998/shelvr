// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import type { TestConvexForDataModel } from "convex-test";
import { newConvexTest, signedInUser } from "./test.setup";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "@convex/_generated/api";
import type { DataModel, Id } from "@convex/_generated/dataModel";
import { ConvexError } from "convex/values";
import {
  MAX_SPACE_DESCRIPTION_LENGTH,
  MAX_SPACE_NAME_LENGTH,
  SPACE_DESCRIPTION_TOO_LONG_MESSAGE,
  SPACE_NAME_EMPTY_MESSAGE,
  SPACE_NAME_TOO_LONG_MESSAGE,
} from "./model/spaceName";
import type { MembershipStatus } from "./model/memberships";

type TestCtx = TestConvexForDataModel<DataModel>;

// convex-test runs runAfter(0) jobs on a real setTimeout; fake timers keep them queued.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

async function entitledUser(): Promise<{ t: TestCtx; userId: string }> {
  return await signedInUser(newConvexTest(), { pro: true });
}

async function seedItem(
  t: TestCtx,
  userId: string,
  label: string,
  withImage = true,
): Promise<Id<"items">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("items", {
      userId,
      type: "link",
      status: "ready",
      title: label,
      url: `https://example.com/${label}`,
      storageId: withImage
        ? await ctx.storage.store(new Blob([label]))
        : undefined,
      tags: [],
      searchText: label,
    }),
  );
}

async function fileSave(
  t: TestCtx,
  userId: string,
  spaceId: Id<"spaces">,
  itemId: Id<"items">,
  status: MembershipStatus = "saved",
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("spaceItems", {
      userId,
      spaceId,
      itemId,
      status,
      savedAt: (await ctx.db.get(itemId))!._creationTime,
    });
  });
}

describe("space creation", () => {
  it("is idempotent by trimmed name for onboarding retries", async () => {
    const { t, userId } = await entitledUser();

    const first = await t.mutation(api.spaces.createSpace, {
      name: "  Read later  ",
    });
    const second = await t.mutation(api.spaces.createSpace, {
      name: "Read later",
    });

    expect(second).toBe(first);

    await t.run(async (ctx) => {
      const subscription = await ctx.db
        .query("subscriptions")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      if (subscription === null) throw new Error("Subscription not found");
      await ctx.db.patch(subscription._id, {
        status: "lapsed",
        expiresAt: Date.now() - 1,
      });
    });

    await expect(
      t.mutation(api.spaces.createSpace, { name: "A new space" }),
    ).rejects.toThrow("Pro required");

    const retriedAfterLapse = await t.mutation(api.spaces.createSpace, {
      name: " Read later ",
    });
    expect(retriedAfterLapse).toBe(first);

    const spaces = await t.run(
      async (ctx) =>
        await ctx.db
          .query("spaces")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect(),
    );
    expect(spaces).toHaveLength(1);
  });

  it("bounds the description", async () => {
    const { t } = await entitledUser();
    const atLimit = "x".repeat(MAX_SPACE_DESCRIPTION_LENGTH);

    const tooLong = await t
      .mutation(api.spaces.createSpace, {
        name: "Too long",
        description: atLimit + "x",
      })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(tooLong).toBeInstanceOf(ConvexError);
    expect((tooLong as ConvexError<string>).data).toBe(
      SPACE_DESCRIPTION_TOO_LONG_MESSAGE,
    );
    const stored = await t.run((ctx) =>
      ctx.db
        .query("spaces")
        .filter((q) => q.eq(q.field("name"), "Too long"))
        .collect(),
    );
    expect(stored).toHaveLength(0);

    const id = await t.mutation(api.spaces.createSpace, {
      name: "At limit",
      description: atLimit,
    });
    const space = await t.run((ctx) => ctx.db.get(id));
    expect(space?.description).toBe(atLimit);
  });

  it("bounds the name on create with a message the client can show", async () => {
    const { t } = await entitledUser();
    const atLimit = "x".repeat(MAX_SPACE_NAME_LENGTH);
    const overLimit = atLimit + "x";

    // ConvexError, not Error: production redacts a plain Error to "Server Error".
    const tooLong = await t
      .mutation(api.spaces.createSpace, { name: overLimit })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(tooLong).toBeInstanceOf(ConvexError);
    expect((tooLong as ConvexError<string>).data).toBe(
      SPACE_NAME_TOO_LONG_MESSAGE,
    );

    const empty = await t
      .mutation(api.spaces.createSpace, { name: "   " })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(empty).toBeInstanceOf(ConvexError);
    expect((empty as ConvexError<string>).data).toBe(SPACE_NAME_EMPTY_MESSAGE);

    const id = await t.mutation(api.spaces.createSpace, { name: atLimit });
    const row = await t.run(async (ctx) => await ctx.db.get(id));
    expect(row?.name).toBe(atLimit);
  });

  it("leaves a space named before the limit usable: replay finds it", async () => {
    const { t, userId } = await entitledUser();
    const legacyName = "y".repeat(MAX_SPACE_NAME_LENGTH + 5);
    const legacyId = await t.run(
      async (ctx) =>
        await ctx.db.insert("spaces", {
          userId,
          name: legacyName,
          dynamic: false,
        }),
    );

    expect(
      await t.mutation(api.spaces.createSpace, { name: ` ${legacyName} ` }),
    ).toBe(legacyId);
  });
});

describe("space reads", () => {
  it("removes a deleted save from every space and leaves other saves filed", async () => {
    const { t, userId } = await entitledUser();
    const gone = await seedItem(t, userId, "gone");
    const kept = await seedItem(t, userId, "kept");
    for (const name of ["Recipes", "Other"]) {
      const spaceId = await t.mutation(api.spaces.createSpace, { name });
      await fileSave(t, userId, spaceId, gone);
      await fileSave(t, userId, spaceId, kept);
    }
    await t.mutation(api.items.deleteItem, { id: gone });
    const rows = await t.run((ctx) => ctx.db.query("spaceItems").collect());
    expect(rows.map((row) => row.itemId)).toEqual([kept, kept]);
  });

  it("listSpaces lists newest first with the empty counts and covers installed apps expect", async () => {
    const { t, userId } = await entitledUser();
    const older = await t.mutation(api.spaces.createSpace, { name: "Older" });
    await fileSave(t, userId, older, await seedItem(t, userId, "save"));
    await t.mutation(api.spaces.createSpace, { name: "Newest" });
    const empty = { itemCount: 0, suggestionCount: 0, previews: [] };
    expect(await t.query(api.spaces.listSpaces, {})).toMatchObject([
      { name: "Newest", ...empty },
      { _id: older, name: "Older", ...empty },
    ]);
  });

  it("files a new save into the space it names", async () => {
    const { t, userId } = await entitledUser();
    const spaceId = await t.mutation(api.spaces.createSpace, { name: "Trips" });
    const itemId = await t.mutation(api.items.createLinkItem, {
      url: "https://example.com/trip",
      spaceId,
    });
    const [row, item] = await t.run(async (ctx) => [
      await ctx.db.query("spaceItems").unique(),
      await ctx.db.get(itemId),
    ]);
    expect(row).toMatchObject({
      ...{ userId, spaceId, itemId },
      status: "saved",
      savedAt: item?._creationTime,
    });
  });

  it("getItem names only the spaces a save is filed in", async () => {
    const { t, userId } = await entitledUser();
    const itemId = await seedItem(t, userId, "lamp");
    const kept = await t.mutation(api.spaces.createSpace, { name: "Home" });
    const alsoKept = await t.mutation(api.spaces.createSpace, {
      name: "Gifts",
    });
    const dismissed = await t.mutation(api.spaces.createSpace, {
      name: "Office",
    });
    await fileSave(t, userId, kept, itemId);
    await fileSave(t, userId, alsoKept, itemId);
    await fileSave(t, userId, dismissed, itemId, "dismissed");

    const item = await t.query(api.items.getItem, { id: itemId });
    expect(item?.spaces.map((space) => space.name).sort()).toEqual([
      "Gifts",
      "Home",
    ]);
    expect(item?.imageUrl).toEqual(expect.any(String));
  });
});

describe("spend controls", () => {
  it("rate-limits createSpace and starts no AI work", async () => {
    const { t, userId } = await entitledUser();
    for (let i = 0; i < 10; i++) {
      await t.mutation(api.spaces.createSpace, { name: `Space ${i}` });
    }
    const replay = await t.mutation(api.spaces.createSpace, {
      name: "Space 0",
    });
    expect(replay).toBeDefined();
    await expect(
      t.mutation(api.spaces.createSpace, { name: "Space 10" }),
    ).rejects.toThrow();
    const spaces = await t.run((ctx) =>
      ctx.db
        .query("spaces")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
    );
    expect(spaces).toHaveLength(10);
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs).toEqual([]);
  });
});

describe("work left over from the previous deploy", () => {
  it("answers queued folder jobs and saves already being processed, and files nothing", async () => {
    const { t, userId } = await entitledUser();
    const spaceId = await t.mutation(api.spaces.createSpace, {
      name: "Smart",
      dynamic: true,
    });
    const itemId = await seedItem(t, userId, "save");
    expect(
      await t.action(internal.aiRecommendForSpace.recommendForSpace, {
        spaceId,
      }),
    ).toBeNull();
    expect(
      await t.action(internal.ai.steerItemForSpace, { itemId, spaceId }),
    ).toBeNull();
    expect(
      await t.query(internal.spaces.listSpacesInternal, { userId }),
    ).toEqual([]);
    expect(
      await t.mutation(internal.items.setSpacesForItem, {
        itemId,
        spaceIds: [spaceId],
        runId: "run-1",
      }),
    ).toEqual([]);
    expect(
      await t.query(internal.spaces.listSavedSpaceIdsForItemInternal, {
        itemId,
      }),
    ).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("spaceItems").collect())).toEqual(
      [],
    );
  });
});
