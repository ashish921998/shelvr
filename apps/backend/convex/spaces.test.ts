// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import type { TestConvexForDataModel } from "convex-test";
import { newConvexTest, signedInUser } from "./test.setup";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "@convex/_generated/api";
import type { DataModel, Doc, Id } from "@convex/_generated/dataModel";
import { ConvexError } from "convex/values";
import {
  MAX_SPACE_DESCRIPTION_LENGTH,
  MAX_SPACE_NAME_LENGTH,
  SPACE_DESCRIPTION_TOO_LONG_MESSAGE,
  SPACE_NAME_EMPTY_MESSAGE,
  SPACE_NAME_TOO_LONG_MESSAGE,
} from "./model/spaceName";
import { insertMembership, type MembershipStatus } from "./model/memberships";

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

async function readSpace(
  t: TestCtx,
  spaceId: Id<"spaces">,
): Promise<Doc<"spaces">> {
  const space = await t.run((ctx) => ctx.db.get(spaceId));
  if (space === null) throw new Error("Space not found");
  return space;
}

async function fileSave(
  t: TestCtx,
  userId: string,
  spaceId: Id<"spaces">,
  itemId: Id<"items">,
  status: MembershipStatus = "saved",
): Promise<void> {
  await t.run(async (ctx) => {
    await insertMembership(ctx, {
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

  it("bounds the description, which the recommendation prompt carries", async () => {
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

describe("filing corrections", () => {
  it("keeps a removal and a saved membership through both AI passes", async () => {
    const { t, userId } = await entitledUser();
    const ids = await t.run(async (ctx) => {
      const spaceId = await ctx.db.insert("spaces", {
        userId,
        name: "Recipes",
        dynamic: true,
      });
      const itemId = await ctx.db.insert("items", {
        userId,
        type: "note",
        status: "ready",
        note: "Pasta",
        tags: [],
        searchText: "Pasta",
      });
      await ctx.db.insert("spaceItems", {
        ...{ itemId, spaceId },
        userId,
        status: "dismissed",
      });
      return { itemId, spaceId };
    });
    const statuses = async () =>
      (await t.run((ctx) => ctx.db.query("spaceItems").collect())).map(
        (row) => row.status,
      );
    await t.mutation(internal.items.setSpacesForItem, {
      itemId: ids.itemId,
      spaceIds: [ids.spaceId],
    });
    await t.mutation(internal.items.suggestItemsForSpace, {
      spaceId: ids.spaceId,
      itemIds: [ids.itemId],
    });
    expect(await statuses()).toEqual(["dismissed"]);

    await t.run(async (ctx) => {
      const [row] = await ctx.db.query("spaceItems").collect();
      await ctx.db.patch(row._id, { status: "saved" });
    });
    await t.mutation(internal.items.setSpacesForItem, {
      itemId: ids.itemId,
      spaceIds: [],
    });
    expect(await statuses()).toEqual(["saved"]);
  });
});

describe("denormalized space summary", () => {
  it("counts and previews follow filing, suggestion and item delete", async () => {
    const { t, userId } = await entitledUser();
    const spaceId = await t.mutation(api.spaces.createSpace, {
      name: "Recipes",
    });
    const born = await readSpace(t, spaceId);
    expect(born).toMatchObject({
      savedCount: 0,
      suggestedCount: 0,
      previewItemIds: [],
      suggestedPreviewItemIds: [],
    });

    const a = await seedItem(t, userId, "a");
    const b = await seedItem(t, userId, "b");
    const c = await seedItem(t, userId, "c");
    const d = await seedItem(t, userId, "d");
    for (const itemId of [a, b, c, d]) {
      await fileSave(t, userId, spaceId, itemId);
    }
    expect(await readSpace(t, spaceId)).toMatchObject({
      savedCount: 4,
      suggestedCount: 0,
      previewItemIds: [d, c, b],
    });

    const s = await seedItem(t, userId, "s");
    await t.mutation(internal.items.suggestItemsForSpace, {
      spaceId,
      itemIds: [s],
    });
    expect(await readSpace(t, spaceId)).toMatchObject({
      savedCount: 4,
      suggestedCount: 1,
      previewItemIds: [d, c, b],
      suggestedPreviewItemIds: [s],
    });

    await t.mutation(api.items.deleteItem, { id: s });
    expect(await readSpace(t, spaceId)).toMatchObject({
      savedCount: 4,
      suggestedCount: 0,
      previewItemIds: [d, c, b],
      suggestedPreviewItemIds: [],
    });
    await t.mutation(api.items.deleteItem, { id: a });
    expect(await readSpace(t, spaceId)).toMatchObject({
      savedCount: 3,
      previewItemIds: [d, c, b],
    });

    const other = await t.mutation(api.spaces.createSpace, { name: "Other" });
    await fileSave(t, userId, other, d);
    await t.mutation(api.items.deleteItem, { id: d });
    expect(await readSpace(t, spaceId)).toMatchObject({
      savedCount: 2,
      previewItemIds: [c, b],
    });
    expect(await readSpace(t, other)).toMatchObject({
      savedCount: 0,
      previewItemIds: [],
    });
    const joins = await t.run((ctx) =>
      ctx.db
        .query("spaceItems")
        .withIndex("by_item", (q) => q.eq("itemId", d))
        .collect(),
    );
    expect(joins).toHaveLength(0);
  });

  it("setSpacesForItem adds and withdraws suggestions", async () => {
    const { t, userId } = await entitledUser();
    const spaceId = await t.mutation(api.spaces.createSpace, {
      name: "Recipes",
      dynamic: true,
    });
    const x = await seedItem(t, userId, "x");
    const y = await seedItem(t, userId, "y");
    await t.mutation(internal.items.setSpacesForItem, {
      itemId: x,
      spaceIds: [spaceId],
    });
    await t.mutation(internal.items.setSpacesForItem, {
      itemId: y,
      spaceIds: [spaceId],
    });
    expect(await readSpace(t, spaceId)).toMatchObject({
      suggestedCount: 2,
      suggestedPreviewItemIds: [y, x],
    });
    await t.mutation(internal.items.setSpacesForItem, {
      itemId: y,
      spaceIds: [],
    });
    expect(await readSpace(t, spaceId)).toMatchObject({
      savedCount: 0,
      suggestedCount: 1,
      suggestedPreviewItemIds: [x],
    });
  });

  it("listSpaces reads counts and covers from the space row, not the joins", async () => {
    const { t, userId } = await entitledUser();
    const spaceId = await t.mutation(api.spaces.createSpace, {
      name: "Recipes",
    });
    const withImage = await seedItem(t, userId, "img");
    const noImage = await seedItem(t, userId, "note", false);
    await fileSave(t, userId, spaceId, withImage);
    await fileSave(t, userId, spaceId, noImage);

    let [listed] = await t.query(api.spaces.listSpaces, {});
    expect(listed.itemCount).toBe(2);
    expect(listed.suggestionCount).toBe(0);
    expect(listed.previews).toEqual([
      {
        url: expect.stringContaining("/api/storage/"),
        type: "link",
        suggested: false,
      },
    ]);

    await t.run((ctx) =>
      ctx.db.patch(spaceId, {
        savedCount: 7,
        suggestedCount: 3,
        previewItemIds: [],
        suggestedPreviewItemIds: [withImage],
      }),
    );
    [listed] = await t.query(api.spaces.listSpaces, {});
    expect(listed.itemCount).toBe(7);
    expect(listed.suggestionCount).toBe(3);
    expect(listed.previews).toEqual([
      {
        url: expect.stringContaining("/api/storage/"),
        type: "link",
        suggested: true,
      },
    ]);
  });

  it("lists legacy rows without a summary from a bounded fallback", async () => {
    const { t, userId } = await entitledUser();
    const legacy = await t.run((ctx) =>
      ctx.db.insert("spaces", { userId, name: "Legacy" }),
    );
    const a = await seedItem(t, userId, "a");
    const b = await seedItem(t, userId, "b");
    const s = await seedItem(t, userId, "s");
    await t.run(async (ctx) => {
      await ctx.db.insert("spaceItems", {
        userId,
        spaceId: legacy,
        itemId: a,
      });
      await ctx.db.insert("spaceItems", {
        userId,
        spaceId: legacy,
        itemId: b,
        status: "saved",
      });
      await ctx.db.insert("spaceItems", {
        userId,
        spaceId: legacy,
        itemId: s,
        status: "suggested",
      });
    });
    expect(await readSpace(t, legacy)).not.toHaveProperty("savedCount");

    const [listed] = await t.query(api.spaces.listSpaces, {});
    expect(listed.itemCount).toBe(2);
    expect(listed.suggestionCount).toBe(1);
    const covers = await t.run(async (ctx) =>
      Promise.all(
        [b, a, s].map(async (id) => {
          const item = await ctx.db.get(id);
          return await ctx.storage.getUrl(item!.storageId!);
        }),
      ),
    );
    expect(listed.previews.map((p) => p.url)).toEqual(covers);
    expect(await readSpace(t, legacy)).not.toHaveProperty("savedCount");
  });

  it("refills saved previews from the saved bucket even under a pile of newer dismissed rows", async () => {
    const { t, userId } = await entitledUser();
    const spaceId = await t.mutation(api.spaces.createSpace, {
      name: "Recipes",
    });
    const a = await seedItem(t, userId, "a");
    const b = await seedItem(t, userId, "b");
    const c = await seedItem(t, userId, "c");
    const d = await seedItem(t, userId, "d");
    for (const itemId of [a, b, c, d]) {
      await fileSave(t, userId, spaceId, itemId);
    }
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        const itemId = await ctx.db.insert("items", {
          userId,
          type: "note",
          status: "ready",
          tags: [],
          searchText: `d${i}`,
        });
        await ctx.db.insert("spaceItems", {
          userId,
          spaceId,
          itemId,
          status: "dismissed",
        });
      }
    });
    expect(await readSpace(t, spaceId)).toMatchObject({
      savedCount: 4,
      previewItemIds: [d, c, b],
    });

    await t.mutation(api.items.deleteItem, { id: d });
    expect(await readSpace(t, spaceId)).toMatchObject({
      savedCount: 3,
      previewItemIds: [c, b, a],
    });
  });

  it("refills the saved bucket from legacy status-less rows too", async () => {
    const { t, userId } = await entitledUser();
    const spaceId = await t.mutation(api.spaces.createSpace, {
      name: "Recipes",
    });
    const legacy = await seedItem(t, userId, "legacy");
    await t.run((ctx) =>
      ctx.db.insert("spaceItems", {
        userId,
        spaceId,
        itemId: legacy,
      }),
    );
    await t.run((ctx) => ctx.db.patch(spaceId, { savedCount: 1 }));
    const a = await seedItem(t, userId, "a");
    const b = await seedItem(t, userId, "b");
    const c = await seedItem(t, userId, "c");
    for (const itemId of [a, b, c]) {
      await fileSave(t, userId, spaceId, itemId);
    }
    expect(await readSpace(t, spaceId)).toMatchObject({
      savedCount: 4,
      previewItemIds: [c, b, a],
    });
    await t.mutation(api.items.deleteItem, { id: c });
    expect(await readSpace(t, spaceId)).toMatchObject({
      savedCount: 3,
      previewItemIds: [b, a, legacy],
    });
  });

  it("heals a small legacy row on its first write", async () => {
    const { t, userId } = await entitledUser();
    const legacy = await t.run((ctx) =>
      ctx.db.insert("spaces", { userId, name: "Legacy" }),
    );
    const a = await seedItem(t, userId, "a");
    const b = await seedItem(t, userId, "b");
    await t.run((ctx) =>
      ctx.db.insert("spaceItems", {
        userId,
        spaceId: legacy,
        itemId: a,
        status: "saved",
      }),
    );
    await fileSave(t, userId, legacy, b);
    expect(await readSpace(t, legacy)).toMatchObject({
      savedCount: 2,
      suggestedCount: 0,
      previewItemIds: [b, a],
      suggestedPreviewItemIds: [],
    });
  });
});

describe("reads that fan out", () => {
  it("listSpaces keeps newest-first order and each space's own covers", async () => {
    const { t, userId } = await entitledUser();
    const names = ["Older", "Middle", "Newest"];
    for (const name of names) {
      const spaceId = await t.mutation(api.spaces.createSpace, { name });
      const itemId = await seedItem(t, userId, `${name} save`);
      await fileSave(t, userId, spaceId, itemId);
    }

    const listed = await t.query(api.spaces.listSpaces, {});
    expect(listed.map((space) => [space.name, space.itemCount])).toEqual([
      ["Newest", 1],
      ["Middle", 1],
      ["Older", 1],
    ]);
    expect(listed.map((space) => space.previews.length)).toEqual([1, 1, 1]);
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
  it("refuses a steering claim once the steerItem budget is spent", async () => {
    const { t, userId } = await entitledUser();
    const spaceId = await t.mutation(api.spaces.createSpace, { name: "Bulk" });
    const itemId = await seedItem(t, userId, "i", false);
    await fileSave(t, userId, spaceId, itemId);
    const claim = () =>
      t.mutation(internal.spaces.claimSteeringInternal, { itemId, spaceId });
    for (let i = 0; i < 40; i++) expect(await claim()).toBe(true);
    expect(await claim()).toBe(false);
  });

  it("rate-limits the recommendation pass on createSpace", async () => {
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
    expect(
      jobs.filter((j) => j.name === "aiRecommendForSpace:recommendForSpace"),
    ).toHaveLength(10);
  });
});
