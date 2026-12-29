// @vitest-environment edge-runtime
import { afterEach, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import { newConvexTest, signedInUser } from "./test.setup";

afterEach(() => {
  vi.useRealTimers();
});

it("keeps cities that move before a saved offset when the list is edited", async () => {
  vi.useFakeTimers();
  const backend = newConvexTest({ transactionLimits: true });
  const { userId } = await signedInUser(backend);
  const cities = Array.from({ length: 501 }, (_, i) => `Town ${i}`);
  const itemId = await backend.run((ctx) =>
    ctx.db.insert("items", {
      userId,
      type: "link",
      status: "ready",
      cities,
      tags: [],
      searchText: "",
    }),
  );
  await backend.mutation(internal.cityPhotos.backfillPage, { cursor: null });
  const jobs = await backend.run((ctx) =>
    ctx.db.system.query("_scheduled_functions").collect(),
  );
  const next = jobs.find((job) => job.name.includes("backfillPage"));
  await backend.run((ctx) =>
    ctx.db.patch(itemId, { cities: cities.slice(11) }),
  );
  await backend.mutation(internal.cityPhotos.backfillPage, next!.args[0]);
  const photos = await backend.run((ctx) =>
    ctx.db.query("cityPhotos").collect(),
  );
  expect(photos).toHaveLength(501);
});

it("queues every city across dense pages and oversized saves within the transaction limit", async () => {
  vi.useFakeTimers();
  const backend = newConvexTest({ transactionLimits: true });
  const { userId } = await signedInUser(backend);
  const cities = Array.from({ length: 2101 }, (_, i) => `Town ${i}`);
  await backend.run(async (ctx) => {
    for (let i = 0; i <= 100; i++) {
      await ctx.db.insert("items", {
        userId,
        type: "link",
        status: "ready",
        cities: cities.slice(i * 11, i === 100 ? undefined : (i + 1) * 11),
        tags: [],
        searchText: "",
      });
    }
  });

  await backend.mutation(internal.cityPhotos.backfillPage, { cursor: null });
  for (let i = 0; i < 20; i++) {
    const jobs = await backend.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    const next = jobs.filter((job) => job.name.includes("backfillPage"))[i];
    if (next === undefined) {
      const queued = jobs.filter((job) =>
        job.name.startsWith("cityPhotoLookup"),
      );
      expect(queued.map((job) => job.args[0].key).sort()).toEqual(
        cities.map((city) => city.toLowerCase()).sort(),
      );
      return;
    }
    await backend.mutation(internal.cityPhotos.backfillPage, next.args[0]);
  }
  throw new Error("City photo backfill did not finish");
});
