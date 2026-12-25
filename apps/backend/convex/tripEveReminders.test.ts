// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { moveTripEves } from "./model/tripEve";
import {
  newConvexTest,
  rotateTokenDuringApnsRefusal,
  signedInUser,
} from "./test.setup";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const EVE = Date.parse("2026-09-25T12:30:00Z");
const START = "2026-09-26";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(EVE - 3 * DAY);
  vi.stubEnv("SAVE_REMINDERS_ENABLED", "true");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const json = (data: unknown) =>
  new Response(JSON.stringify({ data }), { status: 200 });

type StopSpec = [source: Doc<"tripStops">["source"], day: number];

async function setup({
  device = true,
  preferences = {},
  startDate = START,
  stops = [["save", 1]],
  createdAt = EVE - 3 * DAY,
  locale = "en",
  withPreferences = true,
  article = false,
  newerTrip = false,
  newerTripAt = createdAt,
  moreTrips = 0,
}: {
  device?: boolean;
  preferences?: Partial<Doc<"notificationPreferences">>;
  startDate?: string | null;
  stops?: StopSpec[];
  createdAt?: number;
  locale?: string;
  withPreferences?: boolean;
  article?: boolean;
  newerTrip?: boolean;
  newerTripAt?: number;
  moreTrips?: number;
} = {}) {
  const t = newConvexTest();
  vi.setSystemTime(EVE - 10 * DAY);
  const { t: user, userId } = await signedInUser(t);
  if (article)
    await t.run((ctx) =>
      ctx.db.insert("items", {
        userId,
        status: "ready",
        tags: [],
        searchText: "",
        type: "link",
        title: "Why bread rises",
        content: "A long read about yeast.",
      }),
    );
  vi.setSystemTime(createdAt);
  const tripId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("tripPlans", {
      userId,
      city: "Lisbon",
      ...(startDate !== null ? { startDate } : {}),
      dayCount: 2,
      pace: "balanced",
      interests: [],
      stopCount: stops.length,
      savedCount: stops.length,
    });
    for (const [index, [source, day]] of stops.entries())
      await ctx.db.insert("tripStops", {
        tripId: id,
        userId,
        day,
        order: index,
        source,
        name: `Place ${index}`,
        lat: 38.7,
        lng: -9.1,
      });
    return id;
  });
  vi.setSystemTime(newerTripAt);
  const insertTrip = () =>
    t.run(async (ctx) => {
      const id = await ctx.db.insert("tripPlans", {
        userId,
        city: "Porto",
        startDate: START,
        dayCount: 2,
        pace: "balanced",
        interests: [],
        stopCount: 1,
        savedCount: 1,
      });
      await ctx.db.insert("tripStops", {
        tripId: id,
        userId,
        day: 1,
        order: 0,
        source: "save",
        name: "Place",
        lat: 38.7,
        lng: -9.1,
      });
      return id;
    });
  const newerTripId = newerTrip ? await insertTrip() : undefined;
  const moreTripIds = [];
  for (let index = 0; index < moreTrips; index++)
    moreTripIds.push(await insertTrip());
  vi.setSystemTime(EVE);
  await t.run(async (ctx) => {
    if (withPreferences)
      await ctx.db.insert("notificationPreferences", {
        userId,
        weeklyShelfEnabled: false,
        nextDigestAt: EVE + 7 * DAY,
        timezone: "Asia/Kolkata",
        updatedAt: EVE,
        ...preferences,
      });
    if (device)
      await ctx.db.insert("notificationDevices", {
        userId,
        token: "token-a",
        platform: "ios",
        locale,
        enabled: true,
        lastSeenAt: EVE,
      });
  });
  const prepare = (now = EVE) =>
    t.mutation(internal.notifications.prepareTripEve, { tripId, now });
  const rows = () =>
    t.run((ctx) => ctx.db.query("tripEveReminders").order("asc").collect());
  const jobs = (pattern: RegExp) =>
    t
      .run((ctx) => ctx.db.system.query("_scheduled_functions").collect())
      .then((all) => all.filter((job) => pattern.test(job.name)));
  return {
    t,
    user,
    userId,
    tripId,
    newerTripId,
    moreTripIds,
    prepare,
    rows,
    jobs,
  };
}

