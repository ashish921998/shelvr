import {
  DIGEST_WINDOW_MS,
  nativeKindValidator,
  notificationLocale,
  type NativeKind,
  MAX_DEVICES_PER_NOTIFICATION,
} from "./model/notificationFields";
import { ConvexError, v } from "convex/values";
import {
  internalMutation,
  mutation,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { enrichItems, enrichedItemValidator } from "./items";
import { tripStopItemIds } from "./tripData";
import { liveOwner, authedMutation, authedQuery } from "./model/auth";
import { MAX_CAPTURE_TOKEN_LENGTH, sha256Hex } from "./model/captureTokens";
import {
  localHour,
  nextLocalHourAt,
  nextWeeklyDigestAt,
  parseTimezoneInput,
  rebookedSchedule,
  resolveTimezone,
} from "./model/notificationSchedule";
import { takeWithinBytes } from "./model/readBudget";
import {
  SHELF_HISTORY,
  SHELF_SCAN_BYTES,
  SHELF_SCAN_ITEMS,
  SHELF_SIZE,
  archiveCheckOrder,
  archiveLimit,
  chooseRecent,
  composeShelf,
  shelfCandidates,
  showsWeeklyShelf,
  weekStart,
} from "./model/weeklyShelf";
import {
  DEFAULT_REMINDER_HOUR,
  HOUR_SAMPLE_WINDOW_MS,
  IGNORED_STREAK,
  MAX_LATE_MS,
  MIN_GAP_MS,
  WEEK_MS,
  WEEKLY_LIMIT,
  openedTooRecently,
  preferredReminderHour,
  reminderBlocked,
  remindersOn,
  reminderCandidates,
  saveRemindersLive,
  VISIT_REPEAT_AFTER_MS,
} from "./model/saveReminders";
import { placeKey } from "./model/plan";
import {
  nextTripEveAt,
  tripEveDateRange,
  tripEveDue,
  tripHasSavedStop,
} from "./model/tripEve";
import { visibleItemPlaces, userRemovals } from "./model/placeRemovals";
import { userVisits, visitedKeysOnItem } from "./model/placeVisits";

const digestResponseValidator = v.object({
  _id: v.id("weeklyDigests"),
  weekStart: v.number(),
  createdAt: v.number(),
  openedAt: v.optional(v.number()),
  itemCount: v.number(),
  items: v.array(enrichedItemValidator),
});

const preferencesValidator = v.object({
  weeklyShelfEnabled: v.boolean(),
  nextDigestAt: v.union(v.number(), v.null()),
  timezone: v.union(v.string(), v.null()),
  remindersEnabled: v.boolean(),
});

export const DUE_DIGEST_BATCH_SIZE = 50;
const DUE_REMINDER_BATCH_SIZE = 50;
const DUE_TRIP_EVE_BATCH_SIZE = 50;
const UPCOMING_TRIPS_SCANNED = 5;
const REMINDER_SCAN_ROWS = 500;
const REMINDER_SCAN_BYTES = 6 * 1024 * 1024;
const REMINDER_CHECKS_PER_KIND = 100;
const MAX_FAILED_REMINDERS = 2;
const INSTALL_RETIRE_BATCH = 20;

async function retireOtherRowsForInstall(
  ctx: MutationCtx,
  installSecretHash: string,
  keepToken: string,
) {
  for (;;) {
    const rows = await ctx.db
      .query("notificationDevices")
      .withIndex("by_installSecretHash_and_enabled", (q) =>
        q.eq("installSecretHash", installSecretHash).eq("enabled", true),
      )
      .take(INSTALL_RETIRE_BATCH + 1);
    const stale = rows.filter((row) => row.token !== keepToken);
    for (const row of stale) {
      await ctx.db.patch(row._id, { enabled: false });
    }
    if (rows.length <= INSTALL_RETIRE_BATCH) return;
  }
}

export const getPreferences = authedQuery({
  args: {},
  returns: preferencesValidator,
  handler: async (ctx) => {
    const { userId } = ctx;
    const preferences = await ctx.db
      .query("notificationPreferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    return {
      weeklyShelfEnabled: preferences?.weeklyShelfEnabled ?? false,
      nextDigestAt: preferences?.weeklyShelfEnabled
        ? (preferences.nextDigestAt ?? null)
        : null,
      timezone: preferences?.timezone ?? null,
      remindersEnabled: preferences !== null && remindersOn(preferences),
    };
  },
});

export const setPreferences = authedMutation({
  args: {
    weeklyShelfEnabled: v.boolean(),
    nextDigestAt: v.optional(v.number()),
    timezone: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const existing = await ctx.db
      .query("notificationPreferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    const now = Date.now();
    if (
      args.nextDigestAt !== undefined &&
      (!Number.isSafeInteger(args.nextDigestAt) ||
        args.nextDigestAt < now - DIGEST_WINDOW_MS ||
        args.nextDigestAt > now + DIGEST_WINDOW_MS)
    ) {
      throw new Error(
        "nextDigestAt must be a valid timestamp within one week of now",
      );
    }
    const timezone =
      parseTimezoneInput(args.timezone) ?? resolveTimezone(existing?.timezone);
    const previous = existing?.nextDigestAt;
    const kept =
      previous !== undefined &&
      previous > now &&
      previous <= now + DIGEST_WINDOW_MS
        ? previous
        : nextWeeklyDigestAt(now, timezone);
    const rebooked =
      existing === null
        ? undefined
        : rebookedSchedule(
            existing,
            timezone,
            now,
            remindersOn(existing) ? DEFAULT_REMINDER_HOUR : null,
          );
    const nextDigestAt = rebooked?.nextDigestAt ?? kept;
    const fields = {
      weeklyShelfEnabled: args.weeklyShelfEnabled,
      nextDigestAt: args.weeklyShelfEnabled
        ? (args.nextDigestAt ?? nextDigestAt)
        : nextDigestAt,
      timezone,
      ...(rebooked?.nextReminderAt !== undefined
        ? { nextReminderAt: rebooked.nextReminderAt }
        : {}),
      updatedAt: now,
    };
    if (existing === null) {
      await ctx.db.insert("notificationPreferences", { userId, ...fields });
    } else {
      await ctx.db.patch(existing._id, fields);
    }
    return null;
  },
});

function nativePushFields(args: {
  platform: "ios" | "android";
  nativeToken?: string;
  nativeKind?: NativeKind;
}): { nativeToken?: string; nativeKind?: NativeKind } {
  if (args.nativeToken === undefined && args.nativeKind === undefined)
    return { nativeToken: undefined, nativeKind: undefined };
  const nativeToken = args.nativeToken?.trim() ?? "";
  const platform = args.nativeKind === "fcm" ? "android" : "ios";
  if (
    nativeToken.length === 0 ||
    nativeToken.length > 4096 ||
    args.nativeKind === undefined ||
    args.platform !== platform
  )
    throw new Error("Invalid native push token");
  return { nativeToken, nativeKind: args.nativeKind };
}

export const registerDevice = authedMutation({
  args: {
    locale: v.optional(v.string()),
    token: v.string(),
    platform: v.union(v.literal("ios"), v.literal("android")),
    nextDigestAt: v.optional(v.number()),
    timezone: v.optional(v.string()),
    installSecret: v.optional(v.string()),
    registrationId: v.optional(v.string()),
    nativeToken: v.optional(v.string()),
    nativeKind: v.optional(nativeKindValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const token = args.token.trim();
    if (token.length === 0 || token.length > 4096) {
      throw new Error("Invalid notification token");
    }
    const native = nativePushFields(args);
    if (
      args.installSecret !== undefined &&
      (args.installSecret.length === 0 ||
        args.installSecret.length > MAX_CAPTURE_TOKEN_LENGTH)
    ) {
      throw new Error("Invalid install secret");
    }
    if (
      args.registrationId !== undefined &&
      (args.registrationId.length !== 36 || !args.installSecret)
    )
      throw new Error("Invalid registration id");
    const installSecretHash =
      args.installSecret === undefined
        ? undefined
        : await sha256Hex(args.installSecret);
    const timezone = parseTimezoneInput(args.timezone);
    const locale = notificationLocale(args.locale);
    const languageFields = locale === undefined ? {} : { locale };

    const existingToken = await ctx.db
      .query("notificationDevices")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    const now = Date.now();
    if (existingToken === null) {
      await ctx.db.insert("notificationDevices", {
        userId,
        token,
        platform: args.platform,
        ...languageFields,
        installSecretHash,
        registrationId: args.registrationId,
        ...native,
        enabled: true,
        lastSeenAt: now,
      });
    } else if (
      existingToken.userId === userId ||
      !existingToken.enabled ||
      (installSecretHash !== undefined &&
        existingToken.installSecretHash === installSecretHash)
    ) {
      await ctx.db.patch(existingToken._id, {
        userId,
        registrationId: args.registrationId,
        installSecretHash:
          installSecretHash ??
          (existingToken.userId === userId
            ? existingToken.installSecretHash
            : undefined),
        platform: args.platform,
        ...languageFields,
        ...native,
        enabled: true,
        lastSeenAt: now,
      });
    } else {
      throw new ConvexError({
        code: "notification_token_owned_by_another_account",
        message:
          "This device is registered to another account. Sign out of that account on this device first.",
      });
    }
    if (installSecretHash !== undefined) {
      await retireOtherRowsForInstall(ctx, installSecretHash, token);
    }

    const existingPreferences = await ctx.db
      .query("notificationPreferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (existingPreferences === null) {
      await ctx.db.insert("notificationPreferences", {
        userId,
        weeklyShelfEnabled: false,
        nextDigestAt: nextWeeklyDigestAt(now, timezone),
        timezone,
        nextReminderAt: nextLocalHourAt(now, timezone, DEFAULT_REMINDER_HOUR),
        updatedAt: now,
      });
    } else {
      const rebooked =
        timezone === undefined
          ? undefined
          : rebookedSchedule(
              existingPreferences,
              timezone,
              now,
              remindersOn(existingPreferences) ? DEFAULT_REMINDER_HOUR : null,
            );
      const arm =
        rebooked === undefined &&
        remindersOn(existingPreferences) &&
        existingPreferences.nextReminderAt === undefined;
      if (rebooked !== undefined || arm) {
        await ctx.db.patch(existingPreferences._id, {
          ...rebooked,
          ...(arm
            ? {
                nextReminderAt: nextLocalHourAt(
                  now,
                  existingPreferences.timezone,
                  DEFAULT_REMINDER_HOUR,
                ),
              }
            : {}),
          updatedAt: now,
        });
      }
    }
    return null;
  },
});

export const setSaveReminders = authedMutation({
  args: { enabled: v.boolean(), timezone: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const existing = await ctx.db
      .query("notificationPreferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    const now = Date.now();
    const timezone =
      parseTimezoneInput(args.timezone) ?? resolveTimezone(existing?.timezone);
    const rebooked =
      existing === null
        ? undefined
        : rebookedSchedule(existing, timezone, now, null);
    const booked =
      rebooked === undefined ? existing?.nextReminderAt : undefined;
    const nextReminderAt = args.enabled
      ? (booked ?? nextLocalHourAt(now, timezone, DEFAULT_REMINDER_HOUR))
      : undefined;
    if (existing === null) {
      await ctx.db.insert("notificationPreferences", {
        userId,
        weeklyShelfEnabled: false,
        nextDigestAt: nextWeeklyDigestAt(now, timezone),
        timezone,
        remindersEnabled: args.enabled,
        nextReminderAt,
        updatedAt: now,
      });
    } else {
      await ctx.db.patch(existing._id, {
        remindersEnabled: args.enabled,
        nextReminderAt,
        timezone,
        ...(rebooked === undefined
          ? {}
          : { nextDigestAt: rebooked.nextDigestAt }),
        updatedAt: now,
      });
    }
    return null;
  },
});

export const unregisterDevice = authedMutation({
  args: { token: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const device = await ctx.db
      .query("notificationDevices")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .unique();
    if (device?.userId === userId)
      await ctx.db.patch(device._id, { enabled: false });
    return null;
  },
});

export const unregisterInstallation = mutation({
  args: {
    token: v.string(),
    installSecret: v.string(),
    registrationId: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { token: rawToken, installSecret, registrationId }) => {
    const token = rawToken.trim();
    if (
      !token ||
      token.length > 4096 ||
      !installSecret ||
      installSecret.length > MAX_CAPTURE_TOKEN_LENGTH
    ) {
      return null;
    }
    const device = await ctx.db
      .query("notificationDevices")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    if (
      device?.enabled &&
      device.registrationId === registrationId &&
      device.installSecretHash === (await sha256Hex(installSecret))
    ) {
      await ctx.db.patch(device._id, { enabled: false });
    }
    return null;
  },
});

export const markItemOpened = authedMutation({
  args: { itemId: v.id("items") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const item = await ctx.db.get(args.itemId);
    if (item === null || item.userId !== userId) {
      return null;
    }
    const existing = await ctx.db
      .query("itemReads")
      .withIndex("by_user_and_item", (q) =>
        q.eq("userId", userId).eq("itemId", args.itemId),
      )
      .unique();
    const now = Date.now();
    if (existing === null) {
      await ctx.db.insert("itemReads", {
        userId,
        itemId: args.itemId,
        firstOpenedAt: now,
        lastOpenedAt: now,
      });
    } else {
      await ctx.db.patch(existing._id, { lastOpenedAt: now });
    }
    return null;
  },
});

export const getDigest = authedQuery({
  args: { id: v.optional(v.id("weeklyDigests")) },
  returns: v.union(digestResponseValidator, v.null()),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const digest =
      args.id !== undefined
        ? await ctx.db.get(args.id)
        : ((
            await ctx.db
              .query("weeklyDigests")
              .withIndex("by_user", (q) => q.eq("userId", userId))
              .order("desc")
              .take(1)
          )[0] ?? null);
    if (digest === null || digest.userId !== userId) {
      return null;
    }

    const items: Doc<"items">[] = [];
    for (const itemId of digest.itemIds) {
      const item = await ctx.db.get(itemId);
      if (item !== null && item.userId === userId && item.status === "ready") {
        items.push(item);
      }
    }
    return {
      _id: digest._id,
      weekStart: digest.weekStart,
      createdAt: digest.createdAt,
      openedAt: digest.openedAt,
      itemCount: items.length,
      items: await enrichItems(ctx, items),
    };
  },
});

export const markDigestOpened = authedMutation({
  args: { id: v.id("weeklyDigests") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const digest = await ctx.db.get(args.id);
    if (
      digest !== null &&
      digest.userId === userId &&
      digest.openedAt === undefined
    ) {
      await ctx.db.patch(digest._id, { openedAt: Date.now() });
    }
    return null;
  },
});

export const prepareDueWeeklyDigests = internalMutation({
  args: {
    now: v.optional(v.number()),
    cursor: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const due = await ctx.db
      .query("notificationPreferences")
      .withIndex("by_enabled_and_next_digest_at", (q) =>
        q.eq("weeklyShelfEnabled", true).lte("nextDigestAt", now),
      )
      .paginate({
        cursor: args.cursor ?? null,
        numItems: DUE_DIGEST_BATCH_SIZE,
      });
    for (const preferences of due.page) {
      await ctx.scheduler.runAfter(
        0,
        internal.notifications.prepareWeeklyDigest,
        {
          userId: preferences.userId,
          now,
        },
      );
    }
    if (!due.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.notifications.prepareDueWeeklyDigests,
        { now, cursor: due.continueCursor },
      );
    }
    return null;
  },
});

async function wasOpened(
  ctx: QueryCtx,
  userId: string,
  itemId: Id<"items">,
): Promise<boolean> {
  const read = await ctx.db
    .query("itemReads")
    .withIndex("by_user_and_item", (q) =>
      q.eq("userId", userId).eq("itemId", itemId),
    )
    .unique();
  return read !== null;
}

export const prepareWeeklyDigest = internalMutation({
  args: { userId: v.string(), now: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    if ((await liveOwner(ctx, args.userId)) === null) return null;
    const preferences = await ctx.db
      .query("notificationPreferences")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (
      preferences === null ||
      !preferences.weeklyShelfEnabled ||
      preferences.nextDigestAt > args.now
    ) {
      return null;
    }

    const { rows: items } = await takeWithinBytes(
      ctx.db
        .query("items")
        .withIndex("by_user_and_status", (q) =>
          q.eq("userId", args.userId).eq("status", "ready"),
        )
        .order("desc"),
      { maxRows: SHELF_SCAN_ITEMS, maxBytes: SHELF_SCAN_BYTES },
    );
    const recentDigests = await ctx.db
      .query("weeklyDigests")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(SHELF_HISTORY);
    // A shelf that never reached a device has not shown its saves to anyone.
    const previouslyIncluded = new Set<string>(
      recentDigests
        .filter(
          (digest) =>
            digest.deliveryStatus !== "failed" ||
            digest.deliverySentAt !== undefined,
        )
        .flatMap((digest) => digest.itemIds),
    );
    const planned = await tripStopItemIds(ctx, args.userId);
    const candidates = shelfCandidates(
      items,
      new Set([...previouslyIncluded, ...planned]),
      args.now,
    );

    const recentOpened = await Promise.all(
      candidates.recent.map((item) => wasOpened(ctx, args.userId, item._id)),
    );
    const recent = chooseRecent(
      candidates.recent.filter((_, index) => !recentOpened[index]),
    );

    const archive: Doc<"items">[] = [];
    const wanted = archiveLimit(recent.length);
    for (const item of archiveCheckOrder(
      candidates.archive,
      args.userId,
      args.now,
    )) {
      if (archive.length >= wanted) break;
      if (!(await wasOpened(ctx, args.userId, item._id))) archive.push(item);
    }
    const selected = composeShelf(recent, archive);

    const nextDigestAt = nextWeeklyDigestAt(args.now, preferences.timezone);
    await ctx.db.patch(preferences._id, {
      nextDigestAt,
      updatedAt: args.now,
    });
    if (selected.length < SHELF_SIZE) {
      return null;
    }

    const currentWeekStart = weekStart(args.now);
    const existing = await ctx.db
      .query("weeklyDigests")
      .withIndex("by_user_and_week", (q) =>
        q.eq("userId", args.userId).eq("weekStart", currentWeekStart),
      )
      .unique();
    if (existing !== null) {
      return null;
    }

    const digestId = await ctx.db.insert("weeklyDigests", {
      userId: args.userId,
      weekStart: currentWeekStart,
      itemIds: selected.map((item) => item._id),
      createdAt: args.now,
      deliveryStatus: "pending",
      deliveryNextAttemptAt: args.now,
    });
    await ctx.scheduler.runAfter(0, internal.notificationDelivery.send, {
      digestId,
    });
    return null;
  },
});

export const prepareDueSaveReminders = internalMutation({
  args: {
    now: v.optional(v.number()),
    cursor: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!saveRemindersLive()) return null;
    const now = args.now ?? Date.now();
    const due = await ctx.db
      .query("notificationPreferences")
      .withIndex("by_next_reminder_at", (q) =>
        q.gte("nextReminderAt", 0).lte("nextReminderAt", now),
      )
      .paginate({
        cursor: args.cursor ?? null,
        numItems: DUE_REMINDER_BATCH_SIZE,
      });
    for (const preferences of due.page) {
      await ctx.scheduler.runAfter(
        0,
        internal.notifications.prepareSaveReminder,
        { userId: preferences.userId, now },
      );
    }
    if (!due.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.notifications.prepareDueSaveReminders,
        { now, cursor: due.continueCursor },
      );
    }
    return null;
  },
});

