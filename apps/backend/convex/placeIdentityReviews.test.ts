import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { TableNames } from "./_generated/dataModel";
import { MAX_CITY_NAME_ROWS } from "./model/cityResolution";
import type { SentPlace } from "./model/openPlaces";
import { placeKey } from "./model/plan";
import { recordReview } from "./model/providerRefs";
import { insertPlace } from "./placeRefs.test.helpers";
import {
  importAsPreviewed,
  METRES,
  openReviewOf,
  placeById,
  previewSettlement,
  reasonsOf,
  refsByKey,
  settle,
  settlementConfirmed,
  settleWith,
} from "./placeIdentity.test.helpers";
import {
  attach,
  cafe,
  LISBON_CITY,
  seedLisbon,
} from "./placeImportPreview.test.helpers";
import {
  catalogOf,
  datasetOf,
  importAll,
  named,
  openReasons,
  RELEASES,
  reviews,
  startImport,
  venues,
} from "./placeImports.test.helpers";
import {
  confirmed,
  expectAuditsClean,
  hideVenues,
  run,
  startOf,
  venueNamed,
  wholeDatabase,
} from "./placeVisibility.test.helpers";
import schema from "./schema";
import { newConvexTest, type TestBackend } from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  vi.useRealTimers();
});

const { placeIdentityReviews } = internal;
const ALL_TABLES = Object.keys(schema.tables) as TableNames[];
const NEWER = Date.UTC(2026, 11, 16);

const twin = (fields = {}) => cafe("b", { ...fields });
const branch = (fields = {}) =>
  cafe("b", { lat: 38.72 + 100 * METRES, ...fields });

async function held(second: SentPlace, first: SentPlace = cafe("a")) {
  const t = newConvexTest();
  await seedLisbon(t);
  await importAll(t, [first, second]);
  const venue = await venueNamed(t, "Cafe");
  const review = await openReviewOf(t, "b");
  return { t, venue, review };
}

const importNewer = (t: TestBackend, places: SentPlace[]) =>
  importAsPreviewed(t, places, { release: RELEASES.newer });

async function unchangedByRepeat(t: TestBackend, places: SentPlace[]) {
  const before = await catalogOf(t);
  await importNewer(t, places);
  expect(await catalogOf(t)).toEqual(before);
}

describe("looking up reviews", () => {
  it("lists open reviews in pages and by reason", async () => {
    const { t, review } = await held(branch());
    await importAll(t, [
      named("far", "Kiosk", { locality: "Nowhere", lat: 38.75 }),
    ]);
    const first = await t.query(placeIdentityReviews.list, {
      cursor: null,
      pageSize: 1,
    });
    expect(first.reviews).toHaveLength(1);
    const rest = await t.query(placeIdentityReviews.list, {
      cursor: first.cursor,
    });
    expect([...first.reviews, ...rest.reviews].map((r) => r.reason)).toEqual([
      "ambiguous_match",
      "unknown_city",
    ]);
    const some = await t.query(placeIdentityReviews.list, {
      cursor: null,
      reason: "ambiguous_match",
    });
    expect(some.reviews).toMatchObject([
      { reviewId: review._id, name: "Cafe", ref: "b", hasRecord: true },
    ]);
  });

  it("shows the suggestions and namesakes, and writes nothing", async () => {
    const { t, venue, review } = await held(branch());
    const before = await wholeDatabase(t, ALL_TABLES);
    const seen = await t.query(placeIdentityReviews.inspect, {
      reviewId: review._id,
    });
    expect(seen.blocks).toEqual([]);
    expect(seen.suggested).toMatchObject([{ placeId: venue._id, km: 0.1 }]);
    expect(seen.sameNameNearby).toMatchObject([{ placeId: venue._id }]);
    await previewSettlement(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: venue._id,
    });
    expect(await wholeDatabase(t, ALL_TABLES)).toEqual(before);
  });

  it("finds venues beyond the five that a crowded review names", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    for (let i = 0; i < 105; i++) {
      const id = await insertPlace(t, "Cafe", {
        status: "catalog",
        lat: 38.8 + i * 10 * METRES,
        overtureId: `crowd-${i}`,
      });
      await attach(t, id, "overture", `crowd-${i}`);
    }
    await importAll(t, [cafe("b")]);
    const review = await openReviewOf(t, "b", "incomplete_candidates");
    expect(review.placeIds).toHaveLength(5);
    const found = new Set<string>();
    let cursor: string | null = null;
    do {
      const page: {
        venues: { placeId: string }[];
        cursor: string | null;
      } = await t.query(placeIdentityReviews.namesakes, {
        reviewId: review._id,
        cursor,
        pageSize: 50,
      });
      page.venues.forEach(({ placeId }) => found.add(placeId));
      cursor = page.cursor;
    } while (cursor !== null);
    expect(found.size).toBe(105);
    const omitted = (await venues(t)).findLast(
      ({ _id }) => !review.placeIds.includes(_id),
    );
    if (omitted === undefined) throw new Error("No venue was left out");
    await settle(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: omitted._id,
      id: "keep",
    });
    expect((await refsByKey(t))["overture b"]).toMatchObject({
      placeId: omitted._id,
      state: "retired",
    });
    await expectAuditsClean(t);
  });

  it("searches by any word of another name", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [
      named("one", "Castelo Sintetico"),
      named("two", "Synthetic Castle", { lat: 38.73 }),
    ]);
    const { venues: found, complete } = await t.query(
      placeIdentityReviews.findVenues,
      { text: "castle" },
    );
    expect(complete).toBe(true);
    expect(found.map(({ name }) => name)).toEqual(["Synthetic Castle"]);
  });
});

describe("a record that a newer release changed", () => {
  it("is shown as that release has it in every open question", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [cafe("a"), named("far", "Kiosk", { lat: 38.75 })], {
      release: RELEASES.older,
    });
    await importAll(t, [cafe("b")], { release: RELEASES.middle });
    const first = await openReviewOf(t, "b", "provider_conflict");
    const moved = named("b", "Kiosk", { lat: 38.75 + 100 * METRES });
    await importNewer(t, [moved]);
    const changed = {
      name: "Kiosk",
      lat: moved.lat,
      proposedObservedAt: NEWER,
    };
    const second = await openReviewOf(t, "b", "ambiguous_match");
    expect(second).toMatchObject(changed);
    expect(await openReviewOf(t, "b", "provider_conflict")).toMatchObject({
      _id: first._id,
      placeIds: first.placeIds,
      ...changed,
    });
    const { placeId } = await settle(t, { reviewId: first._id, choice: "new" });
    expect(await placeById(t, placeId)).toMatchObject({
      name: "Kiosk",
      lat: moved.lat,
    });
    await importNewer(t, [moved]);
    await unchangedByRepeat(t, [moved]);
    expect(await openReasons(t)).toEqual([]);
    await expectAuditsClean(t);
  });
});