describe("choosing the trip eve push", () => {
  it("queues at 18:00 local the evening before, and not an hour earlier", async () => {
    const { prepare, rows, tripId, userId } = await setup();
    await prepare(EVE - HOUR);
    expect(await rows()).toEqual([]);
    await prepare();
    expect(await rows()).toMatchObject([
      { userId, tripId, createdAt: EVE, deliveryStatus: "pending" },
    ]);
  });

  it("queues exactly one push however often it is swept", async () => {
    const { prepare, rows, jobs } = await setup();
    await prepare();
    await prepare(EVE + 10 * 60 * 1000);
    await prepare(EVE + HOUR);
    expect(await rows()).toHaveLength(1);
    expect(await jobs(/notificationDelivery:sendTripEve/)).toHaveLength(1);
  });

  it.each([
    ["more than two hours late", { late: true }],
    ["a trip made after its eve", { createdAt: EVE + 1 }],
    ["a trip made that afternoon", { createdAt: EVE - 5 * HOUR }],
    ["an undated trip", { startDate: null }],
    ["no saved stops", { stops: [] }],
    [
      "only suggested stops",
      { stops: [["suggested", 1]] satisfies StopSpec[] },
    ],
    [
      "only added stops and an unplanned save",
      {
        stops: [
          ["added", 1],
          ["save", 0],
        ] satisfies StopSpec[],
      },
    ],
    ["reminders turned off", { preferences: { remindersEnabled: false } }],
    ["no device", { device: false }],
    ["no preferences row", { withPreferences: false }],
  ] as const)("sends nothing for %s", async (_name, options) => {
    const { late, ...rest } = options as { late?: boolean } & Parameters<
      typeof setup
    >[0];
    const { prepare, rows } = await setup(rest);
    await prepare(late ? EVE + 2 * HOUR : EVE);
    expect(await rows()).toEqual([]);
  });

  it("sends nothing while the server switch is off", async () => {
    const { prepare, rows, t } = await setup();
    vi.stubEnv("SAVE_REMINDERS_ENABLED", "false");
    await prepare();
    await t.mutation(internal.notifications.prepareDueTripEves, { now: EVE });
    expect(await rows()).toEqual([]);
  });

  it("counts a list stop as a saved place", async () => {
    const { prepare, rows } = await setup({ stops: [["list", 2]] });
    await prepare();
    expect(await rows()).toHaveLength(1);
  });

  it.each([
    [299, 1],
    [300, 0],
  ])(
    "with %i suggested stops planned before the saved one, queues %i push",
    async (suggested, pushes) => {
      const { prepare, rows } = await setup({
        stops: [
          ...Array.from(
            { length: suggested },
            (): StopSpec => ["suggested", 1],
          ),
          ["save", 2],
        ],
      });
      await prepare();
      expect(await rows()).toHaveLength(pushes);
    },
  );

  it("sends one push when two trips start the same day, for the newest, whichever runs first", async () => {
    const {
      t,
      newerTripId: newer,
      prepare,
      rows,
    } = await setup({ newerTrip: true });
    await prepare();
    expect(await rows()).toEqual([]);
    await t.mutation(internal.notifications.prepareTripEve, {
      tripId: newer!,
      now: EVE,
    });
    await prepare();
    expect(await rows()).toMatchObject([{ tripId: newer }]);
  });

  it("lets the older trip push when the newer one has no saved stops", async () => {
    const {
      t,
      tripId,
      newerTripId: newer,
      prepare,
      rows,
    } = await setup({ newerTrip: true });
    await t.run(async (ctx) => {
      const stops = await ctx.db
        .query("tripStops")
        .withIndex("by_trip_and_day", (q) => q.eq("tripId", newer!))
        .collect();
      await Promise.all(stops.map((stop) => ctx.db.delete(stop._id)));
    });
    await prepare();
    expect(await rows()).toMatchObject([{ tripId }]);
  });

  it("lets the older trip push when the newer one was made that afternoon", async () => {
    const { tripId, prepare, rows } = await setup({
      newerTrip: true,
      newerTripAt: EVE - 5 * HOUR,
    });
    await prepare();
    expect(await rows()).toMatchObject([{ tripId }]);
  });

  it("does not stack on a save reminder sent earlier that day", async () => {
    const { t, userId, prepare, rows } = await setup({ article: true });
    await t.run(async (ctx) => {
      const item = await ctx.db.query("items").first();
      await ctx.db.insert("saveReminders", {
        userId,
        itemId: item!._id,
        kind: "read",
        createdAt: EVE - HOUR,
        deliveryStatus: "complete",
      });
    });
    await prepare();
    expect(await rows()).toEqual([]);
  });

  it("is not held by a save reminder that failed, or one from the day before", async () => {
    const { t, userId, prepare, rows } = await setup({ article: true });
    await t.run(async (ctx) => {
      const item = await ctx.db.query("items").first();
      await ctx.db.insert("saveReminders", {
        userId,
        itemId: item!._id,
        kind: "read",
        createdAt: EVE - HOUR,
        deliveryStatus: "failed",
      });
      await ctx.db.insert("saveReminders", {
        userId,
        itemId: item!._id,
        kind: "read",
        createdAt: EVE - 21 * HOUR,
        deliveryStatus: "complete",
      });
    });
    await prepare();
    expect(await rows()).toHaveLength(1);
  });

  it("sweeps only trips starting within the days around now", async () => {
    const { t, tripId, userId } = await setup();
    const farId = await t.run((ctx) =>
      ctx.db.insert("tripPlans", {
        userId,
        city: "Porto",
        startDate: "2026-10-30",
        dayCount: 2,
        pace: "balanced",
        interests: [],
        stopCount: 0,
        savedCount: 0,
      }),
    );
    await t.mutation(internal.notifications.prepareDueTripEves, { now: EVE });
    const queued = (
      await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      )
    )
      .filter((job) => job.name.includes("prepareTripEve"))
      .map((job) => (job.args[0] as { tripId: Id<"tripPlans"> }).tripId);
    expect(queued).toEqual([tripId]);
    expect(queued).not.toContain(farId);
  });
});

describe("delivering the trip eve push", () => {
  async function queued(options: Parameters<typeof setup>[0] = {}) {
    const context = await setup(options);
    await context.prepare();
    const [reminder] = await context.rows();
    return { ...context, reminder };
  }

  const send = (
    t: Awaited<ReturnType<typeof queued>>["t"],
    reminderId: Id<"tripEveReminders">,
  ) => t.action(internal.notificationDelivery.sendTripEve, { reminderId });

  it("names the city and the saved places, and opens the trip", async () => {
    const { t, reminder, tripId } = await queued({
      stops: [
        ["save", 1],
        ["save", 1],
        ["list", 2],
        ["save", 2],
        ["save", 2],
        ["save", 2],
        ["suggested", 2],
      ],
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", fetchMock);
    await send(t, reminder._id);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual([
      {
        to: "token-a",
        collapseId: reminder._id,
        tag: reminder._id,
        title: "Your Lisbon trip is tomorrow",
        body: "You saved 6 places to go.",
        data: {
          url: `/trip-plan/${tripId}`,
          kind: "trip_eve",
          notificationId: reminder._id,
        },
        sound: "default",
        channelId: "save-reminders",
      },
    ]);
  });

  it("keeps a phone whose native token changed while the push was refused", async () => {
    const { t, reminder } = await queued();
    const enabled = await rotateTokenDuringApnsRefusal(t);
    await send(t, reminder._id);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      "https://api.push.apple.com/3/device/old-native-token",
    ]);
    expect(await enabled()).toBe(true);
  });

  it("keeps that phone when the trip date also moved during the refusal", async () => {
    const { t, tripId, reminder } = await queued();
    const enabled = await rotateTokenDuringApnsRefusal(t);
    const refuse = fetch;
    const moveThenRefuse = vi.fn<typeof fetch>(async (...request) => {
      await t.run((ctx) => ctx.db.patch(tripId, { startDate: "2026-10-30" }));
      return refuse(...request);
    });
    vi.stubGlobal("fetch", moveThenRefuse);
    await send(t, reminder._id);
    expect(moveThenRefuse.mock.calls.map(([url]) => url)).toEqual([
      "https://api.push.apple.com/3/device/old-native-token",
    ]);
    expect(await enabled()).toBe(true);
  });

  it("names the device's registration in the trip eve push", async () => {
    const { t, reminder, tripId } = await queued({
      stops: [
        ["save", 1],
        ["save", 2],
      ],
    });
    await t.run(async (ctx) => {
      const device = await ctx.db.query("notificationDevices").unique();
      await ctx.db.patch(device!._id, { registrationId: "REG-A" });
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", fetchMock);
    await send(t, reminder._id);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)[0].data).toEqual({
      url: `/trip-plan/${tripId}`,
      kind: "trip_eve",
      notificationId: reminder._id,
      registrationId: "REG-A",
    });
  });

  it("records one send event once the receipt settles", async () => {
    const { t, reminder, userId } = await queued({
      stops: [
        ["save", 1],
        ["save", 2],
      ],
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(json([{ status: "ok", id: "ticket-a" }]))
        .mockResolvedValue(json({ "ticket-a": { status: "ok" } })),
    );
    await send(t, reminder._id);
    const row = await t.run((ctx) => ctx.db.get(reminder._id));
    vi.setSystemTime(row!.deliveryNextAttemptAt!);
    await send(t, reminder._id);
    await send(t, reminder._id);
    const telemetry = (
      await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      )
    ).filter((job) => job.name.includes("captureNotification"));
    expect(telemetry).toHaveLength(1);
    expect(telemetry[0].args[0]).toMatchObject({
      userId,
      notificationId: reminder._id,
      kind: "trip_eve",
      itemCount: 2,
      delivered: true,
    });
  });

  it("uses the singular for one place", async () => {
    const { t, reminder } = await queued();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", fetchMock);
    await send(t, reminder._id);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)[0].body).toBe(
      "You saved 1 place to go.",
    );
  });

  it("speaks the device's language", async () => {
    const { t, reminder } = await queued({
      locale: "fr",
      stops: [
        ["save", 1],
        ["save", 1],
      ],
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", fetchMock);
    await send(t, reminder._id);
    const [message] = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(message).toMatchObject({
      title: "Votre voyage à Lisbon est demain",
      body: "Vous avez enregistré 2 lieux à visiter.",
      data: { kind: "trip_eve" },
    });
  });

  it("closes without a push when the trip was deleted after it was queued", async () => {
    const { t, reminder, tripId } = await queued();
    await t.run(async (ctx) => {
      for (const stop of await ctx.db.query("tripStops").collect())
        await ctx.db.delete(stop._id);
      await ctx.db.delete(tripId);
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await send(t, reminder._id);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "failed",
      deliveryError: "no_items",
    });
  });

  it("closes without a push when every saved stop was removed", async () => {
    const { t, reminder } = await queued();
    await t.run(async (ctx) => {
      for (const stop of await ctx.db.query("tripStops").collect())
        await ctx.db.patch(stop._id, { day: 0 });
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await send(t, reminder._id);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "failed",
      deliveryError: "no_items",
    });
  });

  it("closes without a push once the user turns reminders off", async () => {
    const { t, reminder, userId } = await queued();
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("notificationPreferences")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      await ctx.db.patch(row!._id, { remindersEnabled: false });
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await send(t, reminder._id);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "failed",
      deliveryError: "notifications_disabled",
    });
  });

  it("gives up before the evening is over, so tomorrow never arrives on the day", async () => {
    const { t, reminder, rows } = await queued();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.setSystemTime(reminder.createdAt + 3 * HOUR);
    await send(t, reminder._id);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await rows()).toMatchObject([
      { deliveryStatus: "failed", deliveryError: "expired" },
    ]);
  });

  it("is picked up again by recovery when a send never finished", async () => {
    const { t, reminder } = await queued();
    await t.mutation(internal.notificationDelivery.recover, {});
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(
      jobs.filter((job) => job.name.includes("sendTripEve")).length,
    ).toBeGreaterThanOrEqual(2);
    expect(reminder.deliveryStatus).toBe("pending");
  });
});

