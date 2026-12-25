import type { WithoutSystemFields } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import { type Call, callOn } from "./placeImports.test.helpers";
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
  expect(steps).toHaveLength(14);
}, 120_000);
