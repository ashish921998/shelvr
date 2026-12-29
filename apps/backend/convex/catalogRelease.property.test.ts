import * as fc from "fast-check";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import { everything } from "./placeImportPreview.test.helpers";
import {
  expectProviderRefsConsistent,
  newConvexTest,
  type TestBackend,
} from "./test.setup";

const RELEASES = ["2026-10-21.0", "2026-11-18.0", "2026-12-16.0"] as const;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  vi.useRealTimers();
});

const delivery = fc.record({
  kind: fc.constant("import" as const),
  release: fc.constantFrom(0, 1, 2),
  overtureId: fc.constantFrom("o1", "o2"),
  appleId: fc.constantFrom(undefined, "a1", "a2"),
  name: fc.constantFrom("Cafe", "Bar"),
});
const curated = fc.record({
  kind: fc.constant("curate" as const),
  appleId: fc.constantFrom("a1", "a2"),
});
const lock = fc.record({
  kind: fc.constant("lock" as const),
  index: fc.nat(3),
});
type Delivery = typeof delivery extends fc.Arbitrary<infer T> ? T : never;

const send = (t: TestBackend, { release, ...ids }: Delivery) =>
  t.mutation(internal.places.storeCatalog, {
    release: RELEASES[release] ?? "",
    places: [
      {
        overtureId: ids.overtureId,
        appleId: ids.appleId,
        name: ids.name,
        city: "Lisbon",
        lat: 38.72,
        lng: -9.14,
        kind: "coffee",
      },
    ],
  });

type Snapshot = Awaited<ReturnType<typeof everything>>;

function overtureIdsBeside(
  { places, refs }: Snapshot,
  { overtureId, appleId }: Delivery,
): Set<string> {
  const owners = new Set(
    refs
      .filter(({ ref }) => ref === overtureId || ref === appleId)
      .map(({ placeId }) => placeId),
  );
  for (const place of places)
    if (appleId !== undefined && place.appleId === appleId)
      owners.add(place._id);
  return new Set(
    refs
      .filter(
        ({ provider, placeId }) =>
          provider === "overture" && owners.has(placeId),
      )
      .map(({ ref }) => ref),
  );
}

it("an older release changes nothing, a repeat changes nothing, and a newer one is never stale", async () => {
  const first: Delivery = {
    kind: "import",
    release: 1,
    overtureId: "o1",
    appleId: undefined,
    name: "Cafe",
  };
  const seen = { stale: 0, repeated: 0, merged: 0, conflicts: 0 };
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.oneof(
          { arbitrary: delivery, weight: 6 },
          { arbitrary: curated, weight: 1 },
          { arbitrary: lock, weight: 1 },
        ),
        { minLength: 2, maxLength: 9 },
      ),
      async (steps) => {
        const t = newConvexTest();
        const accepted = new Map<string, number>();
        const newest = (id: string) => accepted.get(id) ?? -1;
        for (const step of steps) {
          const before = await everything(t);
          if (step.kind === "curate") {
            await t.mutation(internal.places.store, {
              city: "Lisbon",
              places: [
                {
                  name: "Picked",
                  appleId: step.appleId,
                  lat: 38.72,
                  lng: -9.14,
                },
              ],
            });
            continue;
          }
          if (step.kind === "lock") {
            const place = before.places[step.index];
            if (place && place.mergedInto === undefined)
              await t.mutation(internal.placeProvenance.propose, {
                placeId: place._id,
                source: "editor",
                observedAt: 1,
                groups: [{ field: "identity", name: "Chosen" }],
              });
            continue;
          }
          const beside = [...overtureIdsBeside(before, step)];
          const outdated = beside.some((id) => step.release < newest(id));
          const report = await send(t, step);
          const after = await everything(t);
          expect(report.stale ?? 0).toBe(outdated ? 1 : 0);
          if (step.release < newest(step.overtureId)) {
            expect(outdated).toBe(true);
            seen.stale++;
          }
          if (outdated) expect(after).toEqual(before);
          else if (report.conflicts === 0)
            accepted.set(
              step.overtureId,
              Math.max(newest(step.overtureId), step.release),
            );
          seen.conflicts += report.conflicts;
          await send(t, step);
          expect(await everything(t)).toEqual(after);
          seen.repeated++;
          if (after.places.some((place) => place.mergedInto)) seen.merged++;
        }
        const settled = await everything(t);
        for (const { name, overtureId, status, _id } of settled.places) {
          const identity = settled.sources.find(
            (row) => row.placeId === _id && row.field === "identity",
          );
          if (identity?.source === "editor") expect(name).toBe("Chosen");
          if (
            identity?.source === "overture" &&
            overtureId !== undefined &&
            status === "catalog"
          )
            expect(identity.observedAt).toBe(
              Date.parse((RELEASES[newest(overtureId)] ?? "").slice(0, 10)),
            );
        }
        await expectProviderRefsConsistent(t);
      },
    ),
    {
      examples: [
        [
          [
            first,
            { kind: "curate", appleId: "a1" },
            { ...first, release: 2, appleId: "a1" },
            first,
          ],
        ],
        [
          [
            { ...first, appleId: "a1" },
            { ...first, overtureId: "o2", appleId: "a2" },
            { ...first, appleId: "a2" },
          ],
        ],
      ],
    },
  );
  for (const count of Object.values(seen)) expect(count).toBeGreaterThan(0);
}, 60_000);
