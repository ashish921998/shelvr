import { makeFunctionReference } from "convex/server";
import { expect } from "vitest";
import { internal } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import {
  batchDigest,
  type Coverage,
  datasetChecksum,
  type DatasetHeader,
  digestChain,
} from "./model/openDataset";
import type { SentPlace } from "./model/openPlaces";
import {
  addDecisions,
  type CountTable,
  zeroDecisions,
} from "./model/previewCounts";
import type { ShadowRow } from "./model/shadowWrites";
import { CarriedRows } from "./model/carriedRows";
import { cafe } from "./placeImportPreview.test.helpers";
import schema from "./schema";
import { expectProviderRefsConsistent, type TestBackend } from "./test.setup";

export const AREA: Coverage = { west: -10, south: 38, east: -9, north: 39 };
export const RELEASES = {
  older: "2026-10-21.0",
  middle: "2026-11-18.0",
  newer: "2026-12-16.0",
} as const;

export type Dataset = {
  header: DatasetHeader;
  checksum: string;
  chain: string[];
  batches: SentPlace[][];
};

export async function datasetOf(
  places: SentPlace[],
  {
    provider = "overture",
    release = provider === "overture" ? RELEASES.newer : "2026-12-17",
    coverage = AREA,
    size = 100,
    unidentified = 0,
  }: Partial<Omit<DatasetHeader, "batches" | "records">> & {
    size?: number;
  } = {},
): Promise<Dataset> {
  const batches: SentPlace[][] = [];
  for (let i = 0; i < places.length; i += size)
    batches.push(places.slice(i, i + size));
  const header = {
    provider,
    release,
    coverage,
    batches: batches.length,
    records: places.length,
    unidentified,
  };
  const chain = await digestChain(
    header,
    await Promise.all(batches.map(batchDigest)),
  );
  return {
    header,
    chain,
    batches,
    checksum: await datasetChecksum(header, chain[0]),
  };
}

export const startImport = (
  t: TestBackend,
  { header, checksum, chain }: Dataset,
) =>
  t.mutation(internal.placeImports.start, {
    ...header,
    checksum,
    first: chain[0],
  });

export const sendBatch = (
  t: TestBackend,
  runId: Id<"placeImportRuns">,
  { batches, chain }: Dataset,
  batch: number,
) =>
  t.mutation(internal.placeImports.importBatch, {
    runId,
    batch,
    places: batches[batch],
    rest: chain[batch + 1],
  });

export async function finishImport(
  t: TestBackend,
  runId: Id<"placeImportRuns">,
  dataset: Dataset,
) {
  const [started] = await t.query(internal.placeImports.status, { runId });
  let run = started;
  while (run.state === "running" && run.nextBatch < run.batches)
    run = await sendBatch(t, runId, dataset, run.nextBatch);
  while (run.state === "running" || run.state === "finalizing")
    run = await t.mutation(internal.placeImports.finish, { runId });
  return run;
}

export async function importDataset(t: TestBackend, dataset: Dataset) {
  const { runId } = await startImport(t, dataset);
  return await finishImport(t, runId, dataset);
}

export const importAll = async (
  t: TestBackend,
  places: SentPlace[],
  options?: Parameters<typeof datasetOf>[1],
) => importDataset(t, await datasetOf(places, options));

export async function previewDataset(
  t: TestBackend,
  { header: { provider, release }, batches }: Dataset,
  sizes: number[] = [],
): Promise<CountTable> {
  const total: CountTable = zeroDecisions();
  const carried = new CarriedRows();
  for (const batch of batches)
    for (let done = 0; done < batch.length; ) {
      const places = batch.slice(done);
      const request = {
        provider,
        release,
        places,
        now: Date.now(),
        carried: carried.forPlaces(places),
      };
      sizes.push(JSON.stringify(request).length);
      const { next, changed, ...counts } = await t.query(
        internal.placeImportPreview.previewBatch,
        request,
      );
      carried.add(changed as ShadowRow[]);
      addDecisions(total, counts);
      done += next;
    }
  return total;
}

export const CATALOG_TABLES = [
  "places",
  "placeProviderRefs",
  "placeFieldSources",
  "placeFieldExpirations",
  "placeMatchReviews",
  "placeDetails",
] as const satisfies TableNames[];

const rowsOf = (t: TestBackend, tables: readonly TableNames[]) =>
  t.run(async (ctx) => {
    const rows: Partial<Record<TableNames, unknown[]>> = {};
    for (const table of tables)
      rows[table] = await ctx.db.query(table).collect();
    return rows;
  });

export const catalogOf = (t: TestBackend) => rowsOf(t, CATALOG_TABLES);

const OTHER_TABLES = (Object.keys(schema.tables) as TableNames[]).filter(
  (table) =>
    table !== "placeImportRuns" &&
    !(CATALOG_TABLES as readonly TableNames[]).includes(table),
);

export const everythingElse = (t: TestBackend) => rowsOf(t, OTHER_TABLES);

export const venues = (t: TestBackend) =>
  t.run((ctx) => ctx.db.query("places").collect());

