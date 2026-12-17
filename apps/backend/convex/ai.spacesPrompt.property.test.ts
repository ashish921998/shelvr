// @vitest-environment edge-runtime
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "@convex/_generated/api";

import { MAX_SPACE_PROMPT_BYTES } from "./model/imagePolicy";
import { newConvexTest, signedInUser } from "./test.setup";

const generateObject = vi.hoisted(() => vi.fn());

vi.mock("ai", async (original) => ({
  ...(await original<typeof import("ai")>()),
  generateObject,
}));

const unit = fc.constantFrom("a", "b", " ", "é", "😀", "\u0000", '"', "\\");
const text = (max: number) =>
  fc.array(unit, { maxLength: max }).map((parts) => parts.join(""));
const space = fc.record({
  name: text(40),
  description: fc
    .array(unit, { minLength: 300, maxLength: 2500 })
    .map((p) => p.join("")),
});

const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe("the spaces block of a classification prompt", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "");
    generateObject.mockReset();
    generateObject.mockResolvedValue({
      object: {
        title: "t",
        description: "d",
        tags: [],
        spaceNames: [],
        intents: [],
      },
    });
  });

  it("stays within its byte budget and never splits a character", async () => {
    let skipped = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(space, { minLength: 40, maxLength: 150 }),
        async (spaces) => {
          generateObject.mockClear();
          const { t, userId } = await signedInUser(newConvexTest());
          const itemId = await t.run(async (ctx) => {
            for (const s of spaces) {
              await ctx.db.insert("spaces", { userId, dynamic: true, ...s });
            }
            return await ctx.db.insert("items", {
              userId,
              type: "note",
              note: "buy oat milk",
              status: "processing",
              processingRunId: "run-1",
              processingStartedAt: Date.now(),
              tags: [],
              searchText: "",
            });
          });
          await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
          const prompt = generateObject.mock.calls[0][0].prompt as string;
          const block = prompt
            .split("Candidate spaces:\n")[1]
            ?.split("\n\nIn spaceNames")[0];
          expect(block).toBeDefined();
          expect(
            new TextEncoder().encode(JSON.stringify(block)).length,
          ).toBeLessThanOrEqual(MAX_SPACE_PROMPT_BYTES);
          expect(prompt).not.toMatch(LONE_SURROGATE);
          const offered = new Set(
            spaces.map((s) => {
              const cut = Array.from(s.description).slice(0, 512).join("");
              return `- "${s.name}"${cut ? `: ${cut}` : ""}`;
            }),
          );
          expect(block).not.toBe("");
          const kept = block!
            .split("\n- ")
            .map((line, i) => (i === 0 ? line : `- ${line}`));
          for (const line of kept) expect(offered.has(line)).toBe(true);
          const lines = kept.length;
          if (lines < spaces.length) skipped++;
        },
      ),
      { numRuns: 25, endOnFailure: true },
    );
    expect(skipped).toBeGreaterThan(0);
  });
});
