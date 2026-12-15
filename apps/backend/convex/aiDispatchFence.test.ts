// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getFunctionName,
  type DefaultFunctionArgs,
  type RegisteredAction,
} from "convex/server";
import { api, internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { findProductLinks, processItem, steerItemForSpace } from "./ai";
import { recommendForSpace } from "./aiRecommendForSpace";
import {
  newConvexTest,
  insertConsentingUser,
  setTestConsent,
} from "./test.setup";
import { aiAllowed } from "./aiConsent";

const streamObject = vi.hoisted(() => vi.fn());
const generateObject = vi.hoisted(() => vi.fn());
const readPage = vi.hoisted(() => vi.fn());
const readStoredImage = vi.hoisted(() => vi.fn());
const safeFetch = vi.hoisted(() => vi.fn());
vi.mock("ai", async (original) => ({
  ...(await original<typeof import("ai")>()),
  generateObject,
  streamObject,
}));
vi.mock("./model/pageRead", async (original) => ({
  ...(await original<typeof import("./model/pageRead")>()),
  readPage,
}));
vi.mock("./model/storedImage", async (original) => ({
  ...(await original<typeof import("./model/storedImage")>()),
  readStoredImage,
}));
vi.mock("./model/safeFetch", async (original) => ({
  ...(await original<typeof import("./model/safeFetch")>()),
  safeFetch,
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubEnv("POSTHOG_PROJECT_TOKEN", "");
  vi.stubEnv("SERPAPI_KEY", "unit-test");
  generateObject.mockReset().mockResolvedValue({
    object: {
      title: "Synthetic title",
      description: "Synthetic description",
      tags: [],
      spaceNames: [],
      intents: [],
      itemNumbers: [1],
      query: "synthetic product",
    },
  });
  readPage.mockReset().mockResolvedValue({
    status: "ok",
    page: { title: "Synthetic page", content: "Synthetic body" },
  });
  readStoredImage.mockReset().mockResolvedValue({
    bytes: new Uint8Array([1]),
    mediaType: "image/png",
  });
  safeFetch.mockReset().mockResolvedValue({ ok: false, code: "http_error" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function handler<Args extends DefaultFunctionArgs, Result>(
  action: RegisteredAction<"internal", Args, Result>,
) {
  return (
    action as typeof action & {
      _handler: (ctx: ActionCtx, args: Args) => Result;
    }
  )._handler;
}

type PausedQuery = { name: string; args: unknown; result: unknown };

function queryBarrier(
  ctx: ActionCtx,
  name: string,
  occurrence = 1,
  before = false,
) {
  const reached = deferred();
  const resume = deferred();
  let pausedQuery: PausedQuery | undefined;
  let calls = 0;
  const runQuery: ActionCtx["runQuery"] = async (ref, ...args) => {
    const shouldPause = getFunctionName(ref) === name && ++calls === occurrence;
    if (before && shouldPause) {
      reached.resolve();
      await resume.promise;
    }
    const value = await ctx.runQuery(ref, ...args);
    if (!before && shouldPause) {
      pausedQuery = {
        name: getFunctionName(ref),
        args: args[0],
        result: value,
      };
      reached.resolve();
      await resume.promise;
    }
    return value;
  };
  return {
    ctx: { ...ctx, runQuery },
    reached,
    resume,
    get pausedQuery() {
      return pausedQuery;
    },
  };
}

async function fixture(type: "note" | "link" | "image" = "note") {
  const t = newConvexTest();
  const userId = await t.run((ctx) => insertConsentingUser(ctx));
  const foreignId = await t.run((ctx) => insertConsentingUser(ctx));
  const itemId = await t.run(async (ctx) =>
    ctx.db.insert("items", {
      userId,
      type,
      status: "ready",
      title: "Synthetic save",
      description: "Synthetic description",
      note: type === "note" ? "Synthetic note" : undefined,
      url: type === "link" ? "https://example.com/synthetic" : undefined,
      storageId:
        type === "image"
          ? await ctx.storage.store(new Blob(["synthetic"]))
          : undefined,
      tags: [],
      searchText: "",
    }),
  );
  const spaceId = await t.run((ctx) =>
    ctx.db.insert("spaces", {
      userId,
      name: "Synthetic space",
      description: "Synthetic purpose",
      dynamic: true,
    }),
  );
  return { t, userId, foreignId, itemId, spaceId };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
type Invalidation =
  | "removed owner"
  | "deleting owner"
  | "deleted item"
  | "foreign item"
  | "declined";
async function invalidate(f: Fixture, kind: Invalidation) {
  await f.t.run(async (ctx) => {
    if (kind === "removed owner") await ctx.db.delete(f.userId);
    else if (kind === "deleting owner")
      await ctx.db.patch(f.userId, { deleting: true });
    else if (kind === "deleted item") await ctx.db.delete(f.itemId);
    else if (kind === "foreign item")
      await ctx.db.patch(f.itemId, { userId: f.foreignId });
    else await setTestConsent(ctx, f.userId, "declined");
  });
}

async function paused(
  f: Fixture,
  name: string,
  run: (ctx: ActionCtx) => Promise<unknown>,
  change: (query: PausedQuery | undefined) => Promise<void>,
  occurrence = 1,
  before = false,
) {
  await f.t.action(async (ctx) => {
    const barrier = queryBarrier(ctx, name, occurrence, before);
    const running = run(barrier.ctx);
    await barrier.reached.promise;
    await change(barrier.pausedQuery);
    barrier.resume.resolve();
    await running;
  });
}

describe("AI dispatch uses fresh live ownership", () => {
  it("reads recommendation context once and survivors once after hydration", async () => {
    const f = await fixture();
    const calls: string[] = [];
    generateObject.mockImplementation(async () => {
      expect(
        calls.filter((name) => name === "spaces:survivingCandidates"),
      ).toHaveLength(1);
      expect(calls.indexOf("spaces:survivingCandidates")).toBeGreaterThan(
        calls.indexOf("items:listReadyItemsInternal"),
      );
      return { object: { itemNumbers: [] } };
    });
    await f.t.action(async (ctx) => {
      const runQuery: ActionCtx["runQuery"] = async (ref, ...args) => {
        calls.push(getFunctionName(ref));
        return await ctx.runQuery(ref, ...args);
      };
      await handler(recommendForSpace)(
        { ...ctx, runQuery },
        { spaceId: f.spaceId },
      );
    });
    expect(
      calls.filter((name) => name === "spaces:recommendationContext"),
    ).toHaveLength(1);
    expect(generateObject).toHaveBeenCalledOnce();
  });

  it("rejects empty recommendation validation", async () => {
    const f = await fixture();
    await expect(
      f.t.query(internal.spaces.survivingCandidates, {
        spaceId: f.spaceId,
        userId: f.userId,
        itemIds: [],
      }),
    ).rejects.toThrow("No candidates");
  });

  it.each(["note", "text product"] as const)(
    "uses one consent query before the %s model call",
    async (path) => {
      const f = await fixture();
      let checks = 0;
      generateObject.mockImplementation(async () => {
        expect(checks).toBe(1);
        return {
          object: {
            title: "Synthetic title",
            description: "",
            tags: [],
            spaceNames: [],
            intents: [],
            query: "",
          },
        };
      });
      await f.t.action(async (ctx) => {
        const runQuery: ActionCtx["runQuery"] = async (ref, ...args) => {
          if (getFunctionName(ref) === "aiConsent:isAllowed") checks++;
          return await ctx.runQuery(ref, ...args);
        };
        const action = path === "note" ? processItem : findProductLinks;
        await handler(action)({ ...ctx, runQuery }, { itemId: f.itemId });
      });
      expect(generateObject).toHaveBeenCalledOnce();
    },
  );

  it.each(["removed owner", "deleting owner", "declined"] as const)(
    "rejects %s even without an item identity",
    async (kind) => {
      const f = await fixture();
      await invalidate(f, kind);
      expect(await f.t.run((ctx) => aiAllowed(ctx, f.userId))).toBe(false);
    },
  );
  it.each(["deleted item", "foreign item"] as const)(
    "rejects %s for a live owner who chose Allow",
    async (kind) => {
      const f = await fixture();
      await invalidate(f, kind);
      expect(
        await f.t.query(internal.aiConsent.isAllowed, {
          userId: f.userId,
          itemId: f.itemId,
        }),
      ).toBe(false);
    },
  );
  it("allows an account by default but honors an explicit opt-out", async () => {
    const f = await fixture();
    await f.t.run(async (ctx) => {
      const rows = await ctx.db.query("aiConsents").collect();
      for (const row of rows) await ctx.db.delete(row._id);
    });
    expect(
      await f.t.query(internal.aiConsent.isAllowed, {
        userId: f.userId,
        itemId: f.itemId,
      }),
    ).toBe(true);
    await f.t.run((ctx) => setTestConsent(ctx, f.userId, "declined"));
    expect(await f.t.run((ctx) => aiAllowed(ctx, f.userId))).toBe(false);
  });

  it.each([
    "removed owner",
    "deleting owner",
    "deleted item",
    "foreign item",
    "declined",
  ] as const)("does not classify a hydrated note after %s", async (kind) => {
    const f = await fixture();
    await paused(
      f,
      "aiConsent:isAllowed",
      (ctx) => handler(processItem)(ctx, { itemId: f.itemId }),
      () => invalidate(f, kind),
      1,
      true,
    );
    expect(generateObject).not.toHaveBeenCalled();
  });

  it.each(["note", "image", "link"] as const)(
    "keeps successful live %s processing",
    async (type) => {
      const f = await fixture(type);
      await f.t.action(internal.ai.processItem, { itemId: f.itemId });
      expect(generateObject).toHaveBeenCalledOnce();
      expect(await f.t.run((ctx) => ctx.db.get(f.itemId))).toMatchObject({
        title: "Synthetic title",
        status: "ready",
      });
    },
  );

  it.each([
    ["link", "deleting owner"],
    ["image", "deleting owner"],
    ["link", "deleted item"],
    ["image", "deleted item"],
  ] as const)("blocks hydrated %s content after %s", async (type, kind) => {
    const f = await fixture(type);
    const reached = deferred();
    const resume = deferred();
    const providerRead = type === "link" ? readPage : readStoredImage;
    const loaded = await providerRead();
    providerRead.mockImplementationOnce(async () => {
      reached.resolve();
      await resume.promise;
      return loaded;
    });
    const running = f.t.action(internal.ai.processItem, { itemId: f.itemId });
    await reached.promise;
    await invalidate(f, kind);
    resume.resolve();
    await running;
    expect(generateObject).not.toHaveBeenCalled();
  });

  it("blocks a hydrated text product query before its single consent check", async () => {
    const f = await fixture();
    await paused(
      f,
      "aiConsent:isAllowed",
      (ctx) => handler(findProductLinks)(ctx, { itemId: f.itemId }),
      () => invalidate(f, "deleted item"),
      1,
      true,
    );
    expect(generateObject).not.toHaveBeenCalled();
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it("preserves a live text product search", async () => {
    const f = await fixture();
    generateObject.mockResolvedValue({ object: { query: "" } });
    await f.t.action(internal.ai.findProductLinks, { itemId: f.itemId });
    expect(generateObject).toHaveBeenCalledOnce();
    expect(await f.t.run((ctx) => ctx.db.get(f.itemId))).toMatchObject({
      productsStatus: "ready",
      products: [],
    });
  });

  it.each(["deleted item", "deleting owner", "foreign item"] as const)(
    "blocks steering after hydrated %s",
    async (kind) => {
      const f = await fixture();
      await f.t.run((ctx) =>
        ctx.db.insert("subscriptions", {
          userId: f.userId,
          status: "pro",
          expiresAt: Date.now() + 86400000,
          updatedAt: Date.now(),
        }),
      );
      await f.t.run((ctx) =>
        ctx.db.insert("spaceItems", {
          userId: f.userId,
          itemId: f.itemId,
          spaceId: f.spaceId,
          status: "saved",
        }),
      );
      await paused(
        f,
        "items:getItemInternal",
        (ctx) =>
          handler(steerItemForSpace)(ctx, {
            itemId: f.itemId,
            spaceId: f.spaceId,
            budgetCharged: true,
          }),
        () => invalidate(f, kind),
      );
      expect(generateObject).not.toHaveBeenCalled();
    },
  );

  it.each([
    "removed owner",
    "deleting owner",
    "deleted item",
    "foreign item",
    "declined",
  ] as const)(
    "does not classify recommendations after hydrated %s",
    async (kind) => {
      const f = await fixture();
      await paused(
        f,
        "items:listReadyItemsInternal",
        (ctx) => handler(recommendForSpace)(ctx, { spaceId: f.spaceId }),
        () => invalidate(f, kind),
      );
      expect(generateObject).not.toHaveBeenCalled();
    },
  );

  it("drops a deleted candidate and renumbers surviving recommendations", async () => {
    const f = await fixture();
    const survivingId = await f.t.run((ctx) =>
      ctx.db.insert("items", {
        userId: f.userId,
        type: "note",
        status: "ready",
        title: "Surviving synthetic",
        tags: [],
        searchText: "",
      }),
    );
    await paused(
      f,
      "items:listReadyItemsInternal",
      (ctx) => handler(recommendForSpace)(ctx, { spaceId: f.spaceId }),
      () => invalidate(f, "deleted item"),
    );
    expect(generateObject.mock.calls[0][0].prompt).not.toContain(
      "Synthetic save",
    );
    expect(generateObject.mock.calls[0][0].prompt).toContain(
      "1. Surviving synthetic",
    );
    expect(
      await f.t.run((ctx) => ctx.db.query("spaceItems").collect()),
    ).toMatchObject([{ itemId: survivingId, status: "suggested" }]);
  });

  it.each(["removed", "foreign"] as const)(
    "does not classify a %s space after candidate hydration",
    async (kind) => {
      const f = await fixture();
      await paused(
        f,
        "items:listReadyItemsInternal",
        (ctx) => handler(recommendForSpace)(ctx, { spaceId: f.spaceId }),
        () =>
          f.t.run(async (ctx) => {
            if (kind === "removed") await ctx.db.delete(f.spaceId);
            else await ctx.db.patch(f.spaceId, { userId: f.foreignId });
          }),
      );
      expect(generateObject).not.toHaveBeenCalled();
    },
  );

  it("bounds recommendation validation to 100 identities", async () => {
    const f = await fixture();
    await expect(
      f.t.query(internal.spaces.survivingCandidates, {
        userId: f.userId,
        spaceId: f.spaceId,
        itemIds: Array.from({ length: 101 }, () => f.itemId),
      }),
    ).rejects.toThrow("Too many candidates");
  });

  it.each(["removed owner", "deleting owner", "space removed"] as const)(
    "does not ask the model for a cached space after %s",
    async (kind) => {
      const f = await fixture();
      await paused(
        f,
        "spaces:recommendationContext",
        (ctx) => handler(recommendForSpace)(ctx, { spaceId: f.spaceId }),
        async () => {
          if (kind === "space removed")
            await f.t.run((ctx) => ctx.db.delete(f.spaceId));
          else await invalidate(f, kind);
        },
        1,
        true,
      );
      expect(generateObject).not.toHaveBeenCalled();
    },
  );
});

async function sharedLink() {
  const f = await fixture("link");
  const runId = "preview-run";
  await f.t.run(async (ctx) => {
    await ctx.db.patch(f.itemId, {
      status: "processing",
      processingRunId: runId,
      processingStartedAt: Date.now(),
    });
    await ctx.db.insert("itemOperations", {
      userId: f.userId,
      itemId: f.itemId,
      operationId: "share:preview",
      kind: "link",
      status: "complete",
      updatedAt: Date.now(),
    });
  });
  const progress = (owner = f.userId) =>
    f.t
      .withIdentity({ subject: `${owner}|session` })
      .query(api.items.shareProgress, { id: f.itemId });
  return { ...f, runId, progress };
}

it("shows complete names before the model finishes and clears previews on settlement", async () => {
  const f = await sharedLink();
  const observed: unknown[] = [];
  async function* chunks() {
    yield { places: ["Par"] };
    observed.push(await f.progress());
    yield { places: ["Park", "Ca"] };
    observed.push(await f.progress());
    yield { places: ["Park", "Cafe"], title: "Title" };
    observed.push(await f.progress());
  }
  streamObject.mockReturnValueOnce({
    partialObjectStream: chunks(),
    object: Promise.resolve({
      title: "Title",
      description: "Description",
      tags: [],
      spaceNames: [],
      intents: [],
      cities: ["Lisbon"],
      places: ["Park", "Cafe"],
    }),
  });
  await f.t.action(internal.ai.processItem, {
    itemId: f.itemId,
    runId: f.runId,
    previewShare: true,
  });
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    streamObject.mock.calls.at(-1)?.[0].onFinish({
      usage: {
        inputTokens: 42,
        inputTokenDetails: { cacheReadTokens: 7 },
        outputTokens: 12,
        outputTokenDetails: { reasoningTokens: 3 },
      },
    });
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      event: "model_usage",
      input_tokens: 42,
      cache_read_tokens: 7,
      output_tokens: 12,
      reasoning_tokens: 3,
    });
  } finally {
    log.mockRestore();
  }
  expect(observed).toEqual([
    { status: "processing" },
    { status: "processing", previewNames: ["Park"] },
    { status: "processing", previewNames: ["Park", "Cafe"] },
  ]);
  expect(await f.progress()).toMatchObject({
    status: "ready",
    places: ["Park", "Cafe"],
  });
  const op = await f.t.run((ctx) => ctx.db.query("itemOperations").first());
  expect(op?.itemId).toEqual(f.itemId);
  expect(op?.sharePreview).toBeUndefined();
});

it.each([
  ["partial", [], true],
  ["partial", ["Park"], true],
  ["no_article", [], false],
  [undefined, [], false],
] as const)(
  "marks a %s ready save with places %j as partial only when its read was incomplete",
  async (enrichment, places, partial) => {
    const f = await sharedLink();
    await f.t.run((ctx) =>
      ctx.db.patch(f.itemId, {
        status: "ready",
        enrichment,
        places: [...places],
      }),
    );
    const progress = await f.progress();
    expect(progress).toEqual({
      status: "ready",
      places: [...places],
      ...(partial ? { partial: true } : {}),
    });
    if (!partial) expect(progress).not.toHaveProperty("partial");
  },
);

it.each([
  [undefined, false],
  [undefined, true],
  ["partial", true],
] as const)(
  "reports skipped places for a %s ready save never classified (declined %s)",
  async (enrichment, declined) => {
    const f = await sharedLink();
    await f.t.run((ctx) =>
      ctx.db.patch(f.itemId, {
        status: "ready",
        enrichment,
        places: undefined,
      }),
    );
    if (declined) await invalidate(f, "declined");
    expect(await f.progress()).toEqual({
      status: "ready",
      placesSkipped: true,
      ...(enrichment === "partial" ? { partial: true } : {}),
      ...(enrichment === "partial" && declined ? { aiOff: true } : {}),
    });
  },
);

it.each([{ places: [] }, { places: ["Park"] }])(
  "never reports skipped places for a classified save with places $places after a decline",
  async ({ places }) => {
    const f = await sharedLink();
    await f.t.run((ctx) => ctx.db.patch(f.itemId, { status: "ready", places }));
    await invalidate(f, "declined");
    expect(await f.progress()).toEqual({ status: "ready", places });
  },
);

it("never reports skipped places while a declined account's save is processing", async () => {
  const f = await sharedLink();
  await invalidate(f, "declined");
  expect(await f.progress()).toEqual({ status: "processing" });
});

it.each(["processing", "failed"] as const)(
  "never reports partial while a save is %s",
  async (status) => {
    const f = await sharedLink();
    await f.t.run((ctx) =>
      ctx.db.patch(f.itemId, { status, enrichment: "partial" }),
    );
    expect(await f.progress()).toEqual({ status });
  },
);

it("scopes early names to the live owner and run, respecting consent", async () => {
  const f = await sharedLink();
  const publish = (runId: string) =>
    f.t.mutation(internal.items.previewSharePlaces, {
      itemId: f.itemId,
      runId,
      names: ["Park", "Park", "Cafe", "Tower", "Shop"],
    });
  await publish("old-run");
  expect(await f.progress()).toEqual({ status: "processing" });
  await publish(f.runId);
  expect(await f.progress(f.foreignId)).toBeNull();
  expect(await f.progress()).toEqual({
    status: "processing",
    previewNames: ["Park", "Cafe", "Tower"],
  });
  await invalidate(f, "declined");
  expect(await f.progress()).toEqual({ status: "processing" });
});
