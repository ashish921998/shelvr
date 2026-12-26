import { expect } from "vitest";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api, internal } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import type { SentPlace } from "./model/openPlaces";
import { datasetOf, importDataset, venues } from "./placeImports.test.helpers";
import { signedInUser, type TestBackend } from "./test.setup";

const { placeVisibility } = internal;

export type Progress = FunctionReturnType<typeof placeVisibility.start>;
export type Target = Omit<
  FunctionArgs<typeof placeVisibility.preview>,
  "from" | "pageSize" | "pages"
>;
type Operation = Id<"placeVisibilityOperations">;

export const hideRun = (runId: Id<"placeImportRuns">): Target => ({
  action: "hide",
  runId,
});
export const hideVenues = (...placeIds: string[]): Target => ({
  action: "hide",
  placeIds,
});
export const restoreOf = (
  restores: Operation,
  ...placeIds: string[]
): Target => ({
  action: "restore",
  restores,
  ...(placeIds.length ? { placeIds } : {}),
});

export const previewOf = (t: TestBackend, target: Target, pageSize?: number) =>
  t.action(placeVisibility.preview, { ...target, pageSize });

export const startOf = (
  t: TestBackend,
  target: Target,
  confirmation: string,
  reason = "Wrong venues",
) =>
  t.mutation(placeVisibility.start, {
    ...target,
    placeIds: target.placeIds as Id<"places">[] | undefined,
    reason,
    confirmation,
  });

export async function confirmed(t: TestBackend, target: Target) {
  const { confirmation } = await previewOf(t, target);
  if (confirmation === undefined) throw new Error("Nothing to confirm");
  return confirmation;
}

export const advance = (
  t: TestBackend,
  operationId: Operation,
  pageSize?: number,
) => t.mutation(placeVisibility.advance, { operationId, pageSize });

export const cancelOperation = (t: TestBackend, operationId: Operation) =>
  t.mutation(placeVisibility.cancel, { operationId });

export async function finishOperation(
  t: TestBackend,
  operationId: Operation,
  pageSize?: number,
) {
  return await t.action(placeVisibility.drive, {
    operationId,
    pageSize,
    pages: 1000,
  });
}

export async function run(t: TestBackend, target: Target, pageSize?: number) {
  const started = await startOf(t, target, await confirmed(t, target));
  return await finishOperation(t, started.operationId, pageSize);
}

export const importRun = async (
  t: TestBackend,
  places: SentPlace[],
  options?: Parameters<typeof datasetOf>[1],
) => (await importDataset(t, await datasetOf(places, options))).runId;

export async function venueNamed(t: TestBackend, name: string) {
  const found = (await venues(t)).filter((place) => place.name === name);
  if (found.length !== 1) throw new Error(`${found.length} venues ${name}`);
  return found[0];
}

export async function searcher(t: TestBackend) {
  const { t: user } = await signedInUser(t);
  return async (text: string) =>
    (await user.query(api.places.searchCatalog, { text }))
      .map(({ name }) => name)
      .sort();
}

export const statuses = async (t: TestBackend) =>
  Object.fromEntries(
    (await venues(t)).map(({ name, status }) => [name, status]),
  );

export const withoutVisibility = ({
  status: _status,
  hiddenBy: _hiddenBy,
  ...place
}: Doc<"places">) => place;

export const changesOf = (t: TestBackend) =>
  t.run((ctx) => ctx.db.query("placeVisibilityChanges").collect());

export const wholeDatabase = (t: TestBackend, tables: TableNames[]) =>
  t.run(async (ctx) => {
    const rows: Partial<Record<TableNames, unknown[]>> = {};
    for (const table of tables)
      rows[table] = await ctx.db.query(table).collect();
    return rows;
  });

export async function expectAuditsClean(t: TestBackend) {
  for (const audit of [
    internal.placeImports.audit,
    internal.placeRefs.audit,
    placeVisibility.audit,
    internal.placeMerges.audit,
  ]) {
    const { readiness } = await t.action(audit, {});
    expect(readiness.blocking).toEqual([]);
    expect(readiness.ready).toBe(true);
  }
}
