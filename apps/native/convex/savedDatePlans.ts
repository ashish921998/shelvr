import { v } from "convex/values";
import { authedMutation, authedQuery } from "./model/auth";
import { savedDateStopValidator } from "./model/datePlan";
import { logEvent } from "./model/log";
import { rateLimiter } from "./model/rateLimiter";
import { MAX_PLACE_NAME_CHARS } from "./model/plan";
import { MAX_CITY_CHARS, tidyCity } from "./model/trip";
import { tidyText, validPoint } from "./model/tripPlace";

const MAX_SAVED_DATE_STOPS = 6;
const MAX_STOP_TEXT_CHARS = 100;
const MAX_PLANS_PER_DAY = 5;
const MAX_RANGE_DAYS = 31;
const LIST_PAGE_MAX = MAX_PLANS_PER_DAY * MAX_RANGE_DAYS;
const DAY_MS = 86_400_000;

const savedDatePlanValidator = v.object({
  _id: v.id("savedDatePlans"),
  city: v.string(),
  date: v.string(),
  stops: v.array(savedDateStopValidator),
  createdAt: v.number(),
});

function dayNumber(date: string): number | undefined {
  const match = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return undefined;
  const [year, month, day] = match.slice(1).map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  const real =
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day;
  return real ? parsed.getTime() / DAY_MS : undefined;
}

export const saveDatePlan = authedMutation({
  args: {
    city: v.string(),
    date: v.string(),
    stops: v.array(savedDateStopValidator),
  },
  returns: v.id("savedDatePlans"),
  handler: async (ctx, args) => {
    const city = tidyCity(args.city);
    if (city === "" || city.length > MAX_CITY_CHARS) {
      throw new Error("City required");
    }
    if (dayNumber(args.date) === undefined) {
      throw new Error("Date must be YYYY-MM-DD");
    }
    if (args.stops.length === 0 || args.stops.length > MAX_SAVED_DATE_STOPS) {
      throw new Error("A date has one to six stops");
    }
    const stops = args.stops.map((stop) => {
      const name = tidyText(stop.name, MAX_PLACE_NAME_CHARS);
      if (name === undefined) {
        throw new Error("Place name required");
      }
      if (!validPoint(stop.lat, stop.lng)) throw new Error("Place required");
      if (
        (stop.appleId?.length ?? 0) > MAX_STOP_TEXT_CHARS ||
        (stop.area?.length ?? 0) > MAX_STOP_TEXT_CHARS
      ) {
        throw new Error("Place text too long");
      }
      return { ...stop, name };
    });
    const sameDay = await ctx.db
      .query("savedDatePlans")
      .withIndex("by_user_and_date", (q) =>
        q.eq("userId", ctx.userId).eq("date", args.date),
      )
      .take(MAX_PLANS_PER_DAY);
    if (sameDay.length >= MAX_PLANS_PER_DAY) {
      throw new Error("A day has at most five plans");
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
      createdAt: Date.now(),
    });
    logEvent("info", "date_plan_saved", { stops: stops.length });
    return planId;
  },
});

export const listDatePlansBetween = authedQuery({
  args: { from: v.string(), to: v.string() },
  returns: v.array(savedDatePlanValidator),
  handler: async (ctx, args) => {
    const from = dayNumber(args.from);
    const to = dayNumber(args.to);
    if (from === undefined || to === undefined) {
      throw new Error("Date must be YYYY-MM-DD");
    }
    if (to - from >= MAX_RANGE_DAYS) {
      throw new Error("A range is at most 31 days");
    }
    const plans = await ctx.db
      .query("savedDatePlans")
      .withIndex("by_user_and_date", (q) =>
        q.eq("userId", ctx.userId).gte("date", args.from).lte("date", args.to),
      )
      .take(LIST_PAGE_MAX);
    return plans.map(({ _id, city, date, stops, createdAt }) => ({
      _id,
      city,
      date,
      stops,
      createdAt,
    }));
  },
});

export const deleteDatePlan = authedMutation({
  args: { planId: v.id("savedDatePlans") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const plan = await ctx.db.get(args.planId);
    if (plan === null || plan.userId !== ctx.userId) {
      throw new Error("Plan not found");
    }
    await ctx.db.delete(plan._id);
    return null;
  },
});
