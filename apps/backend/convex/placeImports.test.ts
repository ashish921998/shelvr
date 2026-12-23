import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { OpenPlace, SentPlace } from "./model/openPlaces";
import { zeroDecisions } from "./model/previewCounts";
import { recordReview, setProviderRef } from "./model/providerRefs";
import {
  attach,
  cafe,
  known,
  LISBON_CITY,
  seedLisbon,
} from "./placeImportPreview.test.helpers";
import {
  activeRefs,
  AREA,
  catalogOf,
  datasetOf,
  everythingElse,
  expectCatalogSound,
  importAll,
  importDataset,
  named,
  openReasons,
  previewDataset,
  RELEASES,
  reviews,
  sendBatch,
  startImport,
  venues,
} from "./placeImports.test.helpers";
import { insertPlace } from "./placeRefs.test.helpers";
import { newConvexTest, type TestBackend } from "./test.setup";

const FOURSQUARE_ID = "0123456789abcdef01234567";
const METRES = 1 / 111_195;
const north = (metres: number) => ({ lat: 38.72 + metres * METRES });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  vi.useRealTimers();
});

async function importChecked(
  t: TestBackend,
  places: SentPlace[],
  options?: Parameters<typeof datasetOf>[1],
) {
  const before = await venues(t);
  const others = await everythingElse(t);
  const dataset = await datasetOf(places, options);
  const predicted = await previewDataset(t, dataset);
  const run = await importDataset(t, dataset);
  expect(run.counts).toEqual(predicted);
  await expectCatalogSound(t, before);
  expect(await everythingElse(t)).toEqual(others);
  return run;
}

const catalogVenue = (
  t: TestBackend,
  name: string,
  fields: Parameters<typeof insertPlace>[2] = {},
) => insertPlace(t, name, { status: "catalog", city: "Lisboa", ...fields });

describe("importing a record", () => {
  it("creates a catalog venue with its reference, facts and city", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const run = await importChecked(t, [
      cafe("a", { address: "Rua 1", operatingStatus: "open" }),
    ]);
    expect(run).toMatchObject({
      state: "completed",
      counts: {
        venues: { created: 1 },
        changes: { newReferences: 1, openedReviews: 0 },
        matching: { unknownCities: 0 },
      },
    });
    const [venue] = await venues(t);
    expect(venue).toMatchObject({
      name: "Cafe",
      searchName: "cafe",
      city: "Lisboa",
      cityId,
      address: "Rua 1",
      kind: "coffee",
      operatingStatus: "open",
      overtureId: "a",
      source: "overture",
      status: "catalog",
    });
    expect(venue.appleId).toBeUndefined();
    expect(await activeRefs(t, venue._id)).toEqual(["overture a"]);
    const { placeFieldSources: facts, placeDetails } = await catalogOf(t);
    expect(facts).toHaveLength(5);
    expect(placeDetails).toEqual([]);
  });

  it("keeps a Foursquare venue free of an Overture source or mirror", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importChecked(t, [cafe(FOURSQUARE_ID, { confidence: undefined })], {
      provider: "foursquare",
    });
    const [venue] = await venues(t);
    expect(venue.source).toBeUndefined();
    expect(venue.overtureId).toBeUndefined();
    expect(await activeRefs(t, venue._id)).toEqual([
      `foursquare ${FOURSQUARE_ID}`,
    ]);
  });

  it("attaches both ids of one record, then joins Foursquare's own file to it", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importChecked(t, [cafe("a", { foursquareRef: FOURSQUARE_ID })]);
    const run = await importChecked(t, [cafe(FOURSQUARE_ID, north(20))], {
      provider: "foursquare",
    });
    expect(run.counts.venues).toMatchObject({ existing: 1, created: 0 });
    const [venue, ...more] = await venues(t);
    expect(more).toEqual([]);
    expect(await activeRefs(t, venue._id)).toEqual([
      `foursquare ${FOURSQUARE_ID}`,
      "overture a",
    ]);
    expect(await openReasons(t)).toEqual([]);
  });

  it("skips records that must not create a venue", async () => {
    const t = newConvexTest();
    const run = await importChecked(t, [
      named("a", "Closed", { operatingStatus: "closed" }),
      named("b", "Unsure", { confidence: 0.1 }),
      named("c", "Nowhere", { locality: undefined }),
    ]);
    expect(run.counts.venues).toMatchObject({
      created: 0,
      closed: 1,
      low_confidence: 1,
      no_locality: 1,
    });
    expect(await venues(t)).toEqual([]);
  });

  it("refreshes a venue, keeps its old name as another name, and never moves it to live", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [cafe("a")], { release: RELEASES.middle });
    const [before] = await venues(t);
    const run = await importChecked(t, [
      cafe("a", { name: "Bistro", address: "Rua 2" }),
    ]);
    expect(run.counts).toMatchObject({
      venues: { existing: 1 },
      changes: { updated: 1, unchanged: 0 },
    });
    const [after] = await venues(t);
    expect(after).toMatchObject({
      _id: before._id,
      name: "Bistro",
      searchName: "bistro",
      aliases: ["Cafe"],
      address: "Rua 2",
      status: "catalog",
    });
  });
});

