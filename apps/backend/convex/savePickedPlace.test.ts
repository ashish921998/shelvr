// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { newConvexTest, setTestConsent, signedInUser } from "./test.setup";
import { saveErrorCode } from "./model/saveErrors";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function testKey(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", pair.privateKey),
  );
  return btoa(String.fromCharCode(...der));
}

async function appleFinds(category: string | undefined, at = uba) {
  vi.stubEnv("APPLE_MAPS_PRIVATE_KEY", await testKey());
  vi.stubEnv("APPLE_MAPS_KEY_ID", "KEY1");
  vi.stubEnv("APPLE_MAPS_TEAM_ID", "TEAM1");
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname === "/v1/token") {
      return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
    }
    return Response.json({
      results: [
        {
          id: "I-UBA",
          name: at.name,
          ...(category ? { poiCategory: category } : {}),
          coordinate: { latitude: at.lat, longitude: at.lng },
        },
      ],
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const uba = {
  operationId: "place:6c1d7a52-1f0e-4e7c-9a55-7d8f6f0e2b11",
  name: "Uba - Heritage and Wine",
  lat: 41.1557286,
  lng: -8.61974,
  city: "Porto",
  address: "Rua da Igreja de Cedofeita 67, 4050-306 Porto, Portugal",
};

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

  it("asks Apple what a place MapKit left uncategorised is, so a date can be planned around it", async () => {
    vi.useFakeTimers();
    const fetchMock = await appleFinds("Winery");
    const { t } = await signedInUser(newConvexTest(), { pro: true });
    const itemId = await t.mutation(api.items.savePickedPlace, uba);
    expect(
      await t.query(api.datePlanData.listDateKinds, { city: "Porto" }),
    ).toEqual([]);
    await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item?.placePins).toEqual([
      {
        name: uba.name,
        lat: uba.lat,
        lng: uba.lng,
        city: "Porto",
        appleId: "I-UBA",
        category: "Winery",
      },
    ]);
    expect(
      await t.query(api.datePlanData.listDateKinds, { city: "Porto" }),
    ).toEqual(["classic"]);
    expect(fetchMock).toHaveBeenCalled();
  });

  it("keeps the person's point when Apple's match is elsewhere or has no category", async () => {
    vi.useFakeTimers();
    const elsewhere = await appleFinds("Winery", {
      ...uba,
      lat: 41.3,
      lng: -8.4,
    });
    const { t } = await signedInUser(newConvexTest(), { pro: true });
    const far = await t.mutation(api.items.savePickedPlace, uba);
    await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect(elsewhere).toHaveBeenCalled();
    expect((await t.run((ctx) => ctx.db.get(far)))?.placePins).toEqual([
      { name: uba.name, lat: uba.lat, lng: uba.lng, city: "Porto" },
    ]);

    const unnamed = await appleFinds(undefined);
    const { t: other } = await signedInUser(newConvexTest(), { pro: true });
    const here = await other.mutation(api.items.savePickedPlace, uba);
    await other.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect(unnamed).toHaveBeenCalled();
    expect((await other.run((ctx) => ctx.db.get(here)))?.placePins).toEqual([
      {
        name: uba.name,
        lat: uba.lat,
        lng: uba.lng,
        city: "Porto",
        appleId: "I-UBA",
      },
    ]);
  });

  it("sends nothing to Apple for an account that declined AI, or a place MapKit already named", async () => {
    vi.useFakeTimers();
    const fetchMock = await appleFinds("Winery");
    const { t, userId } = await signedInUser(newConvexTest(), { pro: true });
    await t.mutation(api.items.savePickedPlace, place);
    await t.run((ctx) => setTestConsent(ctx, userId, "declined"));
    await t.mutation(api.items.savePickedPlace, uba);
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs.map((job) => job.name)).not.toContain("placePins:identifyPins");
    await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