describe("a second id that several records carry", () => {
  const [f1, f2, f3] = ["1", "2", "3"].map((digit) => digit.repeat(24));
  const other = named("z", "Another Place", { lat: 38.75, foursquareRef: f3 });
  const reviewsOf = async (t: TestBackend, ref: string) =>
    (await reviews(t)).filter((row) => row.ref === ref);
  const openFrom = async (t: TestBackend, sender: string) =>
    (await reviewsOf(t, f2)).filter(
      (row) => row.status === "open" && row.proposedRef === sender,
    );

  async function asked(first: SentPlace = cafe("a", { foursquareRef: f2 })) {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [cafe("a", { foursquareRef: f1 }), other], {
      release: RELEASES.older,
    });
    await importAll(t, [first, other], { release: RELEASES.middle });
    const review = await openReviewOf(t, f2);
    expect(review).toMatchObject({ name: "Cafe", proposedRef: "a" });
    return { t, review, venue: await venueNamed(t, "Cafe") };
  }

  it("is asked about once for each record, and one answer settles both", async () => {
    const { t, review, venue } = await asked();
    const both = [
      { ...other, foursquareRef: f2 },
      cafe("a", { foursquareRef: f2 }),
    ];
    await importNewer(t, both);
    expect(await openFrom(t, "a")).toMatchObject([
      { _id: review._id, name: "Cafe", lat: 38.72 },
    ]);
    const [second] = await openFrom(t, "z");
    expect(second).toMatchObject({ name: "Another Place", lat: 38.75 });
    await expectAuditsClean(t);
    const { closedReviewIds } = await settle(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: venue._id,
      id: "keep",
    });
    expect([...closedReviewIds].sort()).toEqual(
      [review._id, second._id].sort(),
    );
    await importNewer(t, both);
    expect(await openReasons(t)).toEqual([]);
    await unchangedByRepeat(t, both);
  });

  it.each(["before", "after"])(
    "keeps the question of a record sent %s a new venue that takes it",
    async (order) => {
      const { t, review, venue } = await asked();
      const bakery = named("n", "New Bakery", {
        lat: 38.76,
        foursquareRef: f2,
      });
      const a = cafe("a", { foursquareRef: f2 });
      const places =
        order === "before" ? [a, other, bakery] : [bakery, other, a];
      await importNewer(t, places);
      const open = async () =>
        (await reviews(t)).filter((row) => row.status === "open");
      expect(await open()).toMatchObject([{ proposedRef: "a", name: "Cafe" }]);
      await importNewer(t, places);
      const taker = await venueNamed(t, "New Bakery");
      const [question, ...rest] = await open();
      expect(rest).toEqual([]);
      expect(question).toMatchObject({ ref: "a", proposedRef: "a" });
      expect(question.placeIds).toEqual(
        expect.arrayContaining([venue._id, taker._id]),
      );
      expect(
        (await reviews(t)).find(({ _id }) => _id === review._id),
      ).toMatchObject({ status: "resolved" });
      await unchangedByRepeat(t, places);
      await settle(t, {
        reviewId: question._id,
        choice: "existing",
        placeId: venue._id,
      });
      await importNewer(t, places);
      expect(await openReasons(t)).toEqual([]);
      await expectAuditsClean(t);
    },
  );

  it("closes with its own record, not with another", async () => {
    const { t, review } = await asked();
    await importNewer(t, [
      { ...other, foursquareRef: f2 },
      cafe("a", { foursquareRef: f2 }),
    ]);
    const [second] = await openFrom(t, "z");
    await t.run(async (ctx) => {
      const [held] = (await ctx.db.query("placeProviderRefs").collect()).filter(
        ({ ref }) => ref === f1,
      );
      await ctx.db.delete(held._id);
    });
    await importNewer(t, [
      { ...other, foursquareRef: f2 },
      cafe("a", { foursquareRef: f2 }),
    ]);
    const status = async (id: typeof review._id) =>
      (await reviews(t)).find(({ _id }) => _id === id)?.status;
    expect(await status(review._id)).toBe("resolved");
    expect(await status(second._id)).toBe("open");
  });

  it("is not touched by another record that only moved", async () => {
    const { t, review } = await asked();
    await importNewer(t, [
      cafe("a", { foursquareRef: f2 }),
      { ...other, lat: 38.75 + 1_000 * METRES, foursquareRef: f2 },
    ]);
    expect(await openFrom(t, "a")).toMatchObject([
      { _id: review._id, name: "Cafe", lat: 38.72 },
    ]);
    expect(await openFrom(t, "z")).toEqual([]);
    await openReviewOf(t, "z", "ambiguous_match");
  });

  it("closes the question of a record that no longer carries it", async () => {
    const { t, review } = await asked();
    await importNewer(t, [
      cafe("a", { foursquareRef: f1 }),
      { ...other, foursquareRef: f2 },
    ]);
    expect(await openFrom(t, "a")).toEqual([]);
    const [now] = await openFrom(t, "z");
    expect(now).toMatchObject({ name: "Another Place", lat: 38.75 });
    const { blocks } = await t.query(placeIdentityReviews.inspect, {
      reviewId: review._id,
    });
    expect(reasonsOf(blocks)).toEqual(["dismissed"]);
  });

  it("can be settled once its record brings the missing city", async () => {
    const { t, review, venue } = await asked(
      cafe("a", { locality: undefined, foursquareRef: f2 }),
    );
    const settlement = {
      reviewId: review._id,
      choice: "existing" as const,
      placeId: venue._id,
      id: "keep" as const,
    };
    const before = await previewSettlement(t, settlement);
    expect(reasonsOf(before.blocks)).toContain("insufficient_record");
    await importNewer(t, [cafe("a", { foursquareRef: f2 }), other]);
    await settle(t, settlement);
  });

  it("is judged by where its record is now", async () => {
    const { t, review, venue } = await asked();
    await importAsPreviewed(
      t,
      [cafe("a", { lat: 39.3, foursquareRef: f2 }), other],
      {
        release: RELEASES.newer,
        coverage: { west: -9.2, south: 38, east: -9.1, north: 39.7 },
      },
    );
    const { blocks, confirmation } = await previewSettlement(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: venue._id,
      id: "keep",
    });
    expect(confirmation).toBeUndefined();
    expect(reasonsOf(blocks)).toContain("too_far");
  });

  it("needs an import first when its review names no record", async () => {
    const { t, review, venue } = await asked();
    await t.run((ctx) => ctx.db.patch(review._id, { proposedRef: undefined }));
    const settlement = {
      reviewId: review._id,
      choice: "existing" as const,
      placeId: venue._id,
      id: "keep" as const,
    };
    const { blocks } = await previewSettlement(t, settlement);
    expect(reasonsOf(blocks)).toContain("insufficient_record");
    await importAsPreviewed(t, [cafe("a", { foursquareRef: f2 }), other], {
      release: RELEASES.middle,
    });
    expect(await openFrom(t, "a")).toMatchObject([{ _id: review._id }]);
    await settle(t, settlement);
  });

  async function crowded() {
    const { t } = await asked();
    const [{ _id, _creationTime, ...fields }] = await openFrom(t, "a");
    expect([_id, _creationTime]).toBeDefined();
    await t.run(async (ctx) => {
      for (let i = 1; i < 20; i++)
        await ctx.db.insert("placeMatchReviews", {
          ...fields,
          proposedRef: `a${i}`,
        });
    });
    return { t, placeIds: fields.placeIds };
  }

  it.each([
    ["skipped", { ref: "a", foursquareRef: f2, skipped: true as const }],
    ["left out", cafe("a", { locality: undefined, foursquareRef: f2 })],
  ])(
    "keeps a question that names no record while its record is %s",
    async (_name, sent) => {
      const { t, review } = await asked();
      await t.run(async (ctx) => {
        await ctx.db.patch(review._id, { proposedRef: undefined });
        for (const row of await ctx.db.query("placeProviderRefs").collect())
          await ctx.db.delete(row._id);
        for (const row of await ctx.db.query("places").collect())
          await ctx.db.patch(row._id, { overtureId: undefined });
      });
      await importNewer(t, [sent, other]);
      const [open] = await reviewsOf(t, f2);
      expect(open).toMatchObject({ _id: review._id, status: "open" });
      expect(open.lastSeenAt).toBeGreaterThan(open.proposedObservedAt ?? 0);
      expect(open.proposedRef).toBeUndefined();
    },
  );

  it("closes a question that names no record once a record takes the id", async () => {
    const { t, review } = await asked();
    await t.run((ctx) => ctx.db.patch(review._id, { proposedRef: undefined }));
    const places = [
      named("n", "New Bakery", { lat: 38.76, foursquareRef: f2 }),
      other,
      cafe("a", { foursquareRef: f2 }),
    ];
    await importNewer(t, places);
    expect((await reviewsOf(t, f2)).map(({ status }) => status)).toEqual([
      "resolved",
    ]);
    await openReviewOf(t, "a");
    await unchangedByRepeat(t, places);
  });

  it("opens at most 20 questions", async () => {
    const { t } = await crowded();
    await importNewer(t, [
      cafe("a", { foursquareRef: f2 }),
      { ...other, foursquareRef: f2 },
    ]);
    expect(await openFrom(t, "z")).toEqual([]);
    const [first] = await openFrom(t, "a");
    expect(first).toMatchObject({ name: "Cafe", lat: 38.72 });
    expect(first.placeIds).toContain(
      (await venueNamed(t, "Another Place"))._id,
    );
  });

  it("asks once for another provider when 20 questions are open", async () => {
    const { t, placeIds } = await crowded();
    const ask = () =>
      t.run((ctx) =>
        recordReview(ctx, {
          reason: "provider_conflict",
          provider: "foursquare",
          ref: f2,
          placeIds,
          record: { proposedSource: "foursquare", proposedRef: f2 },
        }),
      );
    const { reviewId, opened } = await ask();
    expect(opened).toBe(true);
    expect(await ask()).toEqual({ reviewId, opened: false });
  });
});

