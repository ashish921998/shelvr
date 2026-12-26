// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { DatePlanResult } from "./model/datePlan";
import type { EditorialCandidate } from "./model/editorialCandidates";
import type { PlannerCatalogSource } from "./model/plannerCatalog";
import { distanceKm } from "./model/trip";
import {
  insertSave,
  newConvexTest,
  setTestConsent,
  signedInUser,
  type TestBackend,
} from "./test.setup";

const seam = vi.hoisted(() => ({
  source: null as PlannerCatalogSource | null,
}));
vi.mock("./model/plannerCatalogSource", () => ({
  get plannerCatalogSource() {
    return seam.source;
  },
}));

type Hours = NonNullable<Doc<"placeDetails">["hours"]>;
type Venue = Partial<Omit<Doc<"places">, "_id" | "_creationTime">> & {
  name: string;
  hours?: Hours;
};

const LISBON = { lat: 38.711, lng: -9.142 };
const near = (steps: number) => ({
  lat: LISBON.lat + steps * 0.001,
  lng: LISBON.lng,
});
const everyDay = (opens: number, closes: number): Hours => ({
  weekly: [1, 2, 3, 4, 5, 6, 7].map((day) => ({
    day,
    ranges: [{ opens: opens * 60, closes: closes * 60 }],
  })),
});
const TASCA: Venue = { name: "Tasca Teste", ...near(0), kind: "food" };
const COPO: Venue = { name: "Copo Teste", ...near(3), kind: "drinks" };
const GRELHA: Venue = { name: "Grelha Teste", ...near(2), kind: "food" };
const ADEGA: Venue = { name: "Adega Teste", ...near(5), kind: "drinks" };
const RAMEN = { name: "Ramen Shop", ...near(1), category: "Restaurant" };
const FROG = { name: "Red Frog", ...near(4), category: "Nightlife" };

function testSource(): PlannerCatalogSource {
  return {
    resolvePlannerCity: vi.fn<PlannerCatalogSource["resolvePlannerCity"]>(
      async (ctx, name) => {
        const rows = await ctx.db.query("cities").take(10);
        const city = rows.find(
          (row) => row.name.toLowerCase() === name.trim().toLowerCase(),
        );
        return city?._id ?? null;
      },
    ),
    readEditorialCandidates: vi.fn<
      PlannerCatalogSource["readEditorialCandidates"]
    >(async (ctx, cityId, limit) => {
      const places = await ctx.db
        .query("places")
        .withIndex("by_city_id_and_type", (q) => q.eq("cityId", cityId))
        .take(limit);
      return Promise.all(
        places.map(
          async (place): Promise<EditorialCandidate> => ({
            place,
            details: await ctx.db
              .query("placeDetails")
              .withIndex("by_place", (q) => q.eq("placeId", place._id))
              .unique(),
            vibes: [],
            occasions: [],
            groups: [],
            dayparts: [],
            isPick: true,
          }),
        ),
      );
    }),
    rankCatalogCandidates: vi.fn<PlannerCatalogSource["rankCatalogCandidates"]>(
      (candidates, { limit }) =>
        candidates
          .slice(0, limit)
          .map((candidate, i) => ({ ...candidate, score: 100 - i })),
    ),
  };
}

async function setup(
  options: {
    venues?: Venue[];
    saves?: { name: string; lat: number; lng: number; category?: string }[];
    declined?: boolean;
  } = {},
) {
  const base = newConvexTest();
  const { t, userId } = await signedInUser(base, {
    email: "person@example.com",
    pro: true,
  });
  await setConsent(base, userId, options.declined ? "declined" : "granted");
  await base.run(async (ctx) => {
    const cityId = await ctx.db.insert("cities", {
      name: "Lisbon",
      countryCode: "PT",
      ...LISBON,
      timezone: "Europe/Lisbon",
      addedAt: 1,
    });
    for (const { hours, ...venue } of options.venues ?? [TASCA, COPO]) {
      const placeId = await ctx.db.insert("places", {
        city: "Lisbon",
        ...LISBON,
        status: "live",
        addedAt: 1,
        cityId,
        ...venue,
      });
      if (hours)
        await ctx.db.insert("placeDetails", {
          placeId,
          hours,
          updatedAt: Date.UTC(2026, 11, 1),
        });
    }
    for (const pin of options.saves ?? [])
      await insertSave(ctx, {
        userId,
        type: "link",
        status: "ready",
        title: pin.name,
        cities: ["Lisbon"],
        places: [pin.name],
        placePins: [{ ...pin, city: "Lisbon" }],
        url: "https://example.com/save",
        tags: [],
        searchText: pin.name,
      });
  });
  return { base, t, userId };
}

