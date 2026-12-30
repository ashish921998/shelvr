import type { FunctionArgs, WithoutSystemFields } from "convex/server";
import { expect } from "vitest";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MatchReviewReason } from "./model/placeRefFields";
import type { SentPlace } from "./model/openPlaces";
import {
  datasetOf,
  importDataset,
  previewDataset,
} from "./placeImports.test.helpers";
import { importRun, venueNamed } from "./placeVisibility.test.helpers";
import { insertSave, type TestBackend } from "./test.setup";

const { placeIdentityReviews, placeMerges } = internal;

export const METRES = 1 / 111_195;

export type Settlement = FunctionArgs<typeof placeIdentityReviews.preview>;
export type Pair = FunctionArgs<typeof placeMerges.preview>;

export const previewSettlement = (t: TestBackend, settlement: Settlement) =>
  t.query(placeIdentityReviews.preview, settlement);

export const reasonsOf = (blocks: { reason: string }[]) =>
  blocks.map(({ reason }) => reason).sort();

export async function settlementConfirmed(
  t: TestBackend,
  settlement: Settlement,
) {
  const { confirmation, blocks } = await previewSettlement(t, settlement);
  expect(blocks).toEqual([]);
  if (confirmation === undefined) throw new Error("Nothing to confirm");
  return confirmation;
}

export const settleWith = (
  t: TestBackend,
  settlement: Settlement,
  confirmation: string,
  reason = "Checked by hand",
) =>
  t.mutation(placeIdentityReviews.settle, {
    ...settlement,
    confirmation,
    reason,
  });

export const settle = async (t: TestBackend, settlement: Settlement) =>
  await settleWith(t, settlement, await settlementConfirmed(t, settlement));

export const previewPair = (t: TestBackend, pair: Pair) =>
  t.query(placeMerges.preview, pair);

export async function pairConfirmed(t: TestBackend, pair: Pair) {
  const { confirmation, blocks } = await previewPair(t, pair);
  expect(blocks).toEqual([]);
  if (confirmation === undefined) throw new Error("Nothing to confirm");
  return confirmation;
}

export const startMerge = (
  t: TestBackend,
  pair: Pair,
  confirmation: string,
  reason = "The same place",
) => t.mutation(placeMerges.start, { ...pair, confirmation, reason });

export const finishMerge = (t: TestBackend, mergeId: Id<"placeMerges">) =>
  t.action(placeMerges.drive, { mergeId, steps: 1000 });

export async function merge(t: TestBackend, pair: Pair) {
  const { mergeId } = await startMerge(t, pair, await pairConfirmed(t, pair));
  return await finishMerge(t, mergeId);
}

export async function openReviewOf(
  t: TestBackend,
  ref: string,
  reason?: MatchReviewReason,
) {
  const found = await t.run(async (ctx) =>
    (await ctx.db.query("placeMatchReviews").collect()).filter(
      (row) =>
        row.ref === ref &&
        row.status === "open" &&
        (reason === undefined || row.reason === reason),
    ),
  );
  if (found.length !== 1) throw new Error(`${found.length} reviews of ${ref}`);
  return found[0];
}

export async function importAsPreviewed(
  t: TestBackend,
  places: SentPlace[],
  options?: Parameters<typeof datasetOf>[1],
) {
  const dataset = await datasetOf(places, options);
  const predicted = await previewDataset(t, dataset);
  const imported = await importDataset(t, dataset);
  expect(imported.counts).toEqual(predicted);
  return imported;
}

export async function importedPair(
  t: TestBackend,
  survivor: SentPlace,
  loser: SentPlace,
) {
  await importRun(t, [survivor, loser]);
  const nameOf = (place: SentPlace) => ("name" in place ? place.name : "");
  return {
    survivorId: (await venueNamed(t, nameOf(survivor)))._id,
    loserId: (await venueNamed(t, nameOf(loser)))._id,
  };
}

export const refsByKey = (t: TestBackend) =>
  t.run(async (ctx) =>
    Object.fromEntries(
      (await ctx.db.query("placeProviderRefs").collect()).map((row) => [
        `${row.provider} ${row.ref}`,
        row,
      ]),
    ),
  );

export const placeById = (t: TestBackend, id: Id<"places">) =>
  t.run(async (ctx) => {
    const place = await ctx.db.get(id);
    if (place === null) throw new Error("Place not found");
    return place;
  });

export const insertLinks = (
  t: TestBackend,
  userId: Id<"users">,
  placeId: Id<"places">,
  count: number,
  fields: Partial<WithoutSystemFields<Doc<"savePlaceLinks">>> = {},
) =>
  t.run(async (ctx) => {
    const itemId = await insertSave(ctx, {
      userId,
      type: "link",
      status: "ready",
      tags: [],
      searchText: "",
    });
    const ids: Id<"savePlaceLinks">[] = [];
    for (let i = 0; i < count; i++)
      ids.push(
        await ctx.db.insert("savePlaceLinks", {
          userId,
          itemId,
          savedAt: i,
          key: `place${i}`,
          order: i,
          name: `Private ${i}`,
          corrected: false,
          sources: [{ kind: "name", index: i }],
          placeId,
          resolution: "matched",
          mappingVersion: 1,
          resolvedAt: 7,
          ...fields,
        }),
      );
    return ids;
  });

export const linksOf = (t: TestBackend) =>
  t.run((ctx) => ctx.db.query("savePlaceLinks").collect());