describe("towns that share a name", () => {
  const TOWN = "Border Village";
  const NORTH = 38.72;
  const SOUTH = 38.72 + 150 * METRES;
  const at = (ref: string, name: string, lat: number, fields = {}) =>
    named(ref, name, { locality: TOWN, lat, ...fields });

  async function towns(...sent: SentPlace[]) {
    const t = newConvexTest();
    for (const [wikidataId, lat, area] of [
      ["Q910001", 38.74, { countryCode: "PT", regionCode: "PT-11" }],
      ["Q910002", SOUTH, { countryCode: "ES", regionCode: "ES-EX" }],
      ["Q910003", SOUTH, { countryCode: "PT", regionCode: "PT-15" }],
    ] as const)
      await t.mutation(internal.cityIdentity.seedCity, {
        ...LISBON_CITY,
        ...area,
        name: TOWN,
        names: [],
        lat,
        lng: -9.14,
        wikidataId,
      });
    const cities = await t.run((ctx) => ctx.db.query("cities").collect());
    const cityId = (id: string) =>
      cities.find(({ wikidataId }) => wikidataId === id)?._id;
    await importAll(t, sent, { release: RELEASES.older });
    return { t, cityId, review: await openReviewOf(t, "b") };
  }
  const NORTHERN = { countryCode: "PT", region: "PT-11" };

  it("puts a new venue in the country and region of its record", async () => {
    const { t, cityId, review } = await towns(
      at("a", "Cafe", NORTH, NORTHERN),
      at("b", "Cafe", SOUTH, NORTHERN),
    );
    expect(review).toMatchObject(NORTHERN);
    const settlement = { reviewId: review._id, choice: "new" as const };
    const seen = await previewSettlement(t, settlement);
    expect(seen.review).toMatchObject(NORTHERN);
    expect(seen.warnings).toEqual(["another_nearby"]);
    const { placeId } = await settle(t, settlement);
    expect(await placeById(t, placeId)).toMatchObject({
      ...NORTHERN,
      city: TOWN,
      cityId: cityId("Q910001"),
    });
    const source = await t.run((ctx) =>
      ctx.db
        .query("placeFieldSources")
        .withIndex("by_place_and_field", (q) =>
          q.eq("placeId", placeId).eq("field", "address"),
        )
        .unique(),
    );
    expect(source).toMatchObject({
      source: "overture",
      observedAt: review.proposedObservedAt,
      summary: expect.stringMatching(/countryCode="PT".*region="PT-11"/),
    });
    await expectAuditsClean(t);
  });

  it("keeps the country and region when the town is unknown", async () => {
    const elsewhere = {
      locality: "Nowhere",
      countryCode: "FR",
      region: "FR-75",
    };
    const { t, review } = await towns(
      at("a", "Cafe", NORTH, NORTHERN),
      at("b", "Cafe", SOUTH, elsewhere),
    );
    const { placeId } = await settle(t, {
      reviewId: review._id,
      choice: "new",
    });
    const area = { countryCode: "FR", region: "FR-75" };
    const created = await placeById(t, placeId);
    expect(created).toMatchObject({ ...area, city: "Nowhere" });
    expect(created.cityId).toBeUndefined();
    expect(await openReviewOf(t, "b")).toMatchObject({
      ...area,
      reason: "unknown_city",
    });
  });

  it.each([
    ["country", { countryCode: "ES", region: "ES-EX" }],
    ["region", { countryCode: "PT", region: "PT-15" }],
  ])("warns about a venue of another %s", async (_name, area) => {
    const { t, review } = await towns(
      at("a", "Cafe", NORTH, area),
      at("b", "Cafe", SOUTH, NORTHERN),
    );
    const venue = await venueNamed(t, "Cafe");
    const { warnings } = await previewSettlement(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: venue._id,
      id: "keep",
    });
    expect(warnings).toContain("other_city");
  });

  it("warns about another country when the town is unknown", async () => {
    const elsewhere = { locality: "Nowhere", countryCode: "FR" };
    const { t, review } = await towns(
      at("a", "Cafe", NORTH, NORTHERN),
      at("b", "Cafe", SOUTH, elsewhere),
    );
    const { warnings } = await previewSettlement(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: (await venueNamed(t, "Cafe"))._id,
      id: "keep",
    });
    expect(warnings).toContain("other_city");
  });

  it("learns the country of an older review from the same release", async () => {
    const sent = [
      at("a", "Cafe", NORTH, NORTHERN),
      at("b", "Cafe", SOUTH, NORTHERN),
    ];
    const { t, review } = await towns(...sent);
    await t.run((ctx) =>
      ctx.db.patch(review._id, { countryCode: undefined, region: undefined }),
    );
    const settlement = { reviewId: review._id, choice: "new" as const };
    expect((await previewSettlement(t, settlement)).warnings).toContain(
      "several_cities",
    );
    await importAsPreviewed(t, sent, { release: RELEASES.older });
    expect(await openReviewOf(t, "b")).toMatchObject({
      _id: review._id,
      ...NORTHERN,
    });
    expect((await previewSettlement(t, settlement)).warnings).not.toContain(
      "several_cities",
    );
  });

  it("warns when too many towns share the name to compare them", async () => {
    const { t, cityId, review } = await towns(
      at("a", "Cafe", NORTH, NORTHERN),
      at("b", "Cafe", SOUTH, NORTHERN),
    );
    const town = cityId("Q910001");
    if (town === undefined) throw new Error("No town");
    await t.run(async (ctx) => {
      for (let i = 0; i <= MAX_CITY_NAME_ROWS; i++)
        await ctx.db.insert("cityNames", {
          cityId: town,
          name: TOWN,
          folded: placeKey(TOWN),
          countryCode: "PT",
        });
    });
    const venue = await venueNamed(t, "Cafe");
    for (const settlement of [
      { choice: "new" as const },
      { choice: "existing" as const, placeId: venue._id, id: "keep" as const },
    ])
      expect(
        (await previewSettlement(t, { reviewId: review._id, ...settlement }))
          .warnings,
      ).toContain("several_cities");
  });

  it("follows a newer record that no longer names its country", async () => {
    const { t, review } = await towns(
      at("a", "Cafe", NORTH, NORTHERN),
      at("b", "Cafe", SOUTH, NORTHERN),
    );
    const settlement = { reviewId: review._id, choice: "new" as const };
    const stale = await settlementConfirmed(t, settlement);
    await importNewer(t, [
      at("a", "Cafe", NORTH, NORTHERN),
      at("b", "Cafe", SOUTH),
    ]);
    const now = await openReviewOf(t, "b");
    expect(now._id).toBe(review._id);
    expect(now.countryCode).toBeUndefined();
    expect(now.region).toBeUndefined();
    await expect(settleWith(t, settlement, stale)).rejects.toThrow(
      "Preview again",
    );
    expect((await previewSettlement(t, settlement)).warnings).toContain(
      "several_cities",
    );
  });
});

