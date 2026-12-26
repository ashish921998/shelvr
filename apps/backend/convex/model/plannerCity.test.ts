// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";

import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { newConvexTest } from "../test.setup";
import { MAX_CITY_NAME_ROWS } from "./cityResolution";
import { placeKey } from "./plan";
import { resolvePlannerCity } from "./plannerCity";

type Backend = ReturnType<typeof newConvexTest>;

const LISBON = {
  name: "Lisbon",
  countryCode: "PT",
  lat: 38.7223,
  lng: -9.1393,
  timezone: "Europe/Lisbon",
  wikidataId: "Q900001",
  names: [
    { name: "Lisboa", locale: "pt" },
    { name: "Lissabon", locale: "de" },
  ],
};
const city = (name: string, countryCode: string, lat: number, id: string) => ({
  name,
  countryCode,
  lat,
  lng: 20,
  timezone: "UTC",
  wikidataId: id,
});

const resolve = (t: Backend, name: string) =>
  t.run((ctx) => resolvePlannerCity(ctx, name));
const seed = async (
  t: Backend,
  fields: typeof LISBON | ReturnType<typeof city>,
) => (await t.mutation(internal.cityIdentity.seedCity, fields)).cityId;
const alias = (t: Backend, cityId: Id<"cities">, name: string, code = "PT") =>
  t.run(async (ctx) => {
    await ctx.db.insert("cityNames", {
      cityId,
      name,
      folded: placeKey(name),
      countryCode: code,
    });
  });

describe("resolvePlannerCity", () => {
  it("finds Lisbon by its name and stored aliases, however they are typed", async () => {
    const t = newConvexTest();
    const lisbon = await seed(t, LISBON);
    for (const name of ["Lisbon", " lisboa ", "LISSABON", "Lísboa"])
      expect(await resolve(t, name)).toBe(lisbon);
  });

  it("finds nothing for an unknown, partial, empty or over-long name", async () => {
    const t = newConvexTest();
    const lisbon = await seed(t, LISBON);
    const long = "a".repeat(100);
    await alias(t, lisbon, long);
    for (const name of ["Porto", "Lisb", "Lisbon, Portugal", "", " !? ", long])
      expect(await resolve(t, name)).toBeNull();
  });

  it("does not take a cut-off name for the longer spelling it starts", async () => {
    const t = newConvexTest();
    const lisbon = await seed(t, LISBON);
    await alias(t, lisbon, "a".repeat(81));
    await alias(t, lisbon, "b".repeat(80));
    expect(await resolve(t, "a".repeat(79))).toBeNull();
    expect(await resolve(t, "b".repeat(80))).toBe(lisbon);
  });

  it("refuses namesakes in two countries and in two regions of one", async () => {
    const t = newConvexTest();
    await seed(t, city("Synthville", "FR", 45, "Q900002"));
    expect(await resolve(t, "Synthville")).not.toBeNull();
    await seed(t, city("Synthville", "US", 40, "Q900003"));
    expect(await resolve(t, "Synthville")).toBeNull();
    await seed(t, city("Twinton", "US", 30, "Q900004"));
    await seed(t, city("Twinton", "US", 48, "Q900005"));
    expect(await resolve(t, "Twinton")).toBeNull();
  });

  it("refuses an alias of one city that is the name of another", async () => {
    const t = newConvexTest();
    const lisbon = await seed(t, LISBON);
    await seed(t, city("Otherton", "US", 40, "Q900006"));
    await alias(t, lisbon, "Otherton");
    expect(await resolve(t, "Otherton")).toBeNull();
    expect(await resolve(t, "Lisbon")).toBe(lisbon);
  });

  it("follows a merged city to the one that replaced it", async () => {
    const t = newConvexTest();
    const lisbon = await seed(t, LISBON);
    const copy = await seed(t, city("Lisbon", "PT", 41, "Q900007"));
    expect(await resolve(t, "Lisbon")).toBeNull();
    await t.run((ctx) => ctx.db.patch(copy, { mergedInto: lisbon }));
    expect(await resolve(t, "Lisbon")).toBe(lisbon);
  });

  it("refuses a name when any city it points at cannot be settled", async () => {
    const t = newConvexTest();
    await seed(t, LISBON);
    const gone = await seed(t, city("Goneton", "PT", 41, "Q900008"));
    await alias(t, gone, "Lisbon");
    await t.run((ctx) => ctx.db.delete(gone));
    expect(await resolve(t, "Lisbon")).toBeNull();
    expect(await resolve(t, "Goneton")).toBeNull();
  });

  it("refuses a name with more rows than one lookup reads", async () => {
    const t = newConvexTest();
    const lisbon = await seed(t, LISBON);
    for (let i = 1; i < MAX_CITY_NAME_ROWS; i++)
      await alias(t, lisbon, "Lisbon");
    expect(await resolve(t, "Lisbon")).toBe(lisbon);
    await alias(t, lisbon, "Lisbon");
    expect(await resolve(t, "Lisbon")).toBeNull();
  });
});
