// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { newConvexTest, signedInUser } from "./test.setup";
import { nextLocalHourAt } from "./model/notificationSchedule";
import { DEFAULT_REMINDER_HOUR } from "./model/saveReminders";
import translations from "./model/notificationTranslations.json";
import { placeKey } from "./model/plan";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-09-25T18:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("SAVE_REMINDERS_ENABLED", "true");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const article = {
  type: "link" as const,
  title: "Why bread rises",
  content: "A long read about yeast.",
};
const recipe = {
  type: "link" as const,
  title: "The best lasagna recipe you will ever make",
  content: "Layer the pasta, then bake.",
  recipe: { name: "Lasagna", ingredients: ["pasta"], steps: ["bake"] },
};

const reel = {
  type: "link" as const,
  url: "https://www.instagram.com/reel/Cabc123/",
  title: "3 spots for a perfect first day in Lisbon",
  cities: ["Lisbon"],
  places: ["As Bifanas do Afonso", "Castelo de São Jorge"],
};

const removalOf = (name: string, userId: string) => ({
  userId,
  name,
  city: "Lisbon",
  lat: 38.71,
  lng: -9.14,
});

type Save = [
  daysAgo: number,
  fields: Partial<Doc<"items">> & Pick<Doc<"items">, "type">,
];

async function setup({
  device = true,
  preferences = {},
  saves = [],
}: {
  device?: boolean;
  preferences?: Partial<Doc<"notificationPreferences">>;
  saves?: Save[];
} = {}) {
  const t = newConvexTest();
  const order = saves
    .map((save, index) => ({ save, index }))
    .sort((a, b) => b.save[0] - a.save[0]);
  vi.setSystemTime(NOW - ((order[0]?.save[0] ?? 0) + 1) * DAY);
  const { t: user, userId } = await signedInUser(t);
  const ids: Id<"items">[] = [];
  for (const {
    save: [daysAgo, fields],
    index,
  } of order) {
    vi.setSystemTime(NOW - daysAgo * DAY);
    ids[index] = await t.run((ctx) =>
      ctx.db.insert("items", {
        userId,
        status: "ready",
        tags: [],
        searchText: "",
        ...fields,
      }),
    );
  }
  vi.setSystemTime(NOW);
  await t.run(async (ctx) => {
    await ctx.db.insert("notificationPreferences", {
      userId,
      weeklyShelfEnabled: false,
      nextDigestAt: NOW + 7 * DAY,
      timezone: "UTC",
      nextReminderAt: NOW,
      updatedAt: NOW,
      ...preferences,
    });
    if (device)
      await ctx.db.insert("notificationDevices", {
        userId,
        token: "token-a",
        platform: "ios",
        locale: "en",
        enabled: true,
        lastSeenAt: NOW,
      });
  });
  const prepare = (now = NOW) =>
    t.mutation(internal.notifications.prepareSaveReminder, {
      userId,
      now,
    });
  const due = (now: number) =>
    t.run(async (ctx) => {
      const row = await ctx.db
        .query("notificationPreferences")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      await ctx.db.patch(row!._id, { nextReminderAt: now });
    });
  const reminders = () =>
    t.run((ctx) => ctx.db.query("saveReminders").order("asc").collect());
  const preferencesRow = () =>
    t.run((ctx) =>
      ctx.db
        .query("notificationPreferences")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique(),
    );
  const open = (itemId: Id<"items">, at: number) =>
    t.run((ctx) =>
      ctx.db.insert("itemReads", {
        userId,
        itemId,
        firstOpenedAt: at,
        lastOpenedAt: at,
      }),
    );
  return {
    t,
    user,
    userId,
    ids,
    prepare,
    due,
    reminders,
    preferencesRow,
    open,
  };
}

const json = (data: unknown) =>
  new Response(JSON.stringify({ data }), { status: 200 });

