// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import * as fc from "fast-check";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { emptySummary } from "./model/memberships";
import { newConvexTest, seedNotes, signedInUser } from "./test.setup";

const NOW = Date.UTC(2026, 9, 12, 12);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

type Status = "saved" | "suggested" | "dismissed";

const ITEMS = 8;
const SPACES = 3;

const command = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constantFrom(
        "add" as const,
        "remove" as const,
        "accept" as const,
        "dismiss" as const,
        "undo" as const,
      ),
      item: fc.nat(ITEMS - 1),
      space: fc.nat(SPACES - 1),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("acceptAll" as const),
      space: fc.nat(SPACES - 1),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("deleteItem" as const),
      item: fc.nat(ITEMS - 1),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("ai" as const),
      item: fc.nat(ITEMS - 1),
      wanted: fc.subarray([0, 1, 2]),
    }),
  },
);

const key = (item: number, space: number) => `${item}:${space}`;

type Cmd = typeof command extends fc.Arbitrary<infer C> ? C : never;
type Harness = {
  t: ReturnType<typeof newConvexTest>;
  user: Awaited<ReturnType<typeof signedInUser>>["t"];
  itemIds: Id<"items">[];
  spaceIds: Id<"spaces">[];
  model: Map<string, Status>;
  deleted: Set<number>;
  aiOverUserDecision: number;
  shownBefore: Map<Id<"spaces">, Id<"items">[]>;
};

async function setup(): Promise<Harness> {
  const t = newConvexTest();
  const { userId, t: user } = await signedInUser(t);
  await seedNotes(t, userId, ITEMS);
  const itemIds = await t.run(async (ctx) =>
    (await ctx.db.query("items").collect()).map((i) => i._id),
  );
  const spaceIds = await t.run(async (ctx) => [
    await ctx.db.insert("spaces", {
      userId,
      name: "Plain",
      dynamic: true,
      ...emptySummary(),
    }),
    await ctx.db.insert("spaces", {
      userId,
      name: "Auto",
      dynamic: true,
      autoFile: true,
      autoFileSince: 0,
      ...emptySummary(),
    }),
    await ctx.db.insert("spaces", { userId, name: "Legacy", dynamic: true }),
  ]);
  return {
    t,
    user,
    itemIds,
    spaceIds,
    model: new Map(),
    deleted: new Set(),
    aiOverUserDecision: 0,
    shownBefore: new Map(),
  };
}

const MEMBER_MUTATIONS = {
  add: api.spaces.addItemToSpace,
  remove: api.spaces.removeItemFromSpace,
  accept: api.spaces.acceptSuggestion,
  dismiss: api.spaces.dismissSuggestion,
  undo: api.spaces.undoAcceptSuggestion,
} as const;

const TRANSITIONS: Record<
  keyof typeof MEMBER_MUTATIONS,
  [from: Status | undefined, to: Status][]
> = {
  add: [
    [undefined, "saved"],
    ["suggested", "saved"],
    ["dismissed", "saved"],
  ],
  remove: [["saved", "dismissed"]],
  accept: [["suggested", "saved"]],
  dismiss: [["suggested", "dismissed"]],
  undo: [["saved", "suggested"]],
};

function modelAiPass(h: Harness, item: number, wanted: number[]) {
  for (let space = 0; space < SPACES; space++) {
    const status = h.model.get(key(item, space));
    const isWanted = wanted.includes(space);
    if (status === "suggested" && !isWanted) h.model.delete(key(item, space));
    else if (status === undefined && isWanted)
      h.model.set(key(item, space), space === 1 ? "saved" : "suggested");
    else if (status !== undefined && status !== "suggested" && !isWanted)
      h.aiOverUserDecision++;
  }
}

