// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

import type { TestConvexForDataModel } from "convex-test";
import { newConvexTest, signedInUser } from "./test.setup";

import { api, internal } from "./_generated/api";
import type { DataModel, Id } from "./_generated/dataModel";

type TestCtx = TestConvexForDataModel<DataModel>;

async function as(): Promise<{ t: TestCtx; userId: string }> {
  return await signedInUser(newConvexTest(), { pro: true });
}

async function seedItem(
  t: TestCtx,
  userId: string,
  overrides: Record<string, unknown> = {},
): Promise<Id<"items">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("items", {
      userId,
      type: "link" as const,
      status: "ready" as const,
      title: "A save",
      url: "https://example.com/a",
      tags: ["tag"],
      searchText: "a save",
      ...overrides,
    }),
  );
}

describe("the article body reaches the full-text index", () => {
  it("matches a word that appears only in the extracted body", async () => {
    const { t, userId } = await as();
    const itemId = await seedItem(t, userId, { status: "processing" });

    await t.mutation(internal.items.finalizeItem, {
      itemId,
      reading: {
        content: "Deep in the third paragraph sits the word pangolin.",
      },
      classification: {
        title: "An article",
        description: "A summary that never says the word",
        tags: ["reading"],
      },
    });

    const results = await t.query(api.items.searchItems, {
      query: "pangolin",
    });
    expect(results.map((r) => r._id)).toEqual([itemId]);
  });
});