describe("matching a record to a venue", () => {
  it("joins the only venue of that name within 50 metres", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Café", {
      searchName: "cafe",
      kind: "food",
    });
    const run = await importChecked(t, [cafe("a", north(40))]);
    expect(run.counts.venues).toMatchObject({ matched: 1, created: 0 });
    expect(await activeRefs(t, placeId)).toEqual(["overture a"]);
    const { placeProviderRefs } = await catalogOf(t);
    expect(placeProviderRefs).toMatchObject([{ matchedBy: "checked_search" }]);
  });

  it("finds a venue whose folded name was never stored", async () => {
    const t = newConvexTest();
    await catalogVenue(t, "Café");
    const run = await importChecked(t, [cafe("a")]);
    expect(run.counts.venues).toMatchObject({ matched: 1, created: 0 });
  });

  it("creates a new venue for another name at the same point", async () => {
    const t = newConvexTest();
    await catalogVenue(t, "Hotel", { searchName: "hotel" });
    const run = await importChecked(t, [cafe("a"), named("b", "Bar")]);
    expect(run.counts.venues).toMatchObject({ created: 2, needsReview: 0 });
  });

  it.each<
    [
      string,
      { kind?: "stay"; overtureId?: string; appleId?: string; status?: "live" },
      number,
      string,
    ]
  >([
    ["another kind", { kind: "stay" }, 0, "ambiguous_match"],
    ["a point 200 metres away", {}, 200, "ambiguous_match"],
    ["an unlisted branch 2 km away", {}, 2_000, "ambiguous_match"],
    [
      "another id of the same provider",
      { overtureId: "other" },
      0,
      "provider_conflict",
    ],
    [
      "an Apple point in the same city",
      { appleId: "I1", status: "live" },
      0,
      "ambiguous_match",
    ],
  ])("asks for a review over %s", async (_, fields, metres, reason) => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", {
      searchName: "cafe",
      ...fields,
    });
    if (fields.overtureId) await attach(t, placeId, "overture", "other");
    const { appleId } = fields;
    if (appleId !== undefined)
      await t.run((ctx) =>
        ctx.db.insert("placeProviderRefs", {
          placeId,
          provider: "apple",
          ref: appleId,
          state: "active",
          matchedBy: "editor",
          matchedAt: 1,
        }),
      );
    const run = await importChecked(t, [cafe("a", north(metres))]);
    expect(run.counts.venues.created).toBe(0);
    expect(run.counts.changes.openedReviews).toBe(1);
    expect(await venues(t)).toHaveLength(1);
    expect(await reviews(t)).toMatchObject([
      {
        reason,
        provider: "overture",
        ref: "a",
        placeIds: [placeId],
        status: "open",
      },
    ]);
  });

  it("asks for a review when two venues of that name are near", async () => {
    const t = newConvexTest();
    const fields = { searchName: "cafe" };
    const near = await catalogVenue(t, "Cafe", { ...fields, ...north(10) });
    const other = await catalogVenue(t, "Cafe", { ...fields, ...north(30) });
    await importChecked(t, [cafe("a")]);
    expect(await reviews(t)).toMatchObject([
      { reason: "ambiguous_match", placeIds: [near, other] },
    ]);
  });

  it("keeps two branches of one provider apart, whatever batch each is in", async () => {
    for (const size of [1, 100]) {
      const t = newConvexTest();
      const run = await importChecked(
        t,
        [cafe("a"), cafe("b", north(2_000)), cafe("c", north(6_000))],
        { size },
      );
      expect(run.counts.venues).toMatchObject({ created: 3, needsReview: 0 });
    }
  });

  it("reviews a second id for one venue in one batch or the next", async () => {
    for (const size of [1, 100]) {
      const t = newConvexTest();
      const run = await importChecked(t, [cafe("a"), cafe("b", north(10))], {
        size,
      });
      expect(run.counts.venues).toMatchObject({ created: 1, conflict: 1 });
      expect(await openReasons(t)).toContain("provider_conflict");
    }
  });

  it("reviews two records of one provider that are 200 metres apart", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const run = await importChecked(t, [cafe("a"), cafe("b", north(200))]);
    expect(run.counts.venues).toMatchObject({ created: 1, needsReview: 1 });
    expect(await openReasons(t)).toEqual(["ambiguous_match"]);
  });

  it("predicts a name that an earlier batch of the same import freed", async () => {
    const t = newConvexTest();
    await importAll(t, [cafe("a")], { release: RELEASES.middle });
    const run = await importChecked(t, [named("a", "Bar"), cafe("b")], {
      size: 1,
    });
    expect(run.counts.venues).toMatchObject({ existing: 1, created: 1 });
  });

  it("ignores a venue of that name in another part of the world", async () => {
    const t = newConvexTest();
    await catalogVenue(t, "Cafe", { searchName: "cafe", lng: 20 });
    const run = await importChecked(t, [cafe("a")]);
    expect(run.counts.venues).toMatchObject({ created: 1, needsReview: 0 });
  });

  it("matches a hidden venue without showing it", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", {
      searchName: "cafe",
      status: "hidden",
      address: "Kept",
    });
    const run = await importChecked(t, [cafe("a", { address: "Sent" })]);
    expect(run.counts.venues).toMatchObject({ matched: 1, created: 0 });
    expect(await activeRefs(t, placeId)).toEqual(["overture a"]);
    expect(await venues(t)).toMatchObject([
      { status: "hidden", address: "Kept" },
    ]);
  });

  it("follows a merged venue to the one that survived", async () => {
    const t = newConvexTest();
    const survivor = await catalogVenue(t, "Grand Cafe", {
      searchName: "grand cafe",
    });
    await catalogVenue(t, "Cafe", {
      searchName: "cafe",
      status: "hidden",
      mergedInto: survivor,
    });
    const run = await importChecked(t, [cafe("a")]);
    expect(run.counts.venues).toMatchObject({ matched: 1, created: 0 });
    expect(await activeRefs(t, survivor)).toEqual(["overture a"]);
  });

  it("never follows a merge that loops or points at nothing", async () => {
    const t = newConvexTest();
    const loop = await catalogVenue(t, "Cafe", { searchName: "cafe" });
    await t.run((ctx) => ctx.db.patch(loop, { mergedInto: loop }));
    const run = await importAll(t, [cafe("a")]);
    expect(run.counts.venues).toMatchObject({ created: 0, needsReview: 1 });
    expect(await reviews(t)).toMatchObject([
      { reason: "ambiguous_match", placeIds: [loop] },
    ]);
  });

  it("does not call a venue new when it could not read every candidate", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      for (let i = 0; i < 100; i++)
        await ctx.db.insert("places", {
          name: "Cafe",
          searchName: "cafe",
          city: "Elsewhere",
          lat: 38.72,
          lng: 100 + i * 0.01,
          status: "catalog",
          addedAt: 0,
        });
    });
    const dataset = await datasetOf([cafe("a")]);
    const predicted = await previewDataset(t, dataset);
    const run = await importDataset(t, dataset);
    expect(run.counts).toEqual(predicted);
    expect(run.counts).toMatchObject({
      venues: { created: 0, needsReview: 1 },
      matching: { incompleteCandidates: 1, ambiguousMatches: 0 },
    });
    expect(await openReasons(t)).toEqual(["incomplete_candidates"]);
    expect(await venues(t)).toHaveLength(100);
  });

  it("does not call a venue new when branches of another city fill the read", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const { cityId } = await t.mutation(internal.cityIdentity.seedCity, {
      ...LISBON_CITY,
      name: "Almada",
      names: [],
      lat: 38.68,
      lng: -9.16,
      wikidataId: "Q900003",
    });
    await t.run(async (ctx) => {
      for (let i = 0; i <= 100; i++)
        await ctx.db.insert("places", {
          name: "Cafe",
          searchName: "cafe",
          city: "Almada",
          cityId,
          lat: i === 100 ? 38.72 : 38.5,
          lng: i === 100 ? -9.14 : 20 + i * 0.01,
          kind: "coffee",
          status: "catalog",
          addedAt: 0,
        });
    });
    const run = await importChecked(t, [cafe("a")]);
    expect(run.counts).toMatchObject({
      venues: { created: 0, needsReview: 1 },
      matching: { incompleteCandidates: 1 },
    });
  });

  it("sees a venue of its city that only Apple placed behind a full search", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      for (let i = 0; i <= 100; i++)
        await ctx.db.insert("places", {
          name: "Cafe",
          searchName: "cafe",
          city: i === 100 ? "Lisboa" : "Elsewhere",
          appleId: `I${i}`,
          lat: 10,
          lng: 10,
          status: "live",
          addedAt: 0,
        });
    });
    const dataset = await datasetOf([cafe("a")]);
    const predicted = await previewDataset(t, dataset);
    const run = await importDataset(t, dataset);
    expect(run.counts).toEqual(predicted);
    expect(run.counts.venues).toMatchObject({ created: 0, needsReview: 1 });
  });

  it("lists venues that only Apple placed last when it cannot decide", async () => {
    const t = newConvexTest();
    const apple = await catalogVenue(t, "Cafe", {
      searchName: "cafe",
      appleId: "I1",
    });
    await t.run(async (ctx) => {
      for (let i = 0; i < 100; i++)
        await ctx.db.insert("places", {
          name: "Cafe",
          searchName: "cafe",
          city: "Elsewhere",
          lat: 38.73,
          lng: 100,
          status: "catalog",
          addedAt: 0,
        });
    });
    await importAll(t, [cafe("a")]);
    const [review] = await reviews(t);
    expect(review.reason).toBe("incomplete_candidates");
    expect(review.placeIds).toHaveLength(5);
    expect(review.placeIds).not.toContain(apple);
  });

  it("predicts a venue that a later batch reaches through a merged name", async () => {
    const t = newConvexTest();
    const survivor = await catalogVenue(t, "Grand Cafe", {
      searchName: "grand cafe",
    });
    await catalogVenue(t, "Cafe", {
      searchName: "cafe",
      status: "hidden",
      mergedInto: survivor,
    });
    const run = await importChecked(t, [named("a", "Grand Cafe"), cafe("b")], {
      size: 1,
    });
    expect(run.counts.venues).toMatchObject({ matched: 1, conflict: 1 });
  });

  it("previews a newer release of far records that share a source record", async () => {
    const t = newConvexTest();
    const records = [
      cafe("a", { foursquareRef: FOURSQUARE_ID }),
      cafe("b", { foursquareRef: FOURSQUARE_ID, ...north(500) }),
    ];
    await importChecked(t, records, { release: RELEASES.middle, size: 1 });
    const run = await importChecked(t, records, { size: 1 });
    expect(run.counts.venues).toMatchObject({ existing: 1, needsReview: 1 });
  });

  it("previews a chain with one branch in each batch inside one argument", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const branch = (i: number) => ({
      ...north(400 * (i - 52)),
      address: `Rua ${i}`,
      operatingStatus: "open" as const,
      foursquareRef: String(i).padStart(24, "a"),
    });
    const dataset = await datasetOf(
      Array.from({ length: 105 }, (_, i) =>
        named(`08f390ca-${String(i).padStart(27, "0")}`, "Chain", branch(i)),
      ),
      { size: 1 },
    );
    const sizes: number[] = [];
    const predicted = await previewDataset(t, dataset, sizes);
    expect(Math.max(...sizes)).toBeLessThan(120_000);
    const run = await importDataset(t, dataset);
    expect(run.counts).toEqual(predicted);
    expect(run.counts.venues).toMatchObject({ created: 100, needsReview: 5 });
  }, 60_000);

  it("settles a crowded search when the exact name is rare", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      for (let i = 0; i < 120; i++)
        await ctx.db.insert("places", {
          name: `Cafe ${i}`,
          searchName: `cafe ${i}`,
          city: "Lisboa",
          lat: 38.72,
          lng: -9.14,
          status: "catalog",
          addedAt: 0,
        });
    });
    const run = await importAll(t, [named("a", "Cafe Novo")]);
    expect(run.counts.venues).toMatchObject({ created: 1, needsReview: 0 });
  });

  it("predicts a clash with a venue whose id is repeated in a later batch", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const run = await importChecked(
      t,
      [
        named("a", "First"),
        named("b", "Second"),
        { skipped: true, ref: "a" },
        named("c", "Third"),
        named("late", "First"),
      ],
      { size: 2 },
    );
    expect(run.counts.venues).toMatchObject({ created: 3, conflict: 1 });
  });
});

