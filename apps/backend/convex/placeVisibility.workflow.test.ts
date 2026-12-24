import type { WithoutSystemFields } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import { seedLisbon } from "./placeImportPreview.test.helpers";
import {
  type Call,
  callOn,
  importAll,
  named,
  venues,
} from "./placeImports.test.helpers";
import { hideRun, run } from "./placeVisibility.test.helpers";
import { newConvexTest } from "./test.setup";

type Verify = (options: {
  call: Call;
  rows: (table: TableNames) => Promise<unknown[]>;
  seed: (table: "users" | "items", row: object) => Promise<unknown>;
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
  const { verifyPlaceVisibility } = (await import(
    new URL("../../../tools/verify-place-visibility.mjs", import.meta.url).href
  )) as { verifyPlaceVisibility: Verify };
  const t = newConvexTest({ transactionLimits: true });
  const steps: string[] = [];
  await verifyPlaceVisibility({
    call: callOn(t),
    rows: (table) => t.run((ctx) => ctx.db.query(table).collect()),
    seed: (table, row) =>
      t.run((ctx) =>
        ctx.db.insert(
          table,
          row as WithoutSystemFields<Doc<"users">> &
            WithoutSystemFields<Doc<"items">>,
        ),
      ),
    search: (userId, text) =>
      t
        .withIdentity({ subject: `${userId}|verification` })
        .query(api.places.searchCatalog, { text }),
    log: (line) => steps.push(line),
    wait: async () => {},
  });
  expect(steps).toHaveLength(15);
}, 120_000);

it("keeps the largest page inside Convex's transaction limits", async () => {
  const t = newConvexTest({ transactionLimits: true });
  await seedLisbon(t);
  const places = Array.from({ length: 150 }, (_, i) =>
    named(`o${i}`, `Venue ${i}`),
  );
  const { runId } = await importAll(t, places);
  const [place] = await venues(t);
  await t.run(async (ctx) => {
    for (let i = 0; i < 45; i++)
      await ctx.db.insert("placeProviderRefs", {
        placeId: place._id,
        provider: "overture",
        ref: `retired-${i}`,
        state: "retired",
        matchedBy: "import",
        matchedAt: 1,
      });
  });
  expect(await run(t, hideRun(runId), 100)).toMatchObject({ changed: 150 });
});
