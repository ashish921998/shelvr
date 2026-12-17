// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { newConvexTest, signedInUser } from "./test.setup";
import { saveErrorCode } from "./model/saveErrors";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const place = {
  operationId: "place:3f2b1c9e-1d2a-4f7e-9b8a-0c1d2e3f4a5b",
  name: "Tartine Bakery",
  lat: 37.7614,
  lng: -122.4241,
  city: "San Francisco",
  address: "600 Guerrero St, San Francisco, CA",
  category: "Bakery",
};

describe("items.savePickedPlace", () => {
  it("saves a ready place with its pin and no server lookup", async () => {
    vi.useFakeTimers();
    const { t, userId } = await signedInUser(newConvexTest(), { pro: true });
    const itemId = await t.mutation(api.items.savePickedPlace, place);
    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({
      userId,
      type: "note",
      status: "ready",
      title: "Tartine Bakery",
      note: place.address,
      places: ["Tartine Bakery"],
      cities: ["San Francisco"],
      placePins: [
        {
          name: "Tartine Bakery",
          lat: place.lat,
          lng: place.lng,
          city: "San Francisco",
          category: "Bakery",
        },
      ],
    });
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs.map((job) => job.name)).not.toContain("placePins:locateItem");
  });

  it("returns the same save when the operation repeats", async () => {
    const { t } = await signedInUser(newConvexTest(), { pro: true });
    const first = await t.mutation(api.items.savePickedPlace, place);
    expect(await t.mutation(api.items.savePickedPlace, place)).toBe(first);
    const saves = await t.run((ctx) => ctx.db.query("items").collect());
    expect(saves).toHaveLength(1);
  });

  it("refuses a place without a name, a city or a real point", async () => {
    const { t } = await signedInUser(newConvexTest(), { pro: true });
    for (const bad of [
      { name: "  " },
      { city: "" },
      { lat: 91 },
      { lng: Number.NaN },
    ]) {
      await expect(
        t.mutation(api.items.savePickedPlace, { ...place, ...bad }),
      ).rejects.toThrow();
    }
    expect(await t.run((ctx) => ctx.db.query("items").collect())).toEqual([]);
  });

  it("asks for Pro like other saves when free saves are off", async () => {
    vi.stubEnv("FREE_SAVES_ENABLED", "false");
    const { t } = await signedInUser(newConvexTest());
    let code: string | null = null;
    try {
      await t.mutation(api.items.savePickedPlace, place);
    } catch (error) {
      code = saveErrorCode(error);
    }
    expect(code).toBe("pro_required");
  });
});