describe("venues with contradictory cities or countries", () => {
  const WEST = LISBON_CITY;
  const EAST = {
    name: "East",
    countryCode: "ES",
    lat: 38.72,
    lng: -9.1398,
    timezone: "Europe/Madrid",
    wikidataId: "Q900002",
    names: [{ name: "Este", locale: "es" }],
  };

  const seedBoth = async (t: TestBackend) => {
    for (const city of [WEST, EAST])
      await t.mutation(internal.cityIdentity.seedCity, city);
    const cities = await t.run((ctx) => ctx.db.query("cities").collect());
    const idOf = (name: string) =>
      cities.find((city) => city.name === name)!._id;
    return { west: idOf("Lisbon"), east: idOf("East") };
  };
  const eastern = (ref: string, fields: Partial<OpenPlace> = {}) =>
    cafe(ref, {
      countryCode: "ES",
      locality: "East",
      lng: EAST.lng,
      ...fields,
    });
  const foursquare = { provider: "foursquare" as const };

  it("are not joined by name and distance", async () => {
    const t = newConvexTest();
    await seedBoth(t);
    await importChecked(t, [cafe("a", { countryCode: "PT" })]);
    const record = eastern(FOURSQUARE_ID);
    const run = await importChecked(t, [record], foursquare);
    expect(run.counts.venues).toMatchObject({ matched: 0, needsReview: 1 });
    expect(await openReasons(t)).toEqual(["ambiguous_match"]);
    const [venue, ...more] = await venues(t);
    expect(more).toEqual([]);
    expect(await activeRefs(t, venue._id)).toEqual(["overture a"]);
    const again = await importChecked(t, [record], foursquare);
    expect(again.counts.changes.openedReviews).toBe(0);
  });

  it("are not joined by a Foursquare id either", async () => {
    const t = newConvexTest();
    await seedBoth(t);
    await importChecked(t, [cafe(FOURSQUARE_ID)], {
      ...foursquare,
      release: "2026-11-01",
    });
    const run = await importChecked(t, [
      eastern("a", { foursquareRef: FOURSQUARE_ID }),
    ]);
    expect(run.counts.venues).toMatchObject({ matched: 0, needsReview: 1 });
    expect(await openReasons(t)).toEqual(["ambiguous_match"]);
  });

  it("are joined when both names lead to one city, also after a merge", async () => {
    for (const merged of [false, true]) {
      const t = newConvexTest();
      const { west, east } = await seedBoth(t);
      const cityId = merged ? east : west;
      await catalogVenue(t, "Cafe", { searchName: "cafe", cityId });
      if (merged)
        await t.run((ctx) => ctx.db.patch(east, { mergedInto: west }));
      const run = await importChecked(t, [cafe("a", { locality: "Lisbon" })]);
      expect(run.counts.venues.matched).toBe(1);
    }
  });

  it("are the only ones kept apart, whatever is known about each side", async () => {
    const countryOf = { west: "PT", east: "ES" } as const;
    const localityOf = { west: "Lisboa", east: "East" } as const;
    const cities = [undefined, "west", "east"] as const;
    const countries = [undefined, "PT", "ES"] as const;
    const sides = cities.flatMap((city) =>
      countries.map((country) => ({ city, country })),
    );
    const cases = ["name", "id"].flatMap((by) =>
      sides.flatMap((venue) => sides.map((sent) => ({ by, venue, sent }))),
    );
    for (const { by, venue, sent } of cases) {
      const t = newConvexTest();
      const ids = await seedBoth(t);
      const placeId = await catalogVenue(t, "Cafe", {
        searchName: "cafe",
        countryCode: venue.country,
        ...(venue.city ? { cityId: ids[venue.city] } : {}),
      });
      if (by === "id") await attach(t, placeId, "foursquare", FOURSQUARE_ID);
      const run = await importAll(t, [
        cafe("a", {
          locality: sent.city ? localityOf[sent.city] : "Unlisted",
          countryCode: sent.country,
          ...(by === "id" ? { foursquareRef: FOURSQUARE_ID } : {}),
        }),
      ]);
      const venueIn = venue.city ? countryOf[venue.city] : venue.country;
      const sentIn = sent.country ?? (sent.city && countryOf[sent.city]);
      const clash = Boolean(venueIn && sentIn) && venueIn !== sentIn;
      expect(run.counts.venues, JSON.stringify({ by, venue, sent })).toEqual({
        ...zeroDecisions().venues,
        [clash ? "needsReview" : "matched"]: 1,
      });
    }
  }, 30_000);

  it("are kept apart when two cities of one country are both known", async () => {
    const t = newConvexTest();
    const { east } = await seedBoth(t);
    await t.run((ctx) => ctx.db.patch(east, { countryCode: "PT" }));
    await catalogVenue(t, "Cafe", { searchName: "cafe", cityId: east });
    const run = await importChecked(t, [cafe("a")]);
    expect(run.counts.venues).toMatchObject({ matched: 0, needsReview: 1 });
  });
});

