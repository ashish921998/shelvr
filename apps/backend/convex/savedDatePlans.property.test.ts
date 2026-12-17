// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { newConvexTest, signedInUser } from "./test.setup";

const DAYS = ["2026-12-01", "2026-12-02"];
const CITIES = ["Lisbon", "Porto"];
const STOP_SETS = [
  [{ name: "Cervejaria", lat: 38.72, lng: -9.14, appleId: "A1" }],
  [
    { name: "Bar", lat: 38.721, lng: -9.141 },
    { name: "Cafe", lat: 38.722, lng: -9.142 },
  ],
  [{ name: "Garden", lat: 38.73, lng: -9.15 }],
];
const KINDS = [undefined, "classic", "lowkey"] as const;
const MAX_PER_DAY = 5;

type Spec = {
  city: number;
  stops: number;
  kind: number;
};
type Op =
  | { op: "save"; user: 0 | 1; day: number; spec: Spec }
  | { op: "move"; user: 0 | 1; pick: number; day: number }
  | { op: "edit"; user: 0 | 1; pick: number; spec: Spec }
  | { op: "delete"; user: 0 | 1; pick: number }
  | { op: "deleteStale"; user: 0 | 1; pick: number }
  | { op: "deleteForeign"; user: 0 | 1; pick: number };

const spec = fc.record({
  city: fc.constantFrom(0, 1),
  stops: fc.constantFrom(0, 1, 2),
  kind: fc.constantFrom(0, 1, 2),
});
const user = fc.constantFrom<0 | 1>(0, 0, 0, 1);
const ops = fc.array(
  fc.oneof(
    {
      weight: 6,
      arbitrary: fc.record({
        op: fc.constant("save" as const),
        user,
        day: fc.constantFrom(1, 1, 0),
        spec,
      }),
    },
    {
      weight: 4,
      arbitrary: fc.record({
        op: fc.constant("move" as const),
        user,
        pick: fc.nat(20),
        day: fc.constantFrom(0, 0, 1),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        op: fc.constant("edit" as const),
        user,
        pick: fc.nat(20),
        spec,
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        op: fc.constant("delete" as const),
        user,
        pick: fc.nat(20),
      }),
    },
    {
      weight: 1,
      arbitrary: fc.record({
        op: fc.constant("deleteStale" as const),
        user,
        pick: fc.nat(20),
      }),
    },
    {
      weight: 1,
      arbitrary: fc.record({
        op: fc.constant("deleteForeign" as const),
        user,
        pick: fc.nat(20),
      }),
    },
  ),
  { minLength: 4, maxLength: 10 },
);
const sequences = fc
  .tuple(fc.array(spec, { minLength: 5, maxLength: 5 }), ops)
  .map(([fill, rest]): Op[] => [
    ...fill.map((one) => ({
      op: "save" as const,
      user: 0 as const,
      day: 0,
      spec: one,
    })),
    ...rest,
  ]);

type Row = {
  user: number;
  day: number;
  city: number;
  stops: number;
  kind: number;
  id: Id<"savedDatePlans">;
};

const stopsKey = (stops: { name: string; lat: number; lng: number }[]) =>
  JSON.stringify(stops.map(({ name, lat, lng }) => [name, lat, lng]));
const rowKey = (row: Row) =>
  `${row.user}|${DAYS[row.day]}|${CITIES[row.city]}|${row.kind}|${stopsKey(STOP_SETS[row.stops])}`;
const same = (a: Row, b: Row) =>
  a.city === b.city && a.kind === b.kind && a.stops === b.stops;

