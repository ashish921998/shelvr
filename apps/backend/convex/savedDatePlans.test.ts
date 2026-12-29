// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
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
    const planId = await member.t.mutation(
      api.savedDatePlans.saveDatePlan,
      plan,
    );
    const date = "2026-12-06";
    const moved = await member.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId,
      date,
    });
    const edit = {
      kind: "lowkey" as const,
      stops: [
        { ...STOPS[0], category: "Cafe", slot: "first" as const },
        STOPS[1],
      ],
    };
    const edited = await member.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId: moved,
      date,
      edit,
    });
    expect(
      await member.t.query(api.savedDatePlans.listDatePlansBetween, {
        from: date,
        to: date,
      }),
    ).toMatchObject([{ _id: edited, listId, date, ...edit }]);
    await member.t.mutation(api.sharedLists.leaveSharedList, { listId });
    await expect(
      member.t.mutation(api.savedDatePlans.updateDatePlan, {
        planId: edited,
        date: plan.date,
      }),
    ).rejects.toThrow();
    await expect(
      stranger.t.mutation(api.savedDatePlans.saveDatePlan, plan),
    ).rejects.toThrow();
    expect(
      await base.run((ctx) => ctx.db.query("savedDatePlans").collect()),
    ).toMatchObject([{ userId: member.userId, city: "Lisbon" }]);
  });

  it("lets a former member use personal Pro for an existing date without granting access to the list", async () => {
    const { a: owner, b: member } = await setup();
    const { listId, inviteToken } = await owner.t.mutation(
      api.sharedLists.createSharedList,
      { name: "Together", cities: ["Lisbon"] },
    );
    await member.t.mutation(api.sharedLists.joinSharedList, {
      token: inviteToken,
    });
    const plan = { city: "Lisbon", date: "2026-12-05", stops: STOPS, listId };
    const planId = await member.t.mutation(
      api.savedDatePlans.saveDatePlan,
      plan,
    );
    await member.t.mutation(api.sharedLists.leaveSharedList, { listId });
    await expect(
      member.t.mutation(api.savedDatePlans.saveDatePlan, plan),
    ).rejects.toThrow("List not found");
    const list = () =>
      member.t.query(api.savedDatePlans.listDatePlansBetween, {
        from: plan.date,
        to: "2026-12-06",
      });
    expect((await list())[0].listId).toBeUndefined();
    const date = "2026-12-06";
    const moved = await member.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId,
      date,
    });
    const rows = await list();
    expect(rows).toMatchObject([{ _id: moved, date, stops: STOPS }]);
    expect(rows[0].listId).toBeUndefined();
    expect(
      (await member.t.run((ctx) => ctx.db.get(moved)))?.listId,
    ).toBeUndefined();
  });

  it("edits a full day atomically, rejects stale or foreign edits and rolls back a failed move", async () => {
    const { a, b } = await setup();
    const date = "2026-12-05";
    const target = "2026-12-06";
    const save = (day: string) =>
      a.t.mutation(api.savedDatePlans.saveDatePlan, {
        city: "Lisbon",
        date: day,
        stops: STOPS,
      });
    const planId = await save(date);
    for (let i = 0; i < 4; i++) await save(date);
    for (let i = 0; i < 5; i++) await save(target);
    const edit = {
      kind: "lowkey" as const,
      stops: [
        {
          name: "Cafe",
          lat: 1,
          lng: 2,
          category: "Cafe",
          slot: "first" as const,
        },
        STOPS[1],
      ],
    };
    const args = { planId, date, edit };
    await expect(
      b.t.mutation(api.savedDatePlans.updateDatePlan, args),
    ).rejects.toThrow("Plan not found");
    const edited = await a.t.mutation(api.savedDatePlans.updateDatePlan, args);
    await a.t.mutation(api.savedDatePlans.deleteDatePlan, { planId });
    await expect(
      a.t.mutation(api.savedDatePlans.updateDatePlan, args),
    ).rejects.toThrow("Plan not found");
    await expect(
      a.t.mutation(api.savedDatePlans.updateDatePlan, {
        planId: edited,
        date: target,
      }),
    ).rejects.toThrow("at most 5");
    const rows = await a.t.query(api.savedDatePlans.listDatePlansBetween, {
      from: date,
      to: date,
    });
    expect(rows).toHaveLength(5);
    expect(rows.find((row) => row._id === edited)).toMatchObject({
      ...edit,
      date,
    });
  });

  it("only merges a move with the same venues in the same order", async () => {
    const { a } = await setup();
    const date = "2026-12-06";
    const save = (day: string, stops: typeof STOPS) =>
      a.t.mutation(api.savedDatePlans.saveDatePlan, {
        city: "Lisbon",
        date: day,
        stops,
      });
    const reversed = await save(date, [...STOPS].reverse());
    const planId = await save("2026-12-05", STOPS);
    const moved = await a.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId,
      date,
    });
    await a.t.mutation(api.savedDatePlans.deleteDatePlan, { planId });
    const same = await save("2026-12-07", STOPS);
    expect(
      await a.t.mutation(api.savedDatePlans.updateDatePlan, {
        planId: same,
        date,
      }),
    ).toBe(moved);
    const rows = await a.t.query(api.savedDatePlans.listDatePlansBetween, {
      from: "2026-12-05",
      to: "2026-12-07",
    });
    expect(rows.map((row) => row._id)).toEqual([reversed, moved]);
  });

  it("keeps a shared list's date apart from a personal one with the same venues and time", async () => {
    const { a } = await setup();
    const { listId } = await a.t.mutation(api.sharedLists.createSharedList, {
      name: "Lisbon plans",
      cities: ["Lisbon"],
    });
    const date = "2026-12-06";
    const plan = {
      city: "Lisbon",
      stops: STOPS,
      kind: "classic" as const,
      time: { minute: 19 * 60 },
    };
    const personal = await a.t.mutation(api.savedDatePlans.saveDatePlan, {
      ...plan,
      date,
    });
    const shared = await a.t.mutation(api.savedDatePlans.saveDatePlan, {
      ...plan,
      date: "2026-12-05",
      listId,
    });
    const moved = await a.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId: shared,
      date,
    });
    const edited = await a.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId: personal,
      date,
      edit: { kind: "classic", stops: STOPS },
    });
    const rows = await a.t.query(api.savedDatePlans.listDatePlansBetween, {
      from: date,
      to: date,
    });
    expect(rows.map((row) => [row._id, row.listId]).sort()).toEqual(
      [
        [moved, listId],
        [edited, undefined],
      ].sort(),
    );
  });

  it("keeps a start time through a move and an edit, and keeps dates at other times apart", async () => {
    const { a } = await setup();
    const list = () =>
      a.t.query(api.savedDatePlans.listDatePlansBetween, {
        from: "2026-12-05",
        to: "2026-12-06",
      });
    const evening = await a.t.mutation(api.savedDatePlans.saveDatePlan, {
      city: "Paris",
      date: "2026-12-05",
      stops: STOPS,
      kind: "classic",
      time: { minute: 19 * 60, timeZone: " Europe/Paris " },
    });
    const brunch = await a.t.mutation(api.savedDatePlans.saveDatePlan, {
      city: "Paris",
      date: "2026-12-06",
      stops: STOPS,
      kind: "classic",
      time: { minute: 11 * 60 },
    });
    const moved = await a.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId: evening,
      date: "2026-12-06",
    });
    expect(moved).not.toBe(brunch);
    expect((await list()).map((row) => [row._id, row.time])).toEqual([
      [brunch, { minute: 11 * 60 }],
      [moved, { minute: 19 * 60, timeZone: "Europe/Paris" }],
    ]);
    const later = await a.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId: moved,
      date: "2026-12-06",
      edit: { kind: "classic", stops: STOPS },
      time: { minute: 20 * 60 + 30, timeZone: "Europe/Paris" },
    });
    expect(
      await a.t.mutation(api.savedDatePlans.updateDatePlan, {
        planId: later,
        date: "2026-12-06",
        time: { minute: 11 * 60 },
      }),
    ).toBe(brunch);
    expect(await list()).toMatchObject([
      { _id: brunch, time: { minute: 660 } },
    ]);
  });

  it("keeps plans with the same local start in different time zones distinct", async () => {
    const { a } = await setup();
    const date = "2026-12-06";
    const save = (day: string, timeZone: string) =>
      a.t.mutation(api.savedDatePlans.saveDatePlan, {
        city: "Lisbon",
        stops: STOPS,
        date: day,
        time: { minute: 1140, timeZone },
      });
    const existing = await save(date, "Europe/Lisbon");
    const planId = await save("2026-12-05", "America/New_York");
    const moved = await a.t.mutation(api.savedDatePlans.updateDatePlan, {
      planId,
      date,
    });
    expect(moved).not.toBe(existing);
    expect(
      await a.t.query(api.savedDatePlans.listDatePlansBetween, {
        from: "2026-12-05",
        to: date,
      }),
    ).toMatchObject([
      {
        _id: existing,
        date,
        time: { minute: 1140, timeZone: "Europe/Lisbon" },
      },
      {
        _id: moved,
        date,
        time: { minute: 1140, timeZone: "America/New_York" },
      },
    ]);
  });

  it("prefers an exact time zone match over a plan with no zone", async () => {
    const { a } = await setup();
    const date = "2026-12-06";
    const plan = { city: "Paris", date, stops: STOPS };
    const time = { minute: 1140, timeZone: "Europe/Paris" };
    const save = api.savedDatePlans.saveDatePlan;
    const legacy = await a.t.mutation(save, {
      ...plan,
      time: { minute: 1140 },
    });
    const exact = await a.t.mutation(save, { ...plan, time });
    const planId = await a.t.mutation(save, { ...plan, date: "2026-12-05" });
    expect(
      await a.t.mutation(api.savedDatePlans.updateDatePlan, {
        planId,
        date,
        time,
      }),
    ).toBe(exact);
    const rows = await a.t.query(api.savedDatePlans.listDatePlansBetween, {
      from: date,
      to: date,
    });
    expect(rows.map(({ _id, time }) => [_id, time])).toEqual([
      [legacy, { minute: 1140 }],
      [exact, time],
    ]);
  });

  it("keeps the known time zone when a date merges into one at the same minute without it", async () => {
    const { a } = await setup();
    const save = (date: string, time: { minute: number; timeZone?: string }) =>
      a.t.mutation(api.savedDatePlans.saveDatePlan, {
        city: "Paris",
        date,
        stops: STOPS,
        time,
      });
    const unzoned = await save("2026-12-06", { minute: 19 * 60 });
    const zoned = await save("2026-12-05", {
      minute: 19 * 60,
      timeZone: "Europe/Paris",
    });
    expect(
      await a.t.mutation(api.savedDatePlans.updateDatePlan, {
        planId: zoned,
        date: "2026-12-06",
      }),
    ).toBe(unzoned);
    expect(
      await a.t.query(api.savedDatePlans.listDatePlansBetween, {
        from: "2026-12-05",
        to: "2026-12-06",
      }),
    ).toMatchObject([
      { _id: unzoned, time: { minute: 19 * 60, timeZone: "Europe/Paris" } },
    ]);
  });

  it("refuses a start time that is not a minute of the day or a time zone", async () => {
    const { a } = await setup();
    const save = (time: { minute: number; timeZone?: string }) =>
      a.t.mutation(api.savedDatePlans.saveDatePlan, {
        city: "Paris",
        date: "2026-12-05",
        stops: STOPS,
        time,
      });
    for (const minute of [-1, 24 * 60, 19.5]) {
      await expect(save({ minute })).rejects.toThrow("minute of the day");
    }
    await expect(
      save({ minute: 600, timeZone: "Mars/Olympus" }),
    ).rejects.toThrow("Invalid timezone");
    expect(
      await a.t.run((ctx) => ctx.db.query("savedDatePlans").collect()),
    ).toEqual([]);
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

  it("edits a plan whose save was deleted, keeping the stop without its save", async () => {
    const { a, b } = await setup();
    const [kept, deleted, neverPlanned, foreign] = await a.t.run((ctx) =>
      Promise.all(
        [a, a, a, b].map(({ userId }) =>
          ctx.db.insert("items", {
            userId,
            type: "note",
            status: "ready",
            tags: [],
            searchText: "",
          }),
        ),
      ),
    );
    const date = "2026-12-05";
    const stops = [
      { ...STOPS[0], itemId: kept },
      { ...STOPS[1], itemId: deleted },
    ];
    const planId = await a.t.mutation(api.savedDatePlans.saveDatePlan, {
      city: "Lisbon",
      date,
      stops,
    });
    await a.t.run(async (ctx) => {
      await ctx.db.delete(deleted);
      await ctx.db.delete(neverPlanned);
    });
    const edit = (editedStops: typeof stops) =>
      a.t.mutation(api.savedDatePlans.updateDatePlan, {
        planId,
        date,
        edit: { kind: "classic", stops: editedStops },
        time: { minute: 20 * 60 },
      });
    for (const itemId of [neverPlanned, foreign]) {
      await expect(edit([stops[0], { ...STOPS[1], itemId }])).rejects.toThrow(
        "Save not found",
      );
    }
    await edit(stops);
    const [plan] = await a.t.query(api.savedDatePlans.listDatePlansBetween, {
      from: date,
      to: date,
    });
    expect(plan.time).toEqual({ minute: 20 * 60 });
    expect(plan.stops).toEqual([stops[0], STOPS[1]]);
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
    const save = () =>
      a.t.mutation(api.savedDatePlans.saveDatePlan, {
        city: "Lisbon",
        date: "2026-12-05",
        stops: STOPS,
      });
    for (let i = 0; i < 5; i++) await save();
    await expect(save()).rejects.toThrow("at most 5 plans");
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
});
