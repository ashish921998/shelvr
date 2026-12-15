import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { AI_CONSENT_VERSION } from "./model/aiConsent";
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

it.each([{ places: undefined }, { places: [] }, { places: ["Park"] }])(
  "retries a declined account's partial ready save with places $places",
  async ({ places }) => {
    const run = await retryFor({ enrichment: "partial", places });
    expect(run.retried).toBe(true);
    expect(await run.base.run((ctx) => ctx.db.get(run.itemId))).toMatchObject({
      status: "processing",
    });
  },
);

it("asks a declined free account for Pro before retrying a partial save", async () => {
  const base = newConvexTest();
  const { t, userId } = await signedInUser(base, { pro: false });
  const itemId = await base.run(async (ctx) => {
    await setTestConsent(ctx, userId, "declined");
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
  await expect(
    t.mutation(api.items.retryItem, { id: itemId }),
  ).rejects.toThrow("pro_required");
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
  "tells the app AI is %s for a row at version %d: %s",
  async (status, version, allowed) => {
    const base = newConvexTest();
    const { t, userId } = await signedInUser(base);
    await base.run((ctx) => setTestConsent(ctx, userId, status, version));
    expect(await t.query(api.aiConsent.allowed, {})).toBe(allowed);
  },
);

it.each([
  ["a declined partial save", { enrichment: "partial" }, true, "scheduled"],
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
