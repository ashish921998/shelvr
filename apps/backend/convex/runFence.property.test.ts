// @vitest-environment edge-runtime
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import { newConvexTest, signedInUser } from "./test.setup";

const RUN = "run-a";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

type Change = "none" | "newRun" | "newCities";

it("a pin lookup stores pins only while the save's run and cities still match what it read (#748)", async () => {
  const changes: Change[] = ["none", "newRun", "newCities"];
  for (const change of changes) {
    const { t, userId } = await signedInUser(newConvexTest(), {
      pro: true,
    });
    const itemId = await t.run((ctx) =>
      ctx.db.insert("items", {
        userId,
        type: "link",
        url: "https://example.com/cafe",
        status: "ready",
        tags: [],
        cities: ["Paris"],
        places: ["Cafe Joe"],
        searchText: "",
        processingRunId: RUN,
      }),
    );
    const lookup = await t.query(internal.placePins.toLocate, { itemId });
    if (change === "newRun") {
      await t.run((ctx) => ctx.db.patch(itemId, { processingRunId: "run-b" }));
    } else if (change === "newCities") {
      await t.run((ctx) => ctx.db.patch(itemId, { cities: ["Lyon"] }));
    }
    await t.mutation(internal.placePins.storePins, {
      itemId,
      version: lookup!.version,
      found: [{ name: "Cafe Joe", city: "Paris", lat: 48.86, lng: 2.36 }],
    });
    const pins = (await t.run((ctx) => ctx.db.get(itemId)))?.placePins ?? [];
    expect(pins.length).toBe(change === "none" ? 1 : 0);
  }
});