describe("sharing the budget with save reminders", () => {
  async function withSaves(options: Parameters<typeof setup>[0] = {}) {
    const context = await setup({ article: true, ...options });
    const remind = async (now: number) => {
      vi.setSystemTime(now);
      await context.t.run(async (ctx) => {
        const row = await ctx.db
          .query("notificationPreferences")
          .withIndex("by_user", (q) => q.eq("userId", context.userId))
          .unique();
        await ctx.db.patch(row!._id, { nextReminderAt: now });
      });
      await context.t.mutation(internal.notifications.prepareSaveReminder, {
        userId: context.userId,
        now,
      });
      return context.t.run((ctx) => ctx.db.query("saveReminders").collect());
    };
    return { ...context, remind };
  }

  it("holds a save reminder due within 20 hours before the eve", async () => {
    const { remind } = await withSaves();
    expect(await remind(EVE - 19 * HOUR)).toEqual([]);
  });

  it("lets a save reminder go earlier than that", async () => {
    const { remind } = await withSaves();
    expect(await remind(EVE - 21 * HOUR)).toHaveLength(1);
  });

  it("holds the evening of the eve, and waits 20 hours after the push", async () => {
    const { remind, prepare } = await withSaves();
    await prepare();
    expect(await remind(EVE + 10 * HOUR)).toEqual([]);
    expect(await remind(EVE + 21 * HOUR)).toHaveLength(1);
  });

  it("reports the saved places when a sent push expires", async () => {
    const { prepare, rows, t, jobs } = await setup();
    await prepare();
    const [row] = await rows();
    await t.run((ctx) =>
      ctx.db.patch(row._id, {
        createdAt: EVE - 4 * HOUR,
        deliveryNextAttemptAt: EVE - HOUR,
        deliveryRecipients: [
          {
            token: "token-a",
            locale: "en",
            state: "receipt",
            ticketId: "ticket-a",
          },
        ],
      }),
    );
    await t.mutation(internal.notificationDelivery.claimTripEve, {
      reminderId: row._id,
    });
    const [job] = await jobs(/captureNotification/);
    expect(job.args[0]).toMatchObject({ itemCount: 1 });
  });

  it("is not held by a trip with no saved stops", async () => {
    const { remind, t, tripId } = await withSaves();
    await t.run(async (ctx) => {
      const stops = await ctx.db
        .query("tripStops")
        .withIndex("by_trip_and_day", (q) => q.eq("tripId", tripId))
        .collect();
      await Promise.all(stops.map((stop) => ctx.db.delete(stop._id)));
    });
    expect(await remind(EVE - 10 * HOUR)).toHaveLength(1);
  });

  it("counts every trip push of the last week against the weekly limit", async () => {
    const { remind, t, userId, tripId } = await withSaves();
    await t.run(async (ctx) => {
      for (const daysAgo of [6, 5, 4, 3])
        await ctx.db.insert("tripEveReminders", {
          userId,
          tripId,
          createdAt: EVE - 21 * HOUR - daysAgo * DAY,
          deliveryStatus: "complete",
        });
    });
    expect(await remind(EVE - 21 * HOUR)).toEqual([]);
  });

  it.each([
    [299, 0],
    [300, 1],
  ])(
    "with %i suggested stops planned before the saved one, lets %i save reminder through",
    async (suggested, sent) => {
      const { remind } = await withSaves({
        stops: [
          ...Array.from(
            { length: suggested },
            (): StopSpec => ["suggested", 1],
          ),
          ["save", 2],
        ],
      });
      expect(await remind(EVE - 19 * HOUR)).toHaveLength(sent);
    },
  );

  it("is held by a coming trip behind a newer one whose eve has passed", async () => {
    const { remind, t, userId } = await withSaves();
    await t.run(async (ctx) => {
      const tripId = await ctx.db.insert("tripPlans", {
        userId,
        city: "Porto",
        startDate: "2026-09-20",
        dayCount: 2,
        pace: "balanced",
        interests: [],
        stopCount: 1,
        savedCount: 1,
      });
      await ctx.db.insert("tripStops", {
        tripId,
        userId,
        day: 1,
        order: 0,
        source: "save",
        name: "Place",
        lat: 41.1,
        lng: -8.6,
      });
    });
    expect(await remind(EVE - 19 * HOUR)).toEqual([]);
    expect(await remind(EVE - 21 * HOUR)).toHaveLength(1);
  });

  it("is not held by a trip that will never push", async () => {
    const { remind, t, userId } = await withSaves();
    await t.run(async (ctx) => {
      const trips = await ctx.db
        .query("tripPlans")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect();
      for (const trip of trips)
        await ctx.db.patch(trip._id, { startDate: undefined });
    });
    expect(await remind(EVE - 10 * HOUR)).toHaveLength(1);
  });
});

describe("account deletion", () => {
  it("drains the push rows with the account", async () => {
    const { t, prepare, rows, user } = await setup();
    await prepare();
    expect(await rows()).toHaveLength(1);
    await user.mutation(api.users.deleteCurrentUserAccount, {});
    await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect(await rows()).toEqual([]);
  });
});

