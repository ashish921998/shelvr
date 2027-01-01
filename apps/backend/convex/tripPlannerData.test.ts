// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { stubAppleMapsEnv } from "./appleMaps.test.helpers";
import {
  newConvexTest,
  setTestConsent,
  signedInUser,
  type TestBackend,
  insertSave,
} from "./test.setup";

const LISBON = { lat: 38.7223, lng: -9.1393 };

type Seed = { name: string; day: number; source?: "save" | "suggested" };

/** A two-day Lisbon trip with `stops` stored as given, plus one save with two pins in the city. */
async function setup(stops: Seed[], options: { pro?: boolean } = {}) {
  const base = newConvexTest();
  const user = await signedInUser(base, { pro: options.pro ?? true });
  const seeded = await base.run(async (ctx) => {
    const itemId = await insertSave(ctx, {
      userId: user.userId,
      type: "link",
      status: "ready",
      title: "Lisbon food crawl",
      cities: ["Lisbon"],
      places: ["Time Out Market", "Manteigaria"],
      placePins: [
        { name: "Time Out Market", lat: 38.707, lng: -9.146, city: "Lisbon" },
        {
          name: "Manteigaria",
          lat: 38.711,
          lng: -9.143,
          city: "Lisbon",
          appleId: "A-mant",
          category: "Bakery",
        },
      ],
      url: "https://www.tiktok.com/@someone/video/1",
      tags: ["food"],
      searchText: "Lisbon food crawl",
    });
    const tripId = await ctx.db.insert("tripPlans", {
      userId: user.userId,
      city: "Lisbon",
      dayCount: 2,
      pace: "balanced",
      interests: ["food"],
      stopCount: stops.filter((stop) => stop.day !== 0).length,
      savedCount: 0,
    });
    const ids: Record<string, Id<"tripStops">> = {};
    const orders = new Map<number, number>();
    for (const stop of stops) {
      const order = orders.get(stop.day) ?? 0;
      orders.set(stop.day, order + 1);
      ids[stop.name] = await ctx.db.insert("tripStops", {
        tripId,
        userId: user.userId,
        day: stop.day,
        order,
        source: stop.source ?? "suggested",
        name: stop.name,
        lat: LISBON.lat,
        lng: LISBON.lng,
      });
    }
    return { itemId, tripId, ids };
  });
  return { base, ...user, ...seeded };
}

async function layout(
  t: { query: TestBackend["query"] },
  tripId: Id<"tripPlans">,
) {
  const trip = await t.query(api.tripPlannerData.getTripPlan, { tripId });
  if (trip === null) throw new Error("trip missing");
  return {
    days: trip.days.map((day) => day.map((stop) => stop.name)),
    unplanned: trip.unplanned.map((stop) => stop.name),
  };
}

async function counts(base: TestBackend, tripId: Id<"tripPlans">) {
  return await base.run(async (ctx) => {
    const plan = await ctx.db.get(tripId);
    return {
      stopCount: plan?.stopCount,
      savedCount: plan?.savedCount,
    };
  });
}

const TRIP: Seed[] = [
  { name: "A", day: 1 },
  { name: "B", day: 1 },
  { name: "C", day: 1 },
  { name: "D", day: 2 },
  { name: "Extra", day: 0 },
];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("keeps the save reference without copying its URL into date or trip plans", async () => {
  const { t, itemId } = await setup([]);
  const city = "Lisbon";
  const date = await t.mutation(internal.datePlanData.claimDatePlanInternal, {
    city,
  });
  const trip = await t.mutation(
    internal.tripPlannerData.claimTripPlanInternal,
    {
      city,
      days: 2,
      interests: [],
    },
  );
  for (const claim of [date, trip]) {
    if (claim.from !== "saves") throw new Error("Expected a saves claim");
    expect(claim.sources.map((source) => source.itemId)).toEqual([itemId]);
    expect(claim.sources[0]).not.toHaveProperty("url");
  }
});

it("returns only owned list trips from the shared-only read", async () => {
  const { base, t, tripId } = await setup([{ name: "Market", day: 1 }]);
  expect(
    await t.query(api.tripPlannerData.getSharedTripPlan, { tripId }),
  ).toBeNull();
  expect(
    await t.query(api.tripPlannerData.getTripPlan, { tripId }),
  ).toMatchObject({
    days: [[{ name: "Market" }], []],
  });

  const { listId } = await t.mutation(api.sharedLists.createSharedList, {
    name: "Lisbon plans",
    cities: ["Lisbon"],
  });
  await base.run((ctx) => ctx.db.patch(tripId, { listId }));
  expect(
    await t.query(api.tripPlannerData.getSharedTripPlan, { tripId }),
  ).toMatchObject({
    listId,
    days: [[{ name: "Market" }], []],
  });
  const other = await signedInUser(base, { pro: true });
  expect(
    await other.t.query(api.tripPlannerData.getSharedTripPlan, { tripId }),
  ).toBeNull();
});

describe("blank trip setup", () => {
  it("persists countries, dates, cover, and empty days, and accepts a saved stop", async () => {
    const { base, t, itemId } = await setup([]);
    const cover = "/9j/AAAA";
    const tripId = await t.mutation(api.tripPlannerData.createBlankTrip, {
      name: " Iberia ",
      countries: ["PT", "ES", "PT"],
      city: "Lisbon",
      dayCount: 3,
      startDate: "2027-05-01",
      cover,
    });
    expect(
      await t.query(api.tripPlannerData.getTripPlan, { tripId }),
    ).toMatchObject({
      name: "Iberia",
      countries: ["PT", "ES"],
      city: "Lisbon",
      dayCount: 3,
      startDate: "2027-05-01",
      cover,
      days: [[], [], []],
    });
    await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 2,
      place: { kind: "save", itemId, name: "Time Out Market" },
    });
    expect(await layout(t, tripId)).toEqual({
      days: [[], ["Time Out Market"], []],
      unplanned: [],
    });
    const other = await signedInUser(base, { pro: true });
    expect(
      await other.t.query(api.tripPlannerData.getTripPlan, { tripId }),
    ).toBeNull();
  });

  it("requires Pro and rejects invalid countries and dates", async () => {
    const args = { name: "Trip", countries: ["PT"], dayCount: 2 };
    const free = await setup([], { pro: false });
    await expect(
      free.t.mutation(api.tripPlannerData.createBlankTrip, args),
    ).rejects.toThrow();
    const { t } = await setup([]);
    await expect(
      t.mutation(api.tripPlannerData.createBlankTrip, {
        ...args,
        countries: ["ZZ"],
      }),
    ).rejects.toThrow();
    await expect(
      t.mutation(api.tripPlannerData.createBlankTrip, {
        ...args,
        startDate: "2027-02-29",
      }),
    ).rejects.toThrow();
    const tripId = await t.mutation(api.tripPlannerData.createBlankTrip, args);
    expect(
      await t.query(api.tripPlannerData.getTripPlan, { tripId }),
    ).toMatchObject({
      city: "Portugal",
      days: [[], []],
    });
  });
});