// One-off backfill: npx convex run notifications:armSaveReminders
export const armSaveReminders = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    const page = await ctx.db
      .query("notificationPreferences")
      .withIndex("by_next_reminder_at", (q) =>
        q.eq("nextReminderAt", undefined),
      )
      .paginate({ cursor: args.cursor ?? null, numItems: 100 });
    for (const preferences of page.page) {
      if (!remindersOn(preferences)) continue;
      await ctx.db.patch(preferences._id, {
        nextReminderAt: nextLocalHourAt(
          now,
          preferences.timezone,
          DEFAULT_REMINDER_HOUR,
        ),
        updatedAt: now,
      });
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.notifications.armSaveReminders, {
        cursor: page.continueCursor,
      });
    }
    return null;
  },
});

async function upcomingTripEveAt(
  ctx: QueryCtx,
  userId: string,
  timezone: string | undefined,
  now: number,
): Promise<number | undefined> {
  const trips = await ctx.db
    .query("tripPlans")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .order("desc")
    .take(UPCOMING_TRIPS_SCANNED);
  const upcoming = trips.filter(
    (trip) => nextTripEveAt([trip], timezone, now) !== undefined,
  );
  const saved = await Promise.all(
    upcoming.map((trip) => tripHasSavedStop(ctx, trip._id)),
  );
  return nextTripEveAt(
    upcoming.filter((_, index) => saved[index]),
    timezone,
    now,
  );
}