describe("choosing a save reminder", () => {
  it("names an unread article a day after it was saved, and books tomorrow", async () => {
    const { ids, prepare, reminders, preferencesRow } = await setup({
      saves: [[2, article]],
    });
    const [itemId] = ids;
    await prepare();
    expect(await reminders()).toMatchObject([
      { itemId, kind: "read", deliveryStatus: "pending", createdAt: NOW },
    ]);
    expect((await preferencesRow())?.nextReminderAt).toBe(NOW + DAY);
  });

  it("gives a fresh save a day, and never names an opened article", async () => {
    const { ids, prepare, reminders, open } = await setup({
      saves: [
        [0.5, article],
        [3, article],
      ],
    });
    await open(ids[1], NOW - DAY);
    await prepare();
    expect(await reminders()).toEqual([]);
  });

  it("offers a page with an old recipe as an article, never as something to cook", async () => {
    const { prepare, due, reminders } = await setup({
      saves: [
        [2, article],
        [40, recipe],
      ],
    });
    await prepare();
    await due(NOW + DAY);
    await prepare(NOW + DAY);
    const sent = await reminders();
    expect(sent.map((reminder) => reminder.kind)).toEqual(["read", "read"]);
  });

  it("asks about a saved place before an unread article", async () => {
    const { ids, prepare, reminders } = await setup({
      saves: [
        [2, article],
        [5, reel],
      ],
    });
    await prepare();
    const [sent] = await reminders();
    expect(sent).toMatchObject({ kind: "visit", itemId: ids[1] });
  });

  it("still offers and claims a reminder for a second nearby branch", async () => {
    const name = reel.places[0];
    const visited = { lat: 38.71, lng: -9.14 };
    const neighbour = { lat: 38.711, lng: -9.14 };
    const { t, userId, ids, prepare, reminders } = await setup({
      saves: [
        [
          5,
          {
            ...reel,
            places: [name],
            placePins: [{ name, ...visited, appleId: "A" }],
          },
        ],
        [
          4,
          {
            ...reel,
            places: [name],
            placePins: [{ name, ...neighbour, appleId: "B" }],
          },
        ],
      ],
    });
    await t.run((ctx) =>
      ctx.db.insert("placeVisits", {
        userId,
        key: placeKey(name),
        name,
        itemId: ids[0],
        visitedAt: NOW - DAY,
        spots: [visited],
      }),
    );
    await prepare();
    const [reminder] = await reminders();
    expect(reminder).toMatchObject({ kind: "visit", itemId: ids[1] });
    const claim = await t.mutation(
      internal.notificationDelivery.claimReminder,
      {
        reminderId: reminder._id,
      },
    );
    expect(claim).toMatchObject({
      kind: "visit",
      itemId: ids[1],
      subject: name,
    });
  });

  it("leaves a place alone once the user has been to all it names", async () => {
    const { t, userId, ids, prepare, reminders } = await setup({
      saves: [[5, reel]],
    });
    await t.run(async (ctx) => {
      for (const name of reel.places)
        await ctx.db.insert("placeVisits", {
          userId,
          key: placeKey(name),
          name,
          itemId: ids[0],
          visitedAt: NOW - DAY,
        });
    });
    await prepare();
    expect(await reminders()).toEqual([]);
  });

  it("leaves a place alone once the user has removed all it names", async () => {
    const { t, userId, prepare, reminders } = await setup({
      saves: [[5, reel]],
    });
    await t.run(async (ctx) => {
      for (const name of reel.places)
        await ctx.db.insert("placeRemovals", removalOf(name, userId));
    });
    await prepare();
    expect(await reminders()).toEqual([]);
  });

  it("never reminds about the same save twice", async () => {
    const { prepare, due, reminders } = await setup({ saves: [[2, article]] });
    await prepare();
    await due(NOW + DAY);
    await prepare(NOW + DAY);
    expect(await reminders()).toHaveLength(1);
  });

  it("stays quiet on a day the weekly shelf already went out", async () => {
    const { t, prepare, reminders, preferencesRow, userId } = await setup({
      saves: [[2, article]],
    });
    await t.run((ctx) =>
      ctx.db.insert("weeklyDigests", {
        userId,
        weekStart: NOW,
        itemIds: [],
        createdAt: NOW - 9 * 60 * 60 * 1000,
        deliveryStatus: "complete",
      }),
    );
    await prepare();
    expect(await reminders()).toEqual([]);
    expect((await preferencesRow())?.nextReminderAt).toBe(NOW + DAY);
  });

  it("makes room for a weekly shelf due within the day", async () => {
    const { prepare, reminders, preferencesRow } = await setup({
      saves: [[2, article]],
      preferences: {
        weeklyShelfEnabled: true,
        nextDigestAt: NOW + 15 * 60 * 60 * 1000,
      },
    });
    await prepare();
    expect(await reminders()).toEqual([]);
    expect((await preferencesRow())?.nextReminderAt).toBe(NOW + DAY);
  });

  it("holds no room for a weekly shelf only the Swift iOS app would get", async () => {
    const { t, userId, prepare, reminders } = await setup({
      saves: [[2, article]],
      preferences: {
        weeklyShelfEnabled: true,
        nextDigestAt: NOW + 15 * 60 * 60 * 1000,
      },
    });
    await t.run(async (ctx) => {
      const device = await ctx.db
        .query("notificationDevices")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      await ctx.db.patch(device!._id, {
        registrationId: "swift-registration",
        nativeToken: "a1b2",
        nativeKind: "apns",
      });
    });
    await prepare();
    expect(await reminders()).toMatchObject([{ kind: "read" }]);
  });

  it("does not count a pending shelf that only a Swift iOS device would get", async () => {
    const { t, userId, prepare, reminders } = await setup({
      saves: [[2, article]],
      preferences: {
        weeklyShelfEnabled: true,
        nextDigestAt: NOW + 7 * DAY,
      },
    });
    await t.run(async (ctx) => {
      const device = await ctx.db
        .query("notificationDevices")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      await ctx.db.patch(device!._id, {
        nativeToken: "a1b2",
        nativeKind: "apns",
      });
      await ctx.db.insert("weeklyDigests", {
        userId,
        weekStart: NOW,
        itemIds: [],
        createdAt: NOW - 60 * 1000,
        deliveryStatus: "pending",
        deliveryNextAttemptAt: NOW,
      });
    });
    await prepare();
    expect(await reminders()).toMatchObject([{ kind: "read" }]);
  });

  it("still counts a shelf whose send is already under way", async () => {
    const { t, userId, prepare, reminders } = await setup({
      saves: [[2, article]],
      preferences: {
        weeklyShelfEnabled: false,
        nextDigestAt: NOW + 7 * DAY,
      },
    });
    await t.run((ctx) =>
      ctx.db.insert("weeklyDigests", {
        userId,
        weekStart: NOW,
        itemIds: [],
        createdAt: NOW - 60 * 1000,
        deliveryStatus: "pending",
        deliveryAttempts: 1,
        deliveryNextAttemptAt: NOW + 60 * 1000,
      }),
    );
    await prepare();
    expect(await reminders()).toEqual([]);
  });

  it("slows down after three ignored reminders and recovers on an open", async () => {
    const { t, ids, prepare, due, reminders, open, userId } = await setup({
      saves: [
        [2, article],
        [12, article],
        [13, article],
        [14, article],
      ],
    });
    const ignored = ids.slice(1);
    await t.run(async (ctx) => {
      for (const [index, itemId] of ignored.entries())
        await ctx.db.insert("saveReminders", {
          userId,
          itemId,
          kind: "read",
          createdAt: NOW - (index + 2) * DAY,
          deliveryStatus: "complete",
        });
    });
    await prepare();
    expect(await reminders()).toHaveLength(3);
    await open(ignored[0], NOW - DAY);
    await due(NOW);
    await prepare();
    expect(await reminders()).toHaveLength(4);
  });

  it("tries a save again after a reminder that never reached the user, but only once", async () => {
    const { t, ids, prepare, due, reminders, userId } = await setup({
      saves: [[2, article]],
    });
    await t.run((ctx) =>
      ctx.db.insert("saveReminders", {
        userId,
        itemId: ids[0],
        kind: "read",
        createdAt: NOW - 3 * DAY,
        deliveryStatus: "failed",
        deliveryError: "reminders_paused",
      }),
    );
    await prepare();
    const sent = await reminders();
    expect(sent).toHaveLength(2);
    await t.run((ctx) =>
      ctx.db.patch(sent[1]._id, {
        deliveryStatus: "failed",
        deliveryError: "no_devices",
      }),
    );
    await due(NOW + DAY);
    await prepare(NOW + DAY);
    expect(await reminders()).toHaveLength(2);
  });

  it("remembers a place past the recent reminders", async () => {
    const { t, userId, prepare, reminders, ids } = await setup({
      saves: [[5, { ...reel, places: ["As Bifanas do Afonso"] }]],
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("saveReminders", {
        userId,
        itemId: await ctx.db.insert("items", {
          userId,
          status: "ready",
          type: "link",
          tags: [],
          searchText: "",
        }),
        kind: "visit",
        placeKey: placeKey("As Bifanas do Afonso"),
        createdAt: NOW - 30 * DAY,
        deliveryStatus: "complete",
      });
      for (let day = 0; day < 13; day++)
        await ctx.db.insert("saveReminders", {
          userId,
          itemId: ids[0],
          kind: "read",
          createdAt: NOW - (29 - day) * DAY,
          deliveryStatus: "failed",
        });
    });
    await prepare();
    expect(await reminders()).toHaveLength(14);
  });

  it("does not ask about a place again from another save, until months later", async () => {
    const afonso = "As Bifanas do Afonso";
    const { t, prepare, due, reminders, ids } = await setup({
      saves: [
        [4, { ...reel, title: "Again", places: [afonso, "Zé dos Cornos"] }],
        [5, { ...reel, places: [afonso] }],
        [6, { ...reel, title: "Other", places: ["Castelo de São Jorge"] }],
      ],
    });
    const pass = async (at: number) => {
      await due(at);
      await prepare(at);
    };
    await pass(NOW);
    await pass(NOW + DAY);
    await pass(NOW + 2 * DAY);
    expect((await reminders()).map((row) => row.itemId)).toEqual([
      ids[0],
      ids[2],
    ]);
    await t.run((ctx) => ctx.db.delete(ids[0]));
    await pass(NOW + 3 * DAY);
    expect(await reminders()).toHaveLength(2);
    await pass(NOW + 100 * DAY);
    expect(await reminders()).toHaveLength(3);
    expect((await reminders())[2].itemId).toBe(ids[1]);
  });

  it("leaves a place to the planned trip it is a stop of", async () => {
    const { t, userId, ids, prepare, reminders } = await setup({
      saves: [
        [4, reel],
        [5, { ...reel, places: ["Castelo de São Jorge"] }],
      ],
    });
    await t.run(async (ctx) => {
      const tripId = await ctx.db.insert("tripPlans", {
        userId,
        city: "Lisbon",
        dayCount: 1,
        pace: "easy",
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
        itemId: ids[0],
        name: "As Bifanas do Afonso",
        lat: 38.71,
        lng: -9.14,
      });
    });
    await prepare();
    expect(await reminders()).toMatchObject([
      { itemId: ids[1], kind: "visit" },
    ]);
  });

  it("skips an article already planned as a trip stop", async () => {
    const { t, userId, ids, prepare, reminders } = await setup({
      saves: [
        [2, article],
        [3, article],
      ],
    });
    await t.run(async (ctx) => {
      const spaceId = await ctx.db.insert("spaces", { userId, name: "Lisbon" });
      await ctx.db.insert("spaceItems", { userId, spaceId, itemId: ids[0] });
      const stop = { name: "Café", why: "saved", slot: "morning" as const };
      await ctx.db.insert("trips", {
        userId,
        spaceId,
        pace: "easy",
        days: [{ areas: [], stops: [{ ...stop, itemId: ids[0] }], gaps: [] }],
        wishlist: [],
      });
    });
    await prepare();
    expect(await reminders()).toMatchObject([{ itemId: ids[1], kind: "read" }]);
  });

  it("leaves out saves it cannot name an action for", async () => {
    const { prepare, reminders } = await setup({
      saves: [
        [
          2,
          {
            ...article,
            url: "https://www.tiktok.com/@lisboa/video/7300000000000000000",
            content: "Best pastel de nata in Lisbon #lisbon",
          },
        ],
        [2, { type: "note", title: "Groceries", content: "eggs" }],
        [
          2,
          {
            ...article,
            media: [{ kind: "video", imageUrl: "https://x", aspectRatio: 1 }],
          },
        ],
        [2, { ...article, enrichment: "partial" }],
      ],
    });
    await prepare();
    expect(await reminders()).toEqual([]);
  });
});

