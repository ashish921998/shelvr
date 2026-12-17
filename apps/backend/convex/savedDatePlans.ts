import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { authedMutation, authedQuery } from "./model/auth";
import {
  type SavedDateTime,
  savedDateStopValidator,
  savedDateTimeValidator,
} from "./model/datePlan";
import { logEvent } from "./model/log";
import { parseTimezoneInput } from "./model/notificationSchedule";
import { rateLimiter } from "./model/rateLimiter";
import { calendarDay, MAX_CITY_CHARS, tidyCity } from "./model/trip";
import { tidyPlace } from "./model/tripPlace";
import { requireCoveredList, requireListOrPro } from "./sharedLists";
import { requireProEntitlement } from "./subscriptions";

const MAX_SAVED_DATE_STOPS = 6;
const MAX_PLANS_PER_DAY = 5;
const MAX_RANGE_DAYS = 31;
const LIST_PAGE_MAX = MAX_PLANS_PER_DAY * MAX_RANGE_DAYS;
const MINUTES_PER_DAY = 24 * 60;

type SavedStop = Doc<"savedDatePlans">["stops"][number];

const savedDatePlanValidator = v.object({
  _id: v.id("savedDatePlans"),
  city: v.string(),
  date: v.string(),
  stops: v.array(savedDateStopValidator),
  listId: v.optional(v.id("sharedLists")),
  time: v.optional(savedDateTimeValidator),
});

async function requirePlanEntitlement(
  ctx: MutationCtx,
  userId: Id<"users">,
  listId: Id<"sharedLists"> | undefined,
): Promise<void> {
  if (listId === undefined) {
    await requireProEntitlement(ctx, userId);
  } else {
    await requireCoveredList(ctx, listId, userId);
  }
}

function requireDate(date: string): void {
  if (calendarDay(date) === undefined) {
    throw new Error("Date must be YYYY-MM-DD");
  }
}

function tidyTime(time: SavedDateTime): SavedDateTime {
  if (
    !Number.isInteger(time.minute) ||
    time.minute < 0 ||
    time.minute >= MINUTES_PER_DAY
  ) {
    throw new Error("A start time is a minute of the day");
  }
  const timeZone = parseTimezoneInput(time.timeZone);
  return {
    minute: time.minute,
    ...(timeZone !== undefined ? { timeZone } : {}),
  };
}

async function tidyStops(
  ctx: MutationCtx,
  userId: Id<"users">,
  stops: SavedStop[],
  kept: ReadonlySet<string>,
): Promise<SavedStop[]> {
  if (stops.length === 0 || stops.length > MAX_SAVED_DATE_STOPS) {
    throw new Error(`A date has 1 to ${MAX_SAVED_DATE_STOPS} stops`);
  }
  const tidied: SavedStop[] = [];
  for (const { itemId, ...place } of stops) {
    if (itemId !== undefined && !kept.has(itemId)) {
      const item = await ctx.db.get(itemId);
      if (item === null || item.userId !== userId) {
        throw new Error("Save not found");
      }
    }
    tidied.push({
      ...tidyPlace(place),
      ...(itemId !== undefined ? { itemId } : {}),
    });
  }
  return tidied;
}

function pointKey(stop: SavedStop): string {
  return `${stop.lat},${stop.lng},${stop.appleId ?? ""}`;
}

function sameOrder(a: SavedStop[], b: SavedStop[]): boolean {
  return (
    a.length === b.length &&
    a.every((stop, i) => pointKey(stop) === pointKey(b[i]))
  );
}

function sameDate(
  plan: Doc<"savedDatePlans">,
  city: string,
  stops: SavedStop[],
  listId: Id<"sharedLists"> | undefined,
): boolean {
  return (
    plan.city === city && plan.listId === listId && sameOrder(plan.stops, stops)
  );
}

async function plansOn(
  ctx: MutationCtx,
  userId: Id<"users">,
  date: string,
): Promise<Doc<"savedDatePlans">[]> {
  return await ctx.db
    .query("savedDatePlans")
    .withIndex("by_user_and_date", (q) =>
      q.eq("userId", userId).eq("date", date),
    )
    .take(MAX_PLANS_PER_DAY + 1);
}