async function withOlderReadySaves(
  ctx: QueryCtx,
  userId: string,
  windowStart: number,
  recent: { rows: Doc<"items">[]; bytes: number },
): Promise<Doc<"items">[]> {
  if (
    recent.rows.length >= REMINDER_SCAN_ROWS ||
    recent.bytes >= REMINDER_SCAN_BYTES
  )
    return recent.rows;
  const older = await takeWithinBytes(
    ctx.db
      .query("items")
      .withIndex("by_user_and_status", (q) =>
        q
          .eq("userId", userId)
          .eq("status", "ready")
          .lte("_creationTime", windowStart),
      )
      .order("desc"),
    {
      maxRows: REMINDER_SCAN_ROWS - recent.rows.length,
      maxBytes: REMINDER_SCAN_BYTES - recent.bytes,
    },
  );
  return [...recent.rows, ...older.rows];
}

export const prepareSaveReminder = internalMutation({
  args: { userId: v.string(), now: v.number() },
  returns: v.null(),
  handler: async (ctx, { userId, now }) => {
    if ((await liveOwner(ctx, userId)) === null) return null;
    const preferences = await ctx.db
      .query("notificationPreferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (
      !saveRemindersLive() ||
      preferences === null ||
      preferences.nextReminderAt === undefined ||
      preferences.nextReminderAt > now
    ) {
      return null;
    }
    const late = now - preferences.nextReminderAt > MAX_LATE_MS;
    const device = await ctx.db
      .query("notificationDevices")
      .withIndex("by_user_and_enabled", (q) =>
        q.eq("userId", userId).eq("enabled", true),
      )
      .first();
    if (!remindersOn(preferences) || device === null) {
      await ctx.db.patch(preferences._id, {
        nextReminderAt: undefined,
        updatedAt: now,
      });
      return null;
    }

    const windowStart = now - HOUR_SAMPLE_WINDOW_MS;
    const recent = await takeWithinBytes(
      ctx.db
        .query("items")
        .withIndex("by_user_and_status", (q) =>
          q
            .eq("userId", userId)
            .eq("status", "ready")
            .gt("_creationTime", windowStart),
        )
        .order("desc"),
      { maxRows: REMINDER_SCAN_ROWS, maxBytes: REMINDER_SCAN_BYTES },
    );
    const hour = preferredReminderHour(
      recent.rows.map((item) =>
        localHour(item._creationTime, preferences.timezone),
      ),
    );
    await ctx.db.patch(preferences._id, {
      nextReminderAt: nextLocalHourAt(now, preferences.timezone, hour),
      updatedAt: now,
    });
    if (late) return null;

    const reminders = (
      await ctx.db
        .query("saveReminders")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .order("desc")
        .take(3 * Math.max(WEEKLY_LIMIT, IGNORED_STREAK))
    ).filter((reminder) => reminder.deliveryStatus !== "failed");
    const digests = await ctx.db
      .query("weeklyDigests")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(2);
    const shelvesSent = digests
      .filter((digest) => digest.deliveryStatus !== "failed")
      .map((digest) => digest.createdAt);
    const tripEvesSent = (
      await ctx.db
        .query("tripEveReminders")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .order("desc")
        .take(3 * WEEKLY_LIMIT)
    )
      .filter((eve) => eve.deliveryStatus !== "failed")
      .map((eve) => eve.createdAt);
    const upcomingEveAt = await upcomingTripEveAt(
      ctx,
      userId,
      preferences.timezone,
      now,
    );
    const sentAt = [
      ...reminders.map((reminder) => reminder.createdAt),
      ...shelvesSent,
      ...tripEvesSent,
    ].filter((at) => now - at < WEEK_MS);
    const streak = await Promise.all(
      reminders.slice(0, IGNORED_STREAK).map(async (reminder) => {
        const read = await ctx.db
          .query("itemReads")
          .withIndex("by_user_and_item", (q) =>
            q.eq("userId", userId).eq("itemId", reminder.itemId),
          )
          .unique();
        return {
          createdAt: reminder.createdAt,
          opened: read !== null && read.lastOpenedAt >= reminder.createdAt,
        };
      }),
    );
    // A shelf only the Swift iOS app would receive never goes out, so it holds no slot.
    const shelfReachable =
      preferences.weeklyShelfEnabled &&
      (
        await ctx.db
          .query("notificationDevices")
          .withIndex("by_user_and_enabled", (q) =>
            q.eq("userId", userId).eq("enabled", true),
          )
          .take(MAX_DEVICES_PER_NOTIFICATION)
      ).some(showsWeeklyShelf);
    const shelf = shelfReachable
      ? {
          nextAt: preferences.nextDigestAt,
          sentThisWeek: shelvesSent.some((at) => now - at < WEEK_MS),
        }
      : undefined;
    if (
      reminderBlocked(now, sentAt, streak, shelf, upcomingEveAt) !== undefined
    )
      return null;

    const items = await withOlderReadySaves(ctx, userId, windowStart, recent);
    const checks = { read: 0, cook: 0, visit: 0 };
    const removals = await userRemovals(ctx, userId);
    const visits = await userVisits(ctx, userId, items);
    for (const candidate of reminderCandidates(
      items.map((item) => visibleItemPlaces(item, removals)),
      now,
      reminders[0]?.kind,
      await tripStopItemIds(ctx, userId),
      (item) => visitedKeysOnItem(visits, item),
    )) {
      if (checks[candidate.kind]++ >= REMINDER_CHECKS_PER_KIND) continue;
      const earlier = await ctx.db
        .query("saveReminders")
        .withIndex("by_user_and_item", (q) =>
          q.eq("userId", userId).eq("itemId", candidate.item._id),
        )
        .take(MAX_FAILED_REMINDERS);
      if (
        earlier.length >= MAX_FAILED_REMINDERS ||
        earlier.some((reminder) => reminder.deliveryStatus !== "failed")
      )
        continue;
      const read = await ctx.db
        .query("itemReads")
        .withIndex("by_user_and_item", (q) =>
          q.eq("userId", userId).eq("itemId", candidate.item._id),
        )
        .unique();
      if (openedTooRecently(candidate.kind, read?.lastOpenedAt, now)) continue;
      const asked =
        candidate.kind === "visit" ? placeKey(candidate.subject) : undefined;
      if (asked !== undefined) {
        const samePlace = await ctx.db
          .query("saveReminders")
          .withIndex("by_user_and_place_key", (q) =>
            q.eq("userId", userId).eq("placeKey", asked),
          )
          .order("desc")
          .take(MAX_FAILED_REMINDERS + 1);
        if (
          samePlace.some(
            (reminder) =>
              reminder.deliveryStatus !== "failed" &&
              now - reminder.createdAt < VISIT_REPEAT_AFTER_MS,
          )
        )
          continue;
      }

      const reminderId = await ctx.db.insert("saveReminders", {
        userId,
        itemId: candidate.item._id,
        kind: candidate.kind,
        ...(asked !== undefined ? { placeKey: asked } : {}),
        createdAt: now,
        deliveryStatus: "pending",
        deliveryNextAttemptAt: now,
      });
      await ctx.scheduler.runAfter(
        0,
        internal.notificationDelivery.sendReminder,
        { reminderId },
      );
      return null;
    }
    return null;
  },
});

