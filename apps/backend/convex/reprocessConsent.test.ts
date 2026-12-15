import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { AI_CONSENT_VERSION } from "./model/aiConsent";
import { rateLimiter } from "./model/rateLimiter";
import { newConvexTest, setTestConsent, signedInUser } from "./test.setup";

type Save = Partial<Doc<"items">>;

async function retryFor(save: Save, { declined = true, pro = true } = {}) {
  const base = newConvexTest();
  const { t, userId } = await signedInUser(base, { pro });
  const itemId = await base.run(async (ctx) => {
    if (declined) await setTestConsent(ctx, userId, "declined");
    return await ctx.db.insert("items", {
      userId,
      type: "link",
      url: "https://www.tiktok.com/@cook/video/7350000000000000000",
      searchText: "save",
      tags: [],
      status: "ready",
      ...save,
    } as Doc<"items">);
  });
  const before = await base.run((ctx) => ctx.db.get(itemId));
  const retried = await t.mutation(api.items.reprocessItem, { id: itemId });
  return { base, t, userId, itemId, before, retried };
}

async function untouched(
  base: ReturnType<typeof newConvexTest>,
  userId: Id<"users">,
  itemId: Id<"items">,
  before: Doc<"items"> | null,
) {
  expect(await base.run((ctx) => ctx.db.get(itemId))).toEqual(before);
  expect(
    await base.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    ),
  ).toEqual([]);
  const quota = await base.run((ctx) =>
    rateLimiter.limit(ctx, "reprocessItem", { key: userId, count: 10 }),
  );
  expect(quota.ok).toBe(true);
}

it.each([{ places: undefined }, { places: [] }, { places: ["Park"] }])(
  "refuses a declined account's partial ready save with places $places before spending a retry",
  async ({ places }) => {
    const run = await retryFor({ enrichment: "partial", places });
    expect(run.retried).toBe(false);
    await untouched(run.base, run.userId, run.itemId, run.before);
  },
);

it("refuses a declined free account's partial save without asking for Pro", async () => {
  const run = await retryFor({ enrichment: "partial" }, { pro: false });
  expect(run.retried).toBe(false);
  await untouched(run.base, run.userId, run.itemId, run.before);
});

it.each([
  [
    "a declined failed save",
    { status: "failed", failureReason: "error" },
    true,
  ],
  [
    "a declined stale processing save",
    { status: "processing", processingStartedAt: 0 },
    true,
  ],
  [
    "an allowed partial save that was never classified",
    { enrichment: "partial", places: undefined },
    false,
  ],
  ["an allowed partial save", { enrichment: "partial", places: [] }, false],
] as const)("still retries %s", async (_, save, declined) => {
  const run = await retryFor(save as Save, { declined });
  expect(run.retried).toBe(true);
  expect(await run.base.run((ctx) => ctx.db.get(run.itemId))).toMatchObject({
    status: "processing",
  });
});

it.each([
  ["granted", AI_CONSENT_VERSION, true],
  ["declined", AI_CONSENT_VERSION, false],
  ["declined", AI_CONSENT_VERSION - 1, false],
  ["declined", AI_CONSENT_VERSION + 1, false],
  ["granted", AI_CONSENT_VERSION + 1, true],
] as const)(
  "the client's consent answer matches the retry gate for a %s row at version %d",
  async (status, version, allowed) => {
    const base = newConvexTest();
    const { t, userId } = await signedInUser(base, { pro: true });
    const itemId = await base.run(async (ctx) => {
      await setTestConsent(ctx, userId, status, version);
      return await ctx.db.insert("items", {
        userId,
        type: "link",
        url: "https://example.com/post",
        searchText: "save",
        tags: [],
        status: "ready",
        enrichment: "partial",
      });
    });
    expect(await t.query(api.aiConsent.allowed, {})).toBe(allowed);
    expect(await t.mutation(api.items.reprocessItem, { id: itemId })).toBe(
      allowed,
    );
  },
);

it("offers and accepts Retry again once a declined account allows AI", async () => {
  const run = await retryFor({ enrichment: "partial" });
  expect(run.retried).toBe(false);
  await run.base.run((ctx) => setTestConsent(ctx, run.userId, "granted"));
  expect(await run.t.query(api.aiConsent.allowed, {})).toBe(true);
  expect(
    await run.t.mutation(api.items.reprocessItem, { id: run.itemId }),
  ).toBe(true);
});