describe("moving a trip's start date", () => {
  const MOVED = "2026-09-27";
  const LEASE = 5 * 60 * 1000;

  async function dated(options: Parameters<typeof setup>[0] = {}) {
    const context = await setup(options);
    const moveTo = (startDate: string) =>
      context.t.run((ctx) => ctx.db.patch(context.tripId, { startDate }));
    const sendAt = async (at: number, reminderId: Id<"tripEveReminders">) => {
      vi.setSystemTime(at);
      await context.t.action(internal.notificationDelivery.sendTripEve, {
        reminderId,
      });
    };
    const provider = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-x" }]));
    vi.stubGlobal("fetch", provider);
    const sentTo = () =>
      provider.mock.calls.map((call) =>
        JSON.parse(call[1].body).map(
          (message: { to: string; collapseId: string }) => [
            message.to,
            message.collapseId,
          ],
        ),
      );
    return { ...context, moveTo, sendAt, provider, sentTo };
  }

  it("stamps the reminder with the date it was queued for", async () => {
    const { prepare, rows } = await dated();
    await prepare();
    expect(await rows()).toMatchObject([{ startDate: START }]);
  });

  it.each([
    ["sent", { deliveryStatus: "complete" as const, deliveryAttempts: 1 }],
    ["closed unsent", { deliveryStatus: "failed" as const }],
    ["still pending", { deliveryStatus: "pending" as const }],
  ])(
    "keeps an unmoved trip at one reminder after a time zone change when an older undated one was %s",
    async (_, state) => {
      const { t, tripId, userId, prepare, rows } = await dated();
      await t.run(async (ctx) => {
        await ctx.db.insert("tripEveReminders", {
          userId,
          tripId,
          createdAt: EVE,
          ...state,
        });
        const preferences = await ctx.db
          .query("notificationPreferences")
          .unique();
        await ctx.db.patch(preferences!._id, {
          timezone: "America/Los_Angeles",
        });
      });
      const laEve = Date.parse("2026-09-26T01:00:00Z");
      await prepare(laEve);
      await prepare(laEve + HOUR);
      expect(await rows()).toHaveLength(1);
    },
  );

  it("queues in the new time zone when no reminder exists yet", async () => {
    const { t, prepare, rows } = await dated();
    await t.run(async (ctx) => {
      const preferences = await ctx.db
        .query("notificationPreferences")
        .unique();
      await ctx.db.patch(preferences!._id, { timezone: "America/Los_Angeles" });
    });
    await prepare(Date.parse("2026-09-26T01:00:00Z"));
    expect(await rows()).toHaveLength(1);
  });

  it("holds a queued reminder without sending once the date moves, then lets it expire", async () => {
    const { prepare, rows, moveTo, sendAt, provider } = await dated();
    await prepare();
    const [queued] = await rows();
    await moveTo(MOVED);
    await sendAt(EVE + 1000, queued._id);
    expect(provider).not.toHaveBeenCalled();
    expect(await rows()).toMatchObject([
      {
        deliveryStatus: "pending",
        deliveryNextAttemptAt: EVE + 1000 + LEASE,
      },
    ]);
    expect((await rows())[0].deliveryAttempts).toBeUndefined();
    await sendAt(EVE + 3 * HOUR, queued._id);
    expect(provider).not.toHaveBeenCalled();
    expect(await rows()).toMatchObject([
      { deliveryStatus: "failed", deliveryError: "expired" },
    ]);
  });

  it("gives the new date its own reminder", async () => {
    const { prepare, rows, moveTo } = await dated();
    await prepare();
    await moveTo(MOVED);
    await prepare(EVE + DAY);
    expect(await rows()).toMatchObject([
      { startDate: START },
      { startDate: MOVED, createdAt: EVE + DAY },
    ]);
  });

  it("sends the same reminder once when the date moves away and back within the evening", async () => {
    const { prepare, rows, moveTo, sendAt, sentTo } = await dated();
    await prepare();
    const [queued] = await rows();
    await moveTo(MOVED);
    await sendAt(EVE + 1000, queued._id);
    await moveTo(START);
    await prepare(EVE + 30 * 60 * 1000);
    expect(await rows()).toHaveLength(1);
    await sendAt(EVE + 1000 + LEASE, queued._id);
    expect(sentTo()).toEqual([[["token-a", queued._id]]]);
  });

  it("holds a date whose reminder was already attempted, even after moving away and back", async () => {
    const { t, prepare, rows, moveTo, sendAt, sentTo } = await dated();
    await prepare();
    const [queued] = await rows();
    await sendAt(EVE + 1000, queued._id);
    await t.run((ctx) =>
      ctx.db.patch(queued._id, { deliveryStatus: "failed" }),
    );
    await moveTo(MOVED);
    await moveTo(START);
    await prepare(EVE + HOUR);
    expect(await rows()).toHaveLength(1);
    expect(sentTo()).toEqual([[["token-a", queued._id]]]);
  });

  it("holds a date reminded behind a newer reminder for another date", async () => {
    const { t, tripId, userId, prepare, rows } = await dated();
    await t.run(async (ctx) => {
      for (const startDate of [START, MOVED])
        await ctx.db.insert("tripEveReminders", {
          userId,
          tripId,
          startDate,
          createdAt: EVE - 2 * DAY,
          deliveryStatus: "failed",
        });
    });
    await prepare();
    expect(await rows()).toHaveLength(2);
  });

  it("after a partial send and a move away and back, sends only to the phone it missed", async () => {
    const { t, userId, prepare, rows, moveTo, sendAt, sentTo } = await dated();
    await t.run((ctx) =>
      ctx.db.insert("notificationDevices", {
        userId,
        token: "token-b",
        platform: "ios",
        locale: "en",
        enabled: true,
        lastSeenAt: EVE,
      }),
    );
    await prepare();
    const [queued] = await rows();
    await t.run((ctx) =>
      ctx.db.patch(queued._id, {
        deliveryAttempts: 1,
        deliverySentAt: EVE,
        deliveryNextAttemptAt: EVE,
        deliveryRecipients: [
          {
            token: "token-a",
            locale: "en",
            state: "delivered",
            ticketId: "ticket-a",
          },
          { token: "token-b", locale: "en", state: "pending" },
        ],
      }),
    );
    await moveTo(MOVED);
    await sendAt(EVE + 1000, queued._id);
    expect(sentTo()).toEqual([]);
    await moveTo(START);
    await sendAt(EVE + 1000 + LEASE, queued._id);
    expect(sentTo()).toEqual([[["token-b", queued._id]]]);
  });

  it("re-sends under the same collapse id after the provider accepted a send that never finished", async () => {
    const { t, prepare, rows, sendAt, sentTo } = await dated();
    await prepare();
    const [queued] = await rows();
    await sendAt(EVE + 1000, queued._id);
    await t.run((ctx) =>
      ctx.db.patch(queued._id, {
        deliveryStatus: "pending",
        deliveryAttempts: 1,
        deliveryNextAttemptAt: EVE + 1000 + LEASE,
        deliveryRecipients: [
          { token: "token-a", locale: "en", state: "pending" },
        ],
      }),
    );
    await sendAt(EVE + 1000 + LEASE, queued._id);
    expect(sentTo()).toEqual([
      [["token-a", queued._id]],
      [["token-a", queued._id]],
    ]);
  });

  it("does not re-send a send that never finished once the date has moved", async () => {
    const { t, prepare, rows, moveTo, sendAt, provider } = await dated();
    await prepare();
    const [queued] = await rows();
    vi.setSystemTime(EVE + 1000);
    await t.mutation(internal.notificationDelivery.claimTripEve, {
      reminderId: queued._id,
    });
    await moveTo(MOVED);
    await sendAt(EVE + 1000 + LEASE, queued._id);
    expect(provider).not.toHaveBeenCalled();
    expect(await rows()).toMatchObject([
      { deliveryStatus: "pending", deliveryAttempts: 1 },
    ]);
  });
});

