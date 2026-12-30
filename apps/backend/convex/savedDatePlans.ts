import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { authedMutation, authedQuery } from "./model/auth";
import {
  dateKindValidator,
  type SavedDateTime,
  savedDateStopValidator,
  savedDateTimeValidator,
} from "./model/datePlan";
import { logEvent } from "./model/log";
import { parseTimezoneInput } from "./model/notificationSchedule";
import { rateLimiter } from "./model/rateLimiter";
import { MAX_LISTS_PER_USER } from "./model/sharedLists";
import { calendarDay, MAX_CITY_CHARS, tidyCity } from "./model/trip";
import { tidyPlace } from "./model/tripPlace";
import { requireCoveredList } from "./sharedLists";
import { requireProEntitlement } from "./subscriptions";
import { clipText } from "./model/clipText";

const MAX_SAVED_DATE_STOPS = 6;
const MAX_PLANS_PER_DAY = 5;
const MAX_RANGE_DAYS = 31;
const LIST_PAGE_MAX = MAX_PLANS_PER_DAY * MAX_RANGE_DAYS;
const MINUTES_PER_DAY = 24 * 60;

const savedDatePlanValidator = v.object({
  _id: v.id("savedDatePlans"),
  city: v.string(),
  date: v.string(),
  stops: v.array(savedDateStopValidator),
  listId: v.optional(v.id("sharedLists")),
  kind: v.optional(dateKindValidator),
  time: v.optional(savedDateTimeValidator),
});

type Plan = Doc<"savedDatePlans">;
type Writer = MutationCtx & { userId: Id<"users"> };

async function currentLists(
  ctx: QueryCtx & { userId: Id<"users"> },
  plans: Plan[],
) {
  const ids = new Set<Id<"sharedLists">>();
  if (plans.some((plan) => plan.listId !== undefined)) {
    const memberships = await ctx.db
      .query("sharedListMembers")
      .withIndex("by_user", (q) => q.eq("userId", ctx.userId))
      .take(MAX_LISTS_PER_USER);
    for (const row of memberships) ids.add(row.listId);
  }
  return (plan: Plan) =>
    plan.listId && ids.has(plan.listId) ? plan.listId : undefined;
}

async function requireAccess(ctx: Writer, listId: Plan["listId"]) {
  if (listId === undefined) await requireProEntitlement(ctx, ctx.userId);
  else await requireCoveredList(ctx, listId, ctx.userId);
}

async function checkedStops(
  ctx: Writer,
  input: Plan["stops"],
  stored: Plan["stops"] = [],
) {
  if (!input.length || input.length > MAX_SAVED_DATE_STOPS)
    throw new Error(`A date has 1 to ${MAX_SAVED_DATE_STOPS} stops`);
  const stops: Plan["stops"] = [];
  for (const { itemId, slot, ...place } of input) {
    const item = itemId === undefined ? undefined : await ctx.db.get(itemId);
    const deleted =
      item === null && stored.some((stop) => stop.itemId === itemId);
    if (item !== undefined && !deleted && item?.userId !== ctx.userId)
      throw new Error("Save not found");
    stops.push({
      ...tidyPlace(place),
      ...(item ? { itemId: item._id } : {}),
      ...(slot !== undefined ? { slot } : {}),
    });
  }
  return stops;
}

function checkedTime(time: SavedDateTime | undefined) {
  if (time === undefined) return undefined;
  if (
    !Number.isInteger(time.minute) ||
    time.minute < 0 ||
    time.minute >= MINUTES_PER_DAY
  )
    throw new Error("A start time is a minute of the day");
  const timeZone = parseTimezoneInput(time.timeZone);
  return {
    minute: time.minute,
    ...(timeZone !== undefined ? { timeZone } : {}),
  };
}

async function plansOn(ctx: Writer, date: string) {
  if (calendarDay(date) === undefined)
    throw new Error("Date must be YYYY-MM-DD");
  return ctx.db
    .query("savedDatePlans")
    .withIndex("by_user_and_date", (q) =>
      q.eq("userId", ctx.userId).eq("date", date),
    )
    .take(MAX_PLANS_PER_DAY);
}

