// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { newConvexTest, signedInUser } from "./test.setup";

const STOPS = [
  { name: "Cervejaria", lat: 38.72, lng: -9.14, appleId: "A1", area: "Baixa" },
  { name: "Bar", lat: 38.721, lng: -9.141 },
];

async function setup() {
  const base = newConvexTest();
  const a = await signedInUser(base, { email: "a@example.com", pro: true });
  const b = await signedInUser(base, { email: "b@example.com", pro: true });
  return { base, a, b };
}

describe("saved date plans", () => {
  it("needs Pro, like making the plan, and writes nothing without it", async () => {
    const base = newConvexTest();
    const free = await signedInUser(base, { email: "free@example.com" });
    await expect(
      free.t.mutation(api.savedDatePlans.saveDatePlan, {
        city: "Lisbon",
        date: "2026-12-05",
        stops: STOPS,
      }),
    ).rejects.toThrow("pro_required");
    expect(
      await free.t.run((ctx) => ctx.db.query("savedDatePlans").collect()),
    ).toEqual([]);
  });

  it("lets a free member save a plan made from a Pro owner's shared list", async () => {
    const base = newConvexTest();
    const owner = await signedInUser(base, {
      email: "o@example.com",
      pro: true,
    });
    const member = await signedInUser(base, { email: "m@example.com" });
    const stranger = await signedInUser(base, { email: "s@example.com" });
    const { listId, inviteToken } = await owner.t.mutation(
      api.sharedLists.createSharedList,
      { name: "Lisbon plans", cities: ["Lisbon"] },
    );
    await member.t.mutation(api.sharedLists.joinSharedList, {
      token: inviteToken,
    });
    const plan = { city: "Lisbon", date: "2026-12-05", stops: STOPS, listId };
    await member.t.mutation(api.savedDatePlans.saveDatePlan, plan);
    await expect(
      stranger.t.mutation(api.savedDatePlans.saveDatePlan, plan),
    ).rejects.toThrow();
    expect(
      await base.run((ctx) => ctx.db.query("savedDatePlans").collect()),
    ).toMatchObject([{ userId: member.userId, city: "Lisbon" }]);
  });

  it("saves, lists and deletes a plan", async () => {
    const { a } = await setup();
    const planId = await a.t.mutation(api.savedDatePlans.saveDatePlan, {
      city: "  Lisbon ",
      date: "2026-12-05",
      stops: STOPS,
    });
    const listed = await a.t.query(api.savedDatePlans.listDatePlansBetween, {
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      _id: planId,
      city: "Lisbon",
      date: "2026-12-05",
      stops: STOPS,
    });
    await a.t.mutation(api.savedDatePlans.deleteDatePlan, { planId });
    await expect(
      a.t.mutation(api.savedDatePlans.deleteDatePlan, { planId }),
    ).resolves.toBeNull();
    expect(
      await a.t.query(api.savedDatePlans.listDatePlansBetween, {
        from: "2026-12-01",
        to: "2026-12-31",
      }),
    ).toEqual([]);
  });

  it("tidies stop text and refuses another account's save", async () => {
    const { a, b } = await setup();
    const itemId = await b.t.run((ctx) =>
      ctx.db.insert("items", {
        userId: b.userId,
        type: "note",
        status: "ready",
        tags: [],
        searchText: "",
      }),
    );
    await expect(
      a.t.mutation(api.savedDatePlans.saveDatePlan, {
        city: "Lisbon",
        date: "2026-12-05",
        stops: [{ ...STOPS[1], itemId }],
      }),
    ).rejects.toThrow("Save not found");
    await a.t.mutation(api.savedDatePlans.saveDatePlan, {
      city: "Lisbon",
      date: "2026-12-05",
      stops: [{ ...STOPS[1], appleId: "   ", area: "x".repeat(100) }],
    });
    const [plan] = await a.t.query(api.savedDatePlans.listDatePlansBetween, {
      from: "2026-12-05",
      to: "2026-12-05",
    });
    expect(plan.stops[0].appleId).toBeUndefined();
    expect(plan.stops[0].area).toHaveLength(60);
  });

  it("keeps another account out of a plan", async () => {
    const { a, b } = await setup();
    const planId = await a.t.mutation(api.savedDatePlans.saveDatePlan, {
      city: "Lisbon",
      date: "2026-12-05",
      stops: STOPS,
    });
    expect(
      await b.t.query(api.savedDatePlans.listDatePlansBetween, {
        from: "2026-12-01",
        to: "2026-12-31",
      }),
    ).toEqual([]);
    await expect(
      b.t.mutation(api.savedDatePlans.deleteDatePlan, { planId }),
    ).rejects.toThrow("Plan not found");
    expect(
      await a.t.query(api.savedDatePlans.listDatePlansBetween, {
        from: "2026-12-01",
        to: "2026-12-31",
      }),
    ).toHaveLength(1);
  });

  it("lists only the range, sorted by date", async () => {
    const { a } = await setup();
    for (const date of [
      "2026-12-20",
      "2026-12-05",
      "2027-01-02",
      "2026-11-30",
    ]) {
      await a.t.mutation(api.savedDatePlans.saveDatePlan, {
        city: "Lisbon",
        date,
        stops: STOPS,
      });
    }
    const listed = await a.t.query(api.savedDatePlans.listDatePlansBetween, {
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(listed.map((plan) => plan.date)).toEqual([
      "2026-12-05",
      "2026-12-20",
    ]);
  });

  it("rejects bad dates, stops and cities", async () => {
    const { a } = await setup();
    const save = (over: Record<string, unknown>) =>
      a.t.mutation(api.savedDatePlans.saveDatePlan, {
        city: "Lisbon",
        date: "2026-12-05",
        stops: STOPS,
        ...over,
      });
    for (const date of ["2026-02-30", "2026-13-01", "12/05/2026", "2026-1-5"]) {
      await expect(save({ date })).rejects.toThrow("Date must be YYYY-MM-DD");
    }
    await expect(save({ stops: [] })).rejects.toThrow("1 to 6 stops");
    await expect(save({ stops: Array(7).fill(STOPS[0]) })).rejects.toThrow(
      "1 to 6 stops",
    );
    await expect(save({ city: "  " })).rejects.toThrow("City required");
    await save({ city: ` ${"Lisbon ".repeat(20)}` });
    const [{ city }] = await a.t.run((ctx) =>
      ctx.db.query("savedDatePlans").collect(),
    );
    expect(city).toHaveLength(80);
    const emojiId = await save({ city: `${"x".repeat(79)}🌉 Bay` });
    const emojiCity = (await a.t.run((ctx) => ctx.db.get(emojiId)))?.city;
    expect(emojiCity).toBe("x".repeat(79));
    expect(emojiCity?.isWellFormed()).toBe(true);
    await expect(
      save({ stops: [{ name: "X", lat: 91, lng: 0 }] }),
    ).rejects.toThrow("Place required");
  });

  it("caps plans per day and range length so a list never drops a plan", async () => {
    const { a } = await setup();
    const save = (i: number) =>
      a.t.mutation(api.savedDatePlans.saveDatePlan, {
        city: "Lisbon",
        date: "2026-12-05",
        stops: [{ ...STOPS[0], lat: 38 + i / 100 }],
      });
    for (let i = 0; i < 5; i++) await save(i);
    await expect(save(5)).rejects.toThrow("at most 5 plans");
    const list = (from: string, to: string) =>
      a.t.query(api.savedDatePlans.listDatePlansBetween, { from, to });
    expect(await list("2026-12-01", "2026-12-31")).toHaveLength(5);
    await expect(list("2026-12-01", "2027-01-01")).rejects.toThrow(
      "at most 31 days",
    );
    await expect(list("2026-12-1", "2026-12-31")).rejects.toThrow("YYYY-MM-DD");
    await expect(list("2026-12-31", "2026-12-01")).rejects.toThrow(
      "on or after its start",
    );
  });

  it("returns the first plan when a save is retried, and keeps its time and list", async () => {
    const { owner, member, listId } = await listSetup();
    const plan = {
      city: "Lisbon",
      date: "2026-12-05",
      stops: STOPS,
      listId,
      time: { minute: 19 * 60, timeZone: "Europe/Lisbon" },
    };
    const first = await member.t.mutation(
      api.savedDatePlans.saveDatePlan,
      plan,
    );
    const retried = await member.t.mutation(
      api.savedDatePlans.saveDatePlan,
      plan,
    );
    const android = await member.t.mutation(api.savedDatePlans.saveDatePlan, {
      city: "Lisbon",
      date: "2026-12-05",
      stops: STOPS,
      listId,
    });
    expect([retried, android]).toEqual([first, first]);
    expect(await onDay(member, "2026-12-05")).toEqual([
      {
        _id: first,
        city: "Lisbon",
        date: "2026-12-05",
        stops: STOPS,
        listId,
        time: { minute: 19 * 60, timeZone: "Europe/Lisbon" },
      },
    ]);
    expect(await onDay(owner, "2026-12-05")).toEqual([]);
  });

  it("refuses a start time outside the day or an unknown time zone", async () => {
    const { a } = await setup();
    const save = (time: { minute: number; timeZone?: string }) =>
      a.t.mutation(api.savedDatePlans.saveDatePlan, {
        city: "Lisbon",
        date: "2026-12-05",
        stops: STOPS,
        time,
      });
    await expect(save({ minute: 24 * 60 })).rejects.toThrow(
      "minute of the day",
    );
    await expect(save({ minute: -1 })).rejects.toThrow("minute of the day");
    await expect(save({ minute: 19.5 })).rejects.toThrow("minute of the day");
    await expect(
      save({ minute: 60, timeZone: "Mars/Olympus" }),
    ).rejects.toThrow("Invalid timezone");
    await save({ minute: 0 });
    expect((await onDay(a, "2026-12-05"))[0].time).toEqual({ minute: 0 });
  });

  it("moves a plan in place, keeping its stops, time and list", async () => {
    const { member, listId } = await listSetup();
    const planId = await member.t.mutation(api.savedDatePlans.saveDatePlan, {
      city: "Lisbon",
      date: "2026-12-05",
      stops: STOPS,
      listId,
      time: { minute: 20 * 60, timeZone: "Europe/Lisbon" },
    });
    const move = { planId, date: "2026-12-06" };
    await member.t.mutation(api.savedDatePlans.updateDatePlan, move);
    await member.t.mutation(api.savedDatePlans.updateDatePlan, move);
    expect(await onDay(member, "2026-12-05")).toEqual([]);
    expect(await onDay(member, "2026-12-06")).toEqual([
      {
        _id: planId,
        city: "Lisbon",
        date: "2026-12-06",
        stops: STOPS,
        listId,
        time: { minute: 20 * 60, timeZone: "Europe/Lisbon" },
      },
    ]);
  });

  it("changes and clears the start time without touching the stops", async () => {
    const { a } = await setup();
    const planId = await save(a, "2026-12-05", STOPS);
    await a.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId,
      date: "2026-12-05",
      time: { minute: 18 * 60 + 30, timeZone: "America/New_York" },
    });
    expect((await onDay(a, "2026-12-05"))[0]).toMatchObject({
      stops: STOPS,
      time: { minute: 18 * 60 + 30, timeZone: "America/New_York" },
    });
    await a.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId,
      date: "2026-12-05",
      time: null,
    });
    expect((await onDay(a, "2026-12-05"))[0].time).toBeUndefined();
  });

  it("edits a plan on a day that already holds five", async () => {
    const { a } = await setup();
    const ids: Id<"savedDatePlans">[] = [];
    for (let i = 0; i < 5; i++) {
      ids.push(
        await save(a, "2026-12-05", [{ ...STOPS[0], lat: 38 + i / 100 }]),
      );
    }
    await a.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId: ids[0],
      date: "2026-12-05",
      stops: STOPS,
    });
    const day = await onDay(a, "2026-12-05");
    expect(day).toHaveLength(5);
    expect(day.find((plan) => plan._id === ids[0])?.stops).toEqual(STOPS);
    const other = await save(a, "2026-12-06", [{ ...STOPS[1], lat: 37 }]);
    await expect(
      a.t.mutation(api.savedDatePlans.updateDatePlan, {
        planId: other,
        date: "2026-12-05",
      }),
    ).rejects.toThrow("at most 5 plans");
    expect(await onDay(a, "2026-12-06")).toHaveLength(1);
  });

  it("keeps one plan when an edit repeats another on that day", async () => {
    const { a } = await setup();
    const kept = await save(a, "2026-12-05", STOPS);
    const edited = await save(a, "2026-12-06", [{ ...STOPS[1], lat: 37 }]);
    const edit = { planId: edited, date: "2026-12-05", stops: STOPS };
    await a.t.mutation(api.savedDatePlans.updateDatePlan, edit);
    await a.t.mutation(api.savedDatePlans.updateDatePlan, edit);
    const day = await onDay(a, "2026-12-05");
    expect(day.map((plan) => plan._id)).toEqual([edited]);
    expect(day[0].stops).toEqual(STOPS);
    expect(await onDay(a, "2026-12-06")).toEqual([]);
    expect(kept).not.toEqual(edited);
  });

  it("keeps the same places in another order when a date's time changes", async () => {
    const { a } = await setup();
    const forward = await save(a, "2026-12-05", STOPS);
    const reversed = await save(a, "2026-12-05", [STOPS[1], STOPS[0]]);
    await a.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId: reversed,
      date: "2026-12-05",
      time: { minute: 21 * 60 },
    });
    const ids = (await onDay(a, "2026-12-05")).map((plan) => plan._id);
    expect(ids).toContain(forward);
    expect(ids).toContain(reversed);
  });

  it("keeps a plan at other venues that share its pins when another moves onto its day", async () => {
    const { a } = await setup();
    const sharedPins = [{ ...STOPS[0], appleId: "A2" }, STOPS[1]];
    const other = await save(a, "2026-12-05", sharedPins);
    const moved = await save(a, "2026-12-06", STOPS);
    expect(await save(a, "2026-12-05", STOPS)).not.toEqual(other);
    await a.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId: moved,
      date: "2026-12-05",
    });
    const day = await onDay(a, "2026-12-05");
    expect(day.map((plan) => plan._id)).toContain(other);
    expect(day.map((plan) => plan._id)).toContain(moved);
  });

  it("moves a plan whose saved place was deleted, but refuses a new foreign save", async () => {
    const { a, b } = await setup();
    const itemId = await a.t.run((ctx) =>
      ctx.db.insert("items", {
        userId: a.userId,
        type: "note",
        status: "ready",
        tags: [],
        searchText: "",
      }),
    );
    const withSave = [{ ...STOPS[0], itemId }, STOPS[1]];
    const planId = await save(a, "2026-12-05", withSave);
    await a.t.run((ctx) => ctx.db.delete(itemId));
    await a.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId,
      date: "2026-12-07",
    });
    await a.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId,
      date: "2026-12-07",
      stops: [STOPS[1], { ...STOPS[0], itemId }],
    });
    expect((await onDay(a, "2026-12-07"))[0].stops).toEqual([
      STOPS[1],
      { ...STOPS[0], itemId },
    ]);
    const foreign = await b.t.run((ctx) =>
      ctx.db.insert("items", {
        userId: b.userId,
        type: "note",
        status: "ready",
        tags: [],
        searchText: "",
      }),
    );
    await expect(
      a.t.mutation(api.savedDatePlans.updateDatePlan, {
        planId,
        date: "2026-12-07",
        stops: [{ ...STOPS[1], itemId: foreign }],
      }),
    ).rejects.toThrow("Save not found");
  });

  it("checks the plan's own list, then Pro, before a change", async () => {
    const { owner, member, stranger, listId } = await listSetup();
    const planId = await member.t.mutation(api.savedDatePlans.saveDatePlan, {
      city: "Lisbon",
      date: "2026-12-05",
      stops: STOPS,
      listId,
    });
    await expect(
      stranger.t.mutation(api.savedDatePlans.updateDatePlan, {
        planId,
        date: "2026-12-06",
      }),
    ).rejects.toThrow("Plan not found");
    await member.t.mutation(api.sharedLists.leaveSharedList, { listId });
    await expect(
      member.t.mutation(api.savedDatePlans.updateDatePlan, {
        planId,
        date: "2026-12-06",
      }),
    ).rejects.toThrow("pro_required");
    const ownerPlan = await save(owner, "2026-12-05", STOPS);
    await owner.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId: ownerPlan,
      date: "2026-12-06",
    });
    expect(await onDay(owner, "2026-12-06")).toHaveLength(1);
  });

  it("gives an older plan the list it was opened from, only for a covered member", async () => {
    const { member, stranger, listId } = await listSetup();
    const legacy = await member.t.run((ctx) =>
      ctx.db.insert("savedDatePlans", {
        userId: member.userId,
        city: "Lisbon",
        date: "2026-12-05",
        stops: STOPS,
      }),
    );
    await member.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId: legacy,
      date: "2026-12-06",
      listId,
    });
    expect((await onDay(member, "2026-12-06"))[0].listId).toEqual(listId);
    const strangerPlan = await save(stranger, "2026-12-05", STOPS);
    await expect(
      stranger.t.mutation(api.savedDatePlans.updateDatePlan, {
        planId: strangerPlan,
        date: "2026-12-06",
        listId,
      }),
    ).rejects.toThrow("List not found");
    expect((await onDay(stranger, "2026-12-05"))[0].listId).toBeUndefined();
  });
});

type Signed = Awaited<ReturnType<typeof signedInUser>>;

async function listSetup() {
  const base = newConvexTest();
  const owner = await signedInUser(base, { email: "o@example.com", pro: true });
  const member = await signedInUser(base, { email: "m@example.com" });
  const stranger = await signedInUser(base, {
    email: "s@example.com",
    pro: true,
  });
  const { listId, inviteToken } = await owner.t.mutation(
    api.sharedLists.createSharedList,
    { name: "Lisbon plans", cities: ["Lisbon"] },
  );
  await member.t.mutation(api.sharedLists.joinSharedList, {
    token: inviteToken,
  });
  return { base, owner, member, stranger, listId };
}

function onDay(user: Signed, date: string) {
  return user.t.query(api.savedDatePlans.listDatePlansBetween, {
    from: date,
    to: date,
  });
}

function save(
  user: Signed,
  date: string,
  stops: { name: string; lat: number; lng: number }[],
) {
  return user.t.mutation(api.savedDatePlans.saveDatePlan, {
    city: "Lisbon",
    date,
    stops,
  });
}