describe("ids that disagree", () => {
  it("reviews two ids that name two venues and moves neither", async () => {
    const t = newConvexTest();
    const first = await known(t, "a");
    const second = await catalogVenue(t, "Other");
    await attach(t, second, "foursquare", FOURSQUARE_ID);
    const run = await importChecked(t, [
      cafe("a", { foursquareRef: FOURSQUARE_ID }),
    ]);
    expect(run.counts.venues).toMatchObject({ conflict: 1, existing: 0 });
    expect(await activeRefs(t, first)).toEqual(["overture a"]);
    expect(await activeRefs(t, second)).toEqual([
      `foursquare ${FOURSQUARE_ID}`,
    ]);
    expect(await openReasons(t)).toEqual(["provider_conflict"]);
  });

  it("reviews an id that two legacy venues share", async () => {
    const t = newConvexTest();
    await insertPlace(t, "One", { overtureId: "a" });
    await insertPlace(t, "Two", { overtureId: "a" });
    const run = await importAll(t, [cafe("a")]);
    expect(run.counts.venues).toMatchObject({ conflict: 1, created: 0 });
    expect(await openReasons(t)).toEqual(["possible_duplicate"]);
  });

  it("uses an id that only the legacy field holds, and gives it a reference", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", { overtureId: "a" });
    const run = await importChecked(t, [cafe("a")]);
    expect(run.counts.venues).toMatchObject({ existing: 1 });
    expect(await activeRefs(t, placeId)).toEqual(["overture a"]);
  });

  it("lets a retired id authorize nothing", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Old name");
    await attach(t, placeId, "overture", "a", "retired");
    const before = await catalogOf(t);
    const run = await importChecked(t, [cafe("a")]);
    expect(run.counts.venues).toMatchObject({ retiredRef: 1, created: 0 });
    expect(await catalogOf(t)).toEqual(before);
  });

  it("refuses a Foursquare link to a venue with another name", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Another");
    await attach(t, placeId, "foursquare", FOURSQUARE_ID);
    const run = await importChecked(t, [
      cafe("a", { foursquareRef: FOURSQUARE_ID }),
    ]);
    expect(run.counts.venues).toMatchObject({ needsReview: 1, matched: 0 });
    expect(await activeRefs(t, placeId)).toEqual([
      `foursquare ${FOURSQUARE_ID}`,
    ]);
  });

  it.each([
    [{ operatingStatus: "closed" as const }, "closed"],
    [{ confidence: 0.1 }, "low_confidence"],
  ])("lets no doubtful record claim a venue: %o", async (fields, outcome) => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", { searchName: "cafe" });
    await attach(t, placeId, "foursquare", FOURSQUARE_ID);
    const before = await catalogOf(t);
    const run = await importChecked(t, [
      cafe("a", { foursquareRef: FOURSQUARE_ID, ...fields }),
    ]);
    expect(run.counts.venues).toMatchObject({ [outcome]: 1, matched: 0 });
    expect(await catalogOf(t)).toEqual(before);
  });

  it("reviews an id that moved more than 300 metres instead of moving the venue", async () => {
    const t = newConvexTest();
    await importAll(t, [cafe("a")], { release: RELEASES.middle });
    const run = await importChecked(t, [cafe("a", north(5_000))]);
    expect(run.counts.venues).toMatchObject({ existing: 0, needsReview: 1 });
    expect(await venues(t)).toMatchObject([{ lat: 38.72 }]);
  });

  it("opens one review for a problem however often it is sent, and closes it when it is gone", async () => {
    const t = newConvexTest();
    const blocker = await catalogVenue(t, "Cafe", {
      searchName: "cafe",
      ...north(200),
    });
    for (const release of [RELEASES.older, RELEASES.middle, RELEASES.middle])
      await importAll(t, [cafe("a")], { release });
    expect(await openReasons(t)).toEqual(["ambiguous_match"]);
    expect(await reviews(t)).toHaveLength(1);
    await t.run((ctx) =>
      ctx.db.patch(blocker, { name: "Kiosk", searchName: "kiosk" }),
    );
    const run = await importAll(t, [cafe("a")]);
    expect(run.counts.venues.created).toBe(1);
    expect(await openReasons(t)).not.toContain("ambiguous_match");
    expect(await reviews(t)).toMatchObject([
      { reason: "ambiguous_match", status: "resolved" },
      { reason: "unknown_city" },
    ]);
  });
});

