import { writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { FunctionArgs } from "convex/server";
import type { Coverage } from "./model/openDataset";
import { normalizeOpenPlace, type OpenPlace } from "./model/openPlaces";
import {
  catalogOf,
  datasetOf,
  type Dataset,
  importDataset,
  previewDataset,
} from "./placeImports.test.helpers";
import { newConvexTest } from "./test.setup";

type Cost = {
  calls: number;
  queries: number;
  searches: number;
  documents: number;
  batchDocuments: number;
};
const zero = (): Cost => ({
  calls: 0,
  queries: 0,
  searches: 0,
  documents: 0,
  batchDocuments: 0,
});

const meter = vi.hoisted(() => ({
  previous: false,
  cost: {} as Record<string, number>,
}));

vi.mock("./model/placeMatcher", async (original) => {
  const current = await original<typeof import("./model/placeMatcher")>();
  const { matchVenue } = await import("./placeMatcher.previous.test.helpers");
  const measured: typeof matchVenue = async (ctx, ...rest) => {
    const before = await ctx.meta.getTransactionMetrics();
    const query: typeof ctx.db.query = (table) => {
      const source = ctx.db.query(table);
      return new Proxy(source, {
        get(target, name) {
          const value = Reflect.get(target, name);
          if (typeof value !== "function") return value;
          return (...args: unknown[]) => {
            if (name === "withSearchIndex") meter.cost.searches++;
            return value.apply(target, args);
          };
        },
      });
    };
    const db = new Proxy(ctx.db, {
      get: (target, name) =>
        name === "query" ? query : Reflect.get(target, name),
    });
    const decide = meter.previous ? matchVenue : current.matchVenue;
    const decision = await decide({ ...ctx, db }, ...rest);
    const after = await ctx.meta.getTransactionMetrics();
    meter.cost.calls++;
    meter.cost.queries +=
      after.databaseQueries.used - before.databaseQueries.used;
    meter.cost.documents +=
      after.documentsRead.used - before.documentsRead.used;
    return decision;
  };
  return { ...current, matchVenue: measured };
});

vi.mock("./model/catalogImport", async (original) => {
  const current = await original<typeof import("./model/catalogImport")>();
  const importPlaces: typeof current.importPlaces = async (ctx, ...rest) => {
    const next = await current.importPlaces(ctx, ...rest);
    const { documentsRead } = await ctx.meta.getTransactionMetrics();
    meter.cost.batchDocuments += documentsRead.used;
    return next;
  };
  return { ...current, importPlaces };
});

type Tool = {
  SYNTHETIC_COVERAGE: Coverage;
  SYNTHETIC_CITY: FunctionArgs<typeof internal.cityIdentity.seedCity>;
  syntheticPlaces: (options: { venues: number; crowd: number }) => unknown[];
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  meter.previous = false;
  vi.useRealTimers();
});

const VENUES = Number(process.env.MATCHER_BENCHMARK_VENUES ?? 100);
const REPORT = process.env.MATCHER_BENCHMARK_REPORT;

async function measured(previous: boolean, tool: Tool, dataset: Dataset) {
  meter.previous = previous;
  const t = newConvexTest();
  await t.mutation(internal.cityIdentity.seedCity, tool.SYNTHETIC_CITY);
  const phase = async <T>(work: () => Promise<T>) => {
    const cost = zero();
    meter.cost = cost;
    const started = performance.now();
    const result = await work();
    return {
      result,
      cost,
      ms: Math.round(performance.now() - started),
    };
  };
  const preview = await phase(() => previewDataset(t, dataset));
  const first = await phase(() => importDataset(t, dataset));
  const repeat = await phase(() => importDataset(t, dataset));
  expect(first.result.state).toBe("completed");
  expect(first.result.counts).toEqual(preview.result);
  return {
    decisions: { import: first.result.counts, repeat: repeat.result.counts },
    catalog: await catalogOf(t),
    phases: Object.fromEntries(
      Object.entries({ preview, import: first, repeat }).map(
        ([name, { cost, ms }]) => [name, { ...cost, simulatorMs: ms }],
      ),
    ),
  };
}

describe("synthetic import benchmark", () => {
  it.each([
    ["ordinary", 0],
    ["crowded", 130],
  ])(
    "reads less for the same %s catalog",
    async (name, crowd) => {
      const tool = (await import(
        new URL("../../../tools/synthetic-places.mjs", import.meta.url).href
      )) as Tool;
      const places = tool
        .syntheticPlaces({ venues: VENUES, crowd })
        .map((feature): OpenPlace => {
          const read = normalizeOpenPlace("overture", feature);
          if (read.kind !== "place") throw new Error(read.reason);
          return read.place;
        });
      const dataset = await datasetOf(places, {
        coverage: tool.SYNTHETIC_COVERAGE,
      });
      const before = await measured(true, tool, dataset);
      const after = await measured(false, tool, dataset);
      expect(after.decisions).toEqual(before.decisions);
      if (crowd === 0) expect(after.catalog).toEqual(before.catalog);
      expect(before.phases.import.searches).toBeGreaterThan(0);
      expect(after.phases.import.searches).toBe(0);
      expect(after.phases.import.documents).toBeLessThan(
        before.phases.import.documents,
      );
      if (REPORT)
        writeFileSync(
          `${REPORT}.${name}.json`,
          `${JSON.stringify(
            {
              records: places.length,
              decisions: after.decisions.import,
              previous: before.phases,
              current: after.phases,
            },
            null,
            2,
          )}\n`,
        );
    },
    600_000,
  );
});
