import type { WithoutSystemFields } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import { type Call, callOn, named } from "./placeImports.test.helpers";
import {
  importedPair,
  pairConfirmed,
  startMerge,
} from "./placeIdentity.test.helpers";
import { seedLisbon } from "./placeImportPreview.test.helpers";
import { newConvexTest } from "./test.setup";

type Verify = (options: {
  call: Call;
  rows: (table: TableNames) => Promise<unknown[]>;
  seed: (table: TableNames, ...rows: object[]) => Promise<unknown>;
  search: (userId: Id<"users">, text: string) => Promise<unknown[]>;
  log: (line: string) => void;
  wait: () => Promise<void>;
}) => Promise<void>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  vi.useRealTimers();
});

it("passes the local verification workflow", async () => {
  const { verifyPlaceIdentity } = (await import(
    new URL("../../../tools/verify-place-identity.mjs", import.meta.url).href
  )) as { verifyPlaceIdentity: Verify };
  const t = newConvexTest({ transactionLimits: true });
  const steps: string[] = [];
  await verifyPlaceIdentity({
    call: callOn(t),
    rows: (table) => t.run((ctx) => ctx.db.query(table).collect()),
    seed: (table, ...rows) =>
      t.run(async (ctx) => {
        for (const row of rows)
          await ctx.db.insert(
            table,
            row as WithoutSystemFields<Doc<typeof table>>,
          );
      }),
    search: (userId, text) =>
      t
        .withIdentity({ subject: `${userId}|verification` })
        .query(api.places.searchCatalog, { text }),
    log: (line) => steps.push(line),
    wait: async () => {},
  });
  expect(steps).toHaveLength(15);
}, 120_000);

it("merges the largest venues inside Convex's transaction limits", async () => {
  const t = newConvexTest({ transactionLimits: true });
  await seedLisbon(t);
  const ids = await importedPair(t, named("a", "One"), named("b", "Two"));
  await t.run(async (ctx) => {
    for (const placeId of [ids.survivorId, ids.loserId]) {
      const { length } = await ctx.db
        .query("placeFieldSources")
        .withIndex("by_place_and_field", (q) => q.eq("placeId", placeId))
        .collect();
      for (let i = length; i < 50; i++)
        await ctx.db.insert("placeFieldSources", {
          placeId,
          field: `field-${i}`,
          source: "overture",
          observedAt: 1,
        });
      for (let i = 0; i < 200; i++)
        await ctx.db.insert("placeFieldExpirations", {
          placeId,
          field: `field-${i}`,
          source: "overture",
          observedAt: 1,
        });
      for (let i = 0; i < (placeId === ids.loserId ? 49 : 0); i++)
        await ctx.db.insert("places", {
          name: `Old ${i}`,
          searchName: `old ${i}`,
          city: "Lisbon",
          lat: 38.72,
          lng: -9.14,
          source: "overture",
          status: "hidden",
          mergedInto: placeId,
          addedAt: 1,
        });
    }
    for (const provider of ["overture", "foursquare", "google"] as const)
      for (let i = 0; i < 47; i++)
        await ctx.db.insert("placeProviderRefs", {
          placeId: ids.loserId,
          provider,
          ref: `retired-${i}`,
          state: "retired",
          matchedBy: "import",
          matchedAt: 1,
        });
  });
  const pair = { ...ids, keep: [{ provider: "overture" as const, ref: "a" }] };
  const { moved, redirects } = await startMerge(
    t,
    pair,
    await pairConfirmed(t, pair),
  );
  expect(moved).toHaveLength(3 * 47 + 1);
  expect(redirects).toHaveLength(49);
}, 30_000);
