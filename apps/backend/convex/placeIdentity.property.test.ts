import * as fc from "fast-check";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Doc } from "./_generated/dataModel";
import type { OpenPlace } from "./model/openPlaces";
import {
  finishMerge,
  importAsPreviewed,
  METRES,
  placeById,
  previewPair,
  previewSettlement,
  refsByKey,
  settleWith,
  startMerge,
} from "./placeIdentity.test.helpers";
import { cafe, seedLisbon } from "./placeImportPreview.test.helpers";
import { reviews, venues } from "./placeImports.test.helpers";
import { insertPlace } from "./placeRefs.test.helpers";
import {
  expectAuditsClean,
  hideVenues,
  previewOf,
  restoreOf,
  run,
} from "./placeVisibility.test.helpers";
import { newConvexTest, type TestBackend } from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  vi.useRealTimers();
});

const NAMES = ["Cafe Azul", "Blue Cafe", "Cafe Bleu"];
const spot = fc.constantFrom(0, 1, 2, 40, 80, 120);
const record = fc.record({
  id: fc.nat({ max: 7 }),
  name: fc.nat({ max: 2 }),
  spot,
  second: fc.option(fc.nat({ max: 2 }), { nil: undefined }),
});
const step = fc.oneof(
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("import" as const),
      records: fc.uniqueArray(record, {
        minLength: 1,
        maxLength: 6,
        selector: ({ id }) => id,
      }),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constantFrom("settle", "merge", "hide", "restore"),
      at: fc.nat({ max: 30 }),
      to: fc.nat({ max: 30 }),
      other: fc.boolean(),
    }),
  },
);

const placeOf = (r: {
  id: number;
  name: number;
  spot: number;
  second?: number;
}): OpenPlace =>
  cafe(`o${r.id}`, {
    name: NAMES[r.name],
    lat: 38.72 + r.spot * 90 * METRES,
    ...(r.second === undefined
      ? {}
      : { foursquareRef: String(r.second).repeat(24) }),
  });

const pick = <T>(values: readonly T[], at: number): T | undefined =>
  values[at % Math.max(values.length, 1)];

const survivorOf = (places: Doc<"places">[], id: string) => {
  const place = places.find(({ _id }) => _id === id);
  return place?.mergedInto ?? place?._id;
};

type Decision = Awaited<ReturnType<typeof settleWith>>;

async function staysSettled(
  t: TestBackend,
  decision: Decision,
  importAgain: () => Promise<unknown>,
  rounds = 3,
): Promise<void> {
  await importAgain();
  const own = (await refsByKey(t))[`${decision.provider} ${decision.ref}`];
  expect(own.placeId).toBe(decision.placeId);
  expect(own.state).toBe(decision.refState);
  const [open] = (await reviews(t)).filter(
    (row) =>
      row.status === "open" &&
      row.ref === decision.ref &&
      row.reason !== "unknown_city",
  );
  if (open === undefined) return;
  const answered = await t.run((ctx) => ctx.db.get(decision.decisionId));
  const known = new Set([decision.placeId, ...(answered?.consideredIds ?? [])]);
  expect(rounds).toBeGreaterThan(0);
  expect(open.placeIds.some((id) => !known.has(id))).toBe(true);
  const settlement = {
    reviewId: open._id,
    choice: "existing" as const,
    placeId: decision.placeId,
    ...(decision.refState === "retired" ? { id: "keep" as const } : {}),
  };
  const { confirmation } = await previewSettlement(t, settlement);
  if (confirmation === undefined) return;
  await staysSettled(
    t,
    await settleWith(t, settlement, confirmation),
    importAgain,
    rounds - 1,
  );
}

async function settleOne(
  t: TestBackend,
  sent: Map<string, OpenPlace>,
  importOne: (place: OpenPlace) => Promise<unknown>,
  { at, to, other }: { at: number; to: number; other: boolean },
) {
  const review = pick(
    (await reviews(t)).filter(({ status }) => status === "open"),
    at,
  );
  const place = pick(await venues(t), to);
  if (!review || !place) return;
  const base = other
    ? { reviewId: review._id, choice: "new" as const }
    : {
        reviewId: review._id,
        choice: "existing" as const,
        placeId: place._id,
      };
  const plans = other
    ? [base]
    : [
        base,
        { ...base, id: at % 2 ? ("keep" as const) : ("replace" as const) },
      ];
  for (const settlement of plans) {
    const { confirmation } = await previewSettlement(t, settlement);
    if (confirmation === undefined) continue;
    const decision = await settleWith(t, settlement, confirmation);
    const again = sent.get(decision.ref);
    if (again) await staysSettled(t, decision, () => importOne(again));
    return;
  }
}

async function mergeOne(
  t: TestBackend,
  { at, to, other }: { at: number; to: number; other: boolean },
) {
  const places = await venues(t);
  const [a, b] = [pick(places, at), pick(places, to)];
  if (!a || !b) return;
  const pair = { survivorId: a._id, loserId: b._id };
  const { collisions, blocks } = await previewPair(t, pair);
  if (blocks.some(({ reason }) => reason !== "choose_ids")) return;
  const keep = collisions.map(({ provider, survivor, loser }) => ({
    provider,
    ref: other ? loser : survivor,
  }));
  const { confirmation } = await previewPair(t, { ...pair, keep });
  if (confirmation === undefined) throw new Error("The choice was refused");
  const { mergeId } = await startMerge(t, { ...pair, keep }, confirmation);
  const survivor = await placeById(t, a._id);
  expect({ ...survivor, overtureId: a.overtureId }).toEqual(a);
  await finishMerge(t, mergeId);
}

it("random imports, answers, merges, hides and restores keep one owner per id and every answer", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(step, { minLength: 5, maxLength: 16 }),
      async (steps) => {
        const t = newConvexTest();
        await seedLisbon(t);
        const live = await insertPlace(t, "Hotel");
        const curated = await placeById(t, live);
        const sent = new Map<string, OpenPlace>();
        const hides: Awaited<ReturnType<typeof run>>[] = [];
        let release = 0;
        for (const action of steps) {
          if (action.kind === "import") {
            const places = action.records.map(placeOf);
            places.forEach((place) => sent.set(place.ref, place));
            release++;
            await importAsPreviewed(t, places, {
              release: `2026-12-16.${release}`,
            });
            continue;
          }
          if (action.kind === "settle")
            await settleOne(
              t,
              sent,
              (place) =>
                importAsPreviewed(t, [place], {
                  release: `2026-12-16.${release}`,
                }),
              action,
            );
          else if (action.kind === "merge") await mergeOne(t, action);
          else {
            const place = pick(await venues(t), action.at);
            const hide = pick(hides, action.at);
            const target =
              action.kind === "hide"
                ? place && hideVenues(place._id)
                : hide && restoreOf(hide.operationId);
            if (target && (await previewOf(t, target)).confirmation) {
              const done = await run(t, target);
              if (action.kind === "hide") hides.push(done);
            }
          }
        }
        const places = await venues(t);
        expect(await placeById(t, live)).toEqual(curated);
        for (const place of places) {
          const survivor = survivorOf(places, place._id);
          expect(
            places.find(({ _id }) => _id === survivor)?.mergedInto,
          ).toBeUndefined();
          if (place.mergedInto !== undefined) {
            expect(place.status).toBe("hidden");
            expect(place.hiddenBy).toBeUndefined();
          }
        }
        for (const { placeId } of Object.values(await refsByKey(t)))
          expect(survivorOf(places, placeId)).toBe(placeId);
        await expectAuditsClean(t);
      },
    ),
    { numRuns: 40 },
  );
}, 60_000);
