import type { FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { newConvexTest, type TestBackend } from "./test.setup";

const NOW = Date.UTC(2026, 11, 20, 12);
const DAY = 24 * 60 * 60 * 1000;
const SITE = "https://casa-exemplo.example/";
const HOURS = { weekly: [{ day: 1, ranges: [{ opens: 720, closes: 900 }] }] };
const { candidates } = internal.placeEnrichment;

type Survey = Exclude<
  FunctionReturnType<typeof candidates>,
  { problem: string }
>;

beforeEach(() => {
  vi.stubEnv("PLACE_ENRICHMENT_MODE", "preview");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const addCity = (t: TestBackend, fields: Partial<Doc<"cities">> = {}) =>
  t.run((ctx) =>
    ctx.db.insert("cities", {
      name: "Lisbon",
      countryCode: "PT",
      lat: 38.71,
      lng: -9.14,
      timezone: "Europe/Lisbon",
      addedAt: 1,
      ...fields,
    }),
  );

async function addVenue(
  t: TestBackend,
  cityId: Id<"cities">,
  name: string,
  {
    website = SITE as string | null,
    isConfirmed = true,
    approvedIn = undefined as Id<"cities"> | undefined,
    ...fields
  }: {
    website?: string | null;
    isConfirmed?: boolean;
    approvedIn?: Id<"cities">;
  } & Partial<Doc<"places">> = {},
): Promise<Id<"places">> {
  return await t.run(async (ctx) => {
    const placeId = await ctx.db.insert("places", {
      name,
      city: "Lisbon",
      cityId,
      lat: 38.71,
      lng: -9.14,
      status: "catalog",
      addedAt: 1,
      ...fields,
    });
    if (website !== null) {
      await ctx.db.insert("placeDetails", { placeId, website, updatedAt: 1 });
      await ctx.db.insert("placeFieldSources", {
        placeId,
        field: "contact",
        source: "editor",
        observedAt: 1,
        locked: true,
        ...(isConfirmed ? { sourceUrl: website } : {}),
      });
    }
    if (approvedIn !== undefined)
      await ctx.db.insert("placeSelections", {
        placeId,
        cityId: approvedIn,
        approved: true,
        vibes: [],
        occasions: [],
        groups: [],
        dayparts: [],
        updatedAt: 1,
      });
    return placeId;
  });
}

const storeHours = (
  t: TestBackend,
  placeId: Id<"places">,
  source: Partial<Doc<"placeFieldSources">> | null,
) =>
  t.run(async (ctx) => {
    const details = await ctx.db
      .query("placeDetails")
      .withIndex("by_place", (q) => q.eq("placeId", placeId))
      .unique();
    await ctx.db.patch(details!._id, { hours: HOURS });
    if (source !== null)
      await ctx.db.insert("placeFieldSources", {
        placeId,
        field: "hours",
        source: "official",
        observedAt: NOW - DAY,
        ...source,
      });
  });

async function survey(
  t: TestBackend,
  cityId: Id<"cities">,
  options: {
    list?: "approved" | "city";
    facts?: "hours" | "all";
    numItems?: number;
    cursor?: string | null;
  } = {},
): Promise<Survey> {
  const { list = "city", facts = "hours", numItems = 25 } = options;
  const result = await t.query(candidates, {
    cityId,
    list,
    facts,
    now: NOW,
    staleBefore: NOW - 90 * DAY,
    paginationOpts: { numItems, cursor: options.cursor ?? null },
  });
  if ("problem" in result) throw new Error(result.problem);
  return result;
}

const states = ({ venues }: Survey) =>
  Object.fromEntries(
    venues.map(({ name, groups }) => [
      name,
      groups.map(({ field, state }) => `${field} ${state}`).join(", "),
    ]),
  );

describe("the venues that need facts", () => {
  it("lists missing, undated and old hours, and leaves out current ones", async () => {
    const t = newConvexTest();
    const cityId = await addCity(t);
    const add = (name: string) => addVenue(t, cityId, name);
    await add("Missing");
    await storeHours(t, await add("Undated"), null);
    await storeHours(t, await add("Old"), { observedAt: NOW - 91 * DAY });
    await storeHours(t, await add("Due"), { refreshAt: NOW });
    await storeHours(t, await add("Expired"), { expiresAt: NOW - 1 });
    await storeHours(t, await add("Current"), {});
    const found = await survey(t, cityId);
    expect(states(found)).toEqual({
      Missing: "hours missing",
      Undated: "hours undated",
      Old: "hours stale",
      Due: "hours stale",
      Expired: "hours stale",
    });
    expect(found).toMatchObject({ city: "Lisbon", skipped: { current: 1 } });
  });

  it("reports a locked old group and an open conflict as such", async () => {
    const t = newConvexTest();
    const cityId = await addCity(t);
    const old = await addVenue(t, cityId, "Locked long ago");
    const lock = { source: "editor", locked: true } as const;
    await storeHours(t, old, { ...lock, observedAt: 1 });
    await storeHours(t, await addVenue(t, cityId, "Locked now"), lock);
    const disputed = await addVenue(t, cityId, "Disputed");
    await storeHours(t, disputed, {});
    await t.run((ctx) =>
      ctx.db.insert("placeMatchReviews", {
        reason: "value_conflict",
        placeIds: [disputed],
        placeId: disputed,
        field: "hours",
        status: "open",
        createdAt: 1,
      }),
    );
    expect(states(await survey(t, cityId))).toEqual({
      "Locked long ago": "hours locked",
      Disputed: "hours conflict",
    });
  });

  it("looks at the other groups only when asked", async () => {
    const t = newConvexTest();
    const cityId = await addCity(t);
    await storeHours(t, await addVenue(t, cityId, "Casa"), {});
    expect(states(await survey(t, cityId))).toEqual({});
    expect(states(await survey(t, cityId, { facts: "all" }))).toEqual({
      Casa: "booking missing, price missing, attributes missing",
    });
  });

  it("names the reason a website cannot be read", async () => {
    const t = newConvexTest();
    const cityId = await addCity(t);
    await addVenue(t, cityId, "Ready");
    await addVenue(t, cityId, "None", { website: null });
    await addVenue(t, cityId, "Unconfirmed", { isConfirmed: false });
    await addVenue(t, cityId, "Shared", {
      website: "https://www.instagram.com/casa",
    });
    const { venues } = await survey(t, cityId);
    expect(
      Object.fromEntries(venues.map(({ name, problem }) => [name, problem])),
    ).toEqual({
      Ready: undefined,
      None: "no_website",
      Unconfirmed: "website_not_approved",
      Shared: "website_not_supported",
    });
  });

  it("counts, and does not list, venues out of scope", async () => {
    const t = newConvexTest();
    const cityId = await addCity(t);
    const kept = await addVenue(t, cityId, "Kept");
    await addVenue(t, cityId, "Hidden", { status: "hidden" });
    await addVenue(t, cityId, "Merged", { mergedInto: kept });
    await addVenue(t, cityId, "Closed", { operatingStatus: "closed" });
    const found = await survey(t, cityId);
    expect(found.venues.map(({ name }) => name)).toEqual(["Kept"]);
    expect(found.skipped).toEqual({ hidden: 1, merged: 1, not_operating: 1 });
  });
});

describe("the two lists", () => {
  it("takes approval only from this city", async () => {
    const t = newConvexTest();
    const cityId = await addCity(t);
    const porto = await addCity(t, { name: "Porto" });
    await addVenue(t, cityId, "Approved", { approvedIn: cityId });
    await addVenue(t, porto, "Moved away", { approvedIn: cityId });
    await addVenue(t, cityId, "Moved here", { approvedIn: porto });
    const approved = await survey(t, cityId, { list: "approved" });
    expect(states(approved)).toEqual({ Approved: "hours missing" });
    expect(approved.skipped).toEqual({ moved_city: 1 });
    const { venues } = await survey(t, cityId);
    expect(
      Object.fromEntries(venues.map(({ name, approved: is }) => [name, is])),
    ).toEqual({ Approved: true, "Moved here": false });
  });

  it("continues from its cursor and reads a full page within the limits", async () => {
    const t = newConvexTest({ transactionLimits: true });
    const cityId = await addCity(t);
    for (let i = 0; i < 30; i++) await addVenue(t, cityId, `Venue ${i}`);
    const first = await survey(t, cityId, { facts: "all" });
    expect(first.isDone).toBe(false);
    const cursor = first.continueCursor;
    const rest = await survey(t, cityId, { facts: "all", cursor });
    const names = [...first.venues, ...rest.venues].map(({ name }) => name);
    expect(new Set(names).size).toBe(30);
    await expect(survey(t, cityId, { numItems: 26 })).rejects.toThrow(
      "at most 25",
    );
  });
});

describe("what it refuses", () => {
  it.each([undefined, "", "on"])("is off when the mode is %s", async (mode) => {
    const t = newConvexTest();
    const cityId = await addCity(t);
    vi.stubEnv("PLACE_ENRICHMENT_MODE", mode);
    await expect(survey(t, cityId)).rejects.toThrow("disabled");
  });

  it("needs a city that was not merged", async () => {
    const t = newConvexTest();
    const lisbon = await addCity(t);
    const merged = await addCity(t, { mergedInto: lisbon });
    await expect(survey(t, merged)).rejects.toThrow("no_city");
  });
});