describe("reading saves for a reminder", () => {
  const HOUR = 60 * 60 * 1000;
  const note = { type: "note" as const, title: "A thought" };
  const heavyNote = { ...note, searchText: "x".repeat(900_000) };
  const noonDaysAgo = (days: number) => days + 0.25;

  it("books the hour from the last 30 days of saves, even on a run too late to send", async () => {
    const { prepare, reminders, preferencesRow } = await setup({
      preferences: { nextReminderAt: NOW - 3 * HOUR },
      saves: [
        ...[1, 2, 3, 4, 5].map((days): Save => [noonDaysAgo(days), note]),
        ...[31, 32, 33, 34, 35, 36].map((days): Save => [days + 0.125, note]),
      ],
    });
    await prepare();
    expect(await reminders()).toEqual([]);
    expect((await preferencesRow())?.nextReminderAt).toBe(
      nextLocalHourAt(NOW, "UTC", 12),
    );
  });

  it.each([
    ["leaves out a save made exactly 30 days before", 0, DEFAULT_REMINDER_HOUR],
    ["counts a save made a moment under 30 days before", 1, 12],
  ])("%s from the hour, and still names it", async (_name, earlier, hour) => {
    const now = NOW - 6 * HOUR - earlier;
    const { ids, prepare, reminders, preferencesRow } = await setup({
      preferences: { nextReminderAt: now },
      saves: [
        ...[1, 2, 3, 4].map((days): Save => [noonDaysAgo(days), note]),
        [noonDaysAgo(30), article],
      ],
    });
    await prepare(now);
    expect(await reminders()).toMatchObject([
      { itemId: ids[4], kind: "read", createdAt: now },
    ]);
    expect((await preferencesRow())?.nextReminderAt).toBe(
      nextLocalHourAt(now, "UTC", hour),
    );
  });

  it.each([
    ["the newest 499 saves leave a row for it", 499, note, [], 1],
    ["the newest 500 saves fill the scan", 500, note, [], 0],
    ["an older save takes the last row", 499, note, [note], 0],
    ["the newest saves leave bytes for it", 6, heavyNote, [], 1],
    ["the newest saves spend the bytes", 7, heavyNote, [], 0],
    ["an older save spends the last bytes", 6, heavyNote, [heavyNote], 0],
  ] as const)(
    "names a save past 30 days only while %s",
    async (_name, count, recent, older, named) => {
      const { ids, prepare, reminders } = await setup({
        saves: [
          [40, article],
          ...older.map((fields): Save => [35, fields]),
          ...Array.from({ length: count }, (): Save => [2, recent]),
        ],
      });
      await prepare();
      expect(await reminders()).toMatchObject(
        named === 1 ? [{ itemId: ids[0], kind: "read" }] : [],
      );
    },
  );
});

