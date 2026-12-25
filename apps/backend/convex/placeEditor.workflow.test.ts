import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TableNames } from "./_generated/dataModel";
import type { Call } from "./placeImports.test.helpers";
import * as placeEditor from "./placeEditor";
import { newConvexTest, type TestBackend } from "./test.setup";

type Verify = (options: {
  call: Call;
  rows: (table: TableNames) => Promise<unknown[]>;
  log: (line: string) => void;
}) => Promise<void>;

const QUERIES = new Set(
  Object.entries(placeEditor)
    .filter(([, fn]) => "isQuery" in fn)
    .map(([name]) => `placeEditor:${name}`),
);

const callOn =
  (t: TestBackend): Call =>
  async (name, args) => {
    const input = args as Record<string, unknown>;
    if (QUERIES.has(name))
      return await t.query(makeFunctionReference<"query">(name), input);
    if (name.endsWith(":audit"))
      return await t.action(makeFunctionReference<"action">(name), input);
    return await t.mutation(makeFunctionReference<"mutation">(name), input);
  };

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("passes the local verification workflow", async () => {
  const { verifyPlaceEditor } = (await import(
    new URL("../../../tools/verify-place-editor.mjs", import.meta.url).href
  )) as { verifyPlaceEditor: Verify };
  const t = newConvexTest({ transactionLimits: true });
  const steps: string[] = [];
  await verifyPlaceEditor({
    call: callOn(t),
    rows: (table) => t.run((ctx) => ctx.db.query(table).collect()),
    log: (line) => steps.push(line),
  });
  expect(steps).toHaveLength(11);
});
