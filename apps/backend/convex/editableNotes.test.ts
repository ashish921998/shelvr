// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TestConvexForDataModel } from "convex-test";
import { newConvexTest, signedInUser } from "./test.setup";

import { internal } from "./_generated/api";
import type { DataModel, Doc, Id } from "./_generated/dataModel";

type TestCtx = TestConvexForDataModel<DataModel>;
type ItemFields = Partial<Omit<Doc<"items">, "_id" | "_creationTime">>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

async function readyNote(
  t: TestCtx,
  userId: string,
  fields: ItemFields = {},
): Promise<Id<"items">> {
  return await t.run((ctx) =>
    ctx.db.insert("items", {
      userId,
      type: "note",
      status: "ready",
      note: "Buy oat milk",
      title: "Grocery reminder",
      description: "A shopping note",
      tags: ["groceries"],
      searchText: "grocery reminder a shopping note groceries",
      processingRunId: "run-initial",
      ...fields,
    }),
  );
}

describe("classification after an edit", () => {
  it("keeps a typed title and indexes the note's own words", async () => {
    const { t, userId } = await signedInUser(newConvexTest());
    const id = await readyNote(t, userId, {
      title: "Milk run",
      titleSource: "user",
      processingRunId: "run-refresh",
    });

    const outcome = await t.mutation(internal.items.finalizeItem, {
      itemId: id,
      runId: "run-refresh",
      reading: {},
      classification: {
        title: "Classifier title",
        description: "Shopping list",
        tags: ["errands"],
      },
    });

    expect(outcome).toBe("applied");
    const note = await t.run((ctx) => ctx.db.get(id));
    expect(note).toMatchObject({
      title: "Milk run",
      titleSource: "user",
      tags: ["errands"],
    });
    expect(note?.searchText).toContain("milk run");
    expect(note?.searchText).toContain("oat milk");
  });

  it("keeps the classifier title a note already has on a refresh", async () => {
    const { t, userId } = await signedInUser(newConvexTest());
    const id = await readyNote(t, userId, { processingRunId: "run-refresh" });

    const outcome = await t.mutation(internal.items.finalizeItem, {
      itemId: id,
      runId: "run-refresh",
      keepTitle: true,
      reading: {},
      classification: {
        title: "Dairy restock plan",
        description: "A longer shopping note",
        tags: ["errands"],
      },
    });

    expect(outcome).toBe("applied");
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
      title: "Grocery reminder",
      description: "A longer shopping note",
      tags: ["errands"],
    });
  });

  it("names an untitled note on a refresh", async () => {
    const { t, userId } = await signedInUser(newConvexTest());
    const id = await readyNote(t, userId, {
      title: undefined,
      processingRunId: "run-refresh",
    });

    await t.mutation(internal.items.finalizeItem, {
      itemId: id,
      runId: "run-refresh",
      keepTitle: true,
      reading: {},
      classification: {
        title: "Dairy restock plan",
        description: "A shopping note",
        tags: ["groceries"],
      },
    });

    const note = await t.run((ctx) => ctx.db.get(id));
    expect(note?.title).toBe("Dairy restock plan");
    expect(note?.searchText).toContain("dairy restock plan");
  });

  it("lets only the latest edit's run claim a refresh", async () => {
    const t = newConvexTest();
    const id = await readyNote(t, "claimer", { processingRunId: "run-latest" });

    expect(
      await t.mutation(internal.items.claimNoteRefresh, {
        itemId: id,
        runId: "run-older",
      }),
    ).toBe(false);
    expect(
      await t.mutation(internal.items.claimNoteRefresh, {
        itemId: id,
        runId: "run-latest",
      }),
    ).toBe(true);
  });

  it("stops claiming refreshes once the bucket is spent", async () => {
    const t = newConvexTest();
    const id = await readyNote(t, "busy", { processingRunId: "run-busy" });

    const claims: boolean[] = [];
    for (let i = 0; i < 30; i++) {
      claims.push(
        await t.mutation(internal.items.claimNoteRefresh, {
          itemId: id,
          runId: "run-busy",
        }),
      );
    }

    expect(claims[0]).toBe(true);
    expect(claims.at(-1)).toBe(false);
  });
});