describe("reminder preferences", () => {
  it("parks a user who is off or unreachable until a device registers", async () => {
    const off = await setup({ preferences: { remindersEnabled: false } });
    await off.prepare();
    expect((await off.preferencesRow())?.nextReminderAt).toBeUndefined();

    const { prepare, preferencesRow, reminders, user } = await setup({
      device: false,
      saves: [[2, article]],
    });
    await prepare();
    expect((await preferencesRow())?.nextReminderAt).toBeUndefined();
    expect(await reminders()).toEqual([]);

    await user.mutation(api.notifications.registerDevice, {
      token: "token-b",
      platform: "android",
    });
    expect((await preferencesRow())?.nextReminderAt).toBe(NOW + DAY);
  });

  it("moves the reminder slot when the shelf settings change timezone", async () => {
    const { preferencesRow, user } = await setup();
    await user.mutation(api.notifications.setPreferences, {
      weeklyShelfEnabled: false,
      timezone: "Asia/Kolkata",
    });
    const row = await preferencesRow();
    expect(row?.timezone).toBe("Asia/Kolkata");
    expect(row?.nextReminderAt).toBe(
      nextLocalHourAt(NOW, "Asia/Kolkata", DEFAULT_REMINDER_HOUR),
    );
  });

  it("turns reminders on and off from the client", async () => {
    const t = newConvexTest();
    const { t: user } = await signedInUser(t);
    const read = () => user.query(api.notifications.getPreferences, {});
    expect((await read()).remindersEnabled).toBe(false);
    await user.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
      timezone: "Asia/Kolkata",
    });
    expect((await read()).remindersEnabled).toBe(true);
    const row = () =>
      t.run((ctx) => ctx.db.query("notificationPreferences").unique());
    expect((await row())?.nextReminderAt).toBe(
      Date.parse("2026-09-26T12:30:00Z"),
    );

    await user.mutation(api.notifications.setSaveReminders, { enabled: false });
    expect((await read()).remindersEnabled).toBe(false);
    expect((await row())?.nextReminderAt).toBeUndefined();
    await user.mutation(api.notifications.setPreferences, {
      weeklyShelfEnabled: true,
    });
    expect((await read()).remindersEnabled).toBe(false);

    await user.mutation(api.notifications.setSaveReminders, { enabled: true });
    expect((await read()).remindersEnabled).toBe(true);
    expect((await row())?.nextReminderAt).toBe(
      Date.parse("2026-09-26T12:30:00Z"),
    );
  });

  it("follows a user to a new timezone when they switch reminders on", async () => {
    const t = newConvexTest();
    const { t: user } = await signedInUser(t);
    await user.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
      timezone: "UTC",
    });
    await user.mutation(api.notifications.setSaveReminders, {
      enabled: true,
      timezone: "Asia/Kolkata",
    });
    const row = await t.run((ctx) =>
      ctx.db.query("notificationPreferences").unique(),
    );
    expect(row).toMatchObject({
      timezone: "Asia/Kolkata",
      nextReminderAt: Date.parse("2026-09-26T12:30:00Z"),
      nextDigestAt: Date.parse("2026-09-27T03:30:00Z"),
    });
  });

  it("follows a device that registers from a new timezone", async () => {
    const t = newConvexTest();
    const { t: user } = await signedInUser(t);
    const register = (timezone?: string) =>
      user.mutation(api.notifications.registerDevice, {
        token: "token-a",
        platform: "ios",
        timezone,
      });
    const row = () =>
      t.run((ctx) => ctx.db.query("notificationPreferences").unique());
    await register("UTC");
    const home = await row();
    await register();
    expect(await row()).toMatchObject({
      timezone: "UTC",
      nextReminderAt: home?.nextReminderAt,
    });
    await register("Asia/Kolkata");
    expect(await row()).toMatchObject({
      timezone: "Asia/Kolkata",
      nextReminderAt: Date.parse("2026-09-26T12:30:00Z"),
      nextDigestAt: Date.parse("2026-09-27T03:30:00Z"),
    });
  });

  it("moves the shelf but not reminders the user turned off", async () => {
    const t = newConvexTest();
    const { t: user } = await signedInUser(t);
    await user.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
      timezone: "UTC",
    });
    await user.mutation(api.notifications.setSaveReminders, { enabled: false });
    await user.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
      timezone: "Asia/Kolkata",
    });
    const row = await t.run((ctx) =>
      ctx.db.query("notificationPreferences").unique(),
    );
    expect(row?.timezone).toBe("Asia/Kolkata");
    expect(row?.nextReminderAt).toBeUndefined();
  });

  it("sweeps only users who are due", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      for (const [userId, nextReminderAt] of [
        ["due", NOW - 1],
        ["later", NOW + 1],
        ["parked", undefined],
      ] as const)
        await ctx.db.insert("notificationPreferences", {
          userId,
          weeklyShelfEnabled: false,
          nextDigestAt: NOW,
          nextReminderAt,
          updatedAt: NOW,
        });
    });
    await t.mutation(internal.notifications.prepareDueSaveReminders, {});
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(
      jobs
        .filter((job) => job.name.includes("prepareSaveReminder"))
        .map((job) => (job.args[0] as { userId: string }).userId),
    ).toEqual(["due"]);
  });

  it("arms existing users once at deploy, leaving anyone who opted out", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      for (const [userId, fields] of [
        ["before-reminders", {}],
        ["opted-out", { remindersEnabled: false }],
        ["already-armed", { nextReminderAt: NOW + 5 }],
      ] as const)
        await ctx.db.insert("notificationPreferences", {
          userId,
          weeklyShelfEnabled: true,
          nextDigestAt: NOW,
          timezone: "UTC",
          updatedAt: NOW,
          ...fields,
        });
    });
    await t.mutation(internal.notifications.armSaveReminders, {});
    const rows = await t.run((ctx) =>
      ctx.db.query("notificationPreferences").collect(),
    );
    expect(
      Object.fromEntries(rows.map((row) => [row.userId, row.nextReminderAt])),
    ).toEqual({
      "before-reminders": NOW + DAY,
      "opted-out": undefined,
      "already-armed": NOW + 5,
    });
  });

  it("drains reminders with the account", async () => {
    const { prepare, reminders, user } = await setup({
      saves: [[2, article]],
    });
    await prepare();
    expect(await reminders()).toHaveLength(1);
    await user.mutation(api.users.deleteCurrentUserAccount, {});
    expect(await reminders()).toEqual([]);
  });
});