describe("a place chosen before planning", () => {
  const stop = (name: string) => ({
    source: "suggested" as const,
    name,
    lat: LISBON.lat,
    lng: LISBON.lng,
  });

  async function plan(
    t: Awaited<ReturnType<typeof setup>>["t"],
    itemId: Id<"items">,
    days: { name: string; source?: "save" }[][],
    unplanned: { name: string; source?: "save" }[],
    name = "Manteigaria",
  ) {
    const asStop = (entry: { name: string; source?: "save" }) =>
      entry.source === "save"
        ? {
            source: "save" as const,
            itemId,
            name: entry.name,
            lat: 38.711,
            lng: -9.143,
            appleId: "A-mant",
          }
        : stop(entry.name);
    return await t.mutation(internal.tripPlannerData.saveTripPlanInternal, {
      city: "Lisbon",
      dayCount: days.length,
      pace: "balanced",
      interests: ["food"],
      days: days.map((day) => day.map(asStop)),
      unplanned: unplanned.map(asStop),
      include: { itemId, name },
    });
  }

  async function planned(...args: Parameters<typeof plan>) {
    const tripId = await plan(...args);
    if (tripId === null) throw new Error("No trip");
    return tripId;
  }

  it("puts it on day 1 of a blank trip", async () => {
    const { base, t, itemId } = await setup([]);
    const tripId = await t.mutation(api.tripPlannerData.createBlankTrip, {
      name: "Lisbon",
      countries: ["PT"],
      city: "Lisbon",
      dayCount: 2,
      include: { itemId, name: "Manteigaria" },
    });
    expect(await layout(t, tripId)).toEqual({
      days: [["Manteigaria"], []],
      unplanned: [],
    });
    expect(await counts(base, tripId)).toEqual({
      stopCount: 1,
      savedCount: 1,
    });
  });

  it("moves it out of Unplanned onto day 1 of a planned trip", async () => {
    const { base, t, itemId } = await setup([]);
    const tripId = await planned(
      t,
      itemId,
      [[{ name: "A" }], [{ name: "B" }]],
      [{ name: "Manteigaria", source: "save" }],
    );
    expect(await layout(t, tripId)).toEqual({
      days: [["A", "Manteigaria"], ["B"]],
      unplanned: [],
    });
    expect(await counts(base, tripId)).toEqual({
      stopCount: 3,
      savedCount: 1,
    });
  });

  it("leaves it where the planner put it on a day", async () => {
    const { t, itemId } = await setup([]);
    const tripId = await planned(
      t,
      itemId,
      [[{ name: "A" }], [{ name: "Manteigaria", source: "save" }]],
      [],
    );
    expect(await layout(t, tripId)).toEqual({
      days: [["A"], ["Manteigaria"]],
      unplanned: [],
    });
  });

  it("adds it when the planner left it out, and makes the trip without a pin the save lacks", async () => {
    const { t, itemId } = await setup([]);
    const added = await planned(t, itemId, [[{ name: "A" }]], []);
    expect(await layout(t, added)).toEqual({
      days: [["A", "Manteigaria"]],
      unplanned: [],
    });
    const missing = await planned(t, itemId, [[{ name: "A" }]], [], "Nowhere");
    expect(await layout(t, missing)).toEqual({
      days: [["A"]],
      unplanned: [],
    });
  });

  it("keeps the branch chosen on the map when a save has two with one name", async () => {
    const { base, t, itemId } = await setup([]);
    await base.run(async (ctx) => {
      const item = await ctx.db.get(itemId);
      await ctx.db.patch(itemId, {
        placePins: [
          ...(item?.placePins ?? []),
          { name: "Manteigaria", lat: 38.722, lng: -9.139, city: "Lisbon" },
        ],
      });
    });
    const tripId = await t.mutation(api.tripPlannerData.createBlankTrip, {
      name: "Lisbon",
      countries: ["PT"],
      city: "Lisbon",
      dayCount: 1,
      include: { itemId, name: "Manteigaria", lat: 38.722, lng: -9.139 },
    });
    const trip = await t.query(api.tripPlannerData.getTripPlan, { tripId });
    expect(trip?.days[0]?.map((stop) => [stop.name, stop.lat])).toEqual([
      ["Manteigaria", 38.722],
    ]);
  });

  it("includes nothing when the chosen branch is gone and only a far namesake is left", async () => {
    const { t, itemId } = await setup([]);
    const tripId = await t.mutation(api.tripPlannerData.createBlankTrip, {
      name: "Lisbon",
      countries: ["PT"],
      city: "Lisbon",
      dayCount: 1,
      include: { itemId, name: "Manteigaria", lat: 38.722, lng: -9.139 },
    });
    expect(await layout(t, tripId)).toEqual({ days: [[]], unplanned: [] });
  });

  it("puts the chosen branch on day 1 when the planner kept its namesake", async () => {
    const { base, t, itemId } = await setup([]);
    await base.run(async (ctx) => {
      const item = await ctx.db.get(itemId);
      await ctx.db.patch(itemId, {
        placePins: [
          ...(item?.placePins ?? []),
          { name: "Manteigaria", lat: 38.722, lng: -9.139, city: "Lisbon" },
        ],
      });
    });
    const tripId = await t.mutation(
      internal.tripPlannerData.saveTripPlanInternal,
      {
        city: "Lisbon",
        dayCount: 2,
        pace: "balanced",
        interests: ["food"],
        days: [
          [stop("A")],
          [
            {
              source: "save",
              itemId,
              name: "Manteigaria",
              lat: 38.711,
              lng: -9.143,
            },
          ],
        ],
        unplanned: [],
        include: { itemId, name: "Manteigaria", lat: 38.722, lng: -9.139 },
      },
    );
    const trip = await t.query(api.tripPlannerData.getTripPlan, {
      tripId: tripId!,
    });
    expect(
      trip?.days.map((day) => day.map((place) => [place.name, place.lat])),
    ).toEqual([
      [
        ["A", LISBON.lat],
        ["Manteigaria", 38.722],
      ],
      [["Manteigaria", 38.711]],
    ]);
  });

  it("makes no trip when the chosen place was the only stop and has gone", async () => {
    const { t, itemId } = await setup([]);
    expect(await plan(t, itemId, [[]], [], "Nowhere")).toBeNull();
    expect(await plan(t, itemId, [[]], [])).not.toBeNull();
  });

  it("never adds another account's save", async () => {
    const { base, itemId } = await setup([]);
    const other = await signedInUser(base, { pro: true });
    const tripId = await other.t.mutation(api.tripPlannerData.createBlankTrip, {
      name: "Lisbon",
      countries: ["PT"],
      city: "Lisbon",
      dayCount: 1,
      include: { itemId, name: "Manteigaria" },
    });
    expect(await layout(other.t, tripId)).toEqual({
      days: [[]],
      unplanned: [],
    });
  });
});

describe("timeline", () => {
  it("keeps a stop's length through a move and clears it", async () => {
    const { t, tripId, ids } = await setup(TRIP);
    const update = api.tripPlannerData.updateTripStopDetails;
    for (const minutes of [4, 721, 30.5]) {
      await expect(
        t.mutation(update, { stopId: ids.A, minutes }),
      ).rejects.toThrow("Invalid stop length");
    }
    await t.mutation(update, { stopId: ids.A, minutes: 90, note: "Window" });
    await t.mutation(api.tripPlannerData.moveTripStop, {
      stopId: ids.A,
      day: 2,
      index: 0,
    });
    const get = () => t.query(api.tripPlannerData.getTripPlan, { tripId });
    expect((await get())?.days[1][0]).toMatchObject({
      minutes: 90,
      note: "Window",
    });
    await t.mutation(update, { stopId: ids.A, minutes: null });
    expect((await get())?.days[1][0]).not.toHaveProperty("minutes");
    expect((await get())?.days[1][0]).toMatchObject({ note: "Window" });
  });

  it("sets and clears one day's start without touching the others", async () => {
    const { base, t, tripId } = await setup(TRIP);
    const start = api.tripPlannerData.setTripDayStart;
    const get = () => t.query(api.tripPlannerData.getTripPlan, { tripId });
    expect(await get()).not.toHaveProperty("dayStarts");
    await t.mutation(start, { tripId, day: 2, time: "08:15" });
    expect((await get())?.dayStarts).toEqual([null, "08:15"]);
    await t.mutation(start, { tripId, day: 1, time: "10:00" });
    expect((await get())?.dayStarts).toEqual(["10:00", "08:15"]);
    await t.mutation(start, { tripId, day: 1, time: null });
    await t.mutation(start, { tripId, day: 2, time: null });
    expect(await get()).not.toHaveProperty("dayStarts");
    await expect(
      t.mutation(start, { tripId, day: 3, time: "09:00" }),
    ).rejects.toThrow("No such day");
    await expect(
      t.mutation(start, { tripId, day: 0, time: "09:00" }),
    ).rejects.toThrow("No such day");
    await expect(
      t.mutation(start, { tripId, day: 1, time: "9:00" }),
    ).rejects.toThrow("Invalid start time");
    const other = await signedInUser(base, { pro: true });
    await expect(
      other.t.mutation(start, { tripId, day: 1, time: "09:00" }),
    ).rejects.toThrow();
  });
});

describe("stop details", () => {
  it("preserves the other field across independent edits and clears", async () => {
    const { t, tripId, ids } = await setup(TRIP);
    const update = api.tripPlannerData.updateTripStopDetails;
    await t.mutation(update, { stopId: ids.A, note: "Window seat" });
    await t.mutation(update, { stopId: ids.A, time: "18:30" });
    const stop = async () =>
      (await t.query(api.tripPlannerData.getTripPlan, { tripId }))?.days[0][0];
    expect(await stop()).toMatchObject({ time: "18:30", note: "Window seat" });
    await t.mutation(update, { stopId: ids.A, time: null });
    expect(await stop()).not.toHaveProperty("time");
    expect(await stop()).toMatchObject({ note: "Window seat" });
  });

  it("persists optional time and note through a move and allows clearing both", async () => {
    const { base, t, tripId, ids } = await setup(TRIP);
    const update = api.tripPlannerData.updateTripStopDetails;
    const fields = { stopId: ids.A, time: "18:30", note: " Window seat " };
    const other = await signedInUser(base, { pro: true });
    await expect(other.t.mutation(update, fields)).rejects.toThrow();
    await expect(
      t.mutation(update, { ...fields, time: "24:00" }),
    ).rejects.toThrow();
    await t.mutation(update, fields);
    await t.mutation(api.tripPlannerData.moveTripStop, {
      stopId: ids.A,
      day: 2,
      index: 0,
    });
    const get = () => t.query(api.tripPlannerData.getTripPlan, { tripId });
    expect((await get())?.days[1][0]).toMatchObject({
      name: "A",
      time: "18:30",
      note: "Window seat",
    });
    await t.mutation(update, { stopId: ids.A, time: null, note: null });
    const stop = (await get())?.days[1][0];
    expect(stop).not.toHaveProperty("time");
    expect(stop).not.toHaveProperty("note");
  });
});