async function checkLimit(ctx: Writer, count: number) {
  if (count >= MAX_PLANS_PER_DAY)
    throw new Error(`A day has at most ${MAX_PLANS_PER_DAY} plans`);
  await rateLimiter.limit(ctx, "datePlanSave", {
    key: ctx.userId,
    throws: true,
  });
}

export const saveDatePlan = authedMutation({
  args: {
    city: v.string(),
    date: v.string(),
    stops: v.array(savedDateStopValidator),
    listId: v.optional(v.id("sharedLists")),
    kind: v.optional(dateKindValidator),
    time: v.optional(savedDateTimeValidator),
  },
  returns: v.id("savedDatePlans"),
  handler: async (ctx, args) => {
    await requireAccess(ctx, args.listId);
    const city = clipText(tidyCity(args.city), MAX_CITY_CHARS);
    if (city === "") throw new Error("City required");
    const stops = await checkedStops(ctx, args.stops);
    const time = checkedTime(args.time);
    await checkLimit(ctx, (await plansOn(ctx, args.date)).length);
    const planId = await ctx.db.insert("savedDatePlans", {
      userId: ctx.userId,
      city,
      date: args.date,
      stops,
      listId: args.listId,
      kind: args.kind,
      time,
    });
    logEvent("info", "date_plan_saved", { stops: stops.length });
    return planId;
  },
});

function sameStops(left: Plan["stops"], right: Plan["stops"]) {
  return (
    left.length === right.length &&
    left.every((stop, i) => {
      const other = right[i];
      return (
        stop.lat === other.lat &&
        stop.lng === other.lng &&
        (stop.appleId && other.appleId
          ? stop.appleId === other.appleId
          : stop.name === other.name)
      );
    })
  );
}

export const updateDatePlan = authedMutation({
  args: {
    planId: v.id("savedDatePlans"),
    date: v.string(),
    edit: v.optional(
      v.object({
        kind: dateKindValidator,
        stops: v.array(savedDateStopValidator),
      }),
    ),
    time: v.optional(savedDateTimeValidator),
  },
  returns: v.id("savedDatePlans"),
  handler: async (ctx, args) => {
    const plan = await ctx.db.get(args.planId);
    if (!plan || plan.userId !== ctx.userId) throw new Error("Plan not found");
    const others = (await plansOn(ctx, args.date)).filter(
      (row) => row._id !== plan._id,
    );
    const currentList = await currentLists(ctx, [plan, ...others]);
    const listId = currentList(plan);
    await requireAccess(ctx, listId);
    const stops = args.edit
      ? await checkedStops(ctx, args.edit.stops, plan.stops)
      : plan.stops;
    const kind = args.edit?.kind ?? plan.kind;
    const time = checkedTime(args.time) ?? plan.time;
    const candidates = others.filter(
      (row) =>
        currentList(row) === listId &&
        row.city === plan.city &&
        row.kind === kind &&
        row.time?.minute === time?.minute &&
        sameStops(row.stops, stops),
    );
    const match =
      candidates.find((row) => row.time?.timeZone === time?.timeZone) ??
      candidates.find(
        (row) =>
          row.time?.timeZone === undefined || time?.timeZone === undefined,
      );
    if (match) {
      if (time?.timeZone !== undefined && match.time?.timeZone === undefined)
        await ctx.db.patch(match._id, { time });
      await ctx.db.delete(plan._id);
      return match._id;
    }
    await checkLimit(ctx, others.length);
    await ctx.db.delete(plan._id);
    return ctx.db.insert("savedDatePlans", {
      userId: ctx.userId,
      city: plan.city,
      listId,
      date: args.date,
      stops,
      kind,
      time,
    });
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
    const currentList = await currentLists(ctx, plans);
    return plans.map((plan) => ({
      _id: plan._id,
      city: plan.city,
      date: plan.date,
      stops: plan.stops,
      listId: currentList(plan),
      kind: plan.kind,
      time: plan.time,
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
