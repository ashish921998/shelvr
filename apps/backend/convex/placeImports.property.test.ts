import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { OpenPlace } from "./model/openPlaces";
import { cafe, seedLisbon } from "./placeImportPreview.test.helpers";
import {
  catalogOf,
  datasetOf,
  type Dataset,
  everythingElse,
  expectCatalogSound,
  finishImport,
  importDataset,
  previewDataset,
  sendBatch,
  startImport,
  venues,
} from "./placeImports.test.helpers";
import { insertPlace } from "./placeRefs.test.helpers";
import { newConvexTest, type TestBackend } from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  vi.useRealTimers();
});

const DATES = {
  overture: ["2026-10-21.0", "2026-11-18.0", "2026-12-16.0"],
  foursquare: ["2026-10-20", "2026-11-17", "2026-12-17"],
} as const;
type OpenProvider = keyof typeof DATES;
const METRES = 1 / 111_195;
const foursquareId = (i: number) => String(i).padStart(24, "f");

const record = fc.record({
  id: fc.integer({ min: 0, max: 4 }),
  linked: fc.option(fc.integer({ min: 0, max: 4 }), { nil: undefined }),
  name: fc.constantFrom("Cafe", "Café", "Bar", "Grand Bar"),
  metres: fc.constantFrom(0, 30, 200, 2_000),
  locality: fc.constantFrom("Lisboa", "Unlisted", undefined),
  address: fc.constantFrom(undefined, "Rua 1", "Rua 2"),
  operatingStatus: fc.constantFrom("open" as const, "closed" as const),
  confidence: fc.constantFrom(0.9, 0.95, 0.2),
});
type Sent = typeof record extends fc.Arbitrary<infer T> ? T : never;

const placeOf = (provider: OpenProvider, sent: Sent): OpenPlace => {
  const { id, linked, metres, ...facts } = sent;
  return cafe(provider === "overture" ? `o${id}` : foursquareId(id), {
    ...facts,
    lat: 38.72 + metres * METRES,
    ...(provider === "overture" && linked !== undefined
      ? { foursquareRef: foursquareId(linked) }
      : {}),
  });
};

const delivery = fc.record({
  provider: fc.constantFrom<OpenProvider>("overture", "foursquare"),
  release: fc.integer({ min: 0, max: 2 }),
  size: fc.integer({ min: 1, max: 4 }),
  records: fc.uniqueArray(record, {
    minLength: 1,
    maxLength: 5,
    selector: ({ id }) => id,
  }),
});
type Delivery = typeof delivery extends fc.Arbitrary<infer T> ? T : never;

const datasetFor = ({ provider, release, size, records }: Delivery) =>
  datasetOf(
    records.map((sent) => placeOf(provider, sent)),
    { provider, release: DATES[provider][release], size },
  );

const editorStep = fc.record({
  venue: fc.nat(6),
  act: fc.constantFrom("lock" as const, "hide" as const, "details" as const),
});

async function edit(
  t: TestBackend,
  { venue, act }: typeof editorStep extends fc.Arbitrary<infer T> ? T : never,
) {
  const rows = (await venues(t)).filter(
    ({ mergedInto }) => mergedInto === undefined,
  );
  const placeId = rows[venue % rows.length]._id;
  if (act === "hide")
    return await t.run((ctx) => ctx.db.patch(placeId, { status: "hidden" }));
  await t.mutation(internal.placeProvenance.propose, {
    placeId,
    source: "editor",
    observedAt: 5,
    groups: [
      act === "lock"
        ? { field: "identity", name: "Chosen" }
        : { field: "attributes", visitMinutes: { min: 30, max: 60 } },
    ],
  });
}

async function seedCatalog(t: TestBackend) {
  await seedLisbon(t);
  const live = await insertPlace(t, "Cafe", {
    appleId: "I1",
    lat: 38.72 + 1_000 * METRES,
    city: "Porto",
  });
  await t.run((ctx) =>
    ctx.db.insert("placeProviderRefs", {
      placeId: live,
      provider: "apple",
      ref: "I1",
      state: "active",
      matchedBy: "editor",
      matchedAt: 1,
    }),
  );
  await insertPlace(t, "Bar", { status: "hidden", lat: 38.7, city: "Porto" });
  const survivor = await insertPlace(t, "Grand Bar", {
    searchName: "grand bar",
    status: "catalog",
    lat: 38.72 + 200 * METRES,
  });
  await insertPlace(t, "Bar", {
    searchName: "bar",
    status: "hidden",
    lat: 38.72 + 200 * METRES,
    mergedInto: survivor,
  });
}

const chosen = async (t: TestBackend) => {
  const { placeFieldSources, placeDetails } = await catalogOf(t);
  const locked = new Set(
    (placeFieldSources as { placeId: Id<"places">; locked?: true }[])
      .filter((row) => row.locked)
      .map((row) => row.placeId),
  );
  return {
    names: (await venues(t))
      .filter(({ _id, name }) => locked.has(_id) && name === "Chosen")
      .map(({ _id }) => _id),
    details: placeDetails,
  };
};

