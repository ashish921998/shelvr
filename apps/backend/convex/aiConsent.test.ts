// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { TestConvexForDataModel } from "convex-test";
import type { DataModel, Id } from "./_generated/dataModel";
import {
  insertConsentingUser,
  newConvexTest,
  setTestConsent,
  signedInUser,
} from "./test.setup";
import { aiAllowed } from "./aiConsent";

const generateObject = vi.hoisted(() => vi.fn());
const safeFetch = vi.hoisted(() => vi.fn());

vi.mock("ai", () => ({
  generateObject,
  wrapLanguageModel: vi.fn(() => ({})),
}));

vi.mock("./model/safeFetch", async (original) => ({
  ...(await original<typeof import("./model/safeFetch")>()),
  safeFetch,
}));

let USER: string;

type T = TestConvexForDataModel<DataModel>;

async function signedIn(
  backend = newConvexTest(),
  aiConsent: "granted" | "unset" = "granted",
): Promise<T> {
  const { t, userId } = await signedInUser(backend, { aiConsent });
  USER = userId;
  return t;
}

async function expectNoModelCall() {
  expect(generateObject).not.toHaveBeenCalled();
}

async function seedPro(t: T) {
  await t.run((ctx) =>
    ctx.db.insert("subscriptions", {
      userId: USER,
      status: "pro",
      expiresAt: Date.now() + 86_400_000,
      updatedAt: Date.now(),
    }),
  );
}

async function processing(
  t: T,
  fields: { type: "link"; url: string } | { type: "note"; note: string },
): Promise<Id<"items">> {
  return await t.run((ctx) =>
    ctx.db.insert("items", {
      userId: USER,
      status: "processing",
      processingRunId: "run-1",
      processingStartedAt: Date.now(),
      tags: [],
      searchText: "",
      ...fields,
    }),
  );
}

