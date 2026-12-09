import { v } from "convex/values";
import { authedMutation, authedQuery } from "./model/auth";
import { savedDateStopValidator } from "./model/datePlan";
import { logEvent } from "./model/log";
import { rateLimiter } from "./model/rateLimiter";
import { calendarDay, MAX_CITY_CHARS, tidyCity } from "./model/trip";
import { tidyPlace } from "./model/tripPlace";
import { requireCoveredList } from "./sharedLists";
import { requireProEntitlement } from "./subscriptions";

const MAX_SAVED_DATE_STOPS = 6;
const MAX_PLANS_PER_DAY = 5;
const MAX_RANGE_DAYS = 31;
const LIST_PAGE_MAX = MAX_PLANS_PER_DAY * MAX_RANGE_DAYS;

const savedDatePlanValidator = v.object({
  _id: v.id("savedDatePlans"),
  city: v.string(),
  date: v.string(),
  stops: v.array(savedDateStopValidator),
});

export const saveDatePlan = authedMutation({
  args: {
    city: v.string(),
    date: v.string(),
    stops: v.array(savedDateStopValidator),
    listId: v.optional(v.id("sharedLists")),
  },
  returns: v.id("savedDatePlans"),
  handler: async (ctx, args) => {
    if (args.listId === undefined) {
      await requireProEntitlement(ctx, ctx.userId);
    } else {
      await requireCoveredList(ctx, args.listId, ctx.userId);
    }
    const cut = tidyCity(args.city).slice(0, MAX_CITY_CHARS);
    const city = /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
    if (city === "") throw new Error("City required");
    if (calendarDay(args.date) === undefined) {
      throw new Error("Date must be YYYY-MM-DD");
    }
    if (args.stops.length === 0 || args.stops.length > MAX_SAVED_DATE_STOPS) {
      throw new Error(`A date has 1 to ${MAX_SAVED_DATE_STOPS} stops`);
    }
    const stops = [];
    for (const { itemId, ...place } of args.stops) {
      if (itemId !== undefined) {
        const item = await ctx.db.get(itemId);
        if (item === null || item.userId !== ctx.userId) {
          throw new Error("Save not found");
        }
      }
      stops.push({
        ...tidyPlace(place),
        ...(itemId !== undefined ? { itemId } : {}),
      });
    }
    const sameDay = await ctx.db
      .query("savedDatePlans")
      .withIndex("by_user_and_date", (q) =>
        q.eq("userId", ctx.userId).eq("date", args.date),
      )
      .take(MAX_PLANS_PER_DAY);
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
    });
    logEvent("info", "date_plan_saved", { stops: stops.length });
    return planId;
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
    return plans.map(({ _id, city, date, stops }) => ({
      _id,
      city,
      date,
      stops,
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