describe("the server switch", () => {
  it.each([undefined, "false", "TRUE"])(
    "sends nothing while SAVE_REMINDERS_ENABLED is %s",
    async (value) => {
      vi.stubEnv("SAVE_REMINDERS_ENABLED", value);
      const { t, prepare, reminders, preferencesRow } = await setup({
        saves: [[2, article]],
      });
      await t.mutation(internal.notifications.prepareDueSaveReminders, {});
      await prepare();
      expect(await reminders()).toEqual([]);
      expect((await preferencesRow())?.nextReminderAt).toBe(NOW);
      const jobs = await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      );
      expect(jobs).toEqual([]);
    },
  );

  it("stops a reminder already queued when it is turned off", async () => {
    const { t, prepare, reminders } = await setup({ saves: [[2, article]] });
    await prepare();
    const [reminder] = await reminders();
    vi.stubEnv("SAVE_REMINDERS_ENABLED", "false");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await t.action(internal.notificationDelivery.sendReminder, {
      reminderId: reminder._id,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "failed",
      deliveryError: "reminders_paused",
    });
  });

  it("books the next slot instead of sending off-hours after a backlog", async () => {
    const { prepare, reminders, preferencesRow } = await setup({
      saves: [[2, article]],
      preferences: { nextReminderAt: NOW - 3 * 60 * 60 * 1000 },
    });
    await prepare();
    expect(await reminders()).toEqual([]);
    expect((await preferencesRow())?.nextReminderAt).toBe(NOW + DAY);
  });

  it("still sends a pass that is only as late as the hourly cron", async () => {
    const { prepare, reminders } = await setup({
      saves: [[2, article]],
      preferences: { nextReminderAt: NOW - 59 * 60 * 1000 },
    });
    await prepare();
    expect(await reminders()).toHaveLength(1);
  });
});