describe("a record of another kind", () => {
  const LODGING = ["lodging", "hotel"];

  it("warns before a hotel joins a cafe", async () => {
    const { t, venue, review } = await held(branch({ path: LODGING }));
    expect(review.kind).toBe("stay");
    const { warnings } = await previewSettlement(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: venue._id,
      id: "keep",
    });
    expect(warnings).toContain("different_kind");
  });

  it("does not warn when a cafe joins a restaurant", async () => {
    const { t, venue, review } = await held(
      branch({ path: ["food_and_drink", "restaurant"] }),
    );
    expect(review.kind).toBe("food");
    const { warnings } = await previewSettlement(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: venue._id,
      id: "keep",
    });
    expect(warnings).not.toContain("different_kind");
  });

  it("gives a new venue the kind of its record", async () => {
    const hotel = branch({ path: LODGING });
    const { t, review } = await held(hotel);
    const { placeId } = await settle(t, {
      reviewId: review._id,
      choice: "new",
    });
    expect((await placeById(t, placeId)).kind).toBe("stay");
    await expectAuditsClean(t);
    await importNewer(t, [cafe("a"), hotel]);
    expect(await placeById(t, placeId)).toMatchObject({
      kind: "stay",
      type: expect.any(String),
    });
    expect(await openReasons(t)).toEqual([]);
  });

  it("follows a newer record of another kind", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [cafe("a"), branch({ path: LODGING })], {
      release: RELEASES.older,
    });
    const review = await openReviewOf(t, "b");
    expect(review.kind).toBe("stay");
    await importNewer(t, [cafe("a"), branch()]);
    const now = await openReviewOf(t, "b");
    expect(now._id).toBe(review._id);
    expect(now.kind).toBe("coffee");
  });
});

it("warns that a new venue was suggested to be one of another name", async () => {
  const f1 = "4b058899f964a520c5a022e3";
  const { t, venue, review } = await held(
    named("b", "Bakery", { lat: 38.75, foursquareRef: f1 }),
    cafe("a", { foursquareRef: f1 }),
  );
  expect(review.placeIds).toEqual([venue._id]);
  const seen = await previewSettlement(t, {
    reviewId: review._id,
    choice: "new",
  });
  expect(seen.warnings).toEqual(["suggested_elsewhere"]);
});