describe("cities", () => {
  it("reviews an unknown city once and fills it when the city is seeded", async () => {
    const t = newConvexTest();
    const first = await importChecked(t, [cafe("a")], {
      release: RELEASES.middle,
    });
    expect(first.counts.matching.unknownCities).toBe(1);
    expect(await openReasons(t)).toEqual(["unknown_city"]);
    expect((await venues(t))[0].cityId).toBeUndefined();
    const cityId = await seedLisbon(t);
    const second = await importChecked(t, [cafe("a")]);
    expect(second.counts.matching.unknownCities).toBe(0);
    expect(await venues(t)).toMatchObject([{ cityId, city: "Lisboa" }]);
    expect(await openReasons(t)).toEqual([]);
  });

  it("never picks a city of that name that is far away, and never adds one", async () => {
    const t = newConvexTest();
    await t.mutation(internal.cityIdentity.seedCity, {
      ...LISBON_CITY,
      lat: 10,
      lng: 10,
    });
    await importChecked(t, [cafe("a")]);
    expect((await venues(t))[0].cityId).toBeUndefined();
    expect(await t.run((ctx) => ctx.db.query("cities").collect())).toHaveLength(
      1,
    );
  });

  it("keeps the review of a venue that went live without a city", async () => {
    const t = newConvexTest();
    await importAll(t, [cafe("a")], { release: RELEASES.middle });
    const [{ _id }] = await venues(t);
    await t.run((ctx) => ctx.db.patch(_id, { status: "live" }));
    await importChecked(t, [cafe("a")]);
    expect(await openReasons(t)).toEqual(["unknown_city"]);
  });

  it("takes the city text of the release that first resolves its city", async () => {
    const t = newConvexTest();
    await importAll(t, [cafe("a", { locality: "Belem" })], {
      release: RELEASES.middle,
    });
    const cityId = await seedLisbon(t);
    await importChecked(t, [cafe("a")]);
    expect(await venues(t)).toMatchObject([{ city: "Lisboa", cityId }]);
  });

  it("does not respell the city of a venue without a new city", async () => {
    const t = newConvexTest();
    await importAll(t, [cafe("a")], { release: RELEASES.middle });
    await importChecked(t, [cafe("a", { locality: "Lisbon" })]);
    expect(await venues(t)).toMatchObject([{ city: "Lisboa" }]);
  });

  it("puts venues in the right one of two cities that share a name", async () => {
    const t = newConvexTest();
    const near = await seedLisbon(t);
    const { cityId: far } = await t.mutation(internal.cityIdentity.seedCity, {
      ...LISBON_CITY,
      countryCode: "US",
      regionCode: "US-ME",
      lat: 44.03,
      lng: -70.1,
      timezone: "America/New_York",
      wikidataId: "Q900002",
    });
    await importChecked(t, [cafe("a"), cafe("b", { lat: 44.03, lng: -70.1 })], {
      coverage: { ...AREA, west: -80, north: 50 },
    });
    expect((await venues(t)).map(({ cityId }) => cityId)).toEqual([near, far]);
  });
});

