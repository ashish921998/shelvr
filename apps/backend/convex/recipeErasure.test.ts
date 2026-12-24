// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { expect, it } from "vitest";
import { internal } from "@convex/_generated/api";
import { newConvexTest } from "./test.setup";

const recipe = { name: "Lasagna", ingredients: ["pasta"], steps: ["bake"] };

async function seed() {
  const t = newConvexTest();
  await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {});
    for (let i = 0; i < 120; i++) {
      await ctx.db.insert("items", {
        userId,
        type: "link",
        url: `https://food.example/${i}`,
        title: `Save ${i}`,
        status: "ready",
        tags: ["dinner"],
        searchText: `save ${i}`,
        places: ["Casa Pasta"],
        ...(i % 2 === 0 && { recipe }),
        ...(i % 4 !== 0 && { content: "Layer the pasta, then bake." }),
      });
    }
  });
  const items = () => t.run((ctx) => ctx.db.query("items").collect());
  return { t, items };
}

const counted = {
  scanned: 120,
  recipes: 60,
  withoutOtherText: 30,
  ownerGone: 0,
};

it("counts stored recipes without changing a save", async () => {
  const { t, items } = await seed();
  const before = await items();

  expect(await t.action(internal.recipeErasure.run, { erase: false })).toEqual(
    counted,
  );
  expect(await items()).toEqual(before);
});

it("erases every stored recipe, leaves the rest of each save, and is safe to repeat", async () => {
  const { t, items } = await seed();
  const before = await items();

  expect(await t.action(internal.recipeErasure.run, { erase: true })).toEqual(
    counted,
  );
  expect(await items()).toEqual(
    before.map(({ recipe: _erased, ...rest }) => rest),
  );
  expect(await t.action(internal.recipeErasure.run, { erase: true })).toEqual({
    scanned: 120,
    recipes: 0,
    withoutOtherText: 0,
    ownerGone: 0,
  });
});

it("leaves the saves of an account that is being deleted to its deletion", async () => {
  const { t, items } = await seed();
  await t.run(async (ctx) => {
    const user = await ctx.db.query("users").first();
    await ctx.db.patch(user!._id, { deleting: true });
  });
  const before = await items();

  expect(await t.action(internal.recipeErasure.run, { erase: true })).toEqual({
    scanned: 120,
    recipes: 0,
    withoutOtherText: 0,
    ownerGone: 60,
  });
  expect(await items()).toEqual(before);
});