export const reviews = (t: TestBackend) =>
  t.run((ctx) => ctx.db.query("placeMatchReviews").collect());

export const openReasons = async (t: TestBackend) =>
  (await reviews(t))
    .filter(({ status }) => status === "open")
    .map(({ reason }) => reason)
    .sort();

export const activeRefs = (t: TestBackend, placeId: Id<"places">) =>
  t.run(async (ctx) =>
    (
      await ctx.db
        .query("placeProviderRefs")
        .withIndex("by_place_and_provider", (q) => q.eq("placeId", placeId))
        .collect()
    )
      .filter(({ state }) => state === "active")
      .map(({ provider, ref }) => `${provider} ${ref}`)
      .sort(),
  );

export const named = (ref: string, name: string, fields = {}) =>
  cafe(ref, { name, ...fields });

const duplicates = (keys: string[]) =>
  keys.filter((key, i) => keys.indexOf(key) !== i);

export async function expectCatalogSound(
  t: TestBackend,
  before: Doc<"places">[] = [],
) {
  const rows = await t.run(async (ctx) => ({
    places: await ctx.db.query("places").collect(),
    refs: await ctx.db.query("placeProviderRefs").collect(),
    facts: await ctx.db.query("placeFieldSources").collect(),
    details: await ctx.db.query("placeDetails").collect(),
    open: await ctx.db
      .query("placeMatchReviews")
      .withIndex("by_status_and_created_at", (q) => q.eq("status", "open"))
      .collect(),
    runs: await ctx.db.query("placeImportRuns").collect(),
  }));
  const ids = new Set(rows.places.map(({ _id }) => _id));
  const held = new Map(before.map((place) => [place._id, place]));
  for (const { placeId } of [...rows.refs, ...rows.facts, ...rows.details])
    expect(ids.has(placeId)).toBe(true);
  expect(
    duplicates(rows.refs.map(({ provider, ref }) => `${provider} ${ref}`)),
  ).toEqual([]);
  expect(
    duplicates(
      rows.refs
        .filter(({ state }) => state === "active")
        .map(({ placeId, provider }) => `${placeId} ${provider}`),
    ),
  ).toEqual([]);
  expect(
    duplicates(rows.facts.map(({ placeId, field }) => `${placeId} ${field}`)),
  ).toEqual([]);
  expect(
    duplicates(
      rows.open.map(
        ({ provider, ref, reason, placeId, field, proposedSource }) =>
          reason === "value_conflict"
            ? `${placeId} ${field} ${proposedSource}`
            : `${provider} ${ref} ${proposedSource} ${reason}`,
      ),
    ),
  ).toEqual([]);
  for (const place of rows.places) {
    const known = held.get(place._id);
    expect(place.status).toBe(known?.status ?? "catalog");
    expect(place.pickedAt).toBe(known?.pickedAt);
    expect(place.appleId).toBe(known?.appleId);
    expect(place.mergedInto).toBe(known?.mergedInto);
    if (known === undefined)
      expect(rows.refs.some(({ placeId }) => placeId === place._id)).toBe(true);
    if (known !== undefined && known.status !== "catalog")
      expect({ ...place, overtureId: known.overtureId }).toEqual(known);
  }
  for (const { _id } of before) expect(ids.has(_id)).toBe(true);
  for (const run of rows.runs) {
    expect(run.counts.records.total).toBeLessThanOrEqual(run.records);
    if (run.state === "completed")
      expect(run).toMatchObject({
        nextBatch: run.batches,
        nextRecord: 0,
        counts: { records: { total: run.records } },
      });
  }
  await expectProviderRefsConsistent(t);
}

export type Call = (name: string, args: unknown) => Promise<unknown>;

const KINDS: Record<string, "query" | "action"> = {
  "placeImportPreview:previewBatch": "query",
  "placeImports:audit": "action",
  "placeRefs:audit": "action",
  "placeVisibility:audit": "action",
  "placeVisibility:preview": "action",
  "placeVisibility:drive": "action",
  "placeVisibility:status": "query",
  "placeVisibility:venue": "query",
  "placeIdentityReviews:list": "query",
  "placeIdentityReviews:inspect": "query",
  "placeIdentityReviews:namesakes": "query",
  "placeIdentityReviews:findVenues": "query",
  "placeIdentityReviews:preview": "query",
  "placeIdentityReviews:decisions": "query",
  "placeMerges:preview": "query",
  "placeMerges:status": "query",
  "placeMerges:drive": "action",
  "placeMerges:audit": "action",
};

export const callOn =
  (t: TestBackend): Call =>
  async (name, args) => {
    const input = (
      typeof args === "string" ? JSON.parse(args) : args
    ) as Record<string, unknown>;
    switch (KINDS[name]) {
      case "query":
        return await t.query(makeFunctionReference<"query">(name), input);
      case "action":
        return await t.action(makeFunctionReference<"action">(name), input);
      default:
        return await t.mutation(makeFunctionReference<"mutation">(name), input);
    }
  };