async function ready(t: T) {
  return await t.run((ctx) =>
    ctx.db.insert("items", {
      userId: USER,
      type: "note",
      status: "ready",
      title: "Lentil soup",
      description: "A weeknight soup",
      note: "Lentils, stock, lemon",
      tags: ["food"],
      searchText: "lentil soup",
    }),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubEnv("POSTHOG_PROJECT_TOKEN", "");
  generateObject.mockReset();
  generateObject.mockResolvedValue({
    object: {
      title: "Model title",
      description: "Model description.",
      tags: ["model"],
      spaceNames: ["Recipes"],
      intents: [],
      query: "lentils",
    },
  });
  safeFetch.mockReset();
  safeFetch.mockResolvedValue({ ok: false, code: "http_error", status: 599 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("one user's answer", () => {
  it("stays away from another user", async () => {
    const backend = newConvexTest();
    const t = await signedIn(backend);
    await t.run((ctx) => setTestConsent(ctx, USER, "declined"));
    const { userId: otherId } = await signedInUser(backend, {
      aiConsent: "unset",
    });
    expect(await backend.run((ctx) => aiAllowed(ctx, USER))).toBe(false);
    expect(await backend.run((ctx) => aiAllowed(ctx, otherId))).toBe(true);
  });
});

describe("a user who has not answered", () => {
  it("uses AI by default without writing a consent record", async () => {
    const t = await signedIn(newConvexTest(), "unset");
    const itemId = await processing(t, { type: "note", note: "Buy lentils" });
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    expect(generateObject).toHaveBeenCalledOnce();
    expect(await t.run((ctx) => ctx.db.get(itemId))).toMatchObject({
      status: "ready",
      title: "Model title",
    });
    expect(await t.run((ctx) => ctx.db.query("aiConsents").collect())).toEqual(
      [],
    );
  });
});

describe("a save that is gone", () => {
  it("is not allowed to be sent, whatever the consent answer", async () => {
    const t = await signedIn();
    const itemId = await processing(t, { type: "note", note: "Buy lentils" });
    expect(
      await t.query(internal.aiConsent.isAllowed, { userId: USER, itemId }),
    ).toBe(true);

    await t.run((ctx) => ctx.db.delete(itemId));

    expect(
      await t.query(internal.aiConsent.isAllowed, { userId: USER, itemId }),
    ).toBe(false);
    expect(await t.run((ctx) => aiAllowed(ctx, USER))).toBe(true);
  });
});

describe("a user who declined", () => {
  async function declined() {
    const t = await signedIn();
    await t.run((ctx) => setTestConsent(ctx, USER, "declined"));
    return t;
  }

  it("saves a link from what the page itself says, with no tags or suggestions", async () => {
    const t = await declined();
    const spaceId = await t.run((ctx) =>
      ctx.db.insert("spaces", { userId: USER, name: "Recipes", dynamic: true }),
    );
    safeFetch.mockResolvedValue({
      ok: true,
      finalUrl: "https://example.com/soup",
      status: 200,
      contentType: "text/html; charset=utf-8",
      bytes: new TextEncoder().encode(
        `<html><head><title>Lentil soup</title>
         <meta property="og:description" content="A weeknight soup">
         <meta property="og:site_name" content="Example Kitchen"></head>
         <body><article><p>${"Simmer the lentils. ".repeat(40)}</p></article></body></html>`,
      ),
    });
    const itemId = await processing(t, {
      type: "link",
      url: "https://example.com/soup",
    });

    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });

    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({
      status: "ready",
      title: "Lentil soup",
      description: "A weeknight soup",
      siteName: "Example Kitchen",
      tags: [],
      intents: [],
    });
    expect(item?.content).toContain("Simmer the lentils.");
    const memberships = await t.run((ctx) =>
      ctx.db
        .query("spaceItems")
        .withIndex("by_space", (q) => q.eq("spaceId", spaceId))
        .collect(),
    );
    expect(memberships).toEqual([]);
    await expectNoModelCall();
  });

  it("titles a note with its first line without splitting an emoji", async () => {
    const t = await declined();
    const itemId = await processing(t, {
      type: "note",
      note: `${"x".repeat(79)}🌉 Bay\nSecond line`,
    });
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({ status: "ready", title: "x".repeat(79) });
  });

  it("still saves a link whose page could not be read", async () => {
    const t = await declined();
    const itemId = await processing(t, {
      type: "link",
      url: "https://example.com/blocked",
    });
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({ status: "ready", enrichment: "partial" });
    expect(item?.title).toBeUndefined();
    await expectNoModelCall();
  });

  it("titles a note from its first line and keeps its text", async () => {
    const t = await declined();
    const itemId = await processing(t, {
      type: "note",
      note: "\n  Buy lentils  \nand a lemon",
    });
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    expect(await t.run((ctx) => ctx.db.get(itemId))).toMatchObject({
      status: "ready",
      title: "Buy lentils",
      note: "\n  Buy lentils  \nand a lemon",
      tags: [],
    });
    await expectNoModelCall();
  });

  it("keeps the tags and description an earlier, allowed run wrote", async () => {
    const t = await declined();
    const itemId = await processing(t, {
      type: "note",
      note: "Buy lentils and a lemon",
    });
    await t.run((ctx) =>
      ctx.db.patch(itemId, {
        status: "ready",
        tags: ["groceries"],
        description: "A short shopping list",
      }),
    );
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    expect(await t.run((ctx) => ctx.db.get(itemId))).toMatchObject({
      status: "ready",
      tags: ["groceries"],
      description: "A short shopping list",
    });
    await expectNoModelCall();
  });

  it("saves a photo untitled, without sending the image anywhere", async () => {
    const t = await declined();
    const itemId = await t.run(async (ctx) =>
      ctx.db.insert("items", {
        userId: USER,
        type: "image",
        status: "processing",
        processingRunId: "run-1",
        storageId: await ctx.storage.store(
          new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
        ),
        aspectRatio: 1.5,
        tags: [],
        searchText: "",
      }),
    );
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({ status: "ready", tags: [], aspectRatio: 1.5 });
    expect(item?.title).toBeUndefined();
    await expectNoModelCall();
  });

  it("gets no recommendations for a new space", async () => {
    const t = await declined();
    await ready(t);
    const spaceId = await t.run((ctx) =>
      ctx.db.insert("spaces", { userId: USER, name: "Recipes", dynamic: true }),
    );
    await t.action(internal.ai.recommendForSpace, { spaceId });
    await expectNoModelCall();
  });

  it("gets no steering when filing an item into a space", async () => {
    const t = newConvexTest();
    const { itemId, spaceId, userId } = await t.run(async (ctx) => {
      const userId = await insertConsentingUser(ctx);
      await ctx.db.insert("subscriptions", {
        userId,
        status: "pro",
        expiresAt: Date.now() + 86_400_000,
        updatedAt: Date.now(),
      });
      const itemId = await ctx.db.insert("items", {
        userId,
        type: "note",
        status: "ready",
        title: "Lentil soup",
        note: "Lentils, stock, lemon",
        tags: [],
        searchText: "lentil soup",
      });
      const spaceId = await ctx.db.insert("spaces", { userId, name: "Food" });
      await ctx.db.insert("spaceItems", {
        userId,
        itemId,
        spaceId,
        status: "saved",
      });
      return { itemId, spaceId, userId };
    });
    const steer = { itemId, spaceId, budgetCharged: true };

    await t.action(internal.ai.steerItemForSpace, steer);
    expect(generateObject).toHaveBeenCalledTimes(1);

    await t.run((ctx) => setTestConsent(ctx, userId, "declined"));
    await t.action(internal.ai.steerItemForSpace, steer);
    expect(generateObject).toHaveBeenCalledTimes(1);
  });
});

describe("the onboarding demo save", () => {
  it("finishes without the model for a user who declined", async () => {
    const t = await signedIn();
    await t.run((ctx) => setTestConsent(ctx, USER, "declined"));
    const itemId = await processing(t, {
      type: "link",
      url: "https://example.com/blocked",
    });
    await t.run((ctx) =>
      ctx.scheduler.runAfter(0, internal.ai.processItem, {
        itemId,
        runId: "run-1",
      }),
    );
    await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect((await t.run((ctx) => ctx.db.get(itemId)))?.status).toBe("ready");
    await expectNoModelCall();
  });
});

describe("account deletion", () => {
  it("removes the consent row", async () => {
    const t = await signedIn();
    await t.run((ctx) => setTestConsent(ctx, USER, "declined"));
    await t.mutation(api.users.deleteCurrentUserAccount, {});
    expect(await t.run((ctx) => ctx.db.query("aiConsents").collect())).toEqual(
      [],
    );
  });
});

describe("a decline that lands while a run is still out", () => {
  it("keeps the save's title, tags and description when the model's result arrives late", async () => {
    const t = await signedIn();
    const itemId = await ready(t);
    await t.run((ctx) => setTestConsent(ctx, USER, "declined"));

    await t.mutation(internal.items.finalizeItem, {
      itemId,
      reading: {},
      classification: {
        title: "Model title",
        description: "Model description.",
        tags: ["model"],
      },
    });

    expect(await t.run((ctx) => ctx.db.get(itemId))).toMatchObject({
      title: "Lentil soup",
      description: "A weeknight soup",
      tags: ["food"],
    });
  });

  it("keeps an existing title when a run without the model has none to offer", async () => {
    const t = await signedIn();
    await t.run((ctx) => setTestConsent(ctx, USER, "declined"));
    const itemId = await ready(t);

    await t.mutation(internal.items.finalizeItem, { itemId, reading: {} });

    expect((await t.run((ctx) => ctx.db.get(itemId)))?.title).toBe(
      "Lentil soup",
    );
  });

  it("discards the model's answer when AI goes off mid-save", async () => {
    const t = await signedIn();
    const itemId = await processing(t, { type: "note", note: "Buy lentils" });
    generateObject.mockImplementationOnce(async () => {
      await t.run((ctx) => setTestConsent(ctx, USER, "declined"));
      return {
        object: {
          title: "Model title",
          description: "Model description.",
          tags: ["model"],
          spaceNames: [],
          intents: [],
        },
      };
    });

    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });

    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({
      status: "ready",
      title: "Buy lentils",
      description: "",
      tags: [],
    });
    expect(await t.run((ctx) => ctx.db.query("spaceItems").collect())).toEqual(
      [],
    );
  });

  it("drops suggestions the model made for a new space", async () => {
    const t = await signedIn();
    const itemId = await ready(t);
    const spaceId = await t.run((ctx) =>
      ctx.db.insert("spaces", { userId: USER, name: "Recipes" }),
    );
    await t.run((ctx) => setTestConsent(ctx, USER, "declined"));

    await t.mutation(internal.items.suggestItemsForSpace, {
      spaceId,
      itemIds: [itemId],
    });

    expect(await t.run((ctx) => ctx.db.query("spaceItems").collect())).toEqual(
      [],
    );
  });
});

describe("a partial save after AI is turned off", () => {
  it("is retried, and the rerun completes it from the page without AI", async () => {
    const t = await signedIn();
    await seedPro(t);
    await t.run((ctx) => setTestConsent(ctx, USER, "declined"));
    const itemId = await processing(t, {
      type: "link",
      url: "https://example.com/soup",
    });
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    expect(await t.run((ctx) => ctx.db.get(itemId))).toMatchObject({
      status: "ready",
      enrichment: "partial",
    });
    safeFetch.mockResolvedValue({
      ok: true,
      finalUrl: "https://example.com/soup",
      status: 200,
      contentType: "text/html; charset=utf-8",
      bytes: new TextEncoder().encode(
        `<html><head><title>Lentil soup</title></head><body><article><p>${"Simmer the lentils. ".repeat(40)}</p></article></body></html>`,
      ),
    });
    expect(await t.mutation(api.items.retryItem, { id: itemId })).toBe(
      "scheduled",
    );
    await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    const rerun = await t.run((ctx) => ctx.db.get(itemId));
    expect(rerun).toMatchObject({ status: "ready", title: "Lentil soup" });
    expect(rerun?.enrichment).toBeUndefined();
    await expectNoModelCall();
  });
});