describe("trip share link", () => {
  it("lets an owner find and revoke active links after Pro lapses", async () => {
    const { base, t, tripId, userId } = await setup(TRIP);
    const paginationOpts = { cursor: null, numItems: 10 };
    const token = await t.mutation(api.tripShares.createShare, { tripId });
    await base.run(async (ctx) => {
      const sub = await ctx.db
        .query("subscriptions")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      if (!sub) throw new Error("Expected seeded subscription");
      await ctx.db.patch(sub._id, {
        status: "lapsed",
        expiresAt: Date.now() - 1,
      });
    });
    const other = await signedInUser(base);
    expect(
      (await other.t.query(api.tripShares.listSharedTrips, { paginationOpts }))
        .page,
    ).toEqual([]);
    expect(
      (await t.query(api.tripShares.listSharedTrips, { paginationOpts })).page,
    ).toEqual([{ _id: tripId, city: "Lisbon" }]);
    await t.mutation(api.tripShares.revokeShare, { tripId, token });
    expect(
      (await t.query(api.tripShares.listSharedTrips, { paginationOpts })).page,
    ).toEqual([]);
  });

  it("reads the live scheduled itinerary without authentication and invalidates revoked links", async () => {
    const { base, t, tripId, ids, userId } = await setup(TRIP);
    const { createShare, revokeShare } = api.tripShares;
    const other = await signedInUser(base, { pro: true });
    await expect(other.t.mutation(createShare, { tripId })).rejects.toThrow();
    const token = await t.mutation(createShare, { tripId });
    await expect(
      other.t.mutation(revokeShare, { tripId, token }),
    ).rejects.toThrow();
    const path = `/trip/shared/${token}`;
    await t.mutation(api.tripPlannerData.updateTripStopDetails, {
      stopId: ids.A,
      time: "18:30",
      note: "<script>example</script>",
    });
    const response = await base.fetch(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const page = await response.text();
    expect(page).toContain("18:30");
    expect(page).toContain("&lt;script&gt;example&lt;/script&gt;");
    expect(page).not.toContain("<script>");
    expect(page).not.toContain("Extra");
    await t.mutation(revokeShare, { tripId, token });
    expect((await base.fetch(path)).status).toBe(404);
    const next = await t.mutation(createShare, { tripId });
    expect(next).not.toBe(token);
    await t.mutation(revokeShare, { tripId, token });
    expect((await base.fetch(`/trip/shared/${next}`)).status).toBe(200);
    await base.run((ctx) => ctx.db.patch(userId, { deleting: true }));
    expect((await base.fetch(`/trip/shared/${next}`)).status).toBe(404);
  });
});

describe("moveTripStop", () => {
  it("reorders within a day and returns where the stop was", async () => {
    const { t, tripId, ids } = await setup(TRIP);
    const before = await t.mutation(api.tripPlannerData.moveTripStop, {
      stopId: ids.C,
      day: 1,
      index: 0,
    });
    expect(before).toEqual({ day: 1, index: 2 });
    expect(await layout(t, tripId)).toEqual({
      days: [["C", "A", "B"], ["D"]],
      unplanned: ["Extra"],
    });
  });

  it("moves between days and from Unplanned, keeping the counts in step", async () => {
    const { base, t, tripId, ids } = await setup(TRIP);
    await t.mutation(api.tripPlannerData.moveTripStop, {
      stopId: ids.A,
      day: 2,
      index: 1,
    });
    await t.mutation(api.tripPlannerData.moveTripStop, {
      stopId: ids.Extra,
      day: 1,
      index: 99,
    });
    expect(await layout(t, tripId)).toEqual({
      days: [
        ["B", "C", "Extra"],
        ["D", "A"],
      ],
      unplanned: [],
    });
    expect(await counts(base, tripId)).toEqual({
      stopCount: 5,
      savedCount: 0,
    });
  });

  it("undoes a move by moving back to the returned place", async () => {
    const { t, tripId, ids } = await setup(TRIP);
    const before = await t.mutation(api.tripPlannerData.moveTripStop, {
      stopId: ids.B,
      day: 2,
      index: 0,
    });
    await t.mutation(api.tripPlannerData.moveTripStop, {
      stopId: ids.B,
      ...before,
    });
    expect(await layout(t, tripId)).toEqual({
      days: [["A", "B", "C"], ["D"]],
      unplanned: ["Extra"],
    });
  });

  it("refuses a day the trip doesn't have", async () => {
    const { t, ids } = await setup(TRIP);
    for (const day of [3, -1, 1.5]) {
      await expect(
        t.mutation(api.tripPlannerData.moveTripStop, {
          stopId: ids.A,
          day,
          index: 0,
        }),
      ).rejects.toThrow("No such day");
    }
  });

  it("refuses someone else's stop and an account without Pro", async () => {
    const { base, ids } = await setup(TRIP);
    const other = await signedInUser(base, { pro: true });
    await expect(
      other.t.mutation(api.tripPlannerData.moveTripStop, {
        stopId: ids.A,
        day: 2,
        index: 0,
      }),
    ).rejects.toThrow("Stop not found");
    const free = await setup(TRIP, { pro: false });
    await expect(
      free.t.mutation(api.tripPlannerData.moveTripStop, {
        stopId: free.ids.A,
        day: 2,
        index: 0,
      }),
    ).rejects.toMatchObject({ data: { code: "pro_required" } });
  });
});

describe("removeTripStop", () => {
  it("sends a stop to the top of Unplanned and puts it back on undo", async () => {
    const { base, t, tripId, ids } = await setup(TRIP);
    const was = await t.mutation(api.tripPlannerData.removeTripStop, {
      stopId: ids.B,
    });
    expect(was).toEqual({ day: 1, index: 1 });
    expect(await layout(t, tripId)).toEqual({
      days: [["A", "C"], ["D"]],
      unplanned: ["B", "Extra"],
    });
    expect((await counts(base, tripId)).stopCount).toBe(3);
    await t.mutation(api.tripPlannerData.moveTripStop, {
      stopId: ids.B,
      ...was,
    });
    expect(await layout(t, tripId)).toEqual({
      days: [["A", "B", "C"], ["D"]],
      unplanned: ["Extra"],
    });
    expect((await counts(base, tripId)).stopCount).toBe(4);
  });

  it("leaves an unplanned stop where it is", async () => {
    const { t, tripId, ids } = await setup(TRIP);
    expect(
      await t.mutation(api.tripPlannerData.removeTripStop, {
        stopId: ids.Extra,
      }),
    ).toEqual({ day: 0, index: 0 });
    expect((await layout(t, tripId)).unplanned).toEqual(["Extra"]);
  });
});

describe("addTripStop", () => {
  const cafe = { name: "Cafe Uno", city: "Lisbon", lng: -9.14 };
  const first = { ...cafe, lat: 38.7, appleId: "A" };
  const second = { ...cafe, lat: 38.75, appleId: "B" };

  it.each([
    [first, second],
    [second, first],
    [
      { ...cafe, lat: 38.7 },
      { ...cafe, lat: 38.75 },
    ],
    [first, { ...cafe, lat: 38.75 }],
    [
      { ...cafe, lat: 38.7 },
      { ...cafe, lat: 38.702 },
    ],
    [first, { ...second, lat: first.lat }],
  ])(
    "adds the offered namesake on another day and moves only that branch (%#)",
    async (a, b) => {
      const { base, t, tripId, itemId } = await setup([]);
      await base.run((ctx) => ctx.db.patch(itemId, { placePins: [a, b] }));
      const offered = () =>
        t.query(api.tripPlannerData.tripSavePlaces, { tripId });
      const place = { kind: "save" as const, itemId, name: cafe.name };
      const [one] = await offered();
      expect(one.location).toMatchObject({ lat: a.lat, lng: a.lng });
      const firstId = await t.mutation(api.tripPlannerData.addTripStop, {
        tripId,
        day: 1,
        place: { ...place, location: one.location },
      });
      const [two] = await offered();
      expect(two.location).toMatchObject({ lat: b.lat, lng: b.lng });
      const addSecond = (day: number) =>
        t.mutation(api.tripPlannerData.addTripStop, {
          tripId,
          day,
          place: { ...place, location: two.location },
        });
      const secondId = await addSecond(2);
      expect(secondId).not.toBe(firstId);
      expect(await addSecond(2)).toBe(secondId);
      expect(await offered()).toEqual([]);
      expect(
        await t.query(api.tripPlannerData.getTripPlan, { tripId }),
      ).toMatchObject({
        days: [
          [{ _id: firstId, ...one.location }],
          [{ _id: secondId, ...two.location }],
        ],
      });
      expect(await counts(base, tripId)).toEqual({
        stopCount: 2,
        savedCount: 2,
      });
      expect(await addSecond(0)).toBe(secondId);
      expect(
        await t.query(api.tripPlannerData.getTripPlan, { tripId }),
      ).toMatchObject({
        days: [[{ _id: firstId }], []],
        unplanned: [{ _id: secondId }],
      });
    },
  );

  it.each([1, 2])(
    "lets an app that sends only a name add each branch in turn (second on day %i)",
    async (day) => {
      const { base, t, tripId, itemId } = await setup([]);
      await base.run((ctx) =>
        ctx.db.patch(itemId, { placePins: [first, second] }),
      );
      const add = (to: number, index?: number) =>
        t.mutation(api.tripPlannerData.addTripStop, {
          tripId,
          day: to,
          index,
          place: { kind: "save", itemId, name: cafe.name },
        });
      const firstId = await add(1);
      const secondId = await add(day);
      const expected = [
        { _id: firstId, day: 1, appleId: "A" },
        { _id: secondId, day, appleId: "B" },
      ];
      const stops = () =>
        base.run((ctx) =>
          ctx.db
            .query("tripStops")
            .filter((q) => q.eq(q.field("tripId"), tripId))
            .collect(),
        );
      expect(await stops()).toMatchObject(expected);
      expect(
        await t.query(api.tripPlannerData.tripSavePlaces, { tripId }),
      ).toEqual([]);
      expect(await add(1)).toBe(firstId);
      expect(await add(day)).toBe(
        expected.find((stop) => stop.day === day)?._id,
      );
      await expect(add(0)).rejects.toThrow("Place not found");
      await expect(add(0, 0)).rejects.toThrow("Place not found");
      expect(await stops()).toMatchObject(expected);
    },
  );

  it("adds the branch a name-only picker shows when another save lists the first one", async () => {
    const { base, t, tripId, itemId, userId } = await setup([]);
    await base.run(async (ctx) => {
      await ctx.db.patch(itemId, { placePins: [first, second] });
      await insertSave(ctx, {
        userId,
        type: "link",
        status: "ready",
        title: "Newer save",
        cities: ["Lisbon"],
        places: [first.name],
        placePins: [first],
        url: "https://www.tiktok.com/@someone/video/2",
        tags: [],
        searchText: "newer save",
      });
    });
    const offered = await t.query(api.tripPlannerData.tripSavePlaces, {
      tripId,
    });
    expect(offered.find((place) => place.itemId === itemId)).toMatchObject({
      location: { appleId: "B" },
    });
    await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 1,
      place: { kind: "save", itemId, name: cafe.name },
    });
    expect(
      await t.query(api.tripPlannerData.getTripPlan, { tripId }),
    ).toMatchObject({ days: [[{ appleId: "B" }], []] });
  });

  it("refuses a name-only add once other saves list every branch, until one is on the trip", async () => {
    const { base, t, tripId, itemId, userId } = await setup([]);
    await base.run(async (ctx) => {
      await ctx.db.patch(itemId, { placePins: [first, second] });
      for (const [index, pin] of [first, second].entries()) {
        await insertSave(ctx, {
          userId,
          type: "link",
          status: "ready",
          title: `Newer save ${index}`,
          cities: ["Lisbon"],
          places: [pin.name],
          placePins: [pin],
          url: `https://www.tiktok.com/@someone/video/${index + 2}`,
          tags: [],
          searchText: "newer save",
        });
      }
    });
    const offered = await t.query(api.tripPlannerData.tripSavePlaces, {
      tripId,
    });
    expect(offered.map((place) => place.itemId)).not.toContain(itemId);
    const add = () =>
      t.mutation(api.tripPlannerData.addTripStop, {
        tripId,
        day: 1,
        place: { kind: "save", itemId, name: cafe.name },
      });
    await expect(add()).rejects.toThrow("Place not found");
    expect(await counts(base, tripId)).toEqual({ stopCount: 0, savedCount: 0 });
    const stopId = await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 1,
      place: {
        kind: "save",
        itemId,
        name: cafe.name,
        location: { lat: first.lat, lng: first.lng, appleId: "A" },
      },
    });
    expect(await add()).toBe(stopId);
    expect(await counts(base, tripId)).toMatchObject({ stopCount: 1 });
  });

  it.each([true, false])(
    "adds a place the save holds twice (with its location: %s)",
    async (exact) => {
      const { base, t, tripId, itemId } = await setup([]);
      await base.run((ctx) =>
        ctx.db.patch(itemId, { placePins: [first, first] }),
      );
      const offered = () =>
        t.query(api.tripPlannerData.tripSavePlaces, { tripId });
      const [{ location }, ...others] = await offered();
      expect(others).toEqual([]);
      await t.mutation(api.tripPlannerData.addTripStop, {
        tripId,
        day: 1,
        place: {
          kind: "save",
          itemId,
          name: cafe.name,
          ...(exact && { location }),
        },
      });
      expect(await layout(t, tripId)).toEqual({
        days: [[cafe.name], []],
        unplanned: [],
      });
      expect(await offered()).toEqual([]);
    },
  );

  it("does not offer a place again when its pin gains an Apple id a few metres away", async () => {
    const { base, t, tripId, itemId } = await setup([]);
    await base.run((ctx) =>
      ctx.db.patch(itemId, { placePins: [{ ...cafe, lat: 38.70005 }] }),
    );
    await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 1,
      place: { kind: "save", itemId, name: cafe.name },
    });
    await base.run((ctx) => ctx.db.patch(itemId, { placePins: [first] }));
    expect(
      await t.query(api.tripPlannerData.tripSavePlaces, { tripId }),
    ).toEqual([]);
  });

  it.each(["removal", "save edit"])(
    "does not move a stop when a %s hides the namesake an older picker offered",
    async (change) => {
      const { base, t, tripId, itemId, userId } = await setup([]);
      await base.run((ctx) =>
        ctx.db.patch(itemId, { placePins: [first, second] }),
      );
      const place = { kind: "save" as const, itemId, name: cafe.name };
      const offered = () =>
        t.query(api.tripPlannerData.tripSavePlaces, { tripId });
      const [one] = await offered();
      const selected = { ...place, location: one.location };
      const id = await t.mutation(api.tripPlannerData.addTripStop, {
        tripId,
        day: 1,
        place: selected,
      });
      expect(await offered()).toMatchObject([{ location: { appleId: "B" } }]);
      if (change === "removal") {
        await base.run((ctx) =>
          ctx.db.insert("placeRemovals", { userId, ...second, city: "lisbon" }),
        );
      } else {
        await base.run((ctx) => ctx.db.patch(itemId, { placePins: [first] }));
      }
      expect(await offered()).toEqual([]);
      await expect(
        t.mutation(api.tripPlannerData.addTripStop, { tripId, day: 2, place }),
      ).rejects.toThrow("Place not found");
      expect(
        await t.query(api.tripPlannerData.getTripPlan, { tripId }),
      ).toMatchObject({
        days: [[{ _id: id, appleId: "A" }], []],
      });
      expect(
        await t.mutation(api.tripPlannerData.addTripStop, {
          tripId,
          day: 2,
          place: selected,
        }),
      ).toBe(id);
      expect(await layout(t, tripId)).toEqual({
        days: [[], [cafe.name]],
        unplanned: [],
      });
    },
  );

  it("keeps a saved stop in position on a same-day name-only retry", async () => {
    const { t, tripId, itemId } = await setup(TRIP);
    const place = { kind: "save" as const, itemId, name: "Manteigaria" };
    const id = await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 1,
      index: 0,
      place,
    });
    const before = await layout(t, tripId);
    expect(
      await t.mutation(api.tripPlannerData.addTripStop, {
        tripId,
        day: 1,
        place,
      }),
    ).toBe(id);
    expect(await layout(t, tripId)).toEqual(before);
  });

  it("refuses a stale or mismatched saved location even with one visible namesake", async () => {
    const { base, t, tripId, itemId, userId } = await setup([]);
    await base.run((ctx) =>
      ctx.db.patch(itemId, { placePins: [first, second] }),
    );
    await base.run((ctx) =>
      ctx.db.insert("placeRemovals", { userId, ...second, city: "lisbon" }),
    );
    for (const location of [
      { lat: second.lat, lng: second.lng, appleId: "B" },
      { lat: first.lat, lng: first.lng, appleId: "B" },
      { lat: first.lat, lng: first.lng + 0.0001, appleId: "A" },
    ]) {
      await expect(
        t.mutation(api.tripPlannerData.addTripStop, {
          tripId,
          day: 1,
          place: { kind: "save", itemId, name: cafe.name, location },
        }),
      ).rejects.toThrow("Place not found");
    }
    expect(await counts(base, tripId)).toEqual({ stopCount: 0, savedCount: 0 });
  });

  it("keeps the saved source and recounts within one trip read when search moves a stop", async () => {
    const { base, t, tripId, ids } = await setup([
      ...TRIP,
      { name: "Market", day: 0, source: "save" },
    ]);
    const place = {
      kind: "search" as const,
      place: { name: "Market", ...LISBON },
    };
    const moved = await t.run((ctx) =>
      ctx.runMutation(
        api.tripPlannerData.addTripStop,
        { tripId, day: 1, index: 1, place },
        { transactionLimits: { documentsRead: 16 } },
      ),
    );
    expect(moved).toBe(ids.Market);
    expect(await layout(t, tripId)).toEqual({
      days: [["A", "Market", "B", "C"], ["D"]],
      unplanned: ["Extra"],
    });
    expect(await counts(base, tripId)).toEqual({ stopCount: 5, savedCount: 1 });
    await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 0,
      place,
    });
    expect(await counts(base, tripId)).toEqual({ stopCount: 4, savedCount: 0 });
  });

  it("adds a searched place as an added stop at the end of the day", async () => {
    const { t, tripId } = await setup(TRIP);
    await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 2,
      place: {
        kind: "search",
        place: {
          name: "  Miradouro   da Graça ",
          lat: 38.716,
          lng: -9.131,
          appleId: "A-graca",
          category: "Landmark",
        },
      },
    });
    const trip = await t.query(api.tripPlannerData.getTripPlan, { tripId });
    expect(trip?.days[1].map((stop) => stop.name)).toEqual([
      "D",
      "Miradouro da Graça",
    ]);
    expect(trip?.days[1][1]).toMatchObject({
      source: "added",
      appleId: "A-graca",
      category: "Landmark",
    });
  });

  it("adds a place from a save whose long title has an emoji at the cut", async () => {
    const { base, t, tripId, itemId } = await setup(TRIP);
    await base.run((ctx) =>
      ctx.db.patch(itemId, { title: `${"x".repeat(79)}🌉 Bay` }),
    );
    await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 2,
      place: { kind: "save", itemId, name: "Time Out Market" },
    });
    const trip = await t.query(api.tripPlannerData.getTripPlan, { tripId });
    expect(trip?.days[1][1].why).toBe("x".repeat(79));
  });

  it("adds a saved place with the save's own pin and counts it as saved", async () => {
    const { base, t, tripId, itemId } = await setup(TRIP);
    await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 1,
      index: 0,
      place: { kind: "save", itemId, name: "Manteigaria" },
    });
    const trip = await t.query(api.tripPlannerData.getTripPlan, { tripId });
    expect(trip?.days[0][0]).toMatchObject({
      source: "save",
      itemId,
      name: "Manteigaria",
      lat: 38.711,
      lng: -9.143,
      appleId: "A-mant",
      why: "Lisbon food crawl",
    });
    expect(await counts(base, tripId)).toMatchObject({
      stopCount: 5,
      savedCount: 1,
    });
    expect(
      (await t.query(api.tripPlannerData.tripSavePlaces, { tripId })).map(
        (place) => place.name,
      ),
    ).toEqual(["Time Out Market"]);
  });

  it("refuses a saved place the person removed and ignores another account's removal", async () => {
    const { base, t, userId, tripId, itemId } = await setup(TRIP);
    const other = await signedInUser(base, { pro: true });
    await base.run(async (ctx) => {
      await ctx.db.insert("placeRemovals", {
        userId,
        name: "Manteigaria",
        city: "lisbon",
        lat: 38.711,
        lng: -9.143,
        appleId: "A-mant",
      });
      await ctx.db.insert("placeRemovals", {
        userId: other.userId,
        name: "Time Out Market",
        city: "lisbon",
        lat: 38.707,
        lng: -9.146,
      });
    });
    await expect(
      t.mutation(api.tripPlannerData.addTripStop, {
        tripId,
        day: 1,
        place: { kind: "save", itemId, name: "Manteigaria" },
      }),
    ).rejects.toThrow("Place not found");
    await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 1,
      place: { kind: "save", itemId, name: "Time Out Market" },
    });
    const trip = await t.query(api.tripPlannerData.getTripPlan, { tripId });
    expect(trip?.days[0].map((stop) => stop.name)).toContain("Time Out Market");
    expect(trip?.days[0].map((stop) => stop.name)).not.toContain("Manteigaria");
  });

  it("moves a place already on the trip instead of adding it twice", async () => {
    const { t, tripId } = await setup(TRIP);
    const place = {
      kind: "search" as const,
      place: { name: "Graça", lat: 38.716, lng: -9.131, appleId: "A-graca" },
    };
    const first = await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 1,
      place,
    });
    const second = await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 0,
      place,
    });
    expect(second).toBe(first);
    expect(await layout(t, tripId)).toEqual({
      days: [["A", "B", "C"], ["D"]],
      unplanned: ["Extra", "Graça"],
    });
  });

  it("adds another branch with its own Apple id instead of moving the first", async () => {
    const { t, tripId } = await setup(TRIP);
    const branch = (appleId: string, lat: number) => ({
      kind: "search" as const,
      place: { name: "Starbucks", lat, lng: -9.131, appleId },
    });
    const first = await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 1,
      place: branch("A-sb1", 38.716),
    });
    const second = await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 2,
      place: branch("A-sb2", 38.76),
    });
    expect(second).not.toBe(first);
    expect(await layout(t, tripId)).toEqual({
      days: [
        ["A", "B", "C", "Starbucks"],
        ["D", "Starbucks"],
      ],
      unplanned: ["Extra"],
    });
  });

  it("hides a saved place added from search, and adding it again keeps one stop", async () => {
    const { t, tripId, itemId } = await setup(TRIP);
    const searched = await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 2,
      place: {
        kind: "search",
        place: { name: "Manteigaria", lat: 38.711, lng: -9.143 },
      },
    });
    expect(
      (await t.query(api.tripPlannerData.tripSavePlaces, { tripId })).map(
        (place) => place.name,
      ),
    ).toEqual(["Time Out Market"]);
    const saved = await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 2,
      place: { kind: "save", itemId, name: "Manteigaria" },
    });
    expect(saved).toBe(searched);
    expect(await layout(t, tripId)).toEqual({
      days: [
        ["A", "B", "C"],
        ["D", "Manteigaria"],
      ],
      unplanned: ["Extra"],
    });
  });

  it("refuses a pin the save doesn't have, another account's save, and a bad point", async () => {
    const { base, t, tripId, itemId } = await setup(TRIP);
    await expect(
      t.mutation(api.tripPlannerData.addTripStop, {
        tripId,
        day: 1,
        place: { kind: "save", itemId, name: "Somewhere made up" },
      }),
    ).rejects.toThrow("Place not found");
    const other = await signedInUser(base, { pro: true });
    const theirTrip = await base.run((ctx) =>
      ctx.db.insert("tripPlans", {
        userId: other.userId,
        city: "Lisbon",
        dayCount: 1,
        pace: "easy",
        interests: [],
        stopCount: 0,
        savedCount: 0,
      }),
    );
    await expect(
      other.t.mutation(api.tripPlannerData.addTripStop, {
        tripId: theirTrip,
        day: 1,
        place: { kind: "save", itemId, name: "Manteigaria" },
      }),
    ).rejects.toThrow("Save not found");
    await expect(
      t.mutation(api.tripPlannerData.addTripStop, {
        tripId,
        day: 1,
        place: { kind: "search", place: { name: "Nowhere", lat: 200, lng: 0 } },
      }),
    ).rejects.toThrow("Place required");
    const stranger = await signedInUser(base, { pro: true });
    await expect(
      stranger.t.mutation(api.tripPlannerData.addTripStop, {
        tripId,
        day: 1,
        place: {
          kind: "search",
          place: { name: "Graça", lat: 38.7, lng: -9.1 },
        },
      }),
    ).rejects.toThrow("Trip not found");
  });
});