async function apply(h: Harness, c: Cmd) {
  if ("item" in c && h.deleted.has(c.item)) return;
  if (c.kind === "acceptAll") {
    await h.user.mutation(api.spaces.acceptAllSuggestions, {
      spaceId: h.spaceIds[c.space],
    });
    for (let item = 0; item < ITEMS; item++)
      if (h.model.get(key(item, c.space)) === "suggested")
        h.model.set(key(item, c.space), "saved");
  } else if (c.kind === "deleteItem") {
    await h.user.mutation(api.items.deleteItem, { id: h.itemIds[c.item] });
    h.deleted.add(c.item);
    for (let space = 0; space < SPACES; space++)
      h.model.delete(key(c.item, space));
  } else if (c.kind === "ai") {
    modelAiPass(h, c.item, c.wanted);
    await h.t.mutation(internal.items.setSpacesForItem, {
      itemId: h.itemIds[c.item],
      spaceIds: c.wanted.map((space) => h.spaceIds[space]),
    });
  } else {
    const args = { itemId: h.itemIds[c.item], spaceId: h.spaceIds[c.space] };
    await h.user.mutation(MEMBER_MUTATIONS[c.kind], args);
    const from = h.model.get(key(c.item, c.space));
    const step = TRANSITIONS[c.kind].find(([f]) => f === from);
    if (step) h.model.set(key(c.item, c.space), step[1]);
  }
}

async function expectMatchesFullScan(h: Harness): Promise<number> {
  const rows = await h.t.run((ctx) => ctx.db.query("spaceItems").collect());
  const actual = new Map<string, Status>();
  for (const row of rows) {
    actual.set(
      key(h.itemIds.indexOf(row.itemId), h.spaceIds.indexOf(row.spaceId)),
      row.status ?? "saved",
    );
  }
  expect(actual).toEqual(h.model);
  const listed = await h.user.query(api.spaces.listSpaces, {});
  let refilled = 0;
  for (const spaceId of h.spaceIds) {
    const inSpace = (status: Status) =>
      rows
        .filter(
          (r) => r.spaceId === spaceId && (r.status ?? "saved") === status,
        )
        .map((r) => r.itemId);
    const saved = inSpace("saved");
    const suggested = inSpace("suggested");
    const shownBy = listed.find((s) => s._id === spaceId);
    expect(shownBy?.itemCount).toBe(saved.length);
    expect(shownBy?.suggestionCount).toBe(suggested.length);
    const space = await h.t.run((ctx) => ctx.db.get(spaceId));
    if (space?.savedCount === undefined) continue;
    const before = h.shownBefore.get(spaceId) ?? [];
    const now = space.previewItemIds ?? [];
    if (
      before.length === 3 &&
      now.length === 3 &&
      before.some((id) => !now.includes(id))
    )
      refilled++;
    h.shownBefore.set(spaceId, now);
    expect(space.savedCount).toBe(saved.length);
    expect(space.suggestedCount).toBe(suggested.length);
    const previews: [Id<"items">[] | undefined, Id<"items">[]][] = [
      [space.previewItemIds, saved],
      [space.suggestedPreviewItemIds, suggested],
    ];
    for (const [shown = [], all] of previews) {
      expect(new Set(shown).size).toBe(shown.length);
      expect(shown.length).toBe(Math.min(3, all.length));
      for (const id of shown) expect(all).toContain(id);
    }
  }
  return refilled;
}

describe("space memberships", () => {
  it("keep counts and previews equal to a full scan, and no AI pass changes a saved or dismissed row", async () => {
    let previewRefilled = 0;
    let aiOverUserDecision = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(command, { minLength: 10, maxLength: 60 }),
        async (commands) => {
          const h = await setup();
          for (const c of commands) {
            await apply(h, c);
            previewRefilled += await expectMatchesFullScan(h);
          }
          aiOverUserDecision += h.aiOverUserDecision;
        },
      ),
      {
        numRuns: 25,
        examples: [
          [
            [
              ...[0, 1, 2, 3, 4].map((item) => ({
                kind: "add" as const,
                item,
                space: 0,
              })),
              ...[0, 1, 2, 3, 4].flatMap((item) => [
                { kind: "remove" as const, item, space: 0 },
                { kind: "add" as const, item, space: 0 },
              ]),
            ],
          ],
        ],
      },
    );
    expect(previewRefilled).toBeGreaterThan(0);
    expect(aiOverUserDecision).toBeGreaterThan(0);
  });
});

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
      fc.asyncProperty(raw, raw, async (first, second) => {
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
          const renamed = await user
            .mutation(api.spaces.updateSpace, { id: created, name: second })
            .then(
              () => true,
              (error: unknown) => {
                expect(error).toBeInstanceOf(ConvexError);
                return false;
              },
            );
          expect(renamed).toBe(valid(second));
          const stored = await t.run((ctx) => ctx.db.get(created));
          expect(stored?.name).toBe(renamed ? second.trim() : first.trim());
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