describe("choosing an existing venue", () => {
  it("keeps the current id and retires the record's, and later imports agree", async () => {
    const { t, venue, review } = await held(twin());
    expect(review.reason).toBe("provider_conflict");
    const settlement = {
      reviewId: review._id,
      choice: "existing" as const,
      placeId: venue._id,
    };
    const undecided = await previewSettlement(t, settlement);
    expect(reasonsOf(undecided.blocks)).toEqual(["choose_id"]);
    expect(undecided.confirmation).toBeUndefined();
    const decision = await settle(t, { ...settlement, id: "keep" });
    expect(decision).toMatchObject({
      choice: "existing",
      placeId: venue._id,
      refState: "retired",
      reason: "Checked by hand",
    });
    const refs = await refsByKey(t);
    expect(refs["overture a"]).toMatchObject({ state: "active" });
    expect(refs["overture b"]).toMatchObject({
      placeId: venue._id,
      state: "retired",
      matchedBy: "editor",
      newestRelease: NEWER,
    });
    expect(await placeById(t, venue._id)).toEqual(venue);
    expect(await openReasons(t)).toEqual([]);
    await unchangedByRepeat(t, [cafe("a"), twin()]);
    await expectAuditsClean(t);
  });

  it("does not reopen when the record also brings an unknown second id", async () => {
    const record = twin({ foursquareRef: "f".repeat(24) });
    const { t, venue, review } = await held(record);
    await settle(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: venue._id,
      id: "keep",
    });
    await unchangedByRepeat(t, [cafe("a"), record]);
  });

  it.each(["existing", "new"] as const)(
    "asks once about a renamed record beside it that carries a kept id: %s",
    async (choice) => {
      const [f1, f2] = ["1".repeat(24), "2".repeat(24)];
      const t = newConvexTest();
      await seedLisbon(t);
      await importAll(t, [cafe("a", { foursquareRef: f1 })]);
      await importAll(t, [cafe(f2)], { provider: "foursquare" });
      const venue = await venueNamed(t, "Cafe");
      const existing = {
        choice: "existing" as const,
        placeId: venue._id,
        id: "keep" as const,
      };
      await settle(t, {
        ...existing,
        reviewId: (await openReviewOf(t, f2))._id,
      });
      const renamed = named("c", "Coffee House", { foursquareRef: f2 });
      await importNewer(t, [renamed]);
      expect(await venues(t)).toHaveLength(1);
      const asked = await openReviewOf(t, "c", "provider_conflict");
      expect(asked.placeIds).toEqual([venue._id]);
      await settle(t, {
        reviewId: asked._id,
        ...(choice === "new" ? { choice } : existing),
      });
      await importNewer(t, [renamed]);
      expect(await venues(t)).toHaveLength(choice === "new" ? 2 : 1);
      expect(await openReasons(t)).toEqual([]);
      await unchangedByRepeat(t, [renamed]);
      await expectAuditsClean(t);
    },
  );

  it("never measures from an Apple point to a record that carries a kept id", async () => {
    const [f1, f2] = ["1".repeat(24), "2".repeat(24)];
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [cafe("a", { foursquareRef: f1 })], {
      release: RELEASES.middle,
    });
    await importAll(t, [cafe(f2)], { provider: "foursquare" });
    await settle(t, {
      reviewId: (await openReviewOf(t, f2))._id,
      choice: "existing",
      placeId: (await venueNamed(t, "Cafe"))._id,
      id: "keep",
    });
    const { _id } = await venueNamed(t, "Cafe");
    await t.run(async (ctx) => {
      await ctx.db.patch(_id, { appleId: "I-9" });
      for (const row of await ctx.db.query("placeFieldSources").collect())
        if (row.placeId === _id && row.field === "point")
          await ctx.db.delete(row._id);
    });
    const live = await placeById(t, _id);
    await importNewer(t, [
      named("near", "Near Bar", { lat: 38.7264, foursquareRef: f2 }),
    ]);
    await importNewer(t, [
      named("far", "Far Bar", { lat: 38.78, foursquareRef: f2 }),
    ]);
    for (const ref of ["near", "far"])
      expect(await openReviewOf(t, ref)).toMatchObject({
        reason: "provider_conflict",
        placeIds: [live._id],
      });
    expect(await placeById(t, live._id)).toEqual(live);
  });

  it("is not asked about a kept id again when another record carries it", async () => {
    const [f1, f2] = ["1".repeat(24), "2".repeat(24)];
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [cafe("a", { foursquareRef: f1 })]);
    await importAll(t, [cafe(f2)], { provider: "foursquare" });
    const venue = await venueNamed(t, "Cafe");
    const review = await openReviewOf(t, f2);
    const keep = {
      reviewId: review._id,
      choice: "existing" as const,
      placeId: venue._id,
      id: "keep" as const,
    };
    const confirmation = await settlementConfirmed(t, keep);
    await settleWith(t, keep, confirmation);
    await expect(
      settleWith(t, { ...keep, id: "replace" }, confirmation),
    ).rejects.toThrow("another decision");
    const other = named("c", "Other Bar", { lat: 38.75, foursquareRef: f2 });
    await importNewer(t, [other]);
    expect(await openReasons(t)).toEqual([]);
    expect((await venueNamed(t, "Other Bar"))._id).not.toBe(venue._id);
    expect((await refsByKey(t))[`foursquare ${f2}`]).toMatchObject({
      placeId: venue._id,
      state: "retired",
    });
    await unchangedByRepeat(t, [other]);
    await expectAuditsClean(t);
  });

  it("asks about a new name at the point where a kept id was accepted", async () => {
    const [f1, f2] = ["1".repeat(24), "2".repeat(24)];
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [cafe("a", { foursquareRef: f1 })]);
    await importAll(t, [cafe(f2)], { provider: "foursquare" });
    const venue = await venueNamed(t, "Cafe");
    const { _id: reviewId } = await openReviewOf(t, f2);
    const lat = 38.72 + 1_000 * METRES;
    await t.run((ctx) => ctx.db.patch(reviewId, { lat }));
    await settle(t, {
      reviewId,
      choice: "existing",
      placeId: venue._id,
      id: "keep",
    });
    await importNewer(t, [named("c", "Other Bar", { lat, foursquareRef: f2 })]);
    expect(await openReviewOf(t, "c")).toMatchObject({
      reason: "provider_conflict",
      placeIds: [venue._id],
    });
  });

  it("remembers a rejected venue after many later answers", async () => {
    const f1 = "1".repeat(24);
    const { t, venue, review } = await held(twin());
    await importAll(t, [
      named("c", "Other", { lat: 38.75, foursquareRef: f1 }),
    ]);
    const other = await venueNamed(t, "Other");
    const { decisionId } = await settle(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: venue._id,
      id: "keep",
    });
    await t.run(async (ctx) => {
      const decision = await ctx.db.get(decisionId);
      if (decision === null) throw new Error("No decision");
      const { _id, _creationTime, ...row } = decision;
      await ctx.db.patch(_id, { consideredIds: [other._id] });
      for (let i = 0; i < 25; i++)
        await ctx.db.insert("placeReviewDecisions", {
          ...row,
          confirmation: `${_creationTime} ${i}`,
        });
    });
    await importNewer(t, [twin({ foursquareRef: f1 })]);
    expect(await openReasons(t)).toEqual([]);
  });

  it("respects the newest answer after many about one id", async () => {
    const f1 = "1".repeat(24);
    const { t, venue, review } = await held(twin());
    await importAll(t, [
      named("c", "Other", { lat: 38.75, foursquareRef: f1 }),
    ]);
    const other = await venueNamed(t, "Other");
    const keep = {
      choice: "existing" as const,
      placeId: venue._id,
      id: "keep" as const,
    };
    const { decisionId } = await settle(t, { ...keep, reviewId: review._id });
    await t.run(async (ctx) => {
      const decision = await ctx.db.get(decisionId);
      if (decision === null) throw new Error("No decision");
      const { _id, _creationTime, ...row } = decision;
      for (let i = 0; i < 20; i++)
        await ctx.db.insert("placeReviewDecisions", {
          ...row,
          confirmation: `${_id} ${_creationTime} ${i}`,
        });
    });
    const record = twin({ foursquareRef: f1 });
    await importNewer(t, [record]);
    const asked = await openReviewOf(t, "b");
    expect(asked.placeIds).toContain(other._id);
    await settle(t, { ...keep, reviewId: asked._id });
    await unchangedByRepeat(t, [record]);
    expect(await openReasons(t)).toEqual([]);
  });

  it("replaces the current id only when asked, and the record then refreshes the venue", async () => {
    const { t, venue, review } = await held(twin());
    const settlement = {
      reviewId: review._id,
      choice: "existing" as const,
      placeId: venue._id,
      id: "replace" as const,
    };
    expect(await previewSettlement(t, settlement)).toMatchObject({
      retires: ["a"],
      idBecomes: "active",
    });
    await settle(t, settlement);
    expect((await placeById(t, venue._id)).overtureId).toBe("b");
    const old = cafe("a", { name: "Old Name", foursquareRef: "f".repeat(24) });
    await importNewer(t, [twin({ address: "Rua Nova 1" }), old]);
    expect(await placeById(t, venue._id)).toMatchObject({
      name: "Cafe",
      address: "Rua Nova 1",
    });
    expect(await openReasons(t)).toEqual([]);
    expect(await venues(t)).toHaveLength(1);
    await expectAuditsClean(t);
  });

  it("accepts the move of a venue that already holds the id", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [cafe("b")], { release: RELEASES.middle });
    const [venue] = await venues(t);
    const moved = cafe("b", { lat: 38.73 });
    await importNewer(t, [moved]);
    const review = await openReviewOf(t, "b", "ambiguous_match");
    const isNew = await previewSettlement(t, {
      reviewId: review._id,
      choice: "new",
    });
    expect(reasonsOf(isNew.blocks)).toEqual(["id_already_held"]);
    const chosen = {
      reviewId: review._id,
      choice: "existing" as const,
      placeId: venue._id,
    };
    expect((await previewSettlement(t, chosen)).warnings).toContain(
      "far_apart",
    );
    await settle(t, chosen);
    await importNewer(t, [moved]);
    expect(await placeById(t, venue._id)).toMatchObject({ lat: 38.73 });
    expect(await openReasons(t)).toEqual([]);
    await unchangedByRepeat(t, [moved]);
  });

  it("keeps an editor's locked facts", async () => {
    const { t, venue, review } = await held(twin());
    await t.mutation(internal.placeProvenance.propose, {
      placeId: venue._id,
      source: "editor",
      observedAt: Date.now(),
      groups: [{ field: "identity", name: "Cafe Central" }],
    });
    await settle(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: venue._id,
      id: "replace",
    });
    await importNewer(t, [twin()]);
    expect((await placeById(t, venue._id)).name).toBe("Cafe Central");
  });

  it("lets an operator settle an id that came along with another provider's record", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const [f1, f2] = ["1".repeat(24), "2".repeat(24)];
    await importAll(t, [cafe("a", { foursquareRef: f1 })], {
      release: RELEASES.middle,
    });
    const changed = cafe("a", { foursquareRef: f2 });
    await importNewer(t, [changed]);
    const review = await openReviewOf(t, f2, "provider_conflict");
    const [venue] = await venues(t);
    const isNew = await previewSettlement(t, {
      reviewId: review._id,
      choice: "new",
    });
    expect(reasonsOf(isNew.blocks)).toEqual(["secondary_id"]);
    await settle(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: venue._id,
      id: "replace",
    });
    await importNewer(t, [changed]);
    expect(await openReasons(t)).toEqual([]);
    expect(await refsByKey(t)).toMatchObject({
      [`foursquare ${f1}`]: { state: "retired" },
      [`foursquare ${f2}`]: { state: "active" },
    });
    await unchangedByRepeat(t, [changed]);
  });
});

