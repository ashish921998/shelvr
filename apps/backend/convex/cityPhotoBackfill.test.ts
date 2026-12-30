// @vitest-environment edge-runtime
import { afterEach, assert, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import { newConvexTest, signedInUser } from "./test.setup";

afterEach(() => {
  vi.useRealTimers();
});

async function backfill(sizes: number[]) {
  vi.useFakeTimers();
  const backend = newConvexTest({ transactionLimits: true });
  const { userId } = await signedInUser(backend);
  const cities: string[] = [];
  const items = await backend.run(async (ctx) => {
    const ids = [];
    for (const length of sizes) {
      const names = Array.from(
        { length },
        (_, i) => `Town ${cities.length + i}`,
      );
      cities.push(...names);
      ids.push(
        await ctx.db.insert("items", {
          userId,
          type: "link",
          status: "ready",
          cities: names,
          tags: [],
          searchText: "",
        }),
      );
    }
    return ids;
  });
  const jobs = () =>
    backend.run(async (ctx) => {
      const rows = await ctx.db.system.query("_scheduled_functions").collect();
      return {
        pages: rows.filter((job) => job.name === "cityPhotos:backfillPage"),
        lookups: rows.filter((job) => job.name === "cityPhotoLookup:lookUp"),
      };
    });
  await backend.mutation(internal.cityPhotos.backfillPage, { cursor: null });
  return { backend, cities, items, jobs };
}

it("keeps cities that move before a saved offset when the list is edited", async () => {
  const { backend, cities, items, jobs } = await backfill([501]);
  const [next] = (await jobs()).pages;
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
  { scenario: "dense pages", sizes: Array<number>(101).fill(11) },
  {
    scenario: "an oversized save on page two",
    sizes: [...Array<number>(100).fill(1), 1001],
  },
])(
  "queues every city once for $scenario within transaction limits",
  async ({ sizes }) => {
    const { backend, cities, jobs } = await backfill(sizes);
    let scheduled = await jobs();
    for (let i = 0; i < scheduled.pages.length; i++) {
      assert(i < 20, "City photo backfill did not finish");
      await backend.mutation(
        internal.cityPhotos.backfillPage,
        scheduled.pages[i].args[0],
      );
      scheduled = await jobs();
    }
    expect(scheduled.lookups.map((job) => job.args[0].key).sort()).toEqual(
      cities.map((city) => city.toLowerCase()).sort(),
    );
  },
);
