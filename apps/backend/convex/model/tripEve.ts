import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { LEASE_MS } from "./notificationFields";
import { localHourOnDayAt } from "./notificationSchedule";
import { MAX_LATE_MS, MIN_GAP_MS } from "./saveReminders";

export const TRIP_EVE_HOUR = 18;
export const TRIP_EVE_MAX_AGE_MS = 3 * 60 * 60 * 1000;
export const HELD_OFF_DATE = "date_moved";

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_LEAD_MS = 6 * 60 * 60 * 1000;
const MAX_TRIP_STOPS = 300;

type DatedTrip = Pick<Doc<"tripPlans">, "startDate" | "_creationTime">;

export function tripEveAt(
  startDate: string,
  timezone: string | undefined,
): number {
  return localHourOnDayAt(startDate, -1, TRIP_EVE_HOUR, timezone);
}

export function tripEveDue(
  trip: DatedTrip,
  timezone: string | undefined,
  now: number,
): boolean {
  if (trip.startDate === undefined) return false;
  const eveAt = tripEveAt(trip.startDate, timezone);
  return (
    eveAt <= now &&
    now < eveAt + MAX_LATE_MS &&
    trip._creationTime < eveAt - MIN_LEAD_MS
  );
}

export function nextTripEveAt(
  trips: readonly DatedTrip[],
  timezone: string | undefined,
  now: number,
): number | undefined {
  const upcoming = trips.flatMap((trip) => {
    if (trip.startDate === undefined) return [];
    const eveAt = tripEveAt(trip.startDate, timezone);
    return trip._creationTime < eveAt - MIN_LEAD_MS && now < eveAt + MAX_LATE_MS
      ? [eveAt]
      : [];
  });
  return upcoming.length === 0 ? undefined : Math.min(...upcoming);
}

export function tripEveDateRange(now: number): { from: string; to: string } {
  const day = (offset: number) =>
    new Date(now + offset * DAY_MS).toISOString().slice(0, 10);
  return { from: day(-1), to: day(2) };
}

const MAX_EVE_ROWS = 20;

type EveRow = Pick<Doc<"tripEveReminders">, "startDate">;

export function remindsTripDate(
  row: EveRow,
  trip: Pick<Doc<"tripPlans">, "startDate">,
): boolean {
  return (row.startDate ?? trip.startDate) === trip.startDate;
}

async function countedEves(
  ctx: QueryCtx,
  rows: Doc<"tripEveReminders">[],
): Promise<Doc<"tripEveReminders">[]> {
  const counted = [];
  for (const row of rows) {
    if (row.deliveryStatus === "failed") continue;
    if (row.deliveryStatus === "pending" && !row.deliveryAttempts) {
      const trip = await ctx.db.get(row.tripId);
      if (trip !== null && !remindsTripDate(row, trip)) continue;
    }
    counted.push(row);
  }
  return counted;
}

export async function recentEves(
  ctx: QueryCtx,
  userId: string,
  now: number,
  withinMs: number,
  except?: Id<"tripEveReminders">,
): Promise<Doc<"tripEveReminders">[]> {
  const rows = await ctx.db
    .query("tripEveReminders")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .order("desc")
    .take(MAX_EVE_ROWS);
  return countedEves(
    ctx,
    rows.filter((row) => row._id !== except && now - row.createdAt < withinMs),
  );
}

export async function pushedRecently(
  ctx: QueryCtx,
  userId: string,
  now: number,
  except?: Id<"tripEveReminders">,
): Promise<boolean> {
  const [eves, reminders] = await Promise.all([
    recentEves(ctx, userId, now, MIN_GAP_MS, except),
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

export async function moveTripEves(
  ctx: MutationCtx,
  trip: Doc<"tripPlans">,
  to: string,
): Promise<void> {
  if (trip.startDate === undefined) return;
  const rows = await ctx.db
    .query("tripEveReminders")
    .withIndex("by_trip", (q) => q.eq("tripId", trip._id))
    .order("desc")
    .take(MAX_EVE_ROWS);
  const now = Date.now();
  const wakeAt = now + LEASE_MS;
  for (const row of rows) {
    const startDate = row.startDate ?? trip.startDate;
    const restored = row.deliveryStatus === "pending" && startDate === to;
    const held = restored && row.deliveryError === HELD_OFF_DATE;
    const wake = restored && (row.deliveryNextAttemptAt ?? 0) > wakeAt;
    if (row.startDate === undefined || wake || held)
      await ctx.db.patch(row._id, {
        startDate,
        ...(wake && { deliveryNextAttemptAt: wakeAt }),
        ...(held && { deliveryNextAttemptAt: now }),
      });
    if (held)
      await ctx.scheduler.runAfter(
        0,
        internal.notificationDelivery.sendTripEve,
        { reminderId: row._id },
      );
  }
}

export async function tripDateReminded(
  ctx: QueryCtx,
  trip: Doc<"tripPlans">,
): Promise<boolean> {
  const rows = await ctx.db
    .query("tripEveReminders")
    .withIndex("by_trip", (q) => q.eq("tripId", trip._id))
    .order("desc")
    .take(MAX_EVE_ROWS);
  return rows.some((row) => remindsTripDate(row, trip));
}

type PlannedStop = Pick<Doc<"tripStops">, "day" | "source">;

function isSavedStop(stop: PlannedStop): boolean {
  return stop.day >= 1 && (stop.source === "save" || stop.source === "list");
}

export function savedStopCount(stops: readonly PlannedStop[]): number {
  return stops.filter(isSavedStop).length;
}

export async function tripSavedStopCount(
  ctx: QueryCtx,
  tripId: Id<"tripPlans">,
): Promise<number> {
  return savedStopCount(
    await ctx.db
      .query("tripStops")
      .withIndex("by_trip_and_day", (q) => q.eq("tripId", tripId).gte("day", 1))
      .take(MAX_TRIP_STOPS),
  );
}

export async function tripHasSavedStop(
  ctx: QueryCtx,
  tripId: Id<"tripPlans">,
): Promise<boolean> {
  let scanned = 0;
  for await (const stop of ctx.db
    .query("tripStops")
    .withIndex("by_trip_and_day", (q) =>
      q.eq("tripId", tripId).gte("day", 1),
    )) {
    if (isSavedStop(stop)) return true;
    scanned += 1;
    if (scanned >= MAX_TRIP_STOPS) return false;
  }
  return false;
}