export const saveDatePlan = authedMutation({
  args: {
    city: v.string(),
    date: v.string(),
    stops: v.array(savedDateStopValidator),
    listId: v.optional(v.id("sharedLists")),
    time: v.optional(savedDateTimeValidator),
  },
  returns: v.id("savedDatePlans"),
  handler: async (ctx, args) => {
    await requirePlanEntitlement(ctx, ctx.userId, args.listId);
    const cut = tidyCity(args.city).slice(0, MAX_CITY_CHARS);
    const city = /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
    if (city === "") throw new Error("City required");
    requireDate(args.date);
    const stops = await tidyStops(ctx, ctx.userId, args.stops, new Set());
    const time = args.time === undefined ? undefined : tidyTime(args.time);
    const sameDay = await plansOn(ctx, ctx.userId, args.date);
    const same = sameDay.filter((plan) =>
      sameDate(plan, city, stops, args.listId),
    );
    const repeat =
      same.find(
        (plan) => time === undefined || plan.time?.minute === time.minute,
      ) ?? same.find((plan) => plan.time === undefined);
    if (repeat !== undefined) {
      if (
        time !== undefined &&
        (repeat.time === undefined ||
          (repeat.time.timeZone === undefined && time.timeZone !== undefined))
      ) {
        await ctx.db.patch(repeat._id, { time });
      }
      logEvent("info", "date_plan_save_repeated", { stops: stops.length });
      return repeat._id;
    }
    if (sameDay.length >= MAX_PLANS_PER_DAY) {
      throw new Error(`A day has at most ${MAX_PLANS_PER_DAY} plans`);
    }
    await rateLimiter.limit(ctx, "datePlanSave", {
      key: ctx.userId,
      throws: true,
    });
    const planId = await ctx.db.insert("savedDatePlans", {
      userId: ctx.userId,
      city,
      date: args.date,
      stops,
      ...(args.listId !== undefined ? { listId: args.listId } : {}),
      ...(time !== undefined ? { time } : {}),
    });
    logEvent("info", "date_plan_saved", { stops: stops.length });
    return planId;
  },
});

export const updateDatePlan = authedMutation({
  args: {
    planId: v.id("savedDatePlans"),
    date: v.string(),
    stops: v.optional(v.array(savedDateStopValidator)),
    time: v.optional(v.union(v.null(), savedDateTimeValidator)),
    listId: v.optional(v.id("sharedLists")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const plan = await ctx.db.get(args.planId);
    if (plan === null || plan.userId !== ctx.userId) {
      throw new Error("Plan not found");
    }
    let listId = plan.listId;
    if (listId === undefined && args.listId !== undefined) {
      await requireCoveredList(ctx, args.listId, ctx.userId);
      listId = args.listId;
    } else {
      await requireListOrPro(ctx, listId, ctx.userId);
    }
    requireDate(args.date);
    const kept = new Set(
      plan.stops.flatMap((stop) =>
        stop.itemId === undefined ? [] : [stop.itemId],
      ),
    );
    const stops =
      args.stops === undefined
        ? plan.stops
        : await tidyStops(ctx, ctx.userId, args.stops, kept);
    let time = plan.time;
    if (args.time === null) time = undefined;
    else if (args.time !== undefined) time = tidyTime(args.time);
    const others = (await plansOn(ctx, ctx.userId, args.date)).filter(
      (other) => other._id !== plan._id,
    );
    const repeats = others.filter(
      (other) =>
        sameDate(other, plan.city, stops, listId) &&
        (other.time === undefined ||
          (time !== undefined && other.time.minute === time.minute)),
    );
    if (others.length - repeats.length >= MAX_PLANS_PER_DAY) {
      throw new Error(`A day has at most ${MAX_PLANS_PER_DAY} plans`);
    }
    await rateLimiter.limit(ctx, "datePlanSave", {
      key: ctx.userId,
      throws: true,
    });
    for (const repeat of repeats) await ctx.db.delete(repeat._id);
    await ctx.db.patch(plan._id, { date: args.date, stops, listId, time });
    logEvent("info", "date_plan_updated", {
      moved: plan.date !== args.date,
      restopped: args.stops !== undefined,
      merged: repeats.length,
    });
    return null;
  },
});

export const listDatePlansBetween = authedQuery({
  args: { from: v.string(), to: v.string() },
  returns: v.array(savedDatePlanValidator),
  handler: async (ctx, args) => {
    const from = calendarDay(args.from);
    const to = calendarDay(args.to);
    if (from === undefined || to === undefined) {
      throw new Error("Date must be YYYY-MM-DD");
    }
    if (to < from) throw new Error("A range ends on or after its start");
    if (to - from >= MAX_RANGE_DAYS) {
      throw new Error(`A range is at most ${MAX_RANGE_DAYS} days`);
    }
    const plans = await ctx.db
      .query("savedDatePlans")
      .withIndex("by_user_and_date", (q) =>
        q.eq("userId", ctx.userId).gte("date", args.from).lte("date", args.to),
      )
      .take(LIST_PAGE_MAX);
    return plans.map(({ _id, city, date, stops, listId, time }) => ({
      _id,
      city,
      date,
      stops,
      ...(listId !== undefined ? { listId } : {}),
      ...(time !== undefined ? { time } : {}),
    }));
  },
});

export const deleteDatePlan = authedMutation({
  args: { planId: v.id("savedDatePlans") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const plan = await ctx.db.get(args.planId);
    if (plan === null) return null;
    if (plan.userId !== ctx.userId) throw new Error("Plan not found");
    await ctx.db.delete(plan._id);
    return null;
  },
});