const setConsent = (
  base: TestBackend,
  userId: Id<"users">,
  status: "granted" | "declined",
) => base.run((ctx) => setTestConsent(ctx, userId, status));

async function stubMaps(found: { name: string; category: string }[] = []) {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", pair.privateKey),
  );
  vi.stubEnv("APPLE_MAPS_PRIVATE_KEY", btoa(String.fromCharCode(...der)));
  vi.stubEnv("APPLE_MAPS_KEY_ID", "KEY1");
  vi.stubEnv("APPLE_MAPS_TEAM_ID", "TEAM1");
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname === "/v1/token")
      return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
    if (url.pathname === "/v1/geocode")
      return Response.json({
        results: [
          { coordinate: { latitude: LISBON.lat, longitude: LISBON.lng } },
        ],
      });
    const wanted = url.searchParams.get("includePoiCategories")?.split(",");
    return Response.json({
      results: found
        .filter(({ category }) => wanted?.includes(category))
        .map(({ name, category }) => ({
          name,
          id: `apple-${name}`,
          poiCategory: category,
          structuredAddress: { locality: "Lisbon" },
          coordinate: { latitude: LISBON.lat + 0.006, longitude: LISBON.lng },
        })),
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const names = (result: DatePlanResult) =>
  result.evenings.map((evening) => [
    result.stops[evening.first].name,
    result.stops[evening.second].name,
  ]);
const sources = (result: DatePlanResult) => [
  ...new Set(result.stops.map((stop) => stop.source)),
];
const CLASSIC = { city: "Lisbon", kind: "classic" as const };
const CURATED = { ...CLASSIC, curated: true };
const monday = (classic: number, lowkey = 15 * 60) => ({
  date: "2027-01-11",
  classic,
  lowkey,
});

beforeEach(() => {
  seam.source = testSource();
  vi.stubEnv("DATE_CATALOG_ENABLED", "true");
  vi.stubEnv("TRIP_CATALOG_ENABLED", "true");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("no network in this test");
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a date from the catalog", () => {
  it("plans two reviewed places a walk apart for someone with no saves", async () => {
    const { t } = await setup();
    expect(
      await t.query(api.datePlanData.listDateKinds, {
        city: "Lisbon",
        curated: true,
      }),
    ).toEqual(["classic"]);
    const result = await t.action(api.datePlans.makeDatePlan, CURATED);
    expect(result.status).toBe("ready");
    expect(names(result)).toEqual([["Tasca Teste", "Copo Teste"]]);
    expect(sources(result)).toEqual(["catalog"]);
    expect(result.stops.every((stop) => stop.itemId === undefined)).toBe(true);
    expect(distanceKm(result.stops[0], result.stops[1])).toBeLessThan(1.5);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("offers other reviewed places to swap in", async () => {
    const { t } = await setup({ venues: [TASCA, COPO, GRELHA, ADEGA] });
    const result = await t.action(api.datePlans.makeDatePlan, CURATED);
    for (const slot of ["first", "second"])
      expect(
        result.stops.filter((stop) => stop.slot === slot).length,
      ).toBeGreaterThan(1);
  });

  it("never pairs reviewed places too far apart to walk", async () => {
    const { t } = await setup({ venues: [TASCA, { ...COPO, ...near(20) }] });
    expect(
      await t.query(api.datePlanData.listDateKinds, {
        city: "Lisbon",
        curated: true,
      }),
    ).toEqual([]);
    expect(await t.action(api.datePlans.makeDatePlan, CURATED)).toMatchObject({
      status: "no_anchor",
      evenings: [],
    });
  });

  it.each(["client", "control", "provider", "city"])(
    "answers as before when the %s is not ready for it",
    async (missing) => {
      const { t } = await setup({
        venues: missing === "city" ? [] : undefined,
      });
      if (missing === "control") vi.stubEnv("DATE_CATALOG_ENABLED", "");
      if (missing === "provider") seam.source = null;
      const curated = missing === "client" ? {} : { curated: true };
      const city = missing === "city" ? "Porto" : "Lisbon";
      expect(
        await t.query(api.datePlanData.listDateKinds, { city, ...curated }),
      ).toEqual([]);
      expect(
        await t.action(api.datePlans.makeDatePlan, {
          ...CLASSIC,
          city,
          ...curated,
        }),
      ).toEqual({
        status: "no_anchor",
        city,
        kind: "classic",
        stops: [],
        evenings: [],
      });
      if (missing === "client" || missing === "control")
        expect(seam.source?.readEditorialCandidates).not.toHaveBeenCalled();
    },
  );

  it("never sends an installed app a source it cannot read", async () => {
    const { t } = await setup({ saves: [RAMEN] });
    const result = await t.action(api.datePlans.makeDatePlan, CLASSIC);
    expect(sources(result)).toEqual(["save"]);
    expect(result.status).toBe("no_pair");
  });

  it("completes one save with a reviewed place and keeps the save", async () => {
    const { t } = await setup({
      saves: [RAMEN],
      venues: [TASCA, COPO, ADEGA],
    });
    const result = await t.action(api.datePlans.makeDatePlan, CURATED);
    expect(names(result).map(([first]) => first)).toEqual(
      names(result).map(() => "Ramen Shop"),
    );
    expect(names(result).map(([, second]) => second)).toEqual(
      expect.arrayContaining(["Copo Teste", "Adega Teste"]),
    );
  });

  it("leaves enough saves alone and does not read the catalog", async () => {
    const { t } = await setup({
      saves: [
        RAMEN,
        FROG,
        { name: "Pasta Fina", ...near(2), category: "Restaurant" },
        { name: "Oak Lounge", ...near(3), category: "Nightlife" },
      ],
    });
    const result = await t.action(api.datePlans.makeDatePlan, CURATED);
    expect(result.evenings.length).toBeGreaterThanOrEqual(3);
    expect(sources(result)).toEqual(["save"]);
    expect(seam.source?.readEditorialCandidates).not.toHaveBeenCalled();
  });

  it.each([0, 0.999])(
    "ranks own pairs, then reviewed places, then Apple's, whatever the shuffle (%s)",
    async (roll) => {
      vi.spyOn(Math, "random").mockReturnValue(roll);
      const when = monday(19 * 60);
      const own = await setup({
        saves: [{ ...RAMEN, ...near(-9) }, FROG],
        venues: [
          { ...TASCA, ...near(4), hours: everyDay(12, 26) },
          { ...COPO, ...near(-9), hours: everyDay(12, 26) },
        ],
      });
      expect(
        names(
          await own.t.action(api.datePlans.makeDatePlan, { ...CURATED, when }),
        )[0],
      ).toEqual(["Ramen Shop", "Red Frog"]);

      await stubMaps([{ name: "Apple Bar", category: "Nightlife" }]);
      const one = await setup({ saves: [RAMEN], venues: [COPO] });
      expect(
        names(
          await one.t.action(api.datePlans.makeDatePlan, { ...CURATED, when }),
        ),
      ).toEqual([
        ["Ramen Shop", "Copo Teste"],
        ["Ramen Shop", "Apple Bar"],
      ]);
    },
  );

  it("does not suggest a place the person already saved", async () => {
    const { t } = await setup({
      saves: [{ ...RAMEN, ...near(0), name: "Tasca Teste" }],
    });
    const result = await t.action(api.datePlans.makeDatePlan, CURATED);
    expect(
      result.stops
        .filter((stop) => stop.name === "Tasca Teste")
        .map((stop) => stop.source),
    ).toEqual(["save"]);
  });

  it("leaves out places the person removed or visited", async () => {
    const { base, t, userId } = await setup({
      venues: [TASCA, COPO, GRELHA, ADEGA],
    });
    await base.run(async (ctx) => {
      await ctx.db.insert("placeRemovals", {
        userId,
        name: "Tasca Teste",
        city: "Lisbon",
        ...near(0),
      });
      const itemId = await insertSave(ctx, {
        userId,
        type: "note",
        status: "ready",
        tags: [],
        searchText: "",
      });
      await ctx.db.insert("placeVisits", {
        userId,
        key: "copoteste",
        name: "Copo Teste",
        itemId,
        visitedAt: 1,
        spots: [near(3)],
      });
    });
    const result = await t.action(api.datePlans.makeDatePlan, CURATED);
    expect(names(result)).toEqual([["Grelha Teste", "Adega Teste"]]);
  });

  it("keeps an explicit first stop and never swaps in a reviewed one", async () => {
    const { t } = await setup({ saves: [RAMEN], venues: [TASCA, COPO] });
    const result = await t.action(api.datePlans.makeDatePlan, {
      ...CURATED,
      kind: "surprise",
      firstSpot: { name: "Ramen Shop", ...near(1) },
    });
    expect(result.stops.filter((stop) => stop.slot === "first")).toMatchObject([
      { name: "Ramen Shop", source: "save" },
    ]);
    const lost = await t.action(api.datePlans.makeDatePlan, {
      ...CURATED,
      firstSpot: { name: "Gone", ...near(1) },
    });
    expect(lost).toMatchObject({ status: "no_anchor", stops: [] });
  });

  it("asks Apple only around saves, and never after a declined permission", async () => {
    const found = [{ name: "Apple Bar", category: "Nightlife" }];
    const allowed = await setup({ saves: [RAMEN], venues: [COPO] });
    const fetchMock = await stubMaps(found);
    const filled = await allowed.t.action(api.datePlans.makeDatePlan, CURATED);
    expect(names(filled).map(([, second]) => second)).toEqual([
      "Copo Teste",
      "Apple Bar",
    ]);
    expect(fetchMock).toHaveBeenCalled();
    for (const [url] of fetchMock.mock.calls)
      expect(decodeURIComponent(url)).not.toContain("Teste");

    fetchMock.mockClear();
    const declined = await setup({
      saves: [RAMEN],
      venues: [COPO],
      declined: true,
    });
    const own = await declined.t.action(api.datePlans.makeDatePlan, CURATED);
    expect(names(own)).toEqual([["Ramen Shop", "Copo Teste"]]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not use a same-named city far from the person's saves", async () => {
    const { t } = await setup({
      saves: [{ ...RAMEN, lat: 43.4, lng: -88.8 }],
    });
    const result = await t.action(api.datePlans.makeDatePlan, CURATED);
    expect(sources(result)).toEqual(["save"]);
  });

  it("plans only for hours both places keep at the planned time", async () => {
    const { t } = await setup({
      venues: [
        { ...TASCA, hours: everyDay(12, 15) },
        { ...GRELHA, hours: everyDay(18, 23) },
        { ...COPO, hours: everyDay(17, 26) },
      ],
    });
    const evening = await t.action(api.datePlans.makeDatePlan, {
      ...CURATED,
      when: monday(19 * 60 + 30),
    });
    expect(names(evening)).toEqual([["Grelha Teste", "Copo Teste"]]);
    expect(
      await t.action(api.datePlans.makeDatePlan, {
        ...CURATED,
        when: monday(9 * 60),
      }),
    ).toMatchObject({ status: "no_anchor" });
  });

  it("says a plan depends on the time even when every reviewed place was closed", async () => {
    const { t } = await setup({
      saves: [RAMEN],
      venues: [{ ...COPO, hours: everyDay(18, 26) }],
      declined: true,
    });
    const at = (hour: number) =>
      t.action(api.datePlans.makeDatePlan, {
        ...CURATED,
        firstSpot: { name: "Ramen Shop", ...near(1) },
        when: monday(hour * 60),
      });
    expect(await at(12)).toMatchObject({
      status: "no_pair",
      dependsOnTime: true,
    });
    expect(await at(19)).toMatchObject({
      status: "ready",
      dependsOnTime: true,
    });
    vi.stubEnv("DATE_CATALOG_ENABLED", "");
    expect(await at(12)).not.toHaveProperty("dependsOnTime");
  });

  it("marks a place that would be closed if the order were reversed", async () => {
    const { t } = await setup({
      venues: [
        { ...TASCA, hours: everyDay(19, 21) },
        { ...COPO, hours: everyDay(17, 26) },
      ],
    });
    const result = await t.action(api.datePlans.makeDatePlan, {
      ...CURATED,
      when: monday(19 * 60),
    });
    const byName = new Map(result.stops.map((stop) => [stop.name, stop]));
    expect(byName.get("Tasca Teste")?.keepsOrder).toBe(true);
    expect(byName.get("Copo Teste")?.keepsOrder).toBeUndefined();
  });

  it("leaves out hidden, merged and closed places even if the reader returns them", async () => {
    const { t } = await setup({
      venues: [
        { ...TASCA, status: "hidden" },
        { ...COPO, operatingStatus: "temporarily_closed" },
      ],
    });
    expect(await t.action(api.datePlans.makeDatePlan, CURATED)).toMatchObject({
      status: "no_anchor",
      stops: [],
    });
  });

  it("falls back to the saves when the catalog fails", async () => {
    const { t } = await setup({ saves: [RAMEN, FROG] });
    vi.mocked(seam.source!.readEditorialCandidates).mockRejectedValue(
      new Error("down"),
    );
    const result = await t.action(api.datePlans.makeDatePlan, CURATED);
    expect(names(result)).toEqual([["Ramen Shop", "Red Frog"]]);
    expect(sources(result)).toEqual(["save"]);
  });

  it("surprises with whichever kind the catalog can make", async () => {
    const { t } = await setup({
      venues: [
        { name: "Café Teste", ...near(0), kind: "coffee" },
        { name: "Jardim Teste", ...near(2), type: "park" },
      ],
    });
    const result = await t.action(api.datePlans.makeDatePlan, {
      ...CURATED,
      kind: "surprise",
    });
    expect(result).toMatchObject({ status: "ready", kind: "lowkey" });
  });

  it("keeps a shared list's date to the list", async () => {
    const { t } = await setup();
    const { listId } = await t.mutation(api.sharedLists.createSharedList, {
      name: "Lisbon plans",
      cities: ["Lisbon"],
    });
    await t.mutation(api.sharedLists.addSharedListPlace, {
      listId,
      place: { ...RAMEN, city: "Lisbon" },
    });
    const result = await t.action(api.datePlans.makeDatePlan, {
      ...CURATED,
      listId,
    });
    expect(sources(result)).toEqual(["list"]);
    expect(seam.source?.readEditorialCandidates).not.toHaveBeenCalled();
  });

  it("saves the pair and reads it back", async () => {
    const { t } = await setup();
    const { stops, city, kind } = await t.action(
      api.datePlans.makeDatePlan,
      CURATED,
    );
    const saved = stops.map(({ name, lat, lng, category, slot }) => ({
      name,
      lat,
      lng,
      category,
      slot,
    }));
    await t.mutation(api.savedDatePlans.saveDatePlan, {
      city,
      kind,
      date: "2027-01-11",
      stops: saved,
    });
    expect(
      await t.query(api.savedDatePlans.listDatePlansBetween, {
        from: "2027-01-11",
        to: "2027-01-11",
      }),
    ).toMatchObject([{ city: "Lisbon", kind, stops: saved }]);
  });

  it("names a covered city only while dates from the catalog are on", async () => {
    const { t } = await setup();
    const ask = (name: string) =>
      t.query(api.datePlanData.curatedCity, { name });
    expect(await ask(" lisbon ")).toEqual({ open: true, city: "Lisbon" });
    expect(await ask("Porto")).toEqual({ open: true, city: null });
    vi.stubEnv("DATE_CATALOG_ENABLED", "false");
    expect(await ask("Lisbon")).toEqual({ open: false, city: null });
  });
});

describe("a trip from the catalog", () => {
  const TRIP = {
    city: "Lisbon",
    days: 1,
    pace: "easy" as const,
    interests: ["food" as const],
  };
  type Person = Awaited<ReturnType<typeof setup>>["t"];
  async function tripOf(
    t: Person,
    args: Partial<Omit<typeof TRIP, "interests">> & {
      interests?: ("food" | "culture")[];
      startDate?: string;
      listId?: Id<"sharedLists">;
    } = {},
  ) {
    const made = await t.action(api.tripPlanner.createTripPlan, {
      ...TRIP,
      ...args,
    });
    const trip =
      made.tripId === null
        ? null
        : await t.query(api.tripPlannerData.getTripPlan, {
            tripId: made.tripId,
          });
    return { made, trip };
  }
  const planned = (trip: Awaited<ReturnType<typeof tripOf>>["trip"]) =>
    trip?.days.map((day) => day.map((stop) => stop.name)) ?? [];

  it("plans from reviewed places with no saves and no Apple, as suggestions", async () => {
    const { t } = await setup({ venues: [TASCA, GRELHA], declined: true });
    const { made, trip } = await tripOf(t);
    expect(made).toMatchObject({ saves: 0, suggested: 2 });
    expect(planned(trip).flat().sort()).toEqual([
      "Grelha Teste",
      "Tasca Teste",
    ]);
    expect(trip?.days.flat().map((stop) => stop.source)).toEqual([
      "suggested",
      "suggested",
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("takes reviewed places after saves and before Apple's", async () => {
    await stubMaps([{ name: "Apple Diner", category: "Restaurant" }]);
    const { t } = await setup({ saves: [RAMEN], venues: [TASCA] });
    const { trip } = await tripOf(t);
    const all = [...(trip?.days.flat() ?? []), ...(trip?.unplanned ?? [])];
    expect(all.map((stop) => stop.name)).toEqual(
      expect.arrayContaining(["Ramen Shop", "Tasca Teste"]),
    );
    expect(planned(trip).flat()).toContain("Tasca Teste");
    expect(all.find((stop) => stop.name === "Ramen Shop")?.source).toBe("save");
  });

  it.each(["control", "provider", "interests"])(
    "suggests nothing from the catalog without its %s",
    async (missing) => {
      if (missing === "control") vi.stubEnv("TRIP_CATALOG_ENABLED", "");
      if (missing === "provider") seam.source = null;
      const { t } = await setup({ saves: [RAMEN], declined: true });
      const { made } = await tripOf(
        t,
        missing === "interests" ? { interests: [] } : {},
      );
      expect(made).toMatchObject({ saves: 1, suggested: 0 });
      if (seam.source)
        expect(seam.source.readEditorialCandidates).not.toHaveBeenCalled();
    },
  );

  it("is controlled apart from dates", async () => {
    vi.stubEnv("DATE_CATALOG_ENABLED", "");
    const { t } = await setup({ declined: true });
    expect((await tripOf(t)).made.suggested).toBeGreaterThan(0);
    expect(await t.action(api.datePlans.makeDatePlan, CURATED)).toMatchObject({
      status: "no_anchor",
    });
  });

  it("never brings back a removed place", async () => {
    const { base, t, userId } = await setup({
      venues: [TASCA, GRELHA],
      declined: true,
    });
    await base.run((ctx) =>
      ctx.db.insert("placeRemovals", {
        userId,
        name: "Tasca Teste",
        city: "Lisbon",
        ...near(0),
      }),
    );
    const { trip } = await tripOf(t);
    expect(planned(trip)).toEqual([["Grelha Teste"]]);
  });

  it("moves a museum off the day it is closed", async () => {
    const closedMonday: Hours = {
      weekly: everyDay(9, 19).weekly.filter(({ day }) => day !== 1),
    };
    const { t } = await setup({
      declined: true,
      venues: [
        { name: "Museu A", ...near(0), type: "museum", hours: closedMonday },
        { name: "Museu B", ...near(1), type: "museum", hours: closedMonday },
        {
          name: "Museu C",
          ...near(2),
          type: "museum",
          hours: everyDay(9, 19),
        },
      ],
    });
    const { trip } = await tripOf(t, {
      days: 2,
      interests: ["culture"],
      startDate: "2027-01-11",
    });
    const [first, second] = planned(trip);
    for (const name of first) expect(name).toBe("Museu C");
    expect(first.concat(second)).toContain("Museu C");
    expect(second.length).toBeGreaterThan(0);
  });

  it("promises no hours when the trip has no start date", async () => {
    const { t } = await setup({
      declined: true,
      venues: [
        {
          name: "Museu A",
          ...near(0),
          type: "museum",
          hours: {
            weekly: everyDay(9, 19).weekly.filter(({ day }) => day !== 1),
          },
        },
      ],
    });
    const { trip } = await tripOf(t, { interests: ["culture"] });
    expect(planned(trip)).toEqual([["Museu A"]]);
    expect(trip?.days[0][0]).not.toHaveProperty("time");
    expect(JSON.stringify(trip)).not.toContain("hours");
  });

  it("keeps a list's trip to the list unless interests ask for more", async () => {
    const { t } = await setup({ declined: true });
    const { listId } = await t.mutation(api.sharedLists.createSharedList, {
      name: "Lisbon plans",
      cities: ["Lisbon"],
    });
    await t.mutation(api.sharedLists.addSharedListPlace, {
      listId,
      place: { ...RAMEN, city: "Lisbon" },
    });
    expect((await tripOf(t, { listId, interests: [] })).made).toMatchObject({
      suggested: 0,
    });
    const { trip } = await tripOf(t, { listId });
    expect(planned(trip).flat()).toContain("Ramen Shop");
    expect(new Set(trip?.days.flat().map((stop) => stop.source))).toEqual(
      new Set(["list", "suggested"]),
    );
  });

  it("plans as before when the catalog fails", async () => {
    const { t } = await setup({ saves: [RAMEN], declined: true });
    vi.mocked(seam.source!.resolvePlannerCity).mockRejectedValue(
      new Error("down"),
    );
    expect((await tripOf(t)).made).toMatchObject({ saves: 1, suggested: 0 });
  });
});