it.each([
  ["a declined partial save", { enrichment: "partial" }, true, "aiOff"],
  [
    "a fresh processing save",
    { status: "processing", processingStartedAt: Date.now() },
    false,
    "processing",
  ],
  ["a finished save", { places: ["Park"] }, false, "notRetryable"],
  [
    "a declined failed save",
    { status: "failed", failureReason: "error" },
    true,
    "scheduled",
  ],
  ["an allowed partial save", { enrichment: "partial" }, false, "scheduled"],
] as const)(
  "tells the app why %s was or was not retried",
  async (_, save, declined, outcome) => {
    const base = newConvexTest();
    const { t, userId } = await signedInUser(base, { pro: true });
    const itemId = await base.run(async (ctx) => {
      if (declined) await setTestConsent(ctx, userId, "declined");
      return await ctx.db.insert("items", {
        userId,
        type: "link",
        url: "https://example.com/post",
        searchText: "save",
        tags: [],
        status: "ready",
        ...(save as Save),
      } as Doc<"items">);
    });
    expect(await t.mutation(api.items.retryItem, { id: itemId })).toBe(outcome);
    expect(await t.mutation(api.items.reprocessItem, { id: itemId })).toBe(
      false,
    );
  },
);

it("refuses an AI-off retry without charging and accepts it after AI is allowed again", async () => {
  const run = await retryFor({ enrichment: "partial" }, { pro: false });
  expect(await run.t.mutation(api.items.retryItem, { id: run.itemId })).toBe(
    "aiOff",
  );
  await untouched(run.base, run.userId, run.itemId, run.before);
  await run.base.run((ctx) => setTestConsent(ctx, run.userId, "granted"));
  await expect(
    run.t.mutation(api.items.retryItem, { id: run.itemId }),
  ).rejects.toThrow("pro_required");
});

function aiOffOf(progress: object | null) {
  return progress !== null && "aiOff" in progress ? progress.aiOff : undefined;
}

describe("share progress", () => {
  async function progress(save: Save, consent?: "declined" | "granted") {
    const base = newConvexTest();
    const { t, userId } = await signedInUser(base);
    const itemId = await base.run(async (ctx) => {
      if (consent) await setTestConsent(ctx, userId, consent);
      return await ctx.db.insert("items", {
        userId,
        type: "link",
        url: "https://example.com/post",
        searchText: "save",
        tags: [],
        status: "ready",
        ...save,
      } as Doc<"items">);
    });
    return {
      read: () => t.query(api.items.shareProgress, { id: itemId }),
      consent: (status: "declined" | "granted") =>
        base.run((ctx) => setTestConsent(ctx, userId, status)),
    };
  }

  it.each([
    [{ enrichment: "partial", places: ["Park"] }, "declined", true],
    [{ enrichment: "partial", places: [] }, "declined", true],
    [{ enrichment: "partial", places: ["Park"] }, "granted", false],
    [{ places: ["Park"] }, "declined", false],
    [{ status: "processing" }, "declined", false],
    [{ status: "failed", failureReason: "error" }, "declined", false],
  ] as const)(
    "marks a futile retry for %o with AI %s: %s",
    async (save, consent, aiOff) => {
      const { read } = await progress(save as Save, consent);
      const result = await read();
      expect(aiOffOf(result) === true).toBe(aiOff);
    },
  );

  it("drops the AI-off mark once AI is allowed again", async () => {
    const { read, consent } = await progress(
      { enrichment: "partial", places: ["Park"] },
      "declined",
    );
    expect(aiOffOf(await read())).toBe(true);
    await consent("granted");
    expect(aiOffOf(await read())).toBeUndefined();
  });
});

describe("saves that never had places added", () => {
  async function reads(save: Save) {
    const base = newConvexTest();
    const { t, userId } = await signedInUser(base);
    const id = await base.run((ctx) =>
      ctx.db.insert("items", {
        userId,
        type: "link",
        url: "https://example.com/post",
        searchText: "lisbon",
        tags: [],
        status: "ready",
        ...save,
      } as Doc<"items">),
    );
    const page = await t.query(api.items.listItemsPage, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    const search = await t.query(api.items.searchItems, { query: "lisbon" });
    const detail = await t.query(api.items.getItem, { id });
    return [page.page[0], search[0], detail].map((row) => row?.placesSkipped);
  }

  it.each([
    [{}, true],
    [{ enrichment: "partial" }, true],
    [{ places: [] }, undefined],
    [{ places: ["Park"] }, undefined],
    [{ status: "processing" }, undefined],
    [{ status: "failed", failureReason: "error" }, undefined],
  ] as const)("marks %o as skipped: %s", async (save, skipped) => {
    expect(await reads(save as Save)).toEqual([skipped, skipped, skipped]);
  });
});
