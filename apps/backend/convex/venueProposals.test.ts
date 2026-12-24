import type { FunctionArgs } from "convex/server";
import { expect, it } from "vitest";

import { internal } from "./_generated/api";
import { normalizeVenueFacts } from "./model/venueFacts";
import { insertPlace } from "./placeRefs.test.helpers";
import { newConvexTest } from "./test.setup";

type Group = FunctionArgs<
  typeof internal.placeProvenance.propose
>["groups"][number];

it("stores normalized facts unchanged, once, and never over an editor", async () => {
  const t = newConvexTest();
  const placeId = await insertPlace(t, "Cafe", { status: "catalog" });
  const { proposal } = normalizeVenueFacts(
    {
      source: "official",
      sourceUrl: "https://cafe.example/visit",
      observedAt: 100,
      facts: {
        hours: {
          weekly: [1, 2, 3, 4, 5, 6, 7].map((day) =>
            day === 5
              ? { day, state: "open", ranges: [{ opens: 1320, closes: 1560 }] }
              : { day, state: "closed" },
          ),
          exceptions: [{ date: "2026-12-25", state: "closed" }],
        },
        priceLevel: 3,
        costPerPerson: { min: 0, max: 0, currency: "EUR" },
        walkIns: false,
        accessibility: "unknown",
      },
    },
    { timezone: "Europe/Lisbon" },
  );
  if (proposal === null) throw new Error("Expected a proposal");
  const say = () =>
    t.mutation(internal.placeProvenance.propose, {
      placeId,
      source: proposal.source,
      sourceUrl: proposal.sourceUrl,
      observedAt: proposal.observedAt,
      groups: proposal.groups.map(
        ({ field, values }) => ({ field, ...values }) as Group,
      ),
    });
  const stored = () =>
    t.run(async (ctx) => ({
      place: await ctx.db.get(placeId),
      details: await ctx.db.query("placeDetails").collect(),
    }));

  await t.mutation(internal.placeProvenance.propose, {
    placeId,
    source: "editor",
    observedAt: 1,
    groups: [{ field: "price", priceLevel: 1 }],
  });
  expect(await say()).toEqual(["apply", "apply", "refuse_locked"]);
  const before = await stored();
  expect(before.place?.priceLevel).toBe(1);
  expect(before.details).toMatchObject([
    {
      hours: {
        weekly: [{ day: 5, ranges: [{ opens: 1320, closes: 1560 }] }],
        exceptions: [{ date: "2026-12-25", ranges: [] }],
      },
      walkIns: false,
    },
  ]);
  expect(before.details[0]).not.toHaveProperty("accessibility");
  expect(before.details[0]).not.toHaveProperty("costPerPerson");
  expect(await say()).toEqual(["unchanged", "unchanged", "refuse_locked"]);
  expect(await stored()).toEqual(before);
});