export const prepareDueTripEves = internalMutation({
  args: {
    now: v.optional(v.number()),
    cursor: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!saveRemindersLive()) return null;
    const now = args.now ?? Date.now();
    const { from, to } = tripEveDateRange(now);
    const page = await ctx.db
      .query("tripPlans")
      .withIndex("by_start_date", (q) =>
        q.gte("startDate", from).lte("startDate", to),
      )
      .paginate({
        cursor: args.cursor ?? null,
        numItems: DUE_TRIP_EVE_BATCH_SIZE,
      });
    for (const trip of page.page) {
      await ctx.scheduler.runAfter(0, internal.notifications.prepareTripEve, {
        tripId: trip._id,
        now,
      });
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.notifications.prepareDueTripEves,
        { now, cursor: page.continueCursor },
      );
    }
    return null;
  },
});

async function pushedRecently(
  ctx: QueryCtx,
  userId: string,
  now: number,
): Promise<boolean> {
  const [eves, reminders] = await Promise.all([
    ctx.db
      .query("tripEveReminders")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(2),
    ctx.db
      .query("saveReminders")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(2),
  ]);
  return [...eves, ...reminders].some(
    (row) =>
      row.deliveryStatus !== "failed" && now - row.createdAt < MIN_GAP_MS,
  );
}

