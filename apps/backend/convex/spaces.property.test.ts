// @vitest-environment edge-runtime
import * as fc from "fast-check";
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { newConvexTest, signedInUser } from "./test.setup";

describe("space names", () => {
  const raw = fc.oneof(
    fc.string({ maxLength: 80 }),
    fc
      .tuple(
        fc.constantFrom("", " ", "\n\t "),
        fc.string({ maxLength: 70 }),
        fc.constantFrom("", " ", "   "),
      )
      .map(([a, b, c]) => a + b + c),
    fc.nat(75).map((n) => " " + "x".repeat(n) + " "),
  );

  it("are stored trimmed, non-empty and at most 60 characters, and refusals are ConvexErrors", async () => {
    let accepted = 0;
    let refused = 0;
    await fc.assert(
      fc.asyncProperty(raw, async (first) => {
        const t = newConvexTest();
        const { t: user } = await signedInUser(t, { pro: true });
        const valid = (name: string) =>
          name.trim().length > 0 && name.trim().length <= 60;
        let created: Id<"spaces"> | undefined;
        try {
          created = await user.mutation(api.spaces.createSpace, {
            name: first,
          });
          accepted++;
          expect(valid(first)).toBe(true);
        } catch (error) {
          refused++;
          expect(valid(first)).toBe(false);
          expect(error).toBeInstanceOf(ConvexError);
        }
        if (created !== undefined) {
          const stored = await t.run((ctx) => ctx.db.get(created));
          expect(stored?.name).toBe(first.trim());
        }
        const names = await t.run(async (ctx) =>
          (await ctx.db.query("spaces").collect()).map((s) => s.name),
        );
        for (const name of names) {
          expect(name).toBe(name.trim());
          expect(name.length).toBeGreaterThan(0);
          expect(name.length).toBeLessThanOrEqual(60);
        }
      }),
      { numRuns: 80 },
    );
    expect(accepted).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  });
});