describe("saved date plans", () => {
  it("keeps every day at most five plans and matches an independent model across save, move, edit and delete", async () => {
    const seen = { full: 0, failedMove: 0, merged: 0, stale: 0, foreign: 0 };
    await fc.assert(
      fc.asyncProperty(sequences, async (sequence) => {
        const base = newConvexTest();
        const users = [
          await signedInUser(base, { email: "a@example.com", pro: true }),
          await signedInUser(base, { email: "b@example.com", pro: true }),
        ];
        let rows: Row[] = [];
        const dead: Id<"savedDatePlans">[] = [];
        const own = (u: number) => rows.filter((row) => row.user === u);
        const dayRows = (u: number, day: number, except?: Row) =>
          rows.filter(
            (row) => row.user === u && row.day === day && row !== except,
          );
        const check = async () => {
          for (const [u, { t }] of users.entries()) {
            const listed = await t.query(
              api.savedDatePlans.listDatePlansBetween,
              { from: DAYS[0], to: DAYS[1] },
            );
            const actual = listed
              .map(
                (plan) =>
                  `${u}|${plan.date}|${plan.city}|${KINDS.indexOf(plan.kind)}|${stopsKey(plan.stops)}`,
              )
              .sort();
            expect(actual).toEqual(own(u).map(rowKey).sort());
            for (const day of DAYS)
              expect(
                listed.filter((plan) => plan.date === day).length,
              ).toBeLessThanOrEqual(MAX_PER_DAY);
          }
        };
        for (const step of sequence) {
          const { t } = users[step.user];
          const mine = own(step.user);
          if (step.op === "save") {
            const input = {
              city: CITIES[step.spec.city],
              date: DAYS[step.day],
              stops: STOP_SETS[step.spec.stops],
              kind: KINDS[step.spec.kind],
            };
            if (dayRows(step.user, step.day).length >= MAX_PER_DAY) {
              seen.full++;
              await expect(
                t.mutation(api.savedDatePlans.saveDatePlan, input),
              ).rejects.toThrow("at most");
            } else {
              const id = await t.mutation(
                api.savedDatePlans.saveDatePlan,
                input,
              );
              rows.push({
                user: step.user,
                day: step.day,
                id,
                ...step.spec,
              });
            }
          } else if (step.op === "move" || step.op === "edit") {
            if (mine.length === 0) continue;
            const plan = mine[step.pick % mine.length];
            const day = step.op === "move" ? step.day : plan.day;
            const edited =
              step.op === "edit"
                ? {
                    kind: KINDS[step.spec.kind] ?? ("classic" as const),
                    stops: step.spec.stops,
                  }
                : undefined;
            const target: Row = {
              ...plan,
              day,
              ...(edited
                ? { kind: KINDS.indexOf(edited.kind), stops: edited.stops }
                : {}),
            };
            const others = dayRows(step.user, day, plan);
            const args = {
              planId: plan.id,
              date: DAYS[day],
              ...(edited
                ? {
                    edit: {
                      kind: edited.kind,
                      stops: STOP_SETS[edited.stops],
                    },
                  }
                : {}),
            };
            const rematch = others.find((row) => same(row, target));
            if (rematch) {
              seen.merged++;
              const id = await t.mutation(
                api.savedDatePlans.updateDatePlan,
                args,
              );
              expect(id).toBe(rematch.id);
              dead.push(plan.id);
              rows = rows.filter((row) => row !== plan);
            } else if (others.length >= MAX_PER_DAY) {
              seen.failedMove++;
              await expect(
                t.mutation(api.savedDatePlans.updateDatePlan, args),
              ).rejects.toThrow("at most");
            } else {
              const id = await t.mutation(
                api.savedDatePlans.updateDatePlan,
                args,
              );
              dead.push(plan.id);
              rows = rows.filter((row) => row !== plan);
              rows.push({ ...target, id });
            }
          } else if (step.op === "delete") {
            if (mine.length === 0) continue;
            const plan = mine[step.pick % mine.length];
            await t.mutation(api.savedDatePlans.deleteDatePlan, {
              planId: plan.id,
            });
            dead.push(plan.id);
            rows = rows.filter((row) => row !== plan);
          } else if (step.op === "deleteStale") {
            if (dead.length === 0) continue;
            seen.stale++;
            await t.mutation(api.savedDatePlans.deleteDatePlan, {
              planId: dead[step.pick % dead.length],
            });
          } else {
            const theirs = own(1 - step.user);
            if (theirs.length === 0) continue;
            seen.foreign++;
            await expect(
              t.mutation(api.savedDatePlans.deleteDatePlan, {
                planId: theirs[step.pick % theirs.length].id,
              }),
            ).rejects.toThrow("Plan not found");
          }
          await check();
        }
      }),
      {
        numRuns: 80,
        examples: [
          [
            [
              ...Array.from({ length: 5 }, () => ({
                op: "save" as const,
                user: 0 as const,
                day: 0,
                spec: { city: 0, stops: 0, kind: 0 },
              })),
              {
                op: "save" as const,
                user: 0 as const,
                day: 1,
                spec: { city: 1, stops: 1, kind: 1 },
              },
              { op: "move" as const, user: 0 as const, pick: 5, day: 0 },
            ],
          ],
        ],
      },
    );
    expect(Object.entries(seen).filter(([, hits]) => hits === 0)).toEqual([]);
  }, 120_000);

  it("stores a city as a non-empty prefix of the tidied name that fits the cap and never ends mid-emoji", async () => {
    const MAX = 80;
    const city = fc
      .tuple(
        fc.constantFrom(" ", "", "  "),
        fc.constantFrom(0, 0, 40, 78, 79, 79, 80, 81),
        fc.constantFrom("", "😀", "é", " x"),
        fc.constantFrom(" ", "", "\t"),
      )
      .map(
        ([lead, count, tail, trail]) =>
          `${lead}${"a".repeat(count)}${tail}${trail}`,
      );
    const hits = { cut: 0, emojiCut: 0, empty: 0 };
    await fc.assert(
      fc.asyncProperty(city, async (input) => {
        const { t } = await signedInUser(newConvexTest(), { pro: true });
        const tidy = input.replace(/\s+/g, " ").trim();
        const date = "2026-12-03";
        if (tidy === "") {
          hits.empty++;
          await expect(
            t.mutation(api.savedDatePlans.saveDatePlan, {
              city: input,
              date,
              stops: STOP_SETS[0],
            }),
          ).rejects.toThrow("City required");
          return;
        }
        const id = await t.mutation(api.savedDatePlans.saveDatePlan, {
          city: input,
          date,
          stops: STOP_SETS[0],
        });
        const stored = (await t.run((ctx) => ctx.db.get(id)))?.city ?? "";
        let expected = "";
        for (const point of tidy) {
          if (expected.length + point.length > MAX) break;
          expected += point;
        }
        if (expected.length < tidy.length) hits.cut++;
        if (
          expected.length === MAX - 1 &&
          tidy.length > MAX - 1 &&
          /\p{Extended_Pictographic}/u.test(tidy)
        )
          hits.emojiCut++;
        expect(stored).toBe(expected);
      }),
      {
        numRuns: 120,
        examples: [[" \t"], [`${"a".repeat(79)}😀 `], [`${"a".repeat(81)}`]],
      },
    );
    expect(Object.entries(hits).filter(([, n]) => n === 0)).toEqual([]);
  });

  it("round-trips list, kind, stop category, area and slot", async () => {
    const stop = fc.record(
      {
        name: fc.constantFrom("Cervejaria", "Bar", "Garden"),
        lat: fc.constantFrom(38.72, 38.73),
        lng: fc.constantFrom(-9.14, -9.15),
        appleId: fc.constantFrom("A1", "B2"),
        category: fc.constantFrom("Cafe", "Restaurant"),
        area: fc.constantFrom("Baixa", "Alfama"),
        slot: fc.constantFrom("first" as const, "second" as const),
      },
      { requiredKeys: ["name", "lat", "lng"] },
    );
    await fc.assert(
      fc.asyncProperty(
        fc.array(stop, { minLength: 1, maxLength: 4 }),
        fc.constantFrom(undefined, "classic" as const, "lowkey" as const),
        fc.boolean(),
        async (stops, kind, shared) => {
          const owner = await signedInUser(newConvexTest(), { pro: true });
          const { listId } = await owner.t.mutation(
            api.sharedLists.createSharedList,
            { name: "Together", cities: ["Lisbon"] },
          );
          const date = "2026-12-04";
          const id = await owner.t.mutation(api.savedDatePlans.saveDatePlan, {
            city: "Lisbon",
            date,
            stops,
            kind,
            ...(shared ? { listId } : {}),
          });
          const [plan] = await owner.t.query(
            api.savedDatePlans.listDatePlansBetween,
            { from: date, to: date },
          );
          expect(plan).toMatchObject({ _id: id, date, stops });
          expect(plan.kind).toBe(kind);
          expect(plan.listId).toBe(shared ? listId : undefined);
        },
      ),
      { numRuns: 60 },
    );
  });

  it("lets a member write a list plan while a member, and afterwards only with personal Pro, never back into the list", async () => {
    let denied = 0;
    await fc.assert(
      fc.asyncProperty(fc.boolean(), async (memberPro) => {
        const base = newConvexTest();
        const owner = await signedInUser(base, {
          email: "o@example.com",
          pro: true,
        });
        const member = await signedInUser(base, {
          email: "m@example.com",
          pro: memberPro,
        });
        const { listId, inviteToken } = await owner.t.mutation(
          api.sharedLists.createSharedList,
          { name: "Together", cities: ["Lisbon"] },
        );
        await member.t.mutation(api.sharedLists.joinSharedList, {
          token: inviteToken,
        });
        const plan = {
          city: "Lisbon",
          date: "2026-12-05",
          stops: STOP_SETS[0],
        };
        const planId = await member.t.mutation(
          api.savedDatePlans.saveDatePlan,
          { ...plan, listId },
        );
        await member.t.mutation(api.sharedLists.leaveSharedList, { listId });
        await expect(
          member.t.mutation(api.savedDatePlans.saveDatePlan, {
            ...plan,
            listId,
          }),
        ).rejects.toThrow("List not found");
        const move = member.t.mutation(api.savedDatePlans.updateDatePlan, {
          planId,
          date: "2026-12-06",
        });
        const personal = member.t.mutation(api.savedDatePlans.saveDatePlan, {
          ...plan,
          date: "2026-12-07",
        });
        if (memberPro) {
          await move;
          await personal;
        } else {
          denied++;
          await expect(move).rejects.toThrow("pro_required");
          await expect(personal).rejects.toThrow("pro_required");
        }
        const rows = await base.run((ctx) =>
          ctx.db.query("savedDatePlans").collect(),
        );
        expect(rows.length).toBe(memberPro ? 2 : 1);
        expect(rows.filter((row) => row.date === "2026-12-06")).toHaveLength(
          memberPro ? 1 : 0,
        );
        for (const row of rows.filter((row) => row.date !== "2026-12-05"))
          expect(row.listId).toBeUndefined();
      }),
      { numRuns: 6, examples: [[false], [true]] },
    );
    expect(denied).toBeGreaterThan(0);
  });
});
