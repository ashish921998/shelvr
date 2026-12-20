// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import type { WithoutSystemFields } from "convex/server";
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { insertSave, newConvexTest } from "./test.setup";

function placeSave(
  userId: Id<"users">,
  fields: Partial<WithoutSystemFields<Doc<"items">>> = {},
): WithoutSystemFields<Doc<"items">> {
  return {
    userId,
    type: "link",
    status: "ready",
    tags: [],
    searchText: "",
    cities: ["Lisbon"],
    places: ["Taberna Moderna"],
    placePins: [
      {
        name: "Taberna Moderna",
        lat: 38.7101,
        lng: -9.1401,
        city: "Lisbon",
        appleId: "apple-taberna",
      },
    ],
    ...fields,
  };
}

describe("saveVenuePreview readiness", () => {
  it("is ready on consistent data, with every counter reported", async () => {
    const backend = newConvexTest();
    await backend.run(async (ctx) => {
      const ana = await ctx.db.insert("users", {});
      await insertSave(ctx, placeSave(ana));
    });
    const report = await backend.action(internal.saveVenuePreview.preview, {});
    expect(report.scanComplete).toBe(true);
    expect(report.readiness).toEqual({
      ready: true,
      blocking: [],
      missing: [],
      investigate: [],
    });
    expect(report.saves.projectionForNonReady).toBe(0);
    expect(report.projection.projectionOrphans).toBe(0);
  });

  it("is not ready when a failed save keeps its projection", async () => {
    const backend = newConvexTest();
    await backend.run(async (ctx) => {
      const ana = await ctx.db.insert("users", {});
      const id = await insertSave(ctx, placeSave(ana));
      await ctx.db.patch(id, { status: "failed" });
    });
    const report = await backend.action(internal.saveVenuePreview.preview, {});
    expect(report.scanComplete).toBe(true);
    expect(report.saves.projectionForNonReady).toBe(1);
    expect(report.projection.projectionForNonReady).toBe(1);
    expect(report.readiness).toMatchObject({
      ready: false,
      blocking: [
        "saves.projectionForNonReady",
        "projection.projectionForNonReady",
      ],
    });
  });

  it("counts a deleting owner's document against the read budget", async () => {
    const backend = newConvexTest();
    await backend.run(async (ctx) => {
      for (let index = 0; index < 10; index++) {
        const owner = await ctx.db.insert("users", {
          name: "x".repeat(900_000),
          deleting: true,
        });
        await insertSave(ctx, placeSave(owner));
      }
    });
    const read = (pageSize: number) =>
      backend.query(internal.saveVenuePreview.previewSavesPage, {
        cursor: null,
        pageSize,
      });
    expect((await read(100)).kind).toBe("overBudget");
    expect((await read(1)).kind).toBe("page");
    const report = await backend.action(internal.saveVenuePreview.preview, {});
    expect(report.scanComplete).toBe(true);
    expect(report.saves.readySavesWithoutLiveOwner).toBe(10);
    expect(report.readiness.investigate).toEqual([
      "saves.readySavesWithoutLiveOwner",
    ]);
  });
});