describe("facts someone else owns", () => {
  it("leaves an editor's facts alone and still stamps the release", async () => {
    const t = newConvexTest();
    await importAll(t, [cafe("a")], { release: RELEASES.middle });
    const [{ _id: placeId }] = await venues(t);
    await t.mutation(internal.placeProvenance.propose, {
      placeId,
      source: "editor",
      observedAt: 1,
      groups: [{ field: "identity", name: "Chosen" }],
    });
    const run = await importChecked(t, [cafe("a", { name: "Imported" })]);
    expect(run.counts.fields).toMatchObject({ locked: 1 });
    expect(await venues(t)).toMatchObject([{ name: "Chosen" }]);
  });

  it("opens a value conflict between two providers and keeps the stored value", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [
      cafe("a", { address: "Rua 1", foursquareRef: FOURSQUARE_ID }),
    ]);
    const run = await importChecked(
      t,
      [cafe(FOURSQUARE_ID, { address: "Rua 9" })],
      { provider: "foursquare" },
    );
    expect(run.counts.fields.conflict).toBe(1);
    expect(await venues(t)).toMatchObject([{ address: "Rua 1" }]);
    expect(await openReasons(t)).toEqual(["value_conflict"]);
  });

  it("keeps the city review while an editor holds the address", async () => {
    const t = newConvexTest();
    await importAll(t, [cafe("a")], { release: RELEASES.middle });
    const [{ _id: placeId }] = await venues(t);
    await t.mutation(internal.placeProvenance.propose, {
      placeId,
      source: "editor",
      observedAt: 1,
      groups: [{ field: "address", address: "Rua 1" }],
    });
    await seedLisbon(t);
    const run = await importChecked(t, [cafe("a")]);
    expect(run.dismissedReviews).toBe(0);
    expect((await venues(t))[0].cityId).toBeUndefined();
    expect(await openReasons(t)).toEqual(["unknown_city"]);
  });

  it("does not erase a fact the new release leaves out", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [cafe("a", { address: "Rua 1", postalCode: "1000" })], {
      release: RELEASES.middle,
    });
    await importChecked(t, [cafe("a", { address: "Rua 2" })]);
    expect(await venues(t)).toMatchObject([
      { address: "Rua 2", postalCode: "1000" },
    ]);
  });

  it("gives a live venue a reference and changes nothing else about it", async () => {
    const t = newConvexTest();
    const placeId = await insertPlace(t, "Hand picked", { overtureId: "a" });
    await attach(t, placeId, "overture", "a");
    const [before] = await venues(t);
    await importChecked(t, [
      cafe("a", { address: "Rua 1", operatingStatus: "closed" }),
    ]);
    expect(await venues(t)).toEqual([before]);
    expect(await openReasons(t)).toEqual([]);
  });
});

describe("older releases", () => {
  it("change nothing once a newer one covered the area", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const other = await catalogVenue(t, "Third", { searchName: "third" });
    await attach(t, other, "foursquare", FOURSQUARE_ID);
    await importAll(t, [cafe("a", { name: "New name" })]);
    const before = await catalogOf(t);
    const run = await importChecked(
      t,
      [
        cafe("a", { name: "Old name" }),
        named("vanished", "Vanished"),
        named("third", "Third", { foursquareRef: FOURSQUARE_ID }),
      ],
      { release: RELEASES.older },
    );
    expect(run.counts.venues).toMatchObject({ outdated: 3, created: 0 });
    expect(await catalogOf(t)).toEqual(before);
  });

  it("change nothing a newer import wrote before it was cancelled", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await catalogVenue(t, "Bar", { searchName: "bar", ...north(200) });
    const newer = await datasetOf([cafe("a"), named("c", "Bar")]);
    const { runId } = await startImport(t, newer);
    await sendBatch(t, runId, newer, 0);
    await t.mutation(internal.placeImports.cancel, { runId });
    const before = await catalogOf(t);
    const run = await importChecked(
      t,
      [cafe("b", north(200)), named("c", "Bar", north(2_000))],
      { release: RELEASES.older },
    );
    expect(run.counts.venues).toMatchObject({ outdated: 2, needsReview: 0 });
    expect(await catalogOf(t)).toEqual(before);
  });

  it("stay out however many newer imports ran since", async () => {
    const t = newConvexTest();
    const { runId } = await importAll(t, [cafe("a")]);
    const copy = (count: number) =>
      t.run(async (ctx) => {
        const run = await ctx.db.get(runId);
        if (run === null) throw new Error("No run");
        const { _id, _creationTime, ...fields } = run;
        for (let i = 0; i < count; i++)
          await ctx.db.insert("placeImportRuns", {
            ...fields,
            coverage: { ...AREA, west: 20, east: 21 },
          });
      });
    await copy(60);
    const old = await datasetOf([named("gone", "Gone")], {
      release: RELEASES.older,
    });
    const run = await importDataset(t, old);
    expect(run.counts.venues).toMatchObject({ outdated: 1, created: 0 });
    await copy(450);
    await expect(startImport(t, old)).rejects.toThrow("Too many newer");
  });

  it("do not date a record of another provider", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const placeId = await catalogVenue(t, "Another");
    await attach(t, placeId, "foursquare", FOURSQUARE_ID);
    await attach(t, placeId, "overture", "b", "retired");
    await importAll(t, [cafe("b", { foursquareRef: "f".repeat(24) })]);
    expect(await reviews(t)).toMatchObject([
      { reason: "provider_conflict", proposedSource: "overture" },
    ]);
    const open = (await reviews(t))[0];
    await t.run((ctx) =>
      ctx.db.patch(open._id, { provider: "foursquare", ref: "e".repeat(24) }),
    );
    const run = await importAll(t, [named("e".repeat(24), "Separate")], {
      provider: "foursquare",
      release: "2026-12-10",
    });
    expect(run.counts.venues).toMatchObject({ created: 1, outdated: 0 });
  });

  it("are stale for the older catalog import too", async () => {
    const t = newConvexTest();
    await importAll(t, [cafe("a")]);
    const place = {
      city: "Lisboa",
      lat: 38.73,
      lng: -9.14,
      kind: "coffee" as const,
    };
    const report = await t.mutation(internal.places.storeCatalog, {
      release: RELEASES.middle,
      places: [
        { ...place, name: "Gone", overtureId: "gone" },
        { ...place, name: "Outside", overtureId: "outside", lat: 41 },
      ],
    });
    expect(report).toMatchObject({ added: 1, stale: 1 });
    expect((await venues(t)).map(({ name }) => name)).not.toContain("Gone");
  });

  it("still add venues outside the area a newer release covered", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [cafe("a")]);
    const elsewhere = { ...AREA, west: 0, east: 10 };
    const run = await importAll(t, [cafe("b", { lng: 5 })], {
      release: RELEASES.older,
      coverage: elsewhere,
    });
    expect(run.counts.venues.created).toBe(1);
  });

  it("repeat for free", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const dataset = await datasetOf([
      cafe("a", { address: "Rua 1" }),
      named("b", "Bar", { locality: "Unlisted" }),
      cafe("c", north(200)),
    ]);
    await importDataset(t, dataset);
    const before = await catalogOf(t);
    const again = await importDataset(t, dataset);
    expect(again.counts.changes).toMatchObject({
      updated: 0,
      openedReviews: 0,
      newReferences: 0,
    });
    expect(await catalogOf(t)).toEqual(before);
  });
});

