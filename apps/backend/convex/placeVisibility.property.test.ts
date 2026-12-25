import * as fc from "fast-check";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "./_generated/dataModel";
import { seedLisbon } from "./placeImportPreview.test.helpers";
import { importAll, named, venues } from "./placeImports.test.helpers";
import {
  advance,
  cancelOperation,
  changesOf,
  expectAuditsClean,
  hideRun,
  hideVenues,
  previewOf,
  restoreOf,
  startOf,
  type Target,
} from "./placeVisibility.test.helpers";
import { newConvexTest, type TestBackend } from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  vi.useRealTimers();
});

const index = fc.nat({ max: 20 });
const step = fc.oneof(
  fc.record({ kind: fc.constant("import" as const), from: fc.nat({ max: 5 }) }),
  fc.record({
    kind: fc.constantFrom("hideRun", "hideOne", "restore", "publish"),
    at: index,
    pageSize: fc.integer({ min: 1, max: 4 }),
    pages: fc.nat({ max: 12 }),
  }),
);

type Operation = Id<"placeVisibilityOperations">;
const pick = <T>(values: readonly T[], at: number): T | undefined =>
  values[at % Math.max(values.length, 1)];

async function perform(
  t: TestBackend,
  target: Target,
  pageSize: number,
  pages: number,
): Promise<Operation | null> {
  const { confirmation } = await previewOf(t, target, pageSize);
  if (confirmation === undefined) return null;
  let progress = await startOf(t, target, confirmation);
  const { operationId } = progress;
  for (let page = 0; page < pages && !progress.finishedAt; page++)
    progress = await advance(t, operationId, pageSize);
  if (!progress.finishedAt) await cancelOperation(t, operationId);
  return operationId;
}

it("random imports, hides, restores and stops hide only what an open hide explains", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(step, { minLength: 4, maxLength: 14 }),
      async (steps) => {
        const t = newConvexTest();
        await seedLisbon(t);
        const runs: Id<"placeImportRuns">[] = [];
        const hides: Operation[] = [];
        const live = new Set<string>();
        for (const [i, action] of steps.entries()) {
          if (action.kind === "import") {
            const places = Array.from({ length: 5 }, (_, n) =>
              named(`o${action.from + n}`, `Venue ${action.from + n}`),
            );
            const release = `2026-12-16.${i}`;
            runs.push((await importAll(t, places, { release })).runId);
            continue;
          }
          const { at, pageSize, pages } = action;
          const stored = await venues(t);
          const place = pick(stored, at);
          if (action.kind === "publish") {
            if (place?.status !== "catalog") continue;
            await t.run((ctx) => ctx.db.patch(place._id, { status: "live" }));
            live.add(place._id);
            continue;
          }
          const run = pick(runs, at);
          const hide = pick(hides, at);
          const target =
            action.kind === "hideRun"
              ? run && hideRun(run)
              : action.kind === "hideOne"
                ? place && hideVenues(place._id)
                : hide && restoreOf(hide);
          if (!target) continue;
          const done = await perform(t, target, pageSize, pages);
          if (done && target.action === "hide") hides.push(done);
        }
        const changes = await changesOf(t);
        const places = await venues(t);
        expect(new Set(places.map(({ overtureId }) => overtureId)).size).toBe(
          places.length,
        );
        for (const place of places) {
          const last = changes.findLast(
            ({ placeId, outcome }) =>
              placeId === place._id &&
              (outcome === "hidden" || outcome === "restored"),
          );
          const hidden = last?.outcome === "hidden";
          expect(place.hiddenBy).toBe(hidden ? last.operationId : undefined);
          expect(place.status).toBe(
            hidden ? "hidden" : live.has(place._id) ? "live" : "catalog",
          );
          expect(place.importRunId).toBeDefined();
        }
        await expectAuditsClean(t);
      },
    ),
    { numRuns: 25 },
  );
}, 60_000);