async function newerTripTakesEve(
  ctx: QueryCtx,
  trip: Doc<"tripPlans">,
  timezone: string | undefined,
  now: number,
): Promise<boolean> {
  const newer = await ctx.db
    .query("tripPlans")
    .withIndex("by_user", (q) =>
      q.eq("userId", trip.userId).gt("_creationTime", trip._creationTime),
    )
    .order("desc")
    .take(UPCOMING_TRIPS_SCANNED);
  for (const other of newer) {
    if (
      tripEveDue(other, timezone, now) &&
      (await tripHasSavedStop(ctx, other._id))
    )
      return true;
  }
  return false;
}

export const prepareTripEve = internalMutation({
  args: { tripId: v.id("tripPlans"), now: v.number() },
  returns: v.null(),
  handler: async (ctx, { tripId, now }) => {
    if (!saveRemindersLive()) return null;
    const trip = await ctx.db.get(tripId);
    if (trip === null || (await liveOwner(ctx, trip.userId)) === null)
      return null;
    const preferences = await ctx.db
      .query("notificationPreferences")
      .withIndex("by_user", (q) => q.eq("userId", trip.userId))
      .unique();
    if (
      preferences === null ||
      !remindersOn(preferences) ||
      !tripEveDue(trip, preferences.timezone, now)
    )
      return null;
    const device = await ctx.db
      .query("notificationDevices")
      .withIndex("by_user_and_enabled", (q) =>
        q.eq("userId", trip.userId).eq("enabled", true),
      )
      .first();
    if (device === null) return null;
    const earlier = await ctx.db
      .query("tripEveReminders")
      .withIndex("by_trip", (q) => q.eq("tripId", tripId))
      .first();
    if (earlier !== null || !(await tripHasSavedStop(ctx, tripId))) return null;
    if (
      (await newerTripTakesEve(ctx, trip, preferences.timezone, now)) ||
      (await pushedRecently(ctx, trip.userId, now))
    )
      return null;
    const reminderId = await ctx.db.insert("tripEveReminders", {
      userId: trip.userId,
      tripId,
      createdAt: now,
      deliveryStatus: "pending",
      deliveryNextAttemptAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.notificationDelivery.sendTripEve, {
      reminderId,
    });
    return null;
  },
});