describe("reviews with no source", () => {
  const holdApple = (t: TestBackend, placeId: Id<"places">) =>
    t.run((ctx) =>
      setProviderRef(ctx, {
        placeId,
        provider: "apple",
        ref: "apple",
        mode: "attach",
        matchedBy: "editor",
      }),
    );
  const refusedPair = async (t: TestBackend) => {
    await seedLisbon(t);
    const held = await known(t, "a");
    const other = await catalogVenue(t, "Cafe");
    await holdApple(t, other);
    const report = await t.mutation(internal.places.storeCatalog, {
      release: RELEASES.older,
      places: [
        {
          name: "Cafe",
          city: "Lisboa",
          lat: 38.72,
          lng: -9.14,
          kind: "coffee",
          appleId: "apple",
          overtureId: "a",
        },
      ],
    });
    expect(report.conflicts).toBe(1);
    expect(await openReasons(t)).toEqual(["provider_conflict"]);
    return { held, other };
  };

  it("stay open while the two venues they name are apart", async () => {
    const t = newConvexTest();
    await refusedPair(t);
    const run = await importChecked(t, [cafe("a")]);
    expect(run.counts.venues.existing).toBe(1);
    expect(await openReasons(t)).toEqual(["provider_conflict"]);
  });

  it("close at the next import once the two venues are one", async () => {
    const t = newConvexTest();
    const { held, other } = await refusedPair(t);
    await t.run((ctx) =>
      ctx.db.patch(other, {
        mergedInto: held,
        status: "hidden",
        appleId: undefined,
      }),
    );
    await holdApple(t, held);
    await importChecked(t, [cafe("a")]);
    expect(await openReasons(t)).toEqual([]);
  });

  it("close at the next import once no two venues share the id", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const held = await known(t, "a");
    const other = await catalogVenue(t, "Other", { overtureId: "a" });
    await t.run((ctx) =>
      recordReview(ctx, {
        reason: "possible_duplicate",
        provider: "overture",
        ref: "a",
        placeIds: [held, other],
      }),
    );
    await importChecked(t, [cafe("a")]);
    expect(await openReasons(t)).toContain("possible_duplicate");
    await t.run((ctx) => ctx.db.patch(other, { overtureId: undefined }));
    await importChecked(t, [cafe("a")]);
    expect(await openReasons(t)).toEqual([]);
  });
});

