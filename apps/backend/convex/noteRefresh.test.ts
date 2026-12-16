// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { newConvexTest, signedInUser } from "./test.setup";

const generateObject = vi.hoisted(() => vi.fn());
vi.mock("ai", async (original) => ({
  ...(await original<typeof import("ai")>()),
  generateObject,
}));

const OLD_CLASSIFICATION = {
  title: "Travel Plans",
  description: "Plans for a trip",
  tags: ["travel"],
  spaceNames: [],
  intents: [],
};
const NEW_CLASSIFICATION = {
  title: "Grocery List",
  description: "Groceries to buy",
  tags: ["groceries"],
  spaceNames: [],
  intents: [],
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("POSTHOG_PROJECT_TOKEN", "");
  generateObject.mockReset();
  generateObject.mockResolvedValue({ object: NEW_CLASSIFICATION });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function setup(status: "ready" | "processing") {
  const t = newConvexTest();
  const { userId } = await signedInUser(t, { pro: true });
  const itemId = await t.run(async (ctx) => {
    return ctx.db.insert("items", {
      userId,
      type: "note",
      status,
      note: "Plan a trip to Paris",
      title: "Travel Plans",
      tags: ["travel"],
      searchText: "travel plans",
      processingRunId: "initial-run",
      processingStartedAt: Date.now(),
    });
  });
  return { t, userId, itemId };
}

async function editNote(
  t: ReturnType<typeof newConvexTest>,
  itemId: Id<"items">,
  text: string,
) {
  await t.run(async (ctx) => {
    const item = await ctx.db.get(itemId);
    const runId = crypto.randomUUID();
    await ctx.db.patch(itemId, {
      note: text,
      searchText: text.toLowerCase(),
      processingRunId: runId,
      ...(item?.status === "processing"
        ? { processingStartedAt: Date.now() }
        : {}),
    });
    await ctx.scheduler.runAfter(0, internal.ai.processItem, {
      itemId,
      runId,
      refresh: item?.status === "ready",
    });
  });
}

describe("merged note refresh regression audit", () => {
  it("withdraws old suggestions when edited text has no matching spaces", async () => {
    const { t, userId, itemId } = await setup("ready");
    const spaceId = await t.run((ctx) =>
      ctx.db.insert("spaces", {
        userId,
        name: "Travel",
        dynamic: true,
      }),
    );
    await t.mutation(internal.items.setSpacesForItem, {
      itemId,
      spaceIds: [spaceId],
    });
    await editNote(t, itemId, "Buy milk and eggs");
    await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect(generateObject).toHaveBeenCalledTimes(1);
    expect(await t.run((ctx) => ctx.db.get(itemId))).toMatchObject({
      status: "ready",
      description: NEW_CLASSIFICATION.description,
    });
    const suggestions = await t.run((ctx) =>
      ctx.db
        .query("spaceItems")
        .withIndex("by_item", (q) => q.eq("itemId", itemId))
        .collect(),
    );
    expect(suggestions).toEqual([]);
  });

  it("steers an edited note that newly lands in an auto-file space", async () => {
    const { t, userId, itemId } = await setup("ready");
    const spaceId = await t.run((ctx) =>
      ctx.db.insert("spaces", {
        userId,
        name: "Groceries",
        dynamic: true,
        autoFile: true,
        autoFileSince: 0,
      }),
    );
    generateObject.mockResolvedValue({
      object: { ...NEW_CLASSIFICATION, spaceNames: ["Groceries"] },
    });
    await editNote(t, itemId, "Buy milk and eggs");
    await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    const joins = await t.run((ctx) =>
      ctx.db
        .query("spaceItems")
        .withIndex("by_item", (q) => q.eq("itemId", itemId))
        .collect(),
    );
    expect(joins).toMatchObject([{ spaceId, status: "saved" }]);
    expect(generateObject).toHaveBeenCalledTimes(2);
  });

  it("eventually classifies the latest text edited during the first model call", async () => {
    const { t, itemId } = await setup("processing");
    let markStarted = () => {};
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let releaseModel = () => {};
    const heldModel = new Promise<void>((resolve) => {
      releaseModel = resolve;
    });
    generateObject.mockImplementationOnce(async () => {
      markStarted();
      await heldModel;
      return { object: OLD_CLASSIFICATION };
    });
    const firstRun = t.action(internal.ai.processItem, {
      itemId,
      runId: "initial-run",
    });
    await started;
    expect(generateObject.mock.calls[0][0].prompt).toContain(
      "Plan a trip to Paris",
    );
    await editNote(t, itemId, "Buy milk and eggs");
    releaseModel();
    await firstRun;
    await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item?.note).toBe("Buy milk and eggs");
    expect(item).toMatchObject({
      status: "ready",
      description: NEW_CLASSIFICATION.description,
      tags: NEW_CLASSIFICATION.tags,
    });
  });
});
