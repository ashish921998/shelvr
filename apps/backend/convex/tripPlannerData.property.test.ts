// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import { newConvexTest, signedInUser } from "./test.setup";

const STARTS = [undefined, "2026-09-26"] as const;
const FROMS = [undefined, "2026-09-26", "2026-10-01"] as const;
const TOS = [
  "2026-10-03",
  "2026-09-26",
  "2026-02-30",
  "2026-9-01",
  " 2026-10-04",
];

function calendarDay(text: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

describe("setTripStartDate", () => {
  it("sets the start date of a flexible or a dated trip exactly when the shown date is current and the new one is a real day", async () => {
    const hits = { flexibleSet: 0, datedMoved: 0, stale: 0, invalid: 0 };
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...STARTS),
        fc.constantFrom(...FROMS),
        fc.constantFrom(...TOS),
        async (current, from, to) => {
          const base = newConvexTest();
          const { t, userId } = await signedInUser(base, { pro: true });
          const tripId = await base.run((ctx) =>
            ctx.db.insert("tripPlans", {
              userId,
              city: "Lisbon",
              dayCount: 2,
              pace: "balanced",
              interests: [],
              stopCount: 0,
              savedCount: 0,
              ...(current !== undefined ? { startDate: current } : {}),
            }),
          );
          const call = t.mutation(api.tripPlannerData.setTripStartDate, {
            tripId,
            ...(from !== undefined ? { from } : {}),
            to,
          });
          const stored = async () =>
            (await base.run((ctx) => ctx.db.get(tripId)))?.startDate;
          if (from !== current) {
            hits.stale++;
            await expect(call).rejects.toThrow("Trip changed");
            expect(await stored()).toBe(current);
          } else if (!calendarDay(to)) {
            hits.invalid++;
            await expect(call).rejects.toThrow("Invalid date");
            expect(await stored()).toBe(current);
          } else {
            await call;
            expect(await stored()).toBe(to);
            if (current === undefined) hits.flexibleSet++;
            else if (to !== current) hits.datedMoved++;
          }
        },
      ),
      { numRuns: 60 },
    );
    expect(Object.entries(hits).filter(([, n]) => n === 0)).toEqual([]);
  });
});