describe("reviews of records that left the source", () => {
  const blocked = async (t: TestBackend, lng = -9.14) => {
    await catalogVenue(t, "Cafe", { searchName: "cafe", lng, ...north(200) });
    await importAll(t, [cafe("a", { lng })], {
      release: RELEASES.middle,
      coverage: { ...AREA, east: 10 },
    });
    expect(await openReasons(t)).toEqual(["ambiguous_match"]);
  };
  const bar = named("b", "Bar", { locality: "Lisboa" });

  it("are dismissed after a complete newer import of the same area", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await blocked(t);
    const run = await importChecked(t, [bar]);
    expect(run.dismissedReviews).toBe(1);
    expect(await reviews(t)).toMatchObject([{ status: "dismissed" }]);
  });

  it("stay when the record was sent but was older than its venue", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await catalogVenue(t, "Cafe", { searchName: "cafe", ...north(200) });
    await importAll(t, [cafe("x")], { release: RELEASES.older });
    const newer = await datasetOf([cafe("y", north(200))]);
    const { runId } = await startImport(t, newer);
    await sendBatch(t, runId, newer, 0);
    await t.mutation(internal.placeImports.cancel, { runId });
    const run = await importAll(t, [cafe("x")], { release: RELEASES.middle });
    expect(run).toMatchObject({
      dismissedReviews: 0,
      counts: { venues: { outdated: 1 } },
    });
    expect(await openReasons(t)).toEqual(["ambiguous_match"]);
  });

  it("stay in an area that a newer import covered", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const blocker = { ...north(200), foursquareRef: FOURSQUARE_ID };
    await catalogVenue(t, "Cafe", { searchName: "cafe", ...north(200) });
    await importAll(t, [cafe("a")], { release: RELEASES.older });
    await importAll(t, [bar, cafe("bad", { ...blocker, name: " " })]);
    expect(await openReasons(t)).toEqual(["ambiguous_match"]);
    const run = await importAll(t, [named("c", "Outside", { lng: 5 })], {
      release: RELEASES.middle,
      coverage: { ...AREA, east: 10 },
    });
    expect(run).toMatchObject({
      dismissedReviews: 0,
      counts: { venues: { outdated: 0 } },
    });
    expect(await openReasons(t)).toContain("ambiguous_match");
  });

  it("stay when another provider repeats the place they dispute", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const record = cafe("a", { foursquareRef: FOURSQUARE_ID });
    await importAll(t, [cafe(FOURSQUARE_ID)], {
      provider: "foursquare",
      release: "2026-11-01",
    });
    await importAll(t, [record], { release: RELEASES.middle });
    await importAll(t, [cafe(FOURSQUARE_ID, north(500))], {
      provider: "foursquare",
      release: "2026-12-10",
    });
    expect(await openReasons(t)).toEqual(["ambiguous_match"]);
    await importChecked(t, [record]);
    expect(await openReasons(t)).toEqual(["ambiguous_match"]);
  });

  describe("about a Foursquare id that an Overture record sends", () => {
    const OTHER_ID = "e".repeat(24);
    const disputed = async (t: TestBackend) => {
      await seedLisbon(t);
      const placeId = await known(t, "a");
      await attach(t, placeId, "foursquare", FOURSQUARE_ID);
      return cafe("a", { foursquareRef: OTHER_ID });
    };

    it("are dismissed when the Overture record is gone", async () => {
      const t = newConvexTest();
      const record = await disputed(t);
      await importAll(t, [record], { release: RELEASES.older });
      expect(await reviews(t)).toMatchObject([
        { provider: "foursquare", ref: OTHER_ID, proposedSource: "overture" },
      ]);
      await importChecked(t, [record], { release: RELEASES.middle });
      expect(await openReasons(t)).toEqual(["provider_conflict"]);
      const run = await importChecked(t, [bar]);
      expect(run.dismissedReviews).toBe(1);
      expect(await openReasons(t)).toEqual([]);
    });

    it("stay for Foursquare when only the Overture record is gone", async () => {
      const t = newConvexTest();
      const record = await disputed(t);
      await importAll(t, [record], { release: RELEASES.middle });
      await importAll(t, [cafe(OTHER_ID)], {
        provider: "foursquare",
        release: "2026-11-01",
      });
      const run = await importChecked(t, [bar]);
      expect(run.dismissedReviews).toBe(1);
      const open = (await reviews(t)).filter(({ status }) => status === "open");
      expect(open).toMatchObject([
        {
          reason: "provider_conflict",
          ref: OTHER_ID,
          proposedSource: "foursquare",
        },
      ]);
    });

    it.each(["before", "after"] as const)(
      "stay for a refusal with no source, made %s the import",
      async (when) => {
        const t = newConvexTest();
        const record = await disputed(t);
        const [venue] = await venues(t);
        const refuse = () =>
          t.run((ctx) =>
            setProviderRef(ctx, {
              placeId: venue!._id,
              provider: "foursquare",
              ref: OTHER_ID,
              mode: "attach",
              matchedBy: "editor",
            }),
          );
        if (when === "before") await refuse();
        await importAll(t, [record], { release: RELEASES.middle });
        if (when === "after") await refuse();
        const run = await importChecked(t, [bar]);
        expect(run.dismissedReviews).toBe(1);
        const open = (await reviews(t)).filter(
          ({ status }) => status === "open",
        );
        expect(open).toMatchObject([
          {
            reason: "provider_conflict",
            ref: OTHER_ID,
            placeIds: [venue!._id],
          },
        ]);
        expect(open[0]?.proposedSource).toBeUndefined();
      },
    );

    it("keep what Foursquare itself proposed", async () => {
      const t = newConvexTest();
      const record = await disputed(t);
      const proposal = {
        placeIds: [await insertPlace(t, "Candidate")],
        name: "From Foursquare",
        proposedSource: "foursquare" as const,
        proposedObservedAt: Date.UTC(2026, 9, 1),
      };
      await t.run((ctx) =>
        ctx.db.insert("placeMatchReviews", {
          reason: "provider_conflict",
          provider: "foursquare",
          ref: OTHER_ID,
          ...proposal,
          status: "open",
          createdAt: 0,
        }),
      );
      await importChecked(t, [record]);
      expect(await reviews(t)).toMatchObject([
        { ...proposal, status: "open" },
        { ref: OTHER_ID, proposedSource: "overture", status: "open" },
      ]);
    });
  });

  it("stay when their record was skipped here and is alive next door", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const south = { ...AREA, north: 38.75 };
    const beyond = { ...AREA, south: 38.75 };
    const x = (name: string, lat: number) =>
      named("x", name, { lat, locality: "Unlisted" });
    const middle = { release: RELEASES.middle };
    await importAll(t, [x("Old name", 38.749), bar], {
      release: RELEASES.older,
      coverage: south,
    });
    await importAll(t, [{ skipped: true, ref: "x" }, bar], {
      ...middle,
      coverage: south,
    });
    await importAll(t, [x("New name", 38.7505)], {
      ...middle,
      coverage: beyond,
    });
    expect(await reviews(t)).toMatchObject([
      { status: "open", name: "New name", lat: 38.7505 },
    ]);
    const run = await importAll(t, [bar], { coverage: south });
    expect(run.dismissedReviews).toBe(0);
  });

  it("are not touched by an older release that a newer import covered", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const lost = named("x", "Old name", { locality: "Unlisted" });
    await importAll(t, [lost], { release: RELEASES.older });
    await importAll(t, [bar, { skipped: true, ref: "" }]);
    const before = await reviews(t);
    expect(before).toMatchObject([{ status: "open", ref: "x" }]);
    await importAll(t, [{ skipped: true, ref: "x" }, bar], {
      release: RELEASES.middle,
    });
    expect(await reviews(t)).toEqual(before);
  });

  it("stay when the import covered another area", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await blocked(t, 5);
    const run = await importChecked(t, [bar]);
    expect(run.dismissedReviews).toBe(0);
    expect(await openReasons(t)).toEqual(["ambiguous_match"]);
  });

  it("stay when another provider was imported, or a record could not be read", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await blocked(t);
    await importAll(t, [{ ...bar, ref: FOURSQUARE_ID }], {
      provider: "foursquare",
    });
    expect(await openReasons(t)).toEqual(["ambiguous_match"]);
    const run = await importAll(t, [bar, named("bad", "", {})]);
    expect(run).toMatchObject({
      state: "completed",
      dismissedReviews: 0,
      counts: { records: { invalid: 1 } },
    });
    expect(await openReasons(t)).toContain("ambiguous_match");
  });

  it.each([
    ["unchanged", {}],
    ["closed", { operatingStatus: "closed" as const }],
  ])("stay when the record is still sent, %s", async (_, fields) => {
    const t = newConvexTest();
    await seedLisbon(t);
    await blocked(t);
    const run = await importChecked(t, [cafe("a", fields), bar]);
    expect(run.dismissedReviews).toBe(0);
    expect(await openReasons(t)).toEqual(["ambiguous_match"]);
  });
});
