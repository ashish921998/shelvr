import * as fc from "fast-check";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { insertPlace } from "./placeRefs.test.helpers";
import {
  expectOneForEachRef,
  sweepVenues,
} from "./restrictedVenues.test.helpers";
import {
  asHistory,
  controls,
  latestRun,
  nextStep,
  resume,
  settleRun,
  start,
  step as runStep,
  verify,
  writes,
} from "./savePlaceBackfill.test.helpers";
import {
  allLinks,
  confirmed,
  linkJobs,
  pin,
  reconcile,
  runLinkJobs,
  savePlacesOf,
  SPOT,
} from "./savePlaceLinks.test.helpers";
import { newConvexTest, patchSave, signedInUser } from "./test.setup";

beforeEach(() => {
  controls("true", "true");
  for (const level of ["log", "warn", "error"] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const categories = fc.constantFrom("Cafe", "Cafe", "Museum", undefined);
const cafesOf = (all: (ReturnType<typeof pin> & { category?: string })[]) =>
  confirmed(...all.filter(({ category }) => category === "Cafe"));
const pins = fc.array(
  fc
    .tuple(
      fc.constantFrom("Orchid", "Ramiro", "Rua Augusta 24"),
      fc.option(fc.constantFrom("I1", "I2"), { nil: undefined }),
      fc.constantFrom(0, 0.05),
      categories,
    )
    .map(([name, appleId, north, category]) =>
      pin(name, appleId, { lat: SPOT.lat + north, category }),
    ),
  { maxLength: 3 },
);
const at = fc.nat({ max: 30 });
const action = fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("step" as const) }) },
  fc.record({ kind: fc.constant("lateStep" as const) }),
  fc.record({ kind: fc.constant("resume" as const) }),
  fc.record({ kind: fc.constant("pause" as const) }),
  fc.record({ kind: fc.constant("restart" as const) }),
  fc.record({ kind: fc.constant("save" as const), pins }),
  fc.record({ kind: fc.constant("edit" as const), pins, at }),
  fc.record({ kind: fc.constant("retry" as const), at }),
  fc.record({ kind: fc.constant("delete" as const), at }),
  fc.record({ kind: fc.constant("job" as const), at }),
  fc.record({ kind: fc.constant("deleteAccount" as const) }),
  fc.record({ kind: fc.constant("sweep" as const) }),
  fc.record({
    kind: fc.constant("venue" as const),
    appleId: fc.constantFrom("I1", "I2"),
  }),
);

it("ends with every save linked once, whatever happens between its batches", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(pins, { minLength: 11, maxLength: 24 }),
      fc.array(action, { minLength: 6, maxLength: 18 }),
      async (history, actions) => {
        const t = newConvexTest();
        controls("true", "true");
        const people = [await signedInUser(t), await signedInUser(t)];
        const saves: { id: Id<"items">; owner: number }[] = [];
        await asHistory(async () => {
          for (const [index, each] of history.entries()) {
            const owner = index % 2;
            const id = await savePlacesOf(
              t,
              people[owner].userId,
              each,
              cafesOf(each),
            );
            saves.push({ id, owner });
          }
        });
        await start(t);
        let late = await nextStep(t);
        let deleting = false;
        for (const next of actions) {
          if (next.kind === "step") {
            late = await nextStep(t);
            await runStep(t, late);
          } else if (next.kind === "lateStep") {
            await runStep(t, late);
          } else if (next.kind === "resume") {
            await resume(t).catch(() => {});
          } else if (next.kind === "pause") {
            await t
              .mutation(internal.savePlaceBackfill.pause, {})
              .catch(() => {});
          } else if (next.kind === "restart") {
            await t
              .mutation(internal.savePlaceBackfill.cancel, {})
              .catch(() => {});
            await start(t);
          } else if (next.kind === "sweep") {
            await sweepVenues(t);
          } else if (next.kind === "venue") {
            await insertPlace(t, "Orchid", { ...SPOT, appleId: next.appleId });
          } else if (next.kind === "deleteAccount") {
            if (!deleting)
              await people[1].t.mutation(
                api.users.deleteCurrentUserAccount,
                {},
              );
            deleting = true;
          } else if (next.kind === "save") {
            const id = await savePlacesOf(
              t,
              people[0].userId,
              next.pins,
              cafesOf(next.pins),
            );
            saves.push({ id, owner: 0 });
          } else {
            const save = saves[next.at % saves.length];
            if (next.kind === "job") {
              await reconcile(t, save.id);
              continue;
            }
            const exists = await t.run((ctx) => ctx.db.get(save.id));
            if (exists === null || (deleting && save.owner === 1)) continue;
            if (next.kind === "delete")
              await people[save.owner].t.mutation(api.items.deleteItem, {
                id: save.id,
              });
            else
              await t.run((ctx) =>
                patchSave(
                  ctx,
                  save.id,
                  next.kind === "retry"
                    ? { status: "processing" }
                    : {
                        status: "ready",
                        placePins: next.pins,
                        places: next.pins.map(({ name }) => name),
                        ...cafesOf(next.pins),
                      },
                ),
              );
          }
        }
        if (deleting)
          for (let pass = 0; pass < 10; pass++)
            await t.mutation(internal.users.processAccountDeletion, {
              userId: people[1].userId,
            });
        await runLinkJobs(t);
        if ((await latestRun(t)).state === "finished") await start(t);
        const run = await settleRun(t);
        expect(run.state).toBe("finished");
        expect(writes(run.passes.at(-1)!)).toBe(0);
        expect(await linkJobs(t)).toEqual([]);
        expect((await verify(t)).readiness.blocking).toEqual([]);
        expect((await verify(t)).complete).toBe(true);
        await expectOneForEachRef(t);
        const links = await allLinks(t);
        for (const { id } of saves) {
          const item = await t.run((ctx) => ctx.db.get(id));
          const own = links.filter(({ itemId }) => itemId === id);
          const ready = item?.status === "ready";
          expect(own.every(({ userId }) => userId === item?.userId)).toBe(true);
          expect(
            own.flatMap(({ sources }) =>
              sources.filter(({ kind }) => kind === "pin"),
            ),
          ).toHaveLength(ready ? item.placePins!.length : 0);
        }
      },
    ),
    { numRuns: 40 },
  );
}, 60_000);