describe("renameTripPlan", () => {
  it("names the trip in My trips and on the trip, and clears it back", async () => {
    const { t, tripId } = await setup(TRIP);
    await t.mutation(api.tripPlannerData.renameTripPlan, {
      tripId,
      name: "  Anniversary   weekend ",
    });
    expect(
      (await t.query(api.tripPlannerData.getTripPlan, { tripId }))?.name,
    ).toBe("Anniversary weekend");
    const list = await t.query(api.tripPlannerData.listTripPlans, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(list.page[0].name).toBe("Anniversary weekend");
    await t.mutation(api.tripPlannerData.renameTripPlan, { tripId, name: " " });
    expect(
      (await t.query(api.tripPlannerData.getTripPlan, { tripId }))?.name,
    ).toBeUndefined();
  });
});

describe("setTripStay", () => {
  const setStay = api.tripPlannerData.setTripStay;

  it("sets, moves and clears the stay for the trip's owner", async () => {
    const { t, tripId } = await setup(TRIP);
    const stayOf = async () =>
      (await t.query(api.tripPlannerData.getTripPlan, { tripId }))?.stay;
    await t.mutation(setStay, {
      tripId,
      stay: { name: "  Casa   do Largo ", lat: 38.71, lng: -9.13 },
    });
    expect(await stayOf()).toEqual({
      name: "Casa do Largo",
      lat: 38.71,
      lng: -9.13,
    });
    await t.mutation(setStay, { tripId, stay: { name: "Friends' flat" } });
    expect(await stayOf()).toEqual({ name: "Friends' flat" });
    await t.mutation(setStay, { tripId });
    expect(await stayOf()).toBeUndefined();
  });

  it("refuses a half or impossible point and someone else's trip", async () => {
    const { base, t, tripId } = await setup(TRIP);
    for (const stay of [
      { name: "Hotel", lat: 38.7 },
      { name: "Hotel", lat: 91, lng: 0 },
    ])
      await expect(t.mutation(setStay, { tripId, stay })).rejects.toThrow(
        "Invalid stay",
      );
    const other = await signedInUser(base, { pro: true });
    await expect(
      other.t.mutation(setStay, { tripId, stay: { name: "Hotel" } }),
    ).rejects.toThrow("Trip not found");
  });
});

describe("setTripDayCount", () => {
  const setDays = api.tripPlannerData.setTripDayCount;
  const dayCount = async (base: TestBackend, tripId: Id<"tripPlans">) =>
    (await base.run((ctx) => ctx.db.get(tripId)))?.dayCount;

  it("adds days and removes empty ones, keeping every stop where it was", async () => {
    const { base, t, tripId } = await setup(TRIP);
    await t.mutation(setDays, { tripId, from: 2, to: 4 });
    expect(await dayCount(base, tripId)).toBe(4);
    expect(await layout(t, tripId)).toEqual({
      days: [["A", "B", "C"], ["D"], [], []],
      unplanned: ["Extra"],
    });
    await t.mutation(setDays, { tripId, from: 4, to: 2 });
    expect(await dayCount(base, tripId)).toBe(2);
    expect(await layout(t, tripId)).toEqual({
      days: [["A", "B", "C"], ["D"]],
      unplanned: ["Extra"],
    });
  });

  it("refuses to remove a day with places, a length it was not shown, and a length a trip cannot have", async () => {
    const { base, t, tripId } = await setup(TRIP);
    const before = await layout(t, tripId);
    await expect(
      t.mutation(setDays, { tripId, from: 2, to: 1 }),
    ).rejects.toThrow("Day not empty");
    await expect(
      t.mutation(setDays, { tripId, from: 3, to: 4 }),
    ).rejects.toThrow("Trip changed");
    for (const to of [0, 16, 2.5, Number.NaN])
      await expect(
        t.mutation(setDays, { tripId, from: 2, to }),
      ).rejects.toThrow("Invalid duration");
    expect(await dayCount(base, tripId)).toBe(2);
    expect(await layout(t, tripId)).toEqual(before);
  });

  it("keeps a removed day's start time through other edits and brings it back with the day", async () => {
    const { base, t, tripId } = await setup([
      { name: "A", day: 1 },
      { name: "Extra", day: 0 },
    ]);
    const start = api.tripPlannerData.setTripDayStart;
    const starts = async () =>
      (await t.query(api.tripPlannerData.getTripPlan, { tripId }))?.dayStarts;
    await t.mutation(start, { tripId, day: 2, time: "08:15" });
    await t.mutation(setDays, { tripId, from: 2, to: 1 });
    expect(await dayCount(base, tripId)).toBe(1);
    await expect(
      t.mutation(start, { tripId, day: 2, time: "09:00" }),
    ).rejects.toThrow("No such day");
    await t.mutation(start, { tripId, day: 1, time: "10:00" });
    await t.mutation(setDays, { tripId, from: 1, to: 2 });
    expect(await starts()).toEqual(["10:00", "08:15"]);
  });

  it("lets only the owner with plan access change the length", async () => {
    const { base, tripId } = await setup(TRIP);
    const other = await signedInUser(base, { pro: true });
    await expect(
      other.t.mutation(setDays, { tripId, from: 2, to: 3 }),
    ).rejects.toThrow("Trip not found");
    const free = await setup(TRIP, { pro: false });
    await expect(
      free.t.mutation(setDays, { tripId: free.tripId, from: 2, to: 3 }),
    ).rejects.toMatchObject({ data: { code: "pro_required" } });
    expect(await dayCount(base, tripId)).toBe(2);
    expect(await dayCount(free.base, free.tripId)).toBe(2);
  });
});

describe("setTripStartDate", () => {
  const START = "2026-09-26";

  async function dated(options: { pro?: boolean } = {}) {
    const context = await setup(TRIP, options);
    await context.base.run((ctx) =>
      ctx.db.patch(context.tripId, {
        startDate: START,
        dayStarts: ["09:00", null],
      }),
    );
    const trip = () => context.base.run((ctx) => ctx.db.get(context.tripId));
    const eves = () =>
      context.base.run((ctx) =>
        ctx.db.query("tripEveReminders").order("asc").collect(),
      );
    return { ...context, trip, eves };
  }

  it("sets a flexible trip's first date once and keeps the itinerary", async () => {
    const { t, tripId, base } = await setup(TRIP);
    const before = await layout(t, tripId);
    const set = (to: string) =>
      t.mutation(api.tripPlannerData.setTripStartDate, { tripId, to });
    await expect(set("2026-02-30")).rejects.toThrow("Invalid date");
    await set(START);
    await expect(set("2026-10-01")).rejects.toThrow("Trip changed");
    expect((await base.run((ctx) => ctx.db.get(tripId)))?.startDate).toBe(
      START,
    );
    expect(await layout(t, tripId)).toEqual(before);
    expect(
      await t.query(api.tripPlannerData.listTripsStarting, {
        from: START,
        to: START,
      }),
    ).toMatchObject([{ _id: tripId, startDate: START }]);
  });

  it("moves the start date and keeps the days, stops and start times", async () => {
    const { t, tripId, trip } = await dated();
    const before = await layout(t, tripId);
    await t.mutation(api.tripPlannerData.setTripStartDate, {
      tripId,
      from: START,
      to: "2026-10-03",
    });
    expect(await trip()).toMatchObject({
      startDate: "2026-10-03",
      dayCount: 2,
      dayStarts: ["09:00", null],
    });
    expect(await layout(t, tripId)).toEqual(before);
  });

  it("refuses a date it was not shown, and a date that is not a calendar day, writing nothing", async () => {
    const { t, tripId, trip } = await dated();
    await t.mutation(api.tripPlannerData.setTripStartDate, {
      tripId,
      from: START,
      to: "2026-10-03",
    });
    await expect(
      t.mutation(api.tripPlannerData.setTripStartDate, {
        tripId,
        from: START,
        to: "2026-10-10",
      }),
    ).rejects.toThrow("Trip changed");
    for (const to of ["2026-02-30", "2026-9-01", " 2026-10-04", ""])
      await expect(
        t.mutation(api.tripPlannerData.setTripStartDate, {
          tripId,
          from: "2026-10-03",
          to,
        }),
      ).rejects.toThrow("Invalid date");
    expect((await trip())?.startDate).toBe("2026-10-03");
  });

  it("brings a waiting reminder forward when the trip moves back to its date, and leaves the others", async () => {
    const { t, base, tripId, userId, eves } = await dated();
    const LEASE = 5 * 60 * 1000;
    const later = Date.now() + 60 * 60 * 1000;
    await base.run(async (ctx) => {
      await ctx.db.patch(tripId, { startDate: "2026-10-03" });
      for (let day = 1; day <= 25; day++)
        await ctx.db.insert("tripEveReminders", {
          userId,
          tripId,
          startDate: `2026-08-${String(day).padStart(2, "0")}`,
          createdAt: Date.now(),
          deliveryStatus: "complete",
        });
      for (const startDate of [START, "2026-10-10"])
        await ctx.db.insert("tripEveReminders", {
          userId,
          tripId,
          startDate,
          createdAt: Date.now(),
          deliveryStatus: "pending",
          deliveryNextAttemptAt: later,
        });
    });
    const before = Date.now();
    await t.mutation(api.tripPlannerData.setTripStartDate, {
      tripId,
      from: "2026-10-03",
      to: START,
    });
    const [back, other] = (await eves()).slice(-2);
    expect(back.deliveryNextAttemptAt).toBeGreaterThanOrEqual(before);
    expect(back.deliveryNextAttemptAt).toBeLessThan(before + 2 * LEASE);
    expect(other.deliveryNextAttemptAt).toBe(later);
  });

  it("refuses a trip without a date", async () => {
    const { t, tripId } = await setup(TRIP);
    await expect(
      t.mutation(api.tripPlannerData.setTripStartDate, {
        tripId,
        from: START,
        to: "2026-10-03",
      }),
    ).rejects.toThrow("Trip changed");
  });

  it("refuses someone else's trip and an account without Pro", async () => {
    const { base, tripId } = await dated();
    const other = await signedInUser(base, { pro: true });
    await expect(
      other.t.mutation(api.tripPlannerData.setTripStartDate, {
        tripId,
        from: START,
        to: "2026-10-03",
      }),
    ).rejects.toThrow("Trip not found");
    const free = await dated({ pro: false });
    await expect(
      free.t.mutation(api.tripPlannerData.setTripStartDate, {
        tripId: free.tripId,
        from: START,
        to: "2026-10-03",
      }),
    ).rejects.toMatchObject({ data: { code: "pro_required" } });
    expect((await free.trip())?.startDate).toBe(START);
  });

  it("stamps an older undated reminder with the old date and leaves dated ones alone", async () => {
    const { base, t, tripId, userId, eves } = await dated();
    await base.run(async (ctx) => {
      for (const startDate of [undefined, "2026-09-12"])
        await ctx.db.insert("tripEveReminders", {
          userId,
          tripId,
          ...(startDate ? { startDate } : {}),
          createdAt: 0,
          deliveryStatus: "complete",
        });
    });
    await t.mutation(api.tripPlannerData.setTripStartDate, {
      tripId,
      from: START,
      to: START,
    });
    expect((await eves())[0].startDate).toBeUndefined();
    await t.mutation(api.tripPlannerData.setTripStartDate, {
      tripId,
      from: START,
      to: "2026-10-03",
    });
    expect((await eves()).map((eve) => eve.startDate)).toEqual([
      START,
      "2026-09-12",
    ]);
  });

  it("holds an older undated reminder queued for the old date instead of sending it", async () => {
    vi.stubEnv("SAVE_REMINDERS_ENABLED", "true");
    const { base, t, tripId, userId, eves } = await dated();
    const reminderId = await base.run(async (ctx) => {
      await ctx.db.insert("tripStops", {
        tripId,
        userId,
        day: 1,
        order: 9,
        source: "save",
        name: "Saved",
        lat: LISBON.lat,
        lng: LISBON.lng,
      });
      return await ctx.db.insert("tripEveReminders", {
        userId,
        tripId,
        createdAt: Date.now(),
        deliveryStatus: "pending",
        deliveryNextAttemptAt: Date.now(),
      });
    });
    await t.mutation(api.tripPlannerData.setTripStartDate, {
      tripId,
      from: START,
      to: "2026-10-03",
    });
    expect(
      await base.mutation(internal.notificationDelivery.claimTripEve, {
        reminderId,
      }),
    ).toBeNull();
    expect(await eves()).toMatchObject([
      { startDate: START, deliveryStatus: "pending" },
    ]);
    expect((await eves())[0].deliveryAttempts).toBeUndefined();
  });
});

describe("setTripCover", () => {
  it("sets a cover photo on a trip, and clears it", async () => {
    const { t, tripId } = await setup(TRIP);
    const cover = "/9j/4AAQSkZJRg==";
    await t.mutation(api.tripPlannerData.setTripCover, { tripId, cover });
    expect(
      (await t.query(api.tripPlannerData.getTripPlan, { tripId }))?.cover,
    ).toBe(cover);
    await t.mutation(api.tripPlannerData.setTripCover, { tripId });
    expect(
      (await t.query(api.tripPlannerData.getTripPlan, { tripId }))?.cover,
    ).toBeUndefined();
  });

  it("refuses a cover that is not a small JPEG", async () => {
    const { t, tripId } = await setup(TRIP);
    await expect(
      t.mutation(api.tripPlannerData.setTripCover, {
        tripId,
        cover: "iVBORw0KGgo=",
      }),
    ).rejects.toThrow("Invalid cover");
    await expect(
      t.mutation(api.tripPlannerData.setTripCover, {
        tripId,
        cover: "/9j/" + "A".repeat(96_000),
      }),
    ).rejects.toThrow("Invalid cover");
  });
});

function fakeApple() {
  return vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname === "/v1/token") {
      return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
    }
    if (url.pathname === "/v1/geocode") {
      return Response.json({
        results: [{ coordinate: { latitude: 38.72, longitude: -9.14 } }],
      });
    }
    const q = url.searchParams.get("q") ?? "";
    return Response.json({
      results: [
        {
          name: `${q} Lisbon`,
          id: "A-near",
          poiCategory: "Cafe",
          structuredAddress: { locality: "Lisbon", subLocality: "Chiado" },
          coordinate: { latitude: 38.71, longitude: -9.142 },
        },
        {
          name: `${q} Porto`,
          id: "A-far",
          poiCategory: "Cafe",
          coordinate: { latitude: 41.1579, longitude: -8.6291 },
        },
      ],
    });
  });
}

