import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TableNames } from "./_generated/dataModel";
import { runBatches } from "./savePlaceBackfill.test.helpers";
import { runLinkJobs } from "./savePlaceLinks.test.helpers";
import { newConvexTest } from "./test.setup";

type Verify = (options: {
  call: (name: string, args: object, person?: string) => Promise<unknown>;
  rows: (table: TableNames) => Promise<unknown[]>;
  addRows: (table: TableNames, rows: object[]) => Promise<void>;
  turn: (value: string, control?: string) => Promise<void>;
  settle: () => Promise<void>;
  rest: () => Promise<unknown>;
  later: (ms: number) => Promise<void>;
  log: (line: string) => void;
}) => Promise<void>;

const QUERIES = new Set(["placeCorrections:getPlaces", "places:searchCatalog"]);
const ACTIONS = new Set([
  "savePlaceBackfill:preview",
  "savePlaceBackfill:verify",
  "savePlaceLinks:audit",
]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
  for (const level of ["log", "warn", "error"] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("passes the local verification workflow", async () => {
  const { verifySavePlaceBackfill } = (await import(
    new URL("../../../tools/verify-save-place-backfill.mjs", import.meta.url)
      .href
  )) as { verifySavePlaceBackfill: Verify };
  const t = newConvexTest({ transactionLimits: true });
  const steps: string[] = [];
  await verifySavePlaceBackfill({
    call: async (name, args, person) => {
      const input = args as Record<string, unknown>;
      const as =
        person === undefined
          ? t
          : t.withIdentity({ subject: `${person}|verification` });
      if (QUERIES.has(name))
        return await as.query(makeFunctionReference<"query">(name), input);
      if (ACTIONS.has(name))
        return await as.action(makeFunctionReference<"action">(name), input);
      return await as.mutation(makeFunctionReference<"mutation">(name), input);
    },
    rows: (table) => t.run((ctx) => ctx.db.query(table).collect()),
    addRows: (table, rows) =>
      t.run(async (ctx) => {
        for (const row of rows) await ctx.db.insert(table, row as never);
      }),
    turn: async (value, control = "SAVE_PLACE_LINKS_ENABLED") => {
      vi.stubEnv(control, value);
    },
    settle: () => runLinkJobs(t),
    rest: () => runBatches(t),
    later: async (ms) => {
      vi.setSystemTime(Date.now() + ms);
    },
    log: (line) => steps.push(line),
  });
  expect(steps).toHaveLength(10);
});