describe("confirming a new venue", () => {
  it("creates it from the stored record with its source and release", async () => {
    const { t, venue, review } = await held(branch({ address: "Rua 2" }));
    const settlement = { reviewId: review._id, choice: "new" as const };
    expect((await previewSettlement(t, settlement)).warnings).toEqual([
      "another_nearby",
    ]);
    const { placeId } = await settle(t, settlement);
    expect(placeId).not.toBe(venue._id);
    const created = await placeById(t, placeId);
    expect(created).toMatchObject({
      name: "Cafe",
      searchName: "cafe",
      city: "Lisboa",
      cityId: venue.cityId,
      lat: review.lat,
      lng: review.lng,
      overtureId: "b",
      source: "overture",
      status: "catalog",
    });
    expect(created.importRunId).toBeUndefined();
    expect((await refsByKey(t))["overture b"]).toMatchObject({
      placeId,
      state: "active",
      matchedBy: "editor",
      newestRelease: NEWER,
    });
    const facts = await t.run((ctx) =>
      ctx.db
        .query("placeFieldSources")
        .withIndex("by_place_and_field", (q) => q.eq("placeId", placeId))
        .collect(),
    );
    expect(
      facts.map(({ field, source, observedAt }) => [field, source, observedAt]),
    ).toEqual([
      ["address", "overture", NEWER],
      ["identity", "overture", NEWER],
      ["point", "overture", NEWER],
      ["type", "overture", NEWER],
    ]);
    const batch = [cafe("a"), branch({ address: "Rua 2" })];
    await importNewer(t, batch);
    expect(await placeById(t, placeId)).toMatchObject({
      address: "Rua 2",
      kind: "coffee",
    });
    expect(await venues(t)).toHaveLength(2);
    await unchangedByRepeat(t, batch);
    await expectAuditsClean(t);
  });

  it("does not let an older release change it", async () => {
    const { t, review } = await held(branch());
    const { placeId } = await settle(t, {
      reviewId: review._id,
      choice: "new",
    });
    const before = await placeById(t, placeId);
    await importAll(t, [branch({ address: "Old" })], {
      release: RELEASES.older,
      coverage: { west: -9.2, south: 38, east: -9.1, north: 38.7 + 1 },
    });
    expect(await placeById(t, placeId)).toEqual(before);
  });

  it("asks about the city when the record's city is unknown", async () => {
    const { t, review } = await held(branch({ locality: "Nowhere" }));
    const { placeId } = await settle(t, {
      reviewId: review._id,
      choice: "new",
    });
    expect((await placeById(t, placeId)).cityId).toBeUndefined();
    expect(await openReviewOf(t, "b", "unknown_city")).toMatchObject({
      placeIds: [placeId],
    });
    await expectAuditsClean(t);
  });

  it("stays apart from a venue whose second id the record carries", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const shared = "3".repeat(24);
    await importAll(t, [cafe("a", { foursquareRef: shared })]);
    const record = cafe("b", { name: "Other Bar", foursquareRef: shared });
    await importNewer(t, [record]);
    const review = await openReviewOf(t, "b", "ambiguous_match");
    const { placeId } = await settle(t, {
      reviewId: review._id,
      choice: "new",
    });
    await importNewer(t, [record]);
    expect(await openReasons(t)).toEqual([]);
    expect((await refsByKey(t))[`foursquare ${shared}`].placeId).not.toBe(
      placeId,
    );
    await unchangedByRepeat(t, [record]);
    await expectAuditsClean(t);
  });

  it("is not merged away by the older catalog writer", async () => {
    const { t, review } = await held(branch());
    const { placeId } = await settle(t, {
      reviewId: review._id,
      choice: "new",
    });
    await t.mutation(internal.places.store, {
      city: "Lisbon",
      places: [{ name: "Cafe", lat: 38.72, lng: -9.14, appleId: "I-1" }],
    });
    const before = await placeById(t, placeId);
    const report = await t.mutation(internal.places.storeCatalog, {
      release: RELEASES.newer,
      places: [
        {
          name: "Cafe",
          city: "Lisbon",
          lat: before.lat,
          lng: -9.14,
          kind: "coffee",
          overtureId: "b",
          appleId: "I-1",
        },
      ],
    });
    expect(report).toMatchObject({ conflicts: 1 });
    expect(await placeById(t, placeId)).toEqual(before);
    expect((await refsByKey(t))["overture b"].placeId).toBe(placeId);
  });

  it("settles every open identity review of the same record", async () => {
    const { t, review } = await held(branch());
    await t.run((ctx) =>
      ctx.db.insert("placeMatchReviews", {
        reason: "incomplete_candidates",
        placeIds: [],
        provider: "overture",
        ref: "b",
        proposedSource: "overture",
        proposedObservedAt: NEWER,
        status: "open",
        createdAt: 1,
      }),
    );
    const { closedReviewIds } = await settle(t, {
      reviewId: review._id,
      choice: "new",
    });
    expect(closedReviewIds).toHaveLength(2);
    expect(await openReasons(t)).toEqual([]);
  });
});