describe("a held reminder", () => {
  const MOVED = "2026-09-27";
  const LEASE = 5 * 60 * 1000;

  it("sends nothing when a held reminder's receipt comes back with a retryable error, and reaches that phone once the date is back", async () => {
    const { t, prepare, rows } = await setup();
    await prepare();
    const [queued] = await rows();
    await t.run(async (ctx) => {
      await ctx.db.patch(queued._id, {
        deliveryAttempts: 1,
        deliverySentAt: EVE,
        deliveryNextAttemptAt: EVE,
        deliveryRecipients: [
          {
            token: "token-a",
            locale: "en",
            state: "receipt",
            ticketId: "ticket-a",
          },
        ],
      });
      const trip = await ctx.db.query("tripPlans").unique();
      await ctx.db.patch(trip!._id, { startDate: MOVED });
    });
    const provider = vi.fn().mockImplementation(async (url: string) =>
      url.endsWith("/getReceipts")
        ? json({
            "ticket-a": {
              status: "error",
              message: "rate",
              details: { error: "MessageRateExceeded" },
            },
          })
        : json([{ status: "ok", id: "ticket-a2" }]),
    );
    vi.stubGlobal("fetch", provider);
    vi.setSystemTime(EVE + 1000);
    await t.action(internal.notificationDelivery.sendTripEve, {
      reminderId: queued._id,
    });
    expect(provider.mock.calls.map(([url]) => url)).toEqual([
      expect.stringMatching(/getReceipts$/),
    ]);
    const [held] = await rows();
    expect(held.deliveryStatus).toBe("pending");
    expect(held.deliveryRecipients).toMatchObject([
      { token: "token-a", state: "pending" },
    ]);
    await t.run(async (ctx) => {
      const trip = await ctx.db.query("tripPlans").unique();
      await ctx.db.patch(trip!._id, { startDate: START });
    });
    vi.setSystemTime(held.deliveryNextAttemptAt! + LEASE);
    await t.action(internal.notificationDelivery.sendTripEve, {
      reminderId: queued._id,
    });
    const sends = provider.mock.calls.filter(([url]) =>
      String(url).endsWith("/send"),
    );
    expect(
      sends.map(([, init]) =>
        JSON.parse(init.body).map((message: { to: string }) => message.to),
      ),
    ).toEqual([["token-a"]]);
  });

  it("checks a held reminder again within minutes, so a date restored late in its window still sends", async () => {
    const { t, prepare, rows } = await setup();
    await prepare();
    const [queued] = await rows();
    const moveTrip = (startDate: string) =>
      t.run(async (ctx) => {
        const trip = await ctx.db.query("tripPlans").unique();
        await ctx.db.patch(trip!._id, { startDate });
      });
    const late = EVE + 165 * 60 * 1000;
    await t.run((ctx) =>
      ctx.db.patch(queued._id, {
        deliveryAttempts: 5,
        deliverySentAt: EVE,
        deliveryNextAttemptAt: late,
        deliveryRecipients: [
          {
            token: "token-a",
            locale: "en",
            state: "receipt",
            ticketId: "ticket-a",
          },
        ],
      }),
    );
    await moveTrip(MOVED);
    const provider = vi.fn().mockImplementation(async (url: string) =>
      url.endsWith("/getReceipts")
        ? json({
            "ticket-a": {
              status: "error",
              message: "rate",
              details: { error: "MessageRateExceeded" },
            },
          })
        : json([{ status: "ok", id: "ticket-a2" }]),
    );
    vi.stubGlobal("fetch", provider);
    vi.setSystemTime(late);
    await t.action(internal.notificationDelivery.sendTripEve, {
      reminderId: queued._id,
    });
    const [held] = await rows();
    expect(held.deliveryNextAttemptAt).toBeLessThanOrEqual(late + LEASE);
    vi.setSystemTime(late + 60 * 1000);
    await moveTrip(START);
    vi.setSystemTime(held.deliveryNextAttemptAt!);
    await t.action(internal.notificationDelivery.sendTripEve, {
      reminderId: queued._id,
    });
    expect(
      provider.mock.calls
        .filter(([url]) => String(url).endsWith("/send"))
        .map(([, init]) =>
          JSON.parse(init.body).map((message: { to: string }) => message.to),
        ),
    ).toEqual([["token-a"]]);
  });

  it("sends nothing when the trip's date moves while receipts are being checked", async () => {
    const { t, userId, prepare, rows } = await setup();
    await t.run((ctx) =>
      ctx.db.insert("notificationDevices", {
        userId,
        token: "token-b",
        platform: "ios",
        locale: "en",
        enabled: true,
        lastSeenAt: EVE,
      }),
    );
    await prepare();
    const [queued] = await rows();
    await t.run((ctx) =>
      ctx.db.patch(queued._id, {
        deliveryAttempts: 1,
        deliverySentAt: EVE,
        deliveryNextAttemptAt: EVE,
        deliveryRecipients: [
          {
            token: "token-a",
            locale: "en",
            state: "receipt",
            ticketId: "ticket-a",
          },
          { token: "token-b", locale: "en", state: "pending" },
        ],
      }),
    );
    const moveTrip = (startDate: string) =>
      t.run(async (ctx) => {
        const trip = await ctx.db.query("tripPlans").unique();
        await ctx.db.patch(trip!._id, { startDate });
      });
    const provider = vi.fn().mockImplementation(async (url: string) => {
      if (!url.endsWith("/getReceipts")) {
        return json([{ status: "ok", id: "ticket-b" }]);
      }
      await moveTrip(MOVED);
      return json({ "ticket-a": { status: "ok" } });
    });
    vi.stubGlobal("fetch", provider);
    vi.setSystemTime(EVE + 1000);
    await t.action(internal.notificationDelivery.sendTripEve, {
      reminderId: queued._id,
    });
    expect(provider.mock.calls.map(([url]) => url)).toEqual([
      expect.stringMatching(/getReceipts$/),
    ]);
    const [held] = await rows();
    expect(held.deliveryStatus).toBe("pending");
    expect(held.deliveryRecipients).toMatchObject([
      { token: "token-a", state: "delivered" },
      { token: "token-b", state: "pending" },
    ]);
    await moveTrip(START);
    vi.setSystemTime(held.deliveryNextAttemptAt! + LEASE);
    await t.action(internal.notificationDelivery.sendTripEve, {
      reminderId: queued._id,
    });
    expect(
      provider.mock.calls
        .filter(([url]) => String(url).endsWith("/send"))
        .map(([, init]) =>
          JSON.parse(init.body).map((message: { to: string }) => message.to),
        ),
    ).toEqual([["token-b"]]);
  });

  it.each([
    {
      outcome: "succeeds",
      native: "delivered",
      answer: () =>
        new Response(null, {
          status: 200,
          headers: { "apns-id": "apns-1" },
        }),
    },
    {
      outcome: "fails",
      native: "pending",
      answer: () => {
        throw new TypeError("network down");
      },
    },
  ])(
    "sends nothing through Expo when the trip's date moves while a direct send $outcome",
    async ({ native, answer }) => {
      const ec = await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        true,
        ["sign", "verify"],
      );
      const der = await crypto.subtle.exportKey("pkcs8", ec.privateKey);
      vi.stubEnv("APNS_KEY_ID", "APNSKEY1");
      vi.stubEnv("APNS_TEAM_ID", "TEAM123456");
      vi.stubEnv(
        "APNS_PRIVATE_KEY",
        `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der)))}\n-----END PRIVATE KEY-----\n`,
      );
      const { t, userId, prepare, rows } = await setup({ device: false });
      await t.run(async (ctx) => {
        await ctx.db.insert("notificationDevices", {
          userId,
          token: "token-native",
          nativeToken: "a1b2c3",
          nativeKind: "apns",
          registrationId: "native-registration",
          platform: "ios",
          locale: "en",
          enabled: true,
          lastSeenAt: EVE,
        });
        await ctx.db.insert("notificationDevices", {
          userId,
          token: "token-expo",
          platform: "android",
          locale: "en",
          enabled: true,
          lastSeenAt: EVE,
        });
      });
      const moveTrip = (startDate: string) =>
        t.run(async (ctx) => {
          const trip = await ctx.db.query("tripPlans").unique();
          await ctx.db.patch(trip!._id, { startDate });
        });
      const provider = vi.fn().mockImplementation(async (url: string) => {
        if (new URL(url).hostname === "exp.host")
          return json([{ status: "ok", id: "ticket-expo" }]);
        await moveTrip(MOVED);
        return answer();
      });
      vi.stubGlobal("fetch", provider);
      await prepare();
      const [queued] = await rows();
      await t.action(internal.notificationDelivery.sendTripEve, {
        reminderId: queued._id,
      });
      expect(
        provider.mock.calls.map(([url]) => new URL(String(url)).hostname),
      ).toEqual(["api.push.apple.com"]);
      const [held] = await rows();
      expect(held.deliveryStatus).toBe("pending");
      expect(held.deliveryRecipients).toMatchObject([
        { token: "token-native", state: native },
        { token: "token-expo", state: "pending" },
      ]);
    },
  );

  it("sends nothing natively when the trip's date moves while the provider token is fetched", async () => {
    const rsa = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    );
    const der = await crypto.subtle.exportKey("pkcs8", rsa.privateKey);
    vi.stubEnv(
      "FCM_SERVICE_ACCOUNT",
      JSON.stringify({
        project_id: "shelvr-test",
        client_email: "push@shelvr-test.iam.gserviceaccount.com",
        private_key: `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der)))}\n-----END PRIVATE KEY-----\n`,
      }),
    );
    const { t, userId, prepare, rows } = await setup({ device: false });
    await t.run((ctx) =>
      ctx.db.insert("notificationDevices", {
        userId,
        token: "token-native",
        nativeToken: "fcm-token",
        nativeKind: "fcm",
        registrationId: "native-registration",
        platform: "android",
        locale: "en",
        enabled: true,
        lastSeenAt: EVE,
      }),
    );
    const provider = vi.fn().mockImplementation(async (url: string) => {
      if (new URL(url).hostname === "oauth2.googleapis.com") {
        await t.run(async (ctx) => {
          const trip = await ctx.db.query("tripPlans").unique();
          await ctx.db.patch(trip!._id, { startDate: MOVED });
        });
        return new Response(
          JSON.stringify({ access_token: "google-token", expires_in: 3600 }),
          { status: 200 },
        );
      }
      return json([{ status: "ok", id: "ticket-expo" }]);
    });
    vi.stubGlobal("fetch", provider);
    await prepare();
    const [queued] = await rows();
    await t.action(internal.notificationDelivery.sendTripEve, {
      reminderId: queued._id,
    });
    expect(
      provider.mock.calls.map(([url]) => new URL(String(url)).hostname),
    ).toEqual(["oauth2.googleapis.com"]);
    const [held] = await rows();
    expect(held.deliveryStatus).toBe("pending");
    expect(held.deliveryRecipients).toMatchObject([
      { token: "token-native", state: "pending" },
    ]);
  });

  it("sends to a pending phone in the same pass when the date moves back while receipts are being checked", async () => {
    const { t, userId, prepare, rows } = await setup();
    await t.run((ctx) =>
      ctx.db.insert("notificationDevices", {
        userId,
        token: "token-b",
        platform: "ios",
        locale: "en",
        enabled: true,
        lastSeenAt: EVE,
      }),
    );
    await prepare();
    const [queued] = await rows();
    await t.run((ctx) =>
      ctx.db.patch(queued._id, {
        deliveryAttempts: 1,
        deliverySentAt: EVE,
        deliveryNextAttemptAt: EVE,
        deliveryRecipients: [
          {
            token: "token-a",
            locale: "en",
            state: "receipt",
            ticketId: "ticket-a",
          },
          { token: "token-b", locale: "en", state: "pending" },
        ],
      }),
    );
    const moveTrip = (startDate: string) =>
      t.run(async (ctx) => {
        const trip = await ctx.db.query("tripPlans").unique();
        await ctx.db.patch(trip!._id, { startDate });
      });
    await moveTrip(MOVED);
    const provider = vi.fn().mockImplementation(async (url: string) => {
      if (!url.endsWith("/getReceipts"))
        return json([{ status: "ok", id: "ticket-b" }]);
      await moveTrip(START);
      return json({ "ticket-a": { status: "ok" } });
    });
    vi.stubGlobal("fetch", provider);
    vi.setSystemTime(EVE + 1000);
    await t.action(internal.notificationDelivery.sendTripEve, {
      reminderId: queued._id,
    });
    expect((await rows())[0].deliveryRecipients).toMatchObject([
      { token: "token-a", state: "delivered" },
      { token: "token-b", state: "receipt" },
    ]);
  });

  it("checks receipts already owed while the date is moved, but sends to no pending phone", async () => {
    const { t, userId, prepare, rows } = await setup();
    await t.run((ctx) =>
      ctx.db.insert("notificationDevices", {
        userId,
        token: "token-b",
        platform: "ios",
        locale: "en",
        enabled: true,
        lastSeenAt: EVE,
      }),
    );
    await prepare();
    const [queued] = await rows();
    await t.run(async (ctx) => {
      await ctx.db.patch(queued._id, {
        deliveryAttempts: 1,
        deliverySentAt: EVE,
        deliveryNextAttemptAt: EVE,
        deliveryRecipients: [
          {
            token: "token-a",
            locale: "en",
            state: "receipt",
            ticketId: "ticket-a",
          },
          { token: "token-b", locale: "en", state: "pending" },
        ],
      });
      const trip = await ctx.db.query("tripPlans").unique();
      await ctx.db.patch(trip!._id, { startDate: MOVED });
    });
    const provider = vi
      .fn()
      .mockImplementation(async (url: string) =>
        url.endsWith("/getReceipts")
          ? json({ "ticket-a": { status: "ok" } })
          : json([{ status: "ok", id: "ticket-b" }]),
      );
    vi.stubGlobal("fetch", provider);
    vi.setSystemTime(EVE + 1000);
    await t.action(internal.notificationDelivery.sendTripEve, {
      reminderId: queued._id,
    });
    expect(provider.mock.calls.map(([url]) => url)).toEqual([
      expect.stringMatching(/getReceipts$/),
    ]);
    const [held] = await rows();
    expect(held.deliveryStatus).toBe("pending");
    expect(held.deliveryRecipients).toMatchObject([
      { token: "token-a", state: "delivered" },
      { token: "token-b", state: "pending" },
    ]);
    vi.setSystemTime(held.deliveryNextAttemptAt!);
    await t.action(internal.notificationDelivery.sendTripEve, {
      reminderId: queued._id,
    });
    expect(provider).toHaveBeenCalledTimes(1);
    await t.run(async (ctx) => {
      const trip = await ctx.db.query("tripPlans").unique();
      await ctx.db.patch(trip!._id, { startDate: START });
    });
    vi.setSystemTime(held.deliveryNextAttemptAt! + LEASE);
    await t.action(internal.notificationDelivery.sendTripEve, {
      reminderId: queued._id,
    });
    expect(provider).toHaveBeenCalledTimes(2);
    expect(
      JSON.parse(provider.mock.calls[1][1].body).map(
        (message: { to: string }) => message.to,
      ),
    ).toEqual(["token-b"]);
  });

  it.each([
    ["moved and never attempted", MOVED, 0, 2],
    ["moved after an attempt", MOVED, 1, 1],
    ["queued for its own date, not yet attempted", START, 0, 1],
  ])(
    "counts a reminder %s against another trip's eve correctly",
    async (_, startDate, attempts, expected) => {
      const { t, tripId, userId, newerTripId, rows } = await setup({
        newerTrip: true,
      });
      await t.run(async (ctx) => {
        await ctx.db.insert("tripEveReminders", {
          userId,
          tripId,
          startDate: START,
          createdAt: EVE,
          deliveryStatus: "pending",
          deliveryNextAttemptAt: EVE,
          ...(attempts ? { deliveryAttempts: attempts } : {}),
        });
        await ctx.db.patch(tripId, { startDate });
      });
      await t.mutation(internal.notifications.prepareTripEve, {
        tripId: newerTripId!,
        now: EVE + 10 * 60 * 1000,
      });
      expect(await rows()).toHaveLength(expected);
    },
  );

  it.each([
    ["never attempted, it does not count", 0, 1],
    ["attempted, it counts", 1, 0],
  ])(
    "against the weekly limit, when a moved reminder was %s",
    async (_, attempts, expected) => {
      const context = await setup({ article: true });
      const { t, userId, tripId } = context;
      await t.run(async (ctx) => {
        for (const daysAgo of [6, 5, 4, 3])
          await ctx.db.insert("tripEveReminders", {
            userId,
            tripId,
            startDate: "2026-09-20",
            createdAt: EVE - 21 * HOUR - daysAgo * DAY,
            deliveryStatus: "pending",
            ...(attempts ? { deliveryAttempts: attempts } : {}),
          });
        const row = await ctx.db
          .query("notificationPreferences")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .unique();
        await ctx.db.patch(row!._id, { nextReminderAt: EVE - 21 * HOUR });
      });
      vi.setSystemTime(EVE - 21 * HOUR);
      await t.mutation(internal.notifications.prepareSaveReminder, {
        userId,
        now: EVE - 21 * HOUR,
      });
      expect(
        await t.run((ctx) => ctx.db.query("saveReminders").collect()),
      ).toHaveLength(expected);
    },
  );
});