describe("delivering a save reminder", () => {
  async function queued(kind: "read" | "visit" = "read") {
    const context = await setup({
      saves: [kind === "read" ? [2, article] : [5, reel]],
    });
    await context.prepare();
    const [reminder] = await context.reminders();
    return { ...context, reminder };
  }

  const sendJobs = async (t: Awaited<ReturnType<typeof queued>>["t"]) =>
    (
      await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      )
    ).filter((job) =>
      /notificationDelivery:sendReminder|captureNotification/.test(job.name),
    ).length;

  it("names the save, links straight to it, and tags the kind", async () => {
    const { t, reminder } = await queued();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", fetchMock);
    await t.action(internal.notificationDelivery.sendReminder, {
      reminderId: reminder._id,
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual([
      {
        to: "token-a",
        collapseId: reminder._id,
        tag: reminder._id,
        title: "Saved for later",
        body: "“Why bread rises” is ready when you are.",
        data: {
          url: `/item/${reminder.itemId}`,
          kind: "read_reminder",
          notificationId: reminder._id,
        },
        sound: "default",
        channelId: "save-reminders",
      },
    ]);
  });

  it("names the device's registration in the reminder", async () => {
    const { t, reminder } = await queued();
    await t.run(async (ctx) => {
      const device = await ctx.db.query("notificationDevices").unique();
      await ctx.db.patch(device!._id, { registrationId: "REG-A" });
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", fetchMock);
    await t.action(internal.notificationDelivery.sendReminder, {
      reminderId: reminder._id,
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)[0].data).toEqual({
      url: `/item/${reminder.itemId}`,
      kind: "read_reminder",
      notificationId: reminder._id,
      registrationId: "REG-A",
    });
  });

  it("closes a cook reminder queued before recipes were retired, unsent", async () => {
    const { t, reminder } = await queued();
    await t.run(async (ctx) => {
      await ctx.db.patch(reminder._id, { kind: "cook" });
      await ctx.db.patch(reminder.itemId, { recipe: recipe.recipe });
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await t.action(internal.notificationDelivery.sendReminder, {
      reminderId: reminder._id,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "failed",
      deliveryError: "kind_retired",
    });
  });

  it("names the save in the device's language", async () => {
    const { t, reminder } = await queued();
    await t.run(async (ctx) => {
      const device = await ctx.db.query("notificationDevices").unique();
      await ctx.db.patch(device!._id, { locale: "ja" });
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", fetchMock);
    await t.action(internal.notificationDelivery.sendReminder, {
      reminderId: reminder._id,
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)[0].title).toBe(
      translations.ja.reminder.read.title,
    );
  });

  it("asks about the place and links to the save it came from", async () => {
    const { t, reminder } = await queued("visit");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", fetchMock);
    await t.action(internal.notificationDelivery.sendReminder, {
      reminderId: reminder._id,
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)[0]).toMatchObject({
      title: "From your saved places",
      body: "Still want to go to “As Bifanas do Afonso”?",
      data: { url: `/item/${reminder.itemId}`, kind: "visit_reminder" },
    });
  });

  it("does not name a place removed since it was queued", async () => {
    const { t, userId, reminder } = await queued("visit");
    await t.run((ctx) =>
      ctx.db.insert("placeRemovals", removalOf("As Bifanas do Afonso", userId)),
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", fetchMock);
    await t.action(internal.notificationDelivery.sendReminder, {
      reminderId: reminder._id,
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)[0].body).toBe(
      "Still want to go to “Castelo de São Jorge”?",
    );
  });

  it("moves on to the next place, or stays quiet, after a We went since", async () => {
    const { t, userId, reminder } = await queued("visit");
    const went = (name: string) =>
      t.run((ctx) =>
        ctx.db.insert("placeVisits", {
          userId,
          key: placeKey(name),
          name,
          itemId: reminder.itemId,
          visitedAt: NOW,
        }),
      );
    await went("As Bifanas do Afonso");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json([{ status: "ok", id: "ticket-a" }]));
    vi.stubGlobal("fetch", fetchMock);
    await t.action(internal.notificationDelivery.sendReminder, {
      reminderId: reminder._id,
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)[0].body).toBe(
      "Still want to go to “Castelo de São Jorge”?",
    );

    const second = await queued("visit");
    for (const name of reel.places)
      await second.t.run((ctx) =>
        ctx.db.insert("placeVisits", {
          userId: second.userId,
          key: placeKey(name),
          name,
          itemId: second.reminder.itemId,
          visitedAt: NOW,
        }),
      );
    const quiet = vi.fn();
    vi.stubGlobal("fetch", quiet);
    await second.t.action(internal.notificationDelivery.sendReminder, {
      reminderId: second.reminder._id,
    });
    expect(quiet).not.toHaveBeenCalled();
    const [closed] = await second.reminders();
    expect(closed).toMatchObject({
      deliveryStatus: "failed",
      deliveryError: "no_items",
    });
  });

  it("records one send event once the receipt settles", async () => {
    const { t, reminder, userId } = await queued();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(json([{ status: "ok", id: "ticket-a" }]))
        .mockResolvedValue(json({ "ticket-a": { status: "ok" } })),
    );
    const send = () =>
      t.action(internal.notificationDelivery.sendReminder, {
        reminderId: reminder._id,
      });
    const telemetry = async () =>
      (
        await t.run((ctx) =>
          ctx.db.system.query("_scheduled_functions").collect(),
        )
      ).filter((job) => job.name.includes("captureNotification"));
    await send();
    expect(await telemetry()).toHaveLength(0);
    const row = await t.run((ctx) => ctx.db.get(reminder._id));
    vi.setSystemTime(row!.deliveryNextAttemptAt!);
    await send();
    await send();
    const jobs = await telemetry();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].args[0]).toMatchObject({
      userId,
      notificationId: reminder._id,
      kind: "read_reminder",
      itemCount: 1,
      delivered: true,
    });
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "complete",
    });
  });

  it("counts a push Expo accepted as delivered when the switch turns off", async () => {
    const { t, reminder } = await queued();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(json([{ status: "ok", id: "ticket-a" }])),
    );
    const send = () =>
      t.action(internal.notificationDelivery.sendReminder, {
        reminderId: reminder._id,
      });
    await send();
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "pending",
      deliveryRecipients: [{ state: "receipt" }],
    });
    await t.run(async (ctx) => {
      const row = await ctx.db.query("notificationPreferences").unique();
      await ctx.db.patch(row!._id, { remindersEnabled: false });
    });
    const row = await t.run((ctx) => ctx.db.get(reminder._id));
    vi.setSystemTime(row!.deliveryNextAttemptAt!);
    await send();
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "complete",
      deliveryError: "notifications_disabled",
    });
  });

  it("does not remind about a save twice when the phone signed out before the receipt came", async () => {
    const { t, reminder, prepare, due, reminders } = await queued();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(json([{ status: "ok", id: "ticket-a" }]))
        .mockResolvedValue(json({ "ticket-a": { status: "ok" } })),
    );
    const send = () =>
      t.action(internal.notificationDelivery.sendReminder, {
        reminderId: reminder._id,
      });
    const signedIn = (enabled: boolean) =>
      t.run(async (ctx) => {
        const device = await ctx.db
          .query("notificationDevices")
          .withIndex("by_token", (q) => q.eq("token", "token-a"))
          .unique();
        await ctx.db.patch(device!._id, { enabled });
      });
    await send();
    await signedIn(false);
    const row = await t.run((ctx) => ctx.db.get(reminder._id));
    vi.setSystemTime(row!.deliveryNextAttemptAt!);
    await send();
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "complete",
      deliveryRecipients: [{ token: "token-a", state: "delivered" }],
    });
    await signedIn(true);
    await due(NOW + DAY);
    await prepare(NOW + DAY);
    expect(await reminders()).toHaveLength(1);
  });

  it("sends nothing for a save deleted or a switch turned off since", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const deleted = await queued();
    await deleted.t.run((ctx) => ctx.db.delete(deleted.reminder.itemId));
    await deleted.t.action(internal.notificationDelivery.sendReminder, {
      reminderId: deleted.reminder._id,
    });
    expect(
      await deleted.t.run((ctx) => ctx.db.get(deleted.reminder._id)),
    ).toMatchObject({ deliveryStatus: "failed", deliveryError: "no_items" });

    const off = await queued();
    await off.t.run(async (ctx) => {
      const row = await ctx.db.query("notificationPreferences").unique();
      await ctx.db.patch(row!._id, { remindersEnabled: false });
    });
    await off.t.action(internal.notificationDelivery.sendReminder, {
      reminderId: off.reminder._id,
    });
    expect(
      await off.t.run((ctx) => ctx.db.get(off.reminder._id)),
    ).toMatchObject({
      deliveryStatus: "failed",
      deliveryError: "notifications_disabled",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("closes a reminder whose owner is gone instead of queueing it again", async () => {
    const { t, userId, reminder } = await queued();
    await t.run((ctx) => ctx.db.delete(userId));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const before = await sendJobs(t);
    await t.action(internal.notificationDelivery.sendReminder, {
      reminderId: reminder._id,
    });
    await t.mutation(internal.notificationDelivery.recover, {});
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "failed",
      deliveryError: "owner_unavailable",
    });
    expect(await sendJobs(t)).toBe(before);
  });

  it("closes a reminder already sent once when its owner is gone, with no send event", async () => {
    const { t, userId, reminder } = await queued();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(json([{ status: "ok", id: "ticket-a" }])),
    );
    const send = () =>
      t.action(internal.notificationDelivery.sendReminder, {
        reminderId: reminder._id,
      });
    await send();
    const sent = await t.run((ctx) => ctx.db.get(reminder._id));
    expect(sent?.deliveryRecipients).toMatchObject([{ state: "receipt" }]);
    await t.run((ctx) => ctx.db.delete(userId));
    vi.setSystemTime(sent!.deliveryNextAttemptAt!);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const before = await sendJobs(t);
    await send();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "failed",
      deliveryError: "owner_unavailable",
    });
    expect(await sendJobs(t)).toBe(before);
  });

  it("settles a reminder already in flight when deletion begins, with no send event", async () => {
    const { t, userId, reminder } = await queued();
    const claimed = await t.mutation(
      internal.notificationDelivery.claimReminder,
      {
        reminderId: reminder._id,
      },
    );
    await t.run((ctx) => ctx.db.patch(userId, { deleting: true }));
    const before = await sendJobs(t);
    await t.mutation(internal.notificationDelivery.finishReminder, {
      reminderId: reminder._id,
      attempt: claimed!.attempt,
      recipients: [{ token: "token-a", state: "delivered" }],
    });
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "complete",
    });
    expect(await sendJobs(t)).toBe(before);
  });

  it("drops a reminder that could not go out the same day", async () => {
    const { t, reminder } = await queued();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const send = () =>
      t.action(internal.notificationDelivery.sendReminder, {
        reminderId: reminder._id,
      });
    await send();
    vi.setSystemTime(NOW + 6 * 60 * 60 * 1000);
    await send();
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "failed",
      deliveryError: "expired",
    });
  });

  it("does not say an article is unread once it was opened before a retry", async () => {
    const { t, reminder, open } = await queued();
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const send = () =>
      t.action(internal.notificationDelivery.sendReminder, {
        reminderId: reminder._id,
      });
    await send();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await open(reminder.itemId, NOW + 60_000);
    const row = await t.run((ctx) => ctx.db.get(reminder._id));
    vi.setSystemTime(row!.deliveryNextAttemptAt!);
    await send();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await t.run((ctx) => ctx.db.get(reminder._id))).toMatchObject({
      deliveryStatus: "failed",
      deliveryError: "item_opened",
    });
  });

  it("counts a reminder one device confirmed, even if another never answered", async () => {
    const { t, reminder, userId } = await queued();
    await t.run((ctx) =>
      ctx.db.insert("notificationDevices", {
        userId,
        token: "token-b",
        platform: "android",
        enabled: true,
        lastSeenAt: NOW,
      }),
    );
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          json([
            { status: "ok", id: "ticket-a" },
            { status: "ok", id: "ticket-b" },
          ]),
        )
        .mockResolvedValue(json({ "ticket-a": { status: "ok" } })),
    );
    const send = () =>
      t.action(internal.notificationDelivery.sendReminder, {
        reminderId: reminder._id,
      });
    await send();
    const row = await t.run((ctx) => ctx.db.get(reminder._id));
    vi.setSystemTime(row!.deliveryNextAttemptAt!);
    await send();
    vi.setSystemTime(NOW + 6 * 60 * 60 * 1000);
    await send();
    const final = await t.run((ctx) => ctx.db.get(reminder._id));
    expect(final).toMatchObject({ deliveryStatus: "complete" });
    expect(final?.deliveredAt).toBeDefined();
    const events = (
      await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      )
    ).filter((job) => job.name.includes("captureNotification"));
    expect(events).toHaveLength(1);
    expect(events[0].args[0]).toMatchObject({ delivered: true });
  });
});