describe("searchTripPlaces", () => {
  it("searches Apple near the trip and drops far results", async () => {
    await stubAppleMapsEnv();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { t, tripId } = await setup(TRIP);
    const result = await t.action(api.tripPlanner.searchTripPlaces, {
      tripId,
      query: "pastel de nata",
    });
    expect(result).toEqual({
      available: true,
      places: [
        {
          name: "pastel de nata Lisbon",
          lat: 38.71,
          lng: -9.142,
          appleId: "A-near",
          category: "Cafe",
          area: "Chiado",
        },
      ],
    });
    const search = fetchMock.mock.calls
      .map(([input]) => new URL(input))
      .find((url) => url.pathname === "/v1/search");
    expect(search?.searchParams.get("searchLocation")).toBe(
      `${LISBON.lat},${LISBON.lng}`,
    );
  });

  it("sends Apple nothing for a short query or a declined account", async () => {
    await stubAppleMapsEnv();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { base, t, tripId, userId } = await setup(TRIP);
    expect(
      await t.action(api.tripPlanner.searchTripPlaces, {
        tripId,
        query: " a ",
      }),
    ).toEqual({ available: true, places: [] });
    await base.run((ctx) => setTestConsent(ctx, userId, "declined"));
    expect(
      await t.action(api.tripPlanner.searchTripPlaces, {
        tripId,
        query: "coffee",
      }),
    ).toEqual({ available: false, places: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers unavailable without the Maps key", async () => {
    const { t, tripId } = await setup(TRIP);
    expect(
      await t.action(api.tripPlanner.searchTripPlaces, {
        tripId,
        query: "coffee",
      }),
    ).toEqual({ available: false, places: [] });
  });

  it("refuses an account without Pro", async () => {
    const { t, tripId } = await setup(TRIP, { pro: false });
    await expect(
      t.action(api.tripPlanner.searchTripPlaces, { tripId, query: "coffee" }),
    ).rejects.toMatchObject({ data: { code: "pro_required" } });
  });
});

const PARIS_STAY = { name: "Hotel du Louvre", lat: 48.8625, lng: 2.3355 };

async function countryTrip(stay?: typeof PARIS_STAY) {
  const base = newConvexTest();
  const user = await signedInUser(base, { pro: true });
  const itemId = await base.run((ctx) =>
    insertSave(ctx, {
      userId: user.userId,
      type: "link",
      status: "ready",
      title: "France food",
      cities: ["Paris", "Lyon"],
      places: ["Du Pain et des Idées", "Paul Bocuse"],
      placePins: [
        {
          name: "Du Pain et des Idées",
          lat: 48.8717,
          lng: 2.3632,
          city: "Paris",
        },
        { name: "Paul Bocuse", lat: 45.8164, lng: 4.8495, city: "Lyon" },
      ],
      url: "https://www.tiktok.com/@someone/video/9",
      tags: ["food"],
      searchText: "France food",
    }),
  );
  const tripId = await user.t.mutation(api.tripPlannerData.createBlankTrip, {
    name: "France",
    countries: ["FR"],
    city: "",
    dayCount: 2,
    ...(stay ? { stay } : {}),
  });
  return { base, ...user, itemId, tripId };
}

describe("a trip with no base city", () => {
  it("finds saves near the stay for From your saves and adding a stop", async () => {
    const { t, itemId, tripId } = await countryTrip(PARIS_STAY);
    expect(
      (await t.query(api.tripPlannerData.tripSavePlaces, { tripId })).map(
        (place) => place.name,
      ),
    ).toEqual(["Du Pain et des Idées"]);
    await expect(
      t.mutation(api.tripPlannerData.addTripStop, {
        tripId,
        day: 2,
        place: { kind: "save", itemId, name: "Paul Bocuse" },
      }),
    ).rejects.toThrow("Place not found");
    expect(await layout(t, tripId)).toEqual({
      days: [[], []],
      unplanned: [],
    });
  });

  it("accepts a nearby saved place picked before any fill", async () => {
    const { t, itemId, tripId } = await countryTrip(PARIS_STAY);
    await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 2,
      place: { kind: "save", itemId, name: "Du Pain et des Idées" },
    });
    expect(await layout(t, tripId)).toEqual({
      days: [[], ["Du Pain et des Idées"]],
      unplanned: [],
    });
  });

  it("anchors saved picks and added saves on the trip's own stops when it has no stay", async () => {
    const { t, itemId, tripId } = await countryTrip();
    await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 1,
      place: {
        kind: "search",
        place: { name: "Louvre", lat: 48.8606, lng: 2.3376 },
      },
    });
    await expect(
      t.mutation(api.tripPlannerData.addTripStop, {
        tripId,
        day: 2,
        place: { kind: "save", itemId, name: "Paul Bocuse" },
      }),
    ).rejects.toThrow("Place not found");
    const picked = await t.mutation(api.tripPlannerData.addTripStop, {
      tripId,
      day: 2,
      place: { kind: "save", itemId, name: "Du Pain et des Idées" },
    });
    await expect(
      t.mutation(api.tripPlannerData.addTripStop, {
        tripId,
        day: 1,
        place: { kind: "save", itemId, name: "Paul Bocuse" },
      }),
    ).rejects.toThrow("Place not found");
    expect(
      await t.mutation(api.tripPlannerData.addTripStop, {
        tripId,
        day: 1,
        index: 0,
        place: { kind: "save", itemId, name: "Du Pain et des Idées" },
      }),
    ).toBe(picked);
    expect(await layout(t, tripId)).toEqual({
      days: [["Du Pain et des Idées", "Louvre"], []],
      unplanned: [],
    });
  });

  it("offers no saves while the trip has no stay or stops to anchor it", async () => {
    const { t, tripId } = await countryTrip();
    expect(
      await t.query(api.tripPlannerData.tripSavePlaces, { tripId }),
    ).toEqual([]);
  });
});