describe("what cannot be settled", () => {
  const blocked = async (
    t: TestBackend,
    settlement: Parameters<typeof previewSettlement>[1],
  ) => {
    const before = await wholeDatabase(t, ALL_TABLES);
    const { blocks, confirmation } = await previewSettlement(t, settlement);
    expect(confirmation).toBeUndefined();
    expect(blocks.every(({ advice }) => advice.length > 10)).toBe(true);
    await expect(settleWith(t, settlement, "0".repeat(64))).rejects.toThrow(
      blocks[0].reason,
    );
    expect(await wholeDatabase(t, ALL_TABLES)).toEqual(before);
    return reasonsOf(blocks);
  };

  it.each([
    ["resolved", "already_resolved"],
    ["dismissed", "dismissed"],
  ] as const)("a review that is %s", async (status, reason) => {
    const { t, review } = await held(branch());
    await t.run((ctx) => ctx.db.patch(review._id, { status }));
    expect(await blocked(t, { reviewId: review._id, choice: "new" })).toEqual([
      reason,
    ]);
  });

  it.each(["possible_duplicate", "unknown_city", "value_conflict"] as const)(
    "a %s review",
    async (reason) => {
      const { t, review } = await held(branch());
      await t.run((ctx) => ctx.db.patch(review._id, { reason }));
      expect(await blocked(t, { reviewId: review._id, choice: "new" })).toEqual(
        [reason],
      );
    },
  );

  it.each([
    "name",
    "city",
    "lat",
    "proposedSource",
    "proposedObservedAt",
  ] as const)("a record without its %s", async (field) => {
    const { t, review } = await held(branch());
    await t.run((ctx) => ctx.db.patch(review._id, { [field]: undefined }));
    expect(await blocked(t, { reviewId: review._id, choice: "new" })).toEqual([
      "insufficient_record",
    ]);
  });

  it("a record that a newer import did not confirm", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [cafe("a"), branch()], { release: RELEASES.middle });
    const review = await openReviewOf(t, "b");
    await importAll(t, [cafe("a")], {
      release: RELEASES.newer,
      unidentified: 1,
    });
    expect((await openReviewOf(t, "b")).status).toBe("open");
    const [venue] = await venues(t);
    expect(await blocked(t, { reviewId: review._id, choice: "new" })).toContain(
      "outdated",
    );
    expect(
      await blocked(t, {
        reviewId: review._id,
        choice: "existing",
        placeId: venue._id,
        id: "keep",
      }),
    ).toContain("outdated");
  });

  it.each([
    ["skipped", { skipped: true, ref: "b" } as const],
    ["closed", branch({ operatingStatus: "closed" })],
  ])("a new venue from a record that is now %s", async (_, later) => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [cafe("a"), branch()], { release: RELEASES.middle });
    const review = await openReviewOf(t, "b");
    await importNewer(t, [cafe("a"), later]);
    expect(await blocked(t, { reviewId: review._id, choice: "new" })).toContain(
      "left_out_by_source",
    );
    const [venue] = await venues(t);
    await settle(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: venue._id,
      id: "keep",
    });
  });

  it("an id that another venue holds", async () => {
    const { t, review } = await held(branch());
    const other = await insertPlace(t, "Elsewhere", { status: "catalog" });
    await attach(t, other, "overture", "b");
    const [venue] = await venues(t);
    expect(
      await blocked(t, {
        reviewId: review._id,
        choice: "existing",
        placeId: venue._id,
        id: "keep",
      }),
    ).toEqual(["held_by_another_venue"]);
    expect(await blocked(t, { reviewId: review._id, choice: "new" })).toEqual([
      "id_already_held",
    ]);
  });

  it("replacing an id that a third venue also claims", async () => {
    const { t, venue, review } = await held(twin());
    await t.run(async (ctx) => {
      for (const ref of await ctx.db.query("placeProviderRefs").collect())
        if (ref.ref === "a") await ctx.db.delete(ref._id);
    });
    await insertPlace(t, "Third", { status: "catalog", overtureId: "a" });
    expect(
      await blocked(t, {
        reviewId: review._id,
        choice: "existing",
        placeId: venue._id,
        id: "replace",
      }),
    ).toEqual(["shared_id"]);
  });

  it.each([
    ["the record's id", "keep" as const],
    ["the record's id and one that only the venue names", "replace" as const],
  ])("a venue without room for %s", async (_, id) => {
    const { t, venue, review } = await held(twin());
    if (id === "replace") {
      const { _id } = (await refsByKey(t))["overture a"];
      await t.run((ctx) => ctx.db.delete(_id));
    }
    const settlement = {
      reviewId: review._id,
      choice: "existing" as const,
      placeId: venue._id,
      id,
    };
    const add = (i: number) =>
      t.run((ctx) =>
        ctx.db.insert("placeProviderRefs", {
          placeId: venue._id,
          provider: "overture",
          ref: `old-${i}`,
          state: "retired",
          matchedBy: "import",
          matchedAt: 1,
        }),
      );
    for (let i = 0; i < 48; i++) await add(i);
    const last = await add(48);
    expect(await blocked(t, settlement)).toEqual(["too_many_references"]);
    await t.run((ctx) => ctx.db.delete(last));
    await settle(t, settlement);
    const refs = Object.values(await refsByKey(t));
    expect(refs.filter((row) => row.placeId === venue._id)).toHaveLength(50);
  });

  it("a wrong target", async () => {
    const { t, venue, review } = await held(branch());
    const cases = {
      live: await insertPlace(t, "Live"),
      hidden_elsewhere: await insertPlace(t, "Down", { status: "hidden" }),
      merged: await insertPlace(t, "Merged", {
        status: "hidden",
        mergedInto: venue._id,
      }),
      too_far: await insertPlace(t, "Porto Cafe", {
        status: "catalog",
        lat: 41.15,
        lng: -8.61,
      }),
      apple_pending: await insertPlace(t, "Apple Cafe", { status: "catalog" }),
    };
    await attach(
      t,
      cases.apple_pending,
      "apple" as "overture",
      "I-1",
      "retired",
    );
    for (const [reason, placeId] of Object.entries(cases))
      expect(
        await blocked(t, { reviewId: review._id, choice: "existing", placeId }),
      ).toEqual([reason]);
    const gone = await insertPlace(t, "Gone");
    await t.run((ctx) => ctx.db.delete(gone));
    expect(
      await blocked(t, {
        reviewId: review._id,
        choice: "existing",
        placeId: gone,
      }),
    ).toEqual(["missing"]);
  });

  it("a live Apple venue, without comparing it with the record", async () => {
    const { t, review } = await held(branch());
    await t.mutation(internal.places.store, {
      city: "Lisbon",
      places: [{ name: "Hotel", lat: 38.73, lng: -9.14, appleId: "I-9" }],
    });
    const seen = await previewSettlement(t, {
      reviewId: review._id,
      choice: "existing",
      placeId: (await venueNamed(t, "Hotel"))._id,
    });
    expect(reasonsOf(seen.blocks)).toEqual(["live"]);
    expect(seen.km).toBeUndefined();
    expect(seen.warnings).toEqual([]);
  });

  it("a venue that an operation hides, until it is restored", async () => {
    const { t, venue, review } = await held(twin());
    await run(t, hideVenues(venue._id));
    expect(
      await blocked(t, {
        reviewId: review._id,
        choice: "existing",
        placeId: venue._id,
        id: "keep",
      }),
    ).toEqual(["hidden_by_operation"]);
  });

  it("a record that resembles a live Apple venue", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await t.mutation(internal.places.store, {
      city: "Lisbon",
      places: [{ name: "Cafe", lat: 38.72, lng: -9.14, appleId: "I-cafe" }],
    });
    await importAll(t, [cafe("b")]);
    const review = await openReviewOf(t, "b", "ambiguous_match");
    expect(await blocked(t, { reviewId: review._id, choice: "new" })).toEqual([
      "apple_pending",
    ]);
    const open = await insertPlace(t, "Other", { status: "catalog" });
    expect(
      await blocked(t, {
        reviewId: review._id,
        choice: "existing",
        placeId: open,
      }),
    ).toEqual(["apple_pending"]);
    const seen = await t.query(placeIdentityReviews.inspect, {
      reviewId: review._id,
    });
    expect(seen.suggested).toMatchObject([{ apple: true }]);
    expect(seen.suggested[0].km).toBeUndefined();
  });
});

