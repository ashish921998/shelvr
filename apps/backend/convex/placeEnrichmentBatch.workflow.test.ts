import { makeFunctionReference } from "convex/server";
import { afterEach, expect, it, vi } from "vitest";

import type { TableNames } from "./_generated/dataModel";
import { newConvexTest } from "./test.setup";

type Verify = (options: {
  call: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  rows: (table: TableNames) => Promise<unknown[]>;
  setMode: (mode: string | undefined) => void;
  log: (line: string) => void;
}) => Promise<void>;

vi.mock("./model/safeFetch", async (original) => ({
  ...(await original<typeof import("./model/safeFetch")>()),
  safeFetch: async () => ({ ok: false, code: "fetch_failed" }),
}));

const QUERIES = [
  "placeEnrichment:candidates",
  "placeEnrichment:plan",
  "placeEditor:previewVenue",
];

afterEach(() => vi.unstubAllEnvs());

it("passes the local batch verification workflow", async () => {
  const { verifyPlaceEnrichmentBatch } = (await import(
    new URL("../../../tools/verify-place-enrichment-batch.mjs", import.meta.url)
      .href
  )) as { verifyPlaceEnrichmentBatch: Verify };
  const t = newConvexTest({ transactionLimits: true });
  const steps: string[] = [];
  await verifyPlaceEnrichmentBatch({
    call: async (name, args) => {
      await new Promise((resolve) => setTimeout(resolve, 2));
      if (QUERIES.includes(name))
        return await t.query(makeFunctionReference<"query">(name), args);
      return name.startsWith("placeEnrichmentPage:")
        ? await t.action(makeFunctionReference<"action">(name), args)
        : await t.mutation(makeFunctionReference<"mutation">(name), args);
    },
    rows: (table) => t.run((ctx) => ctx.db.query(table).collect()),
    setMode: (mode) => {
      vi.stubEnv("PLACE_ENRICHMENT_MODE", mode);
    },
    log: (line) => steps.push(line),
  });
  expect(steps).toHaveLength(10);
});