describe("searching a new blank trip", () => {
  function searched(fetchMock: ReturnType<typeof fakeApple>) {
    const urls = fetchMock.mock.calls.map(([input]) => new URL(input));
    const search = urls.find((url) => url.pathname === "/v1/search");
    return {
      geocoded: urls.some((url) => url.pathname === "/v1/geocode"),
      near: search?.searchParams.get("searchLocation") ?? null,
      countries: search?.searchParams.get("limitToCountries") ?? null,
    };
  }

  it("searches near the stay before the first stop", async () => {
    await stubAppleMapsEnv();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { t, tripId } = await countryTrip(PARIS_STAY);
    await t.action(api.tripPlanner.searchTripPlaces, {
      tripId,
      query: "croissant",
    });
    expect(searched(fetchMock)).toEqual({
      geocoded: false,
      near: `${PARIS_STAY.lat},${PARIS_STAY.lng}`,
      countries: "FR",
    });
  });

  it("searches near the base city when there is no stay yet", async () => {
    await stubAppleMapsEnv();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { t } = await setup([]);
    const tripId = await t.mutation(api.tripPlannerData.createBlankTrip, {
      name: "Portugal",
      countries: ["PT"],
      city: "Lisbon",
      dayCount: 2,
    });
    await t.action(api.tripPlanner.searchTripPlaces, {
      tripId,
      query: "pastel de nata",
    });
    expect(searched(fetchMock)).toEqual({
      geocoded: true,
      near: "38.72,-9.14",
      countries: "PT",
    });
  });

  it("searches the whole country when no city or stay was chosen", async () => {
    await stubAppleMapsEnv();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { t, tripId } = await countryTrip();
    await t.action(api.tripPlanner.searchTripPlaces, {
      tripId,
      query: "croissant",
    });
    expect(searched(fetchMock)).toEqual({
      geocoded: false,
      near: null,
      countries: "FR",
    });
  });
});

