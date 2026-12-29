// @vitest-environment edge-runtime
import { afterEach, assert, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import { newConvexTest, signedInUser } from "./test.setup";

afterEach(() => {
  vi.useRealTimers();
});

async function backfill(saves: number, perSave: number) {
  vi.useFakeTimers();
  const backend = newConvexTest({ transactionLimits: true });
  const { userId } = await signedInUser(backend);
  const cities = Array.from({ length: saves * perSave }, (_, i) => `Town ${i}`);
  const items = await backend.run(async (ctx) => {
    const ids = [];
    for (let i = 0; i < cities.length; i += perSave) {
      ids.push(
        await ctx.db.insert("items", {
          userId,
          type: "link",
          status: "ready",
          cities: cities.slice(i, i + perSave),
          tags: [],
          searchText: "",
        }),
      );
    }
    return ids;
  });
  const jobs = () =>
    backend.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  await backend.mutation(internal.cityPhotos.backfillPage, { cursor: null });
  return { backend, cities, items, jobs };
}

it("keeps cities that move before a saved offset when the list is edited", async () => {
  const { backend, cities, items, jobs } = await backfill(1, 501);
  const next = (await jobs()).find((job) => job.name.includes("backfillPage"));
  assert(next, "Expected a continuation for the oversized save");
  await backend.run((ctx) =>
    ctx.db.patch(items[0], { cities: cities.slice(11) }),
  );
  await backend.mutation(internal.cityPhotos.backfillPage, next.args[0]);
  const photos = await backend.run((ctx) =>
    ctx.db.query("cityPhotos").collect(),
  );
  expect(photos).toHaveLength(501);
});

it.each([
  [101, 11],
  [1, 1001],
])(
  "queues every city once for %i saves of %i cities within transaction limits",
  async (saves, perSave) => {
    const { backend, cities, jobs } = await backfill(saves, perSave);
    let scheduled = await jobs();
    for (let i = 0; ; i++) {
      const next = scheduled.filter((job) => job.name.includes("backfillPage"))[
        i
      ];
      if (!next) break;
      assert(i < 20, "City photo backfill did not finish");
      await backend.mutation(internal.cityPhotos.backfillPage, next.args[0]);
      scheduled = await jobs();
    }
    const queued = scheduled.filter((job) =>
      job.name.startsWith("cityPhotoLookup"),
    );
    expect(queued.map((job) => job.args[0].key).sort()).toEqual(
      cities.map((city) => city.toLowerCase()).sort(),
    );
  },
);
