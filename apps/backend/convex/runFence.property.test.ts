// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import * as fc from "fast-check";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TestConvexForDataModel } from "convex-test";
import { api, internal } from "./_generated/api";
import type { DataModel, Id } from "./_generated/dataModel";
import { newConvexTest, signedInUser } from "./test.setup";

const RUNS = { numRuns: 30 };
const RUN = "run-a";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

async function statuses(
  t: TestConvexForDataModel<DataModel>,
  itemId: Id<"items">,
  spaces: Id<"spaces">[],
) {
  const rows = await t.run((ctx) =>
    ctx.db
      .query("spaceItems")
      .withIndex("by_item", (q) => q.eq("itemId", itemId))
      .collect(),
  );
  return spaces.map(
    (id) => rows.find((row) => row.spaceId === id)?.status ?? "none",
  );
}

type Prior = "none" | "suggested" | "saved" | "dismissed";
const prior = fc.constantFrom<Prior>("none", "suggested", "saved", "dismissed");

it("only the owning run rewrites suggested memberships to match its classification, and never touches saved or dismissed ones (#74)", async () => {
  let ownRewrote = 0;
  let staleBlocked = 0;
  await fc.assert(
    fc.asyncProperty(
      fc.array(prior, { minLength: 3, maxLength: 3 }),
      fc.array(fc.boolean(), { minLength: 3, maxLength: 3 }),
      fc.boolean(),
      async (priors, wanted, owns) => {
        const { t, userId } = await signedInUser(newConvexTest(), {
          pro: true,
        });
        const itemId = await t.run((ctx) =>
          ctx.db.insert("items", {
            userId,
            type: "link",
            url: "https://example.com/a",
            status: "processing",
            processingRunId: RUN,
            tags: [],
            searchText: "",
          }),
        );
        const spaces: Id<"spaces">[] = [];
        for (const name of ["A", "B", "C"]) {
          spaces.push(
            await t.mutation(api.spaces.createSpace, { name, dynamic: true }),
          );
        }
        const present = spaces.filter((_, i) => priors[i] !== "none");
        await t.mutation(internal.items.setSpacesForItem, {
          itemId,
          spaceIds: present,
        });
        for (const [i, spaceId] of spaces.entries()) {
          if (priors[i] === "saved") {
            await t.mutation(api.spaces.acceptSuggestion, { itemId, spaceId });
          } else if (priors[i] === "dismissed") {
            await t.mutation(api.spaces.dismissSuggestion, {
              itemId,
              spaceId,
            });
          }
        }
        const before = await statuses(t, itemId, spaces);
        await t.mutation(internal.items.setSpacesForItem, {
          itemId,
          spaceIds: spaces.filter((_, i) => wanted[i]),
          runId: owns ? RUN : "run-b",
        });
        const after = await statuses(t, itemId, spaces);
        const expected = before.map((status, i) =>
          !owns || status === "saved" || status === "dismissed"
            ? status
            : wanted[i]
              ? "suggested"
              : "none",
        );
        expect(after).toEqual(expected);
        if (owns && after.join() !== before.join()) ownRewrote++;
        if (
          !owns &&
          before.some(
            (status, i) =>
              (status === "suggested" || status === "none") &&
              (status === "suggested") !== wanted[i],
          )
        )
          staleBlocked++;
      },
    ),
    RUNS,
  );
  expect(ownRewrote).toBeGreaterThan(0);
  expect(staleBlocked).toBeGreaterThan(0);
});

type Change = "none" | "newRun" | "newCities";

it("a pin lookup stores pins only while the save's run and cities still match what it read (#748)", async () => {
  const seen = new Set<Change>();
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom<Change>("none", "newRun", "newCities"),
      async (change) => {
        seen.add(change);
        const { t, userId } = await signedInUser(newConvexTest(), {
          pro: true,
        });
        const itemId = await t.run((ctx) =>
          ctx.db.insert("items", {
            userId,
            type: "link",
            url: "https://example.com/cafe",
            status: "ready",
            tags: [],
            cities: ["Paris"],
            places: ["Cafe Joe"],
            searchText: "",
            processingRunId: RUN,
          }),
        );
        const lookup = await t.query(internal.placePins.toLocate, { itemId });
        if (change === "newRun") {
          await t.run((ctx) =>
            ctx.db.patch(itemId, { processingRunId: "run-b" }),
          );
        } else if (change === "newCities") {
          await t.run((ctx) => ctx.db.patch(itemId, { cities: ["Lyon"] }));
        }
        await t.mutation(internal.placePins.storePins, {
          itemId,
          version: lookup!.version,
          found: [{ name: "Cafe Joe", city: "Paris", lat: 48.86, lng: 2.36 }],
        });
        const pins =
          (await t.run((ctx) => ctx.db.get(itemId)))?.placePins ?? [];
        expect(pins.length).toBe(change === "none" ? 1 : 0);
      },
    ),
    { numRuns: 12 },
  );
  expect(seen.size).toBe(3);
});
