import * as fc from "fast-check";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { insertPlace } from "./placeRefs.test.helpers";
import {
  expectOneForEachRef,
  sweepVenues,
} from "./restrictedVenues.test.helpers";
import { controls } from "./savePlaceBackfill.test.helpers";
import {
  allLinks,
  cafe,
  confirmed,
  audit,
  linkJobs,
  pin,
  reconcile,
  runLinkJobs,
  savePlacesOf,
  SPOT,
} from "./savePlaceLinks.test.helpers";
import { newConvexTest, patchSave, signedInUser } from "./test.setup";

beforeEach(() => {
  vi.stubEnv(LINKS, "true");
  for (const level of ["log", "warn"] as const)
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
      fc.option(fc.constantFrom("I1", "I2", "I3"), { nil: undefined }),
      fc.constantFrom(0, 0.001, 0.05),
      categories,
    )
    .map(([name, appleId, north, category]) =>
      pin(name, appleId, { lat: SPOT.lat + north, category }),
    ),
  { maxLength: 4 },
);

const LINKS = "SAVE_PLACE_LINKS_ENABLED";
const VENUES = "SAVE_PLACE_VENUES_ENABLED";
const which = fc.nat({ max: 3 });
const step = fc.oneof(
  fc.record({ kind: fc.constant("save" as const), pins, owner: which }),
  fc.record({ kind: fc.constant("edit" as const), pins, at: which }),
  fc.record({ kind: fc.constant("retry" as const), at: which }),
  fc.record({ kind: fc.constant("delete" as const), at: which }),
  fc.record({ kind: fc.constant("job" as const), at: which }),
  fc.record({ kind: fc.constant("lose" as const) }),
  fc.record({
    kind: fc.constant("switch" as const),
    control: fc.constantFrom(LINKS, VENUES),
    on: fc.boolean(),
  }),
  fc.record({ kind: fc.constant("sweep" as const) }),
  fc.record({
    kind: fc.constant("venue" as const),
    appleId: fc.constantFrom("I1", "I2", "I3"),
  }),
);

it("agrees with the saves after any order of changes, late jobs and lost jobs", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(step, { minLength: 8, maxLength: 20 }),
      async (steps) => {
        const t = newConvexTest();
        vi.stubEnv(LINKS, "true");
        const people = [await signedInUser(t), await signedInUser(t)];
        const saves: { id: Id<"items">; owner: number }[] = [];
        for (const [owner, person] of people.entries()) {
          const first = [cafe("Orchid", "I1"), cafe("Ramiro", "I2")];
          saves.push({
            id: await savePlacesOf(t, person.userId, first, cafesOf(first)),
            owner,
          });
        }
        for (const next of steps) {
          if (next.kind === "save") {
            const owner = next.owner % 2;
            const id = await savePlacesOf(
              t,
              people[owner].userId,
              next.pins,
              cafesOf(next.pins),
            );
            saves.push({ id, owner });
          } else if (next.kind === "venue") {
            await insertPlace(t, "Orchid", { ...SPOT, appleId: next.appleId });
          } else if (next.kind === "switch") {
            vi.stubEnv(next.control, String(next.on));
          } else if (next.kind === "sweep") {
            await sweepVenues(t);
          } else if (next.kind === "lose") {
            await t.run(async (ctx) => {
              for (const job of await ctx.db
                .query("savePlaceLinkJobs")
                .collect())
                await ctx.db.patch(job._id, { nextAttemptAt: undefined });
            });
          } else {
            const save = saves[next.at % saves.length];
            if (next.kind === "job") {
              await reconcile(t, save.id);
              continue;
            }
            const exists = await t.run((ctx) => ctx.db.get(save.id));
            if (exists === null) continue;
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
        controls("true", "", "true");
        await runLinkJobs(t);
        await audit(t);
        const report = await audit(t);
        expect(report.readiness.blocking).toEqual([]);
        expect(report.saves.catalogChangedSaves).toBe(0);
        expect(await linkJobs(t)).toEqual([]);
        await expectOneForEachRef(t);
        const links = await allLinks(t);
        const keys = links.map(({ itemId, key }) => `${itemId} ${key}`);
        expect(new Set(keys).size).toBe(keys.length);
        for (const link of links) {
          const item = await t.run((ctx) => ctx.db.get(link.itemId));
          expect(item).toMatchObject({ status: "ready", userId: link.userId });
          expect(link.placeId !== undefined).toBe(
            link.resolution === "matched",
          );
          const { placeId } = link;
          if (placeId === undefined) continue;
          const venue = await t.run((ctx) => ctx.db.get(placeId));
          expect(venue?.appleId).toBe(link.appleId);
        }
        for (const { id } of saves) {
          const own = links.filter(({ itemId }) => itemId === id);
          if (own.length === 0) continue;
          const item = await t.run((ctx) => ctx.db.get(id));
          const points = own.flatMap(({ point }) => (point ? [point.lat] : []));
          expect(points.sort()).toEqual(
            item!.placePins!.map(({ lat }) => lat).sort(),
          );
          await t.mutation(internal.savePlaceLinks.reconcile, { itemId: id });
        }
        expect(await allLinks(t)).toEqual(links);
      },
    ),
    { numRuns: 60 },
  );
}, 60_000);