describe("listTripsStarting", () => {
  it("returns the person's trips starting in the range, without covers", async () => {
    const { t, userId } = await setup(TRIP);
    const trip = (startDate?: string) => ({
      userId,
      city: "Porto",
      dayCount: 2,
      pace: "balanced" as const,
      interests: [],
      stopCount: 0,
      savedCount: 0,
      cover: "photo",
      ...(startDate ? { startDate } : {}),
    });
    const inside = await t.run(async (ctx) => {
      await ctx.db.insert("tripPlans", trip("2026-11-01"));
      await ctx.db.insert("tripPlans", trip("2026-12-01"));
      await ctx.db.insert("tripPlans", trip());
      return await ctx.db.insert("tripPlans", trip("2026-11-17"));
    });
    expect(
      await t.query(api.tripPlannerData.listTripsStarting, {
        from: "2026-11-04",
        to: "2026-11-21",
      }),
    ).toEqual([
      { _id: inside, city: "Porto", startDate: "2026-11-17", dayCount: 2 },
    ]);
  });
});

describe("createBlankTrip with an operation id", () => {
  const blank = (operationId?: string) => ({
    name: "Portugal",
    countries: ["PT"],
    dayCount: 2,
    ...(operationId !== undefined ? { operationId } : {}),
  });
  const trips = (base: TestBackend, userId: Id<"users">) =>
    base.run(async (ctx) =>
      (
        await ctx.db
          .query("tripPlans")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect()
      ).map((trip) => trip._id),
    );

  it("makes one trip for a repeated id and a new one for each other call", async () => {
    const base = newConvexTest();
    const { t, userId } = await signedInUser(base, { pro: true });
    const create = (operationId?: string) =>
      t.mutation(api.tripPlannerData.createBlankTrip, blank(operationId));
    const first = await create("operation-1");
    expect(await create("operation-1")).toBe(first);
    expect(await trips(base, userId)).toEqual([first]);
    const others = [
      await create("operation-2"),
      await create(),
      await create(),
    ];
    expect(new Set([first, ...others]).size).toBe(4);
    expect(
      await t.query(api.tripPlannerData.getTripPlan, { tripId: first }),
    ).toMatchObject({ name: "Portugal", days: [[], []] });
  });

  it("never returns another account's trip, keeps answering past the rate limit, and refuses a deleting account", async () => {
    const base = newConvexTest();
    const me = await signedInUser(base, { pro: true });
    const other = await signedInUser(base, { pro: true });
    const mine = await me.t.mutation(
      api.tripPlannerData.createBlankTrip,
      blank("operation-1"),
    );
    const theirs = await other.t.mutation(
      api.tripPlannerData.createBlankTrip,
      blank("operation-1"),
    );
    expect(theirs).not.toBe(mine);
    expect(await trips(base, other.userId)).toEqual([theirs]);
    await expect(async () => {
      for (let i = 0; i < 10; i++)
        await me.t.mutation(api.tripPlannerData.createBlankTrip, blank());
    }).rejects.toThrow();
    expect(
      await me.t.mutation(
        api.tripPlannerData.createBlankTrip,
        blank("operation-1"),
      ),
    ).toBe(mine);
    await base.run((ctx) => ctx.db.patch(me.userId, { deleting: true }));
    await expect(
      me.t.mutation(api.tripPlannerData.createBlankTrip, blank("operation-1")),
    ).rejects.toThrow("Not authenticated");
  });
  it("does not bring back a trip the user deleted", async () => {
    const base = newConvexTest();
    const { t, userId } = await signedInUser(base, { pro: true });
    const create = () =>
      t.mutation(api.tripPlannerData.createBlankTrip, blank("operation-1"));
    const made = await create();
    await t.mutation(api.tripPlannerData.deleteTripPlan, { tripId: made });
    expect(await create()).toBe(made);
    expect(await trips(base, userId)).toEqual([]);
  });
});
