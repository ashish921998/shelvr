import type { FunctionArgs } from "convex/server";
import { describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { attach } from "./placeImportPreview.test.helpers";
import { catalogOf, openReasons } from "./placeImports.test.helpers";
import { insertPlace } from "./placeRefs.test.helpers";
import { newConvexTest, type TestBackend } from "./test.setup";

type Propose = FunctionArgs<typeof internal.placeProvenance.propose>;
type Group = Propose["groups"][number];

const NOON = [{ opens: 720, closes: 900 }];
const hours = { weekly: [{ day: 1, ranges: NOON }] };

async function venue() {
  const t = newConvexTest();
  const placeId = await insertPlace(t, "Cafe", { status: "catalog" });
  await attach(t, placeId, "overture", "a");
  await attach(t, placeId, "foursquare", "b");
  const say = (
    source: Propose["source"],
    observedAt: number,
    groups: Group[],
    more: Partial<Propose> = {},
  ) =>
    t.mutation(internal.placeProvenance.propose, {
      placeId,
      source,
      observedAt,
      groups,
      ...(source === "overture" ? { ref: "a" } : {}),
      ...(source === "foursquare" ? { ref: "b" } : {}),
      ...more,
    });
  return { t, placeId, say };
}

const details = (t: TestBackend, placeId: Id<"places">) =>
  t.run((ctx) =>
    ctx.db
      .query("placeDetails")
      .withIndex("by_place", (q) => q.eq("placeId", placeId))
      .collect(),
  );

describe("structured place details", () => {
  it("keeps each group's value and source, and what is unknown stays absent", async () => {
    const { t, placeId, say } = await venue();
    const outcomes = await say("official", 10, [
      { field: "hours", hours },
      { field: "contact", website: "https://cafe.example", phone: "unknown" },
      { field: "booking", reservations: "accepted", walkIns: false },
      { field: "attributes", seating: { outdoor: true } },
    ]);
    expect(outcomes).toEqual(["apply", "apply", "apply", "apply"]);
    const rows = await details(t, placeId);
    expect(rows).toMatchObject([
      {
        placeId,
        hours,
        website: "https://cafe.example",
        reservations: "accepted",
        walkIns: false,
        seating: { outdoor: true },
      },
    ]);
    expect(rows[0]).not.toHaveProperty("phone");
    expect(rows[0]).not.toHaveProperty("accessibility");
  });

  it("writes no row for a venue with nothing to say, and drops one that empties", async () => {
    const { t, placeId, say } = await venue();
    await say("overture", 10, [{ field: "contact", website: "unknown" }]);
    expect(await details(t, placeId)).toEqual([]);
    await say("editor", 11, [{ field: "attributes", dietary: ["vegan"] }]);
    expect(await details(t, placeId)).toHaveLength(1);
    await say("editor", 12, [{ field: "attributes", dietary: null }]);
    expect(await details(t, placeId)).toEqual([]);
  });

  it("lets nothing automatic replace what an editor set", async () => {
    const { t, placeId, say } = await venue();
    await say("editor", 1, [{ field: "hours", hours }]);
    const before = await catalogOf(t);
    const other = { weekly: [{ day: 2, ranges: NOON }] };
    for (const source of ["official", "overture", "foursquare"] as const)
      expect(await say(source, 50, [{ field: "hours", hours: other }])).toEqual(
        ["refuse_locked"],
      );
    expect(await catalogOf(t)).toEqual(before);
    expect(await details(t, placeId)).toMatchObject([{ hours }]);
  });

  it("repeats for free and refuses an older or weaker source", async () => {
    const { t, say } = await venue();
    const contact = { field: "contact", website: "https://cafe.example" };
    const older = { ...contact, website: "https://old.example" };
    await say("overture", 10, [contact]);
    const before = await catalogOf(t);
    expect(await say("overture", 10, [contact])).toEqual(["unchanged"]);
    expect(await say("overture", 9, [older])).toEqual([
      "refuse_stale_observation",
    ]);
    expect(await say("community", 20, [older])).toEqual([
      "refuse_weaker_source",
    ]);
    expect(await catalogOf(t)).toEqual(before);
  });

  it("asks for a review when two providers disagree", async () => {
    const { t, placeId, say } = await venue();
    await say("overture", 10, [{ field: "hours", hours }]);
    const other = { weekly: [{ day: 2, ranges: NOON }] };
    expect(
      await say("foursquare", 11, [{ field: "hours", hours: other }]),
    ).toEqual(["conflict"]);
    expect(await openReasons(t)).toEqual(["value_conflict"]);
    expect(await details(t, placeId)).toMatchObject([{ hours }]);
  });

  it("keeps a summary when the next value says nothing", async () => {
    const { t, say } = await venue();
    await say("official", 10, [{ field: "contact", summary: "Kept" }]);
    await say("official", 11, [{ field: "contact", website: "unknown" }]);
    await say("official", 12, [{ field: "contact", website: null }]);
    const rows = await t.run((ctx) =>
      ctx.db.query("placeFieldSources").collect(),
    );
    expect(rows.map(({ summary }) => summary)).toEqual(["Kept"]);
  });

  it("clears only the group that expired", async () => {
    const { t, placeId, say } = await venue();
    const expiresAt = Date.now() + 60_000;
    expect(
      await say("official", 10, [{ field: "hours", hours }], { expiresAt }),
    ).toEqual(["apply"]);
    await say("official", 10, [{ field: "attributes", dietary: ["vegan"] }]);
    expect(await details(t, placeId)).toMatchObject([{ hours }]);
    vi.useFakeTimers({ toFake: ["Date"], now: expiresAt + 1 });
    await t.mutation(internal.placeProvenance.expireDue, {
      now: expiresAt + 1,
      cursor: null,
    });
    vi.useRealTimers();
    const [row] = await details(t, placeId);
    expect(row).toMatchObject({ dietary: ["vegan"] });
    expect(row).not.toHaveProperty("hours");
  });

  it.each<[string, Group]>([
    ["a script link", { field: "contact", website: "javascript:alert(1)" }],
    [
      "a link with a password",
      { field: "contact", website: "https://a:b@c.example" },
    ],
    ["a local phone number", { field: "contact", phone: "21 123" }],
    [
      "a day that does not exist",
      { field: "hours", hours: { weekly: [{ day: 8, ranges: NOON }] } },
    ],
    [
      "a day twice",
      { field: "hours", hours: { weekly: [hours.weekly[0], hours.weekly[0]] } },
    ],
    [
      "hours that end before they start",
      {
        field: "hours",
        hours: { weekly: [{ day: 1, ranges: [{ opens: 900, closes: 720 }] }] },
      },
    ],
    ["an unknown diet", { field: "attributes", dietary: ["tasty"] }],
    ["seating that says nothing", { field: "attributes", seating: {} }],
    [
      "a longest visit below the shortest",
      { field: "attributes", visitMinutes: { min: 60, max: 30 } },
    ],
    [
      "a price in no currency",
      { field: "price", costPerPerson: { min: 1, max: 2, currency: "euro" } },
    ],
  ])("refuses %s", async (_, group) => {
    const { t, placeId, say } = await venue();
    await expect(say("editor", 1, [group])).rejects.toThrow(
      "Invalid place detail",
    );
    expect(await details(t, placeId)).toEqual([]);
  });
});
