import { makeFunctionReference } from "convex/server";
import type { TableNames } from "./_generated/dataModel";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newConvexTest } from "./test.setup";

type Verify = (options: {
  call: (name: string, args: unknown) => Promise<unknown>;
  rows: (table: TableNames) => Promise<unknown[]>;
  log: (line: string) => void;
  wait: () => Promise<void>;
}) => Promise<void>;

const SCRIPT = new URL(
  "../../../tools/verify-place-import.mjs",
  import.meta.url,
).href;
const KINDS: Record<string, "query" | "action"> = {
  "placeImportPreview:previewBatch": "query",
  "placeImports:audit": "action",
  "placeRefs:audit": "action",
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  vi.useRealTimers();
});

it("passes the local verification workflow within the transaction limits", async () => {
  const { verifyPlaceImport } = (await import(SCRIPT)) as {
    verifyPlaceImport: Verify;
  };
  const t = newConvexTest({ transactionLimits: true });
  const steps: string[] = [];
  await verifyPlaceImport({
    call: async (name, args) => {
      const kind = KINDS[name] ?? "mutation";
      const input = (
        typeof args === "string" ? JSON.parse(args) : args
      ) as Record<string, unknown>;
      if (kind === "query")
        return await t.query(makeFunctionReference<"query">(name), input);
      if (kind === "action")
        return await t.action(makeFunctionReference<"action">(name), input);
      return await t.mutation(makeFunctionReference<"mutation">(name), input);
    },
    rows: (table) => t.run((ctx) => ctx.db.query(table).collect()),
    log: (line) => steps.push(line),
    wait: async () => {},
  });
  expect(steps).toHaveLength(12);
}, 60_000);
