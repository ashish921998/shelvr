// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { PROCESSING_STALE_MS } from "./model/itemFields";
import { newConvexTest, signedInUser } from "./test.setup";

const safeFetch = vi.hoisted(() => vi.fn());
const generateObject = vi.hoisted(() => vi.fn());

vi.mock("ai", async (original) => ({
  ...(await original<typeof import("ai")>()),
  generateObject,
}));

vi.mock("./model/safeFetch", async (original) => ({
  ...(await original<typeof import("./model/safeFetch")>()),
  safeFetch,
}));

const RUNS = { numRuns: 30 };
const PAGE = "https://www.example.com/best-tacos";

beforeEach(() => {
  vi.useFakeTimers();
  safeFetch.mockReset();
  generateObject.mockReset();
  generateObject.mockResolvedValue({
    object: {
      title: "Guessed",
      description: "From the URL alone.",
      tags: ["guess"],
      spaceNames: [],
      intents: [],
      cities: [],
      places: [],
      recipe: null,
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

function refuses(status: number) {
  safeFetch.mockResolvedValue({ ok: false, code: "http_error", status });
}

type SaveState = {
  status: "processing" | "ready" | "failed";
  enrichment: "partial" | "no_article" | undefined;
  failureReason: "not_found" | "error" | "image_too_large" | undefined;
  age: number;
};

const saveState: fc.Arbitrary<SaveState> = fc.record({
  status: fc.constantFrom("processing", "ready", "failed"),
  enrichment: fc.constantFrom("partial", "no_article", undefined),
  failureReason: fc.constantFrom(
    "not_found",
    "error",
    "image_too_large",
    undefined,
  ),
  age: fc.constantFrom(
    0,
    PROCESSING_STALE_MS - 1000,
    PROCESSING_STALE_MS + 1000,
  ),
});

function retryAccepted(s: SaveState): boolean {
  if (s.status === "failed") {
    return s.failureReason === undefined || s.failureReason === "error";
  }
  if (s.status === "ready") return s.enrichment === "partial";
  return s.age > PROCESSING_STALE_MS;
}

async function seeded(fields: Partial<Doc<"items">> = {}) {
  const { t, userId } = await signedInUser(newConvexTest(), { pro: true });
  const insert = (more: Partial<Doc<"items">>) =>
    t.run((ctx) =>
      ctx.db.insert("items", {
        userId,
        type: "link",
        url: PAGE,
        status: "ready",
        tags: [],
        searchText: "saved",
        ...fields,
        ...more,
      }),
    );
  return { t, insert };
}

const jobs = (t: Awaited<ReturnType<typeof seeded>>["t"]) =>
  t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());

describe("Retry eligibility", () => {
  it("is accepted exactly for a non-terminal failure, a partial save or a stale run, and changes nothing otherwise", async () => {
    const outcomes = new Set<boolean>();
    await fc.assert(
      fc.asyncProperty(saveState, async (s) => {
        const { t, insert } = await seeded();
        const failed = s.status === "failed";
        const id = await insert({
          status: s.status,
          enrichment: s.enrichment,
          ...(failed && s.failureReason
            ? { failureReason: s.failureReason }
            : {}),
          ...(s.status === "processing"
            ? {
                processingRunId: "old-run",
                processingStartedAt: Date.now() - s.age,
              }
            : {}),
        });
        const before = await t.run((ctx) => ctx.db.get(id));
        const outcome = await t.mutation(api.items.retryItem, { id });
        const after = await t.run((ctx) => ctx.db.get(id));
        const accepted = retryAccepted({
          ...s,
          failureReason: failed ? s.failureReason : undefined,
        });
        outcomes.add(accepted);
        if (accepted) {
          expect(outcome).toBe("scheduled");
          expect(after?.status).toBe("processing");
          expect(after?.processingRunId).not.toBe(before?.processingRunId);
          expect(after?.failureReason).toBeUndefined();
          expect(after?.enrichment).toBe(before?.enrichment);
          expect(await jobs(t)).toHaveLength(1);
        } else {
          expect(outcome).toBe(
            s.status === "processing" ? "processing" : "notRetryable",
          );
          expect(after).toEqual(before);
          expect(await jobs(t)).toHaveLength(0);
        }
      }),
      RUNS,
    );
    expect(outcomes).toEqual(new Set([true, false]));
  });

  it("is never spent on a terminal failure", async () => {
    const { t, insert } = await seeded();
    for (let i = 0; i < 15; i++) {
      const id = await insert({ status: "failed", failureReason: "not_found" });
      expect(await t.mutation(api.items.reprocessItem, { id })).toBe(false);
    }
    const retryable = await insert({
      status: "failed",
      failureReason: "error",
    });
    expect(await t.mutation(api.items.reprocessItem, { id: retryable })).toBe(
      true,
    );
  });
});

async function settle(
  t: Awaited<ReturnType<typeof seeded>>["t"],
  id: Id<"items">,
) {
  expect(await t.mutation(api.items.reprocessItem, { id })).toBe(true);
  await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
  return await t.run((ctx) => ctx.db.get(id));
}

describe("Retry settlement by what the page returns", () => {
  const refusal = fc.constantFrom(404, 410, 500, 503);

  it("leaves a partial save on Home untouched and skips the model, whatever the page refuses with (#652)", async () => {
    await fc.assert(
      fc.asyncProperty(
        refusal,
        fc.string({ minLength: 1, maxLength: 20 }),
        fc.string({ minLength: 1, maxLength: 20 }),
        async (status, title, content) => {
          generateObject.mockClear();
          const { t, insert } = await seeded();
          const saved = {
            title,
            content,
            description: "Where to eat.",
            author: "Sam",
            enrichment: "partial" as const,
          };
          const id = await insert(saved);
          refuses(status);
          const item = await settle(t, id);
          expect(item).toMatchObject({ ...saved, status: "ready" });
          expect(item?.failureReason).toBeUndefined();
          expect(generateObject).not.toHaveBeenCalled();
          expect(await t.mutation(api.items.retryItem, { id })).toBe(
            "scheduled",
          );
          await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
        },
      ),
      RUNS,
    );
  });

  it("settles a gone page failed not_found for good, and an unreadable one ready partial and retryable (#16)", async () => {
    const seen = new Set<string>();
    await fc.assert(
      fc.asyncProperty(refusal, async (status) => {
        const { t, insert } = await seeded();
        const id = await insert({ status: "failed", failureReason: "error" });
        refuses(status);
        const item = await settle(t, id);
        if (status === 404 || status === 410) {
          seen.add("gone");
          expect(item?.status).toBe("failed");
          expect(item?.failureReason).toBe("not_found");
          expect(await t.mutation(api.items.retryItem, { id })).toBe(
            "notRetryable",
          );
        } else {
          seen.add("unreadable");
          expect(item?.status).toBe("ready");
          expect(item?.enrichment).toBe("partial");
          expect(item?.failureReason).toBeUndefined();
          expect(await t.mutation(api.items.retryItem, { id })).toBe(
            "scheduled",
          );
          await t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
        }
      }),
      RUNS,
    );
    expect(seen).toEqual(new Set(["gone", "unreadable"]));
  });
});