describe("any sequence of imports and edits", () => {
  it("keeps the catalog sound, does what the preview said, and repeats older releases for free", async () => {
    const seen = new Set<string>();
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.oneof({ weight: 3, arbitrary: delivery }, editorStep), {
          minLength: 1,
          maxLength: 5,
        }),
        async (steps) => {
          const t = newConvexTest();
          await seedCatalog(t);
          const others = await everythingElse(t);
          const done: { at: number; dataset: Dataset }[] = [];
          for (const step of steps) {
            if ("act" in step) {
              await edit(t, step);
              continue;
            }
            const before = await venues(t);
            const decided = await chosen(t);
            const dataset = await datasetFor(step);
            const predicted = await previewDataset(t, dataset);
            const run = await importDataset(t, dataset);
            expect(run.counts).toEqual(predicted);
            for (const [name, count] of Object.entries(run.counts.venues))
              if (count > 0) seen.add(name);
            await expectCatalogSound(t, before);
            expect(await chosen(t)).toEqual(decided);
            done.push({ at: step.release, dataset });
          }
          const settled = await catalogOf(t);
          for (const { at, dataset } of done) {
            const newest = done.some(
              (other) =>
                other.dataset.header.provider === dataset.header.provider &&
                other.at > at,
            );
            if (newest) await importDataset(t, dataset);
          }
          expect(await catalogOf(t)).toEqual(settled);
          expect(await everythingElse(t)).toEqual(others);
          for (const audit of [
            internal.placeImports.audit,
            internal.placeRefs.audit,
          ])
            expect((await t.action(audit, {})).readiness.blocking).toEqual([]);
        },
      ),
      { numRuns: 120 },
    );
    expect([...seen]).toEqual(
      expect.arrayContaining([
        "existing",
        "matched",
        "created",
        "outdated",
        "conflict",
        "needsReview",
        "closed",
        "low_confidence",
        "no_locality",
      ]),
    );
  }, 60_000);
});

const worker = fc.constantFrom(
  "send" as const,
  "resend" as const,
  "ahead" as const,
  "pause" as const,
  "fail" as const,
  "finish" as const,
);

describe("an import that is stopped, repeated and raced", () => {
  it("ends exactly like one that ran straight through", async () => {
    await fc.assert(
      fc.asyncProperty(
        delivery,
        fc.array(worker, { maxLength: 12 }),
        async (sent, acts) => {
          const plain = newConvexTest();
          const rough = newConvexTest();
          await seedCatalog(plain);
          await seedCatalog(rough);
          const dataset = await datasetFor(sent);
          const straight = await importDataset(plain, dataset);
          const { runId } = await startImport(rough, dataset);
          const at = async () =>
            (await rough.query(internal.placeImports.status, { runId }))[0];
          const { placeImports } = internal;
          for (const act of acts) {
            const { nextBatch, batches, state } = await at();
            const batch = Math.min(nextBatch, batches - 1);
            if (act === "send") await sendBatch(rough, runId, dataset, batch);
            else if (act === "resend")
              await Promise.all([
                sendBatch(rough, runId, dataset, batch),
                sendBatch(rough, runId, dataset, 0),
              ]);
            else if (act === "ahead" && batch + 1 < batches) {
              const early = sendBatch(rough, runId, dataset, batch + 1);
              if (state === "running")
                await expect(early).rejects.toThrow("out of order");
              else await early;
            } else if (act === "pause" && state === "running")
              await rough.mutation(placeImports.pause, { runId });
            else if (act === "fail")
              await rough.mutation(placeImports.fail, {
                runId,
                batch: nextBatch,
                record: 0,
              });
            else if (act === "finish" && nextBatch < batches) {
              const early = rough.mutation(placeImports.finish, { runId });
              if (state === "running")
                await expect(early).rejects.toThrow("whole dataset");
              else await early;
            }
            const now = await at();
            expect(now.nextBatch).toBeGreaterThanOrEqual(nextBatch);
            expect(now.counts.records.total).toBe(
              dataset.batches.slice(0, now.nextBatch).flat().length,
            );
          }
          const { state } = await at();
          if (state !== "running" && state !== "completed")
            await rough.mutation(placeImports.resume, {
              runId,
              checksum: dataset.checksum,
            });
          const run = await finishImport(rough, runId, dataset);
          expect(run.state).toBe("completed");
          expect(run.counts).toEqual(straight.counts);
          const clean = async (t: TestBackend) =>
            JSON.stringify(await catalogOf(t), (key, value: unknown) =>
              key === "_creationTime" ? undefined : value,
            );
          expect(await clean(rough)).toBe(await clean(plain));
        },
      ),
      { numRuns: 100 },
    );
  }, 60_000);
});