describe("a reminder held by a date change", () => {
  const MOVED = "2026-09-27";
  const LEASE = 5 * 60 * 1000;
  type Context = Awaited<ReturnType<typeof setup>>;

  const moveTrip = (
    { t }: Context,
    tripId: Id<"tripPlans">,
    startDate: string,
  ) => t.run((ctx) => ctx.db.patch(tripId, { startDate }));
  const editStartDate = (
    { t }: Context,
    tripId: Id<"tripPlans">,
    startDate: string,
  ) =>
    t.run(async (ctx) => {
      const trip = await ctx.db.get(tripId);
      await moveTripEves(ctx, trip!, startDate);
      await ctx.db.patch(tripId, { startDate });
    });
  const sendAt = async (
    { t }: Context,
    at: number,
    reminderId: Id<"tripEveReminders">,
  ) => {
    vi.setSystemTime(at);
    await t.action(internal.notificationDelivery.sendTripEve, { reminderId });
  };
  const prepareAt = ({ t }: Context, tripId: Id<"tripPlans">, now: number) =>
    t.mutation(internal.notifications.prepareTripEve, { tripId, now });
  const expoSends = (provider: ReturnType<typeof vi.fn>) =>
    provider.mock.calls.filter(([url]) => String(url).endsWith("/send"));

  it.each([
    ["stopped before building a push", "oauth2.googleapis.com", 1],
    ["may have reached the provider", "fcm.googleapis.com", 0],
  ] as const)(
    "lets an older trip take the evening when the newer trip's claimed reminder %s only if nothing was sent",
    async (_, movesAt, olderRows) => {
      const rsa = await crypto.subtle.generateKey(
        {
          name: "RSASSA-PKCS1-v1_5",
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: "SHA-256",
        },
        true,
        ["sign", "verify"],
      );
      const der = await crypto.subtle.exportKey("pkcs8", rsa.privateKey);
      vi.stubEnv(
        "FCM_SERVICE_ACCOUNT",
        JSON.stringify({
          project_id: "shelvr-test",
          client_email: "push@shelvr-test.iam.gserviceaccount.com",
          private_key: `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der)))}\n-----END PRIVATE KEY-----\n`,
        }),
      );
      const context = await setup({ device: false, newerTrip: true });
      const { t, userId, tripId, rows } = context;
      const newerTripId = context.newerTripId!;
      await t.run((ctx) =>
        ctx.db.insert("notificationDevices", {
          userId,
          token: "token-native",
          nativeToken: "fcm-token",
          nativeKind: "fcm",
          registrationId: "native-registration",
          platform: "android",
          locale: "en",
          enabled: true,
          lastSeenAt: EVE,
        }),
      );
      const provider = vi.fn().mockImplementation(async (url: string) => {
        const host = new URL(url).hostname;
        if (host === movesAt) await moveTrip(context, newerTripId, MOVED);
        if (host === "oauth2.googleapis.com")
          return new Response(
            JSON.stringify({ access_token: "google-token", expires_in: 3600 }),
            { status: 200 },
          );
        throw new TypeError("network down");
      });
      vi.stubGlobal("fetch", provider);
      await prepareAt(context, newerTripId, EVE);
      const [newer] = await rows();
      await sendAt(context, EVE + 1000, newer._id);
      expect(await rows()).toMatchObject([{ deliveryStatus: "pending" }]);
      await prepareAt(context, tripId, EVE + 2000);
      expect(
        (await rows()).filter((row) => row.tripId === tripId),
      ).toHaveLength(olderRows);
    },
  );

  it("sends a held reminder whose date is restored in the last minutes of its window", async () => {
    const context = await setup();
    const { tripId, prepare, rows, jobs } = context;
    const provider = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", provider);
    await prepare();
    const [queued] = await rows();
    await moveTrip(context, tripId, MOVED);
    const late = EVE + 178 * 60 * 1000;
    await sendAt(context, late, queued._id);
    expect((await rows())[0].deliveryNextAttemptAt).toBe(late + LEASE);
    vi.setSystemTime(late + 60 * 1000);
    await editStartDate(context, tripId, START);
    expect(await jobs(/notificationDelivery:sendTripEve/)).toHaveLength(2);
    await sendAt(context, late + 61 * 1000, queued._id);
    expect(expoSends(provider)).toHaveLength(1);
  });

  it("leaves a restored reminder alone while its send is under way when its date moves away and back", async () => {
    const context = await setup();
    const { t, tripId, prepare, rows, jobs } = context;
    await prepare();
    const [queued] = await rows();
    await moveTrip(context, tripId, MOVED);
    await sendAt(context, EVE + 1000, queued._id);
    await editStartDate(context, tripId, START);
    vi.setSystemTime(EVE + 2000);
    await t.mutation(internal.notificationDelivery.claimTripEve, {
      reminderId: queued._id,
    });
    await editStartDate(context, tripId, MOVED);
    await editStartDate(context, tripId, START);
    expect(await rows()).toMatchObject([
      { deliveryAttempts: 1, deliveryNextAttemptAt: EVE + 2000 + LEASE },
    ]);
    expect(await jobs(/notificationDelivery:sendTripEve/)).toHaveLength(2);
  });

  it("does not send a newer restored reminder after an older one took the evening", async () => {
    const context = await setup({ newerTrip: true });
    const { tripId, rows } = context;
    const newerTripId = context.newerTripId!;
    const provider = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", provider);
    await prepareAt(context, newerTripId, EVE);
    const [first] = await rows();
    await moveTrip(context, newerTripId, MOVED);
    await prepareAt(context, tripId, EVE + 1000);
    const second = (await rows()).find((row) => row.tripId === tripId)!;
    await editStartDate(context, newerTripId, START);
    await moveTrip(context, tripId, MOVED);
    await sendAt(context, EVE + 2000, first._id);
    expect(expoSends(provider)).toHaveLength(1);
    await editStartDate(context, tripId, START);
    await sendAt(context, EVE + 3000, second._id);
    expect(expoSends(provider)).toHaveLength(1);
  });

  it("does not send a restored reminder after a save reminder took the evening", async () => {
    const context = await setup({ article: true });
    const { t, userId, tripId, prepare, rows } = context;
    const provider = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", provider);
    await prepare();
    const [queued] = await rows();
    await moveTrip(context, tripId, MOVED);
    vi.setSystemTime(EVE + 1000);
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("notificationPreferences")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      await ctx.db.patch(row!._id, { nextReminderAt: EVE + 1000 });
    });
    await t.mutation(internal.notifications.prepareSaveReminder, {
      userId,
      now: EVE + 1000,
    });
    expect(
      await t.run((ctx) => ctx.db.query("saveReminders").collect()),
    ).toHaveLength(1);
    vi.setSystemTime(EVE + 2000);
    await editStartDate(context, tripId, START);
    await sendAt(context, EVE + 3000, queued._id);
    expect(expoSends(provider)).toHaveLength(0);
    expect(await rows()).toMatchObject([
      { deliveryStatus: "failed", deliveryError: "pushed_recently" },
    ]);
  });

  it("does not send a save reminder when newer held trip eves sit between it and the trip eve that took the evening", async () => {
    const context = await setup({
      article: true,
      newerTrip: true,
      moreTrips: 11,
    });
    const { t, userId, tripId, rows } = context;
    const trips = [
      tripId,
      context.newerTripId!,
      ...context.moreTripIds,
    ].reverse();
    const provider = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", provider);
    for (const [index, trip] of trips.entries()) {
      await prepareAt(context, trip, EVE + index * 1000);
      await moveTrip(context, trip, MOVED);
    }
    const queued = await rows();
    expect(queued).toHaveLength(13);
    await editStartDate(context, trips[0], START);
    await sendAt(context, EVE + 20_000, queued[0]._id);
    expect(expoSends(provider)).toHaveLength(1);
    await moveTrip(context, trips[0], MOVED);
    vi.setSystemTime(EVE + 21_000);
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("notificationPreferences")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      await ctx.db.patch(row!._id, { nextReminderAt: EVE + 21_000 });
    });
    await t.mutation(internal.notifications.prepareSaveReminder, {
      userId,
      now: EVE + 21_000,
    });
    expect(
      await t.run((ctx) => ctx.db.query("saveReminders").collect()),
    ).toHaveLength(0);
  });

  it("does not send a restored reminder after another trip's push took the evening", async () => {
    const context = await setup({ newerTrip: true });
    const { tripId, rows } = context;
    const newerTripId = context.newerTripId!;
    const provider = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", provider);
    await prepareAt(context, newerTripId, EVE);
    const [newer] = await rows();
    await moveTrip(context, newerTripId, MOVED);
    await sendAt(context, EVE + 1000, newer._id);
    await prepareAt(context, tripId, EVE + 2000);
    const older = (await rows()).find((row) => row.tripId === tripId)!;
    await sendAt(context, EVE + 3000, older._id);
    expect(expoSends(provider)).toHaveLength(1);
    vi.setSystemTime(EVE + 4000);
    await editStartDate(context, newerTripId, START);
    await sendAt(context, EVE + 1000 + LEASE, newer._id);
    expect(expoSends(provider)).toHaveLength(1);
    expect((await rows()).find((row) => row._id === newer._id)).toMatchObject({
      deliveryStatus: "failed",
    });
  });
  it("does not send a restored reminder when newer held reminders sit between it and the push that took the evening", async () => {
    const context = await setup({ newerTrip: true, moreTrips: 2 });
    const { tripId, rows } = context;
    const trips = [
      tripId,
      context.newerTripId!,
      ...context.moreTripIds,
    ].reverse();
    const provider = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", provider);
    for (const [index, trip] of trips.entries()) {
      await prepareAt(context, trip, EVE + index * 1000);
      await moveTrip(context, trip, MOVED);
    }
    const queued = await rows();
    expect(queued.map((row) => row.tripId)).toEqual(trips);
    await editStartDate(context, trips[0], START);
    await sendAt(context, EVE + 5000, queued[0]._id);
    expect(expoSends(provider)).toHaveLength(1);
    await moveTrip(context, trips[0], MOVED);
    await editStartDate(context, trips[1], START);
    await sendAt(context, EVE + 6000, queued[1]._id);
    expect(expoSends(provider)).toHaveLength(1);
    expect(await rows()).toMatchObject([
      { deliveryStatus: "pending", deliveryAttempts: 1 },
      { deliveryStatus: "failed", deliveryError: "pushed_recently" },
      {},
      {},
    ]);
  });
});