describe("a confirmation", () => {
  it("is refused once anything it showed has changed", async () => {
    const { t, venue, review } = await held(twin());
    const settlement = {
      reviewId: review._id,
      choice: "existing" as const,
      placeId: venue._id,
      id: "keep" as const,
    };
    const stale = await settlementConfirmed(t, settlement);
    await t.mutation(internal.placeProvenance.propose, {
      placeId: venue._id,
      source: "editor",
      observedAt: Date.now(),
      groups: [{ field: "identity", name: "Renamed" }],
    });
    await expect(settleWith(t, settlement, stale)).rejects.toThrow(
      "Preview again",
    );
    const fresh = await settlementConfirmed(t, settlement);
    await expect(
      settleWith(t, { ...settlement, id: "replace" }, fresh),
    ).rejects.toThrow("Preview again");
    await expect(settleWith(t, settlement, "yes")).rejects.toThrow(
      "Pass the confirmation",
    );
    await expect(settleWith(t, settlement, fresh, "  ")).rejects.toThrow(
      "Give a reason",
    );
  });

  it("is refused once the record's city resolves differently", async () => {
    const { t, review } = await held(
      named("b", "Cafe", {
        locality: "Lisbon Town",
        lat: 38.72 + 100 * METRES,
      }),
    );
    const settlement = { reviewId: review._id, choice: "new" as const };
    const stale = await settlementConfirmed(t, settlement);
    const cityId = await t.run(
      async (ctx) => (await ctx.db.query("cities").first())?._id,
    );
    if (cityId === undefined) throw new Error("No city");
    await t.mutation(internal.cityIdentity.addCityName, {
      cityId,
      name: "Lisbon Town",
    });
    await expect(settleWith(t, settlement, stale)).rejects.toThrow(
      "Preview again",
    );
  });

  it("gives the same decision when it is sent twice", async () => {
    const { t, review } = await held(branch());
    const settlement = { reviewId: review._id, choice: "new" as const };
    const confirmation = await settlementConfirmed(t, settlement);
    const first = await settleWith(t, settlement, confirmation);
    const after = await wholeDatabase(t, ALL_TABLES);
    expect(await settleWith(t, settlement, confirmation)).toEqual(first);
    expect(await wholeDatabase(t, ALL_TABLES)).toEqual(after);
    await expect(
      settleWith(
        t,
        { reviewId: review._id, choice: "existing", placeId: first.placeId },
        confirmation,
      ),
    ).rejects.toThrow("another decision");
  });

  it("waits for an open import and an open visibility operation", async () => {
    const { t, venue, review } = await held(branch());
    const settlement = { reviewId: review._id, choice: "new" as const };
    const confirmation = await settlementConfirmed(t, settlement);
    const target = hideVenues(venue._id);
    const { operationId } = await startOf(
      t,
      target,
      await confirmed(t, target),
    );
    await expect(settleWith(t, settlement, confirmation)).rejects.toThrow(
      "still checking",
    );
    await t.mutation(internal.placeVisibility.cancel, { operationId });
    const { runId } = await startImport(
      t,
      await datasetOf([cafe("z", { name: "Later" })]),
    );
    await expect(settleWith(t, settlement, confirmation)).rejects.toThrow(
      "still running",
    );
    await t.mutation(internal.placeImports.cancel, { runId });
    await settleWith(t, settlement, confirmation);
    expect((await reviews(t)).every(({ status }) => status !== "open")).toBe(
      true,
    );
  });
});
