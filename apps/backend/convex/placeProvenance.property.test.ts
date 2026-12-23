import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import { newConvexTest } from "./test.setup";

const KEYS = ["kind", "cuisine", "emoji"] as const;
type Values = Partial<Record<(typeof KEYS)[number], string>>;

const write = fc.record({
  kind: fc.constant("write" as const),
  source: fc.constantFrom(
    "editor" as const,
    "official" as const,
    "overture" as const,
    "overture" as const,
  ),
  values: fc.record(
    {
      kind: fc.constantFrom("coffee", "dessert"),
      cuisine: fc.constantFrom("pasta", "pizza"),
      emoji: fc.constantFrom("a", "b"),
    },
    { requiredKeys: [] },
  ),
  wait: fc.integer({ min: 0, max: 1 }),
  expiresIn: fc.option(fc.integer({ min: 1, max: 4 }), { nil: undefined }),
});
const step = fc.oneof(
  { weight: 4, arbitrary: write },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("expire" as const) }) },
);

afterEach(() => {
  vi.useRealTimers();
});

describe("place field expiry", () => {
  it("clears every value past its own deadline and no value written without one", async () => {
    let cleared = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(step, { minLength: 2, maxLength: 8 }),
        async (steps) => {
          const t = newConvexTest();
          const placeId = await t.run(async (ctx) => {
            const id = await ctx.db.insert("places", {
              name: "Cafe",
              city: "Lisbon",
              lat: 1,
              lng: 2,
              status: "live",
              addedAt: 1,
            });
            await ctx.db.insert("placeProviderRefs", {
              placeId: id,
              provider: "overture",
              ref: "overture-a",
              state: "active",
              matchedBy: "import",
              matchedAt: 1,
            });
            return id;
          });
          const read = async (): Promise<Values> => {
            const place = await t.run((ctx) => ctx.db.get(placeId));
            return Object.fromEntries(
              KEYS.flatMap((key) =>
                place?.[key] === undefined ? [] : [[key, place[key]]],
              ),
            );
          };
          const owner = async () =>
            (
              await t.run((ctx) =>
                ctx.db
                  .query("placeFieldSources")
                  .withIndex("by_place_and_field", (q) =>
                    q.eq("placeId", placeId).eq("field", "type"),
                  )
                  .unique(),
              )
            )?.source;
          const deadlines = new Map<string, number>();
          let now = 1;
          let locked = false;
          for (const next of [...steps, { kind: "expire" as const }]) {
            now += next.kind === "expire" ? 4 : next.wait;
            vi.useFakeTimers({ toFake: ["Date"], now });
            if (next.kind === "write") {
              const refresh =
                next.source !== "editor" && (await owner()) === next.source;
              const [outcome] = await t.mutation(
                internal.placeProvenance.propose,
                {
                  placeId,
                  source: next.source,
                  observedAt: now,
                  ref: "overture-a",
                  ...(next.expiresIn === undefined
                    ? {}
                    : { expiresAt: now + next.expiresIn }),
                  groups: [{ field: "type", ...next.values }],
                },
              );
              if (outcome !== "apply" && outcome !== "unchanged") continue;
              if (outcome === "apply" && next.source === "editor")
                locked = true;
              for (const key of Object.keys(next.values)) {
                if (next.expiresIn !== undefined)
                  deadlines.set(key, now + next.expiresIn);
                else if (!refresh) deadlines.delete(key);
              }
              continue;
            }
            const before = await read();
            await t.mutation(internal.placeProvenance.expireDue, {
              now,
              cursor: null,
            });
            const after = await read();
            if (locked) expect(await owner()).toBe("editor");
            for (const key of KEYS) {
              const deadline = deadlines.get(key);
              if (deadline === undefined) expect(after[key]).toBe(before[key]);
              else if (deadline <= now) expect(after[key]).toBeUndefined();
              if (after[key] !== undefined) continue;
              if (before[key] !== undefined) cleared += 1;
              deadlines.delete(key);
            }
          }
        },
      ),
      { numRuns: 100 },
    );
    expect(cleared).toBeGreaterThan(0);
  });
});
