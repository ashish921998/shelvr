import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { OVERTURE_RELEASE } from "./placeRefs.test.helpers";
import { newConvexTest } from "./test.setup";

type Backend = ReturnType<typeof newConvexTest>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: 0 });
});
afterEach(() => {
  vi.useRealTimers();
});

const PROVIDERS = ["overture", "foursquare"] as const;

async function venue(t: Backend, name = "Cafe"): Promise<Id<"places">> {
  return await t.run(async (ctx) => {
    const placeId = await ctx.db.insert("places", {
      name,
      city: "Lisbon",
      lat: 38.72,
      lng: -9.14,
      status: "live",
      addedAt: 1,
    });
    for (const provider of PROVIDERS)
      await ctx.db.insert("placeProviderRefs", {
        placeId,
        provider,
        ref: `${provider}:${placeId}`,
        state: "active",
        matchedBy: "import",
        matchedAt: 1,
      });
    return placeId;
  });
}

async function propose(
  t: Backend,
  placeId: Id<"places">,
  source:
    | "editor"
    | "official"
    | "overture"
    | "foursquare"
    | "ai_draft"
    | "apple",
  field: string,
  values: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return await t.mutation(internal.placeProvenance.propose, {
    placeId,
    source,
    observedAt: 10,
    ref: `${source}:${placeId}`,
    groups: [{ field, ...values }],
    ...extra,
  });
}

async function expire(t: Backend, now: number) {
  await t.mutation(internal.placeProvenance.expireDue, { now, cursor: null });
}

async function sources(t: Backend, placeId: Id<"places">) {
  return await t.run(async (ctx) =>
    ctx.db
      .query("placeFieldSources")
      .withIndex("by_place_and_field", (q) => q.eq("placeId", placeId))
      .take(20),
  );
}

describe("place provenance", () => {
  it("locks one group and still refreshes another", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    expect(
      await propose(t, placeId, "editor", "identity", { name: "Chosen" }),
    ).toEqual(["apply"]);
    expect(
      await propose(
        t,
        placeId,
        "overture",
        "identity",
        { name: "Import" },
        { observedAt: 11 },
      ),
    ).toEqual(["refuse_locked"]);
    expect(
      await propose(
        t,
        placeId,
        "official",
        "address",
        { city: "Lisbon", address: "1 Rua" },
        { observedAt: 11 },
      ),
    ).toEqual(["apply"]);
    const place = await t.run((ctx) => ctx.db.get(placeId));
    expect(place).toMatchObject({ name: "Chosen", address: "1 Rua" });
    const rows = await sources(t, placeId);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.field === "identity")).toMatchObject({
      source: "editor",
      locked: true,
    });
  });

  it("does not duplicate a provenance row or an open conflict", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(
      t,
      placeId,
      "overture",
      "price",
      { priceLevel: 2 },
      { observedAt: 4 },
    );
    await propose(
      t,
      placeId,
      "overture",
      "price",
      { priceLevel: 2 },
      { observedAt: 4 },
    );
    await propose(
      t,
      placeId,
      "foursquare",
      "price",
      { priceLevel: 3 },
      { observedAt: 5 },
    );
    await propose(
      t,
      placeId,
      "foursquare",
      "price",
      { priceLevel: 4 },
      { observedAt: 6 },
    );
    const other = await venue(t, "Other");
    await propose(
      t,
      other,
      "overture",
      "price",
      { priceLevel: 2 },
      { observedAt: 4 },
    );
    await propose(
      t,
      other,
      "foursquare",
      "price",
      { priceLevel: 1 },
      { observedAt: 6 },
    );
    await propose(
      t,
      placeId,
      "overture",
      "address",
      { city: "Lisbon", address: "1 Rua" },
      { observedAt: 4 },
    );
    await propose(
      t,
      placeId,
      "foursquare",
      "address",
      { city: "Lisbon", address: "2 Rua" },
      { observedAt: 6 },
    );
    expect(await sources(t, placeId)).toHaveLength(2);
    const reviews = await t.run((ctx) =>
      ctx.db.query("placeMatchReviews").collect(),
    );
    const open = reviews.filter((row) => row.status === "open");
    expect(open).toHaveLength(3);
    expect(new Set(open.map((row) => `${row.placeId}:${row.field}`)).size).toBe(
      3,
    );
    expect(
      open.find((row) => row.placeId === placeId && row.field === "price"),
    ).toMatchObject({
      currentValue: "price: priceLevel=2",
      proposedValue: "price: priceLevel=4",
    });
    const place = await t.run((ctx) => ctx.db.get(placeId));
    expect(place?.priceLevel).toBe(2);
  });

  it("keeps a newer value when an older refresh and an expiration arrive", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(
      t,
      placeId,
      "overture",
      "address",
      { city: "Lisbon", address: "Old" },
      { observedAt: 5, expiresAt: 20, refreshAt: 15 },
    );
    await propose(
      t,
      placeId,
      "official",
      "address",
      { city: "Lisbon", address: "New" },
      { observedAt: 8 },
    );
    await t.mutation(internal.placeProvenance.expireDue, {
      now: 30,
      cursor: null,
    });
    const place = await t.run((ctx) => ctx.db.get(placeId));
    expect(place).toMatchObject({
      name: "Cafe",
      address: "New",
      lat: 38.72,
      lng: -9.14,
    });
    expect((await sources(t, placeId))[0]).toMatchObject({
      source: "official",
    });
  });

  it("expires only the due optional group and ignores a second pass", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(
      t,
      placeId,
      "overture",
      "address",
      { city: "Lisbon", address: "1 Rua", neighborhood: "Alfama" },
      { observedAt: 2, expiresAt: 5 },
    );
    await propose(
      t,
      placeId,
      "overture",
      "operatingStatus",
      { operatingStatus: "open" },
      { observedAt: 2, expiresAt: 50 },
    );
    await propose(
      t,
      placeId,
      "editor",
      "point",
      { lat: 38.72, lng: -9.14 },
      { observedAt: 3, expiresAt: 5 },
    );
    const first = await t.mutation(internal.placeProvenance.expireDue, {
      now: 10,
      cursor: null,
    });
    expect(first.cleared).toBe(1);
    expect(first.skippedDisabled).toBe(0);
    const place = await t.run((ctx) => ctx.db.get(placeId));
    expect(place?.address).toBeUndefined();
    expect(place?.neighborhood).toBeUndefined();
    expect(place).toMatchObject({
      name: "Cafe",
      city: "Lisbon",
      lat: 38.72,
      lng: -9.14,
      operatingStatus: "open",
    });
    const again = await t.mutation(internal.placeProvenance.expireDue, {
      now: 10,
      cursor: null,
    });
    expect(again.cleared).toBe(0);
    const rows = await sources(t, placeId);
    expect(rows.map((row) => row.field)).toEqual([
      "address",
      "operatingStatus",
      "point",
    ]);
    expect(
      rows.filter((row) => row.expiresAt !== undefined).map((row) => row.field),
    ).toEqual(["operatingStatus"]);
  });

  it("drops a stored point deadline without clearing coordinates", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("placeFieldSources", {
        placeId,
        field: "point",
        source: "editor",
        observedAt: 1,
        expiresAt: 5,
        locked: true,
      });
    });
    const report = await t.mutation(internal.placeProvenance.expireDue, {
      now: 10,
      cursor: null,
    });
    expect(report).toMatchObject({ cleared: 0, skippedDisabled: 1 });
    const place = await t.run((ctx) => ctx.db.get(placeId));
    expect(place).toMatchObject({ lat: 38.72, lng: -9.14 });
    expect((await sources(t, placeId))[0]?.expiresAt).toBeUndefined();
  });

  it("finds a due refresh behind many rows that have no refreshAt", async () => {
    const t = newConvexTest();
    for (let i = 0; i < 60; i++) {
      const id = await venue(t, `Cafe ${i}`);
      await propose(
        t,
        id,
        "overture",
        "identity",
        { name: `Cafe ${i}` },
        { observedAt: 1 },
      );
    }
    const due = await venue(t, "Due");
    await propose(
      t,
      due,
      "overture",
      "identity",
      { name: "Due" },
      { observedAt: 1, refreshAt: 10 },
    );
    expect(
      await t.mutation(internal.placeProvenance.leaseDue, { now: 100 }),
    ).toEqual([{ placeId: due, fields: ["identity"] }]);
  });

  it("does not open a conflict when both sources send the same long summary", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const summary = "a".repeat(181);
    await propose(t, placeId, "overture", "hours", { summary });
    expect(
      await propose(t, placeId, "foursquare", "hours", { summary }),
    ).toEqual(["unchanged"]);
  });

  it.each(["hours", "contact", "booking", "text:en"])(
    "keeps a stored %s summary when a source sends none",
    async (field) => {
      for (const source of ["overture", "foursquare", "official"] as const)
        for (const blank of [{}, { summary: " " }]) {
          const t = newConvexTest();
          const placeId = await venue(t);
          await propose(t, placeId, "overture", field, { summary: "Kept" });
          await propose(t, placeId, source, field, blank, {
            observedAt: 11,
            refreshAt: 99,
          });
          expect(await sources(t, placeId)).toMatchObject([
            {
              source: "overture",
              summary: "Kept",
              ...(source === "overture" ? { refreshAt: 99 } : {}),
            },
          ]);
          expect(
            await t.run((ctx) => ctx.db.query("placeMatchReviews").collect()),
          ).toEqual([]);
        }
    },
  );

  it("keeps an expiry when another source or a partial refresh adds a field", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(
      t,
      placeId,
      "foursquare",
      "address",
      { city: "Lisbon", address: "1 Rua" },
      { expiresAt: 50 },
    );
    expect(
      await propose(t, placeId, "official", "address", { postalCode: "1100" }),
    ).toEqual(["refuse_partial_group"]);
    await propose(
      t,
      placeId,
      "foursquare",
      "address",
      { postalCode: "1100" },
      { observedAt: 11, expiresAt: 90 },
    );
    expect(await sources(t, placeId)).toMatchObject([
      { source: "foursquare", expiresAt: 50 },
    ]);
    await t.mutation(internal.placeProvenance.expireDue, {
      now: 60,
      cursor: null,
    });
    expect((await t.run((ctx) => ctx.db.get(placeId)))?.address).toBe(
      undefined,
    );
  });

  it("applies and locks an editor's partial edit and keeps the source's expiry", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(
      t,
      placeId,
      "overture",
      "type",
      { kind: "coffee" },
      { expiresAt: 50 },
    );
    await t.mutation(internal.places.curate, {
      id: placeId,
      cuisine: "pasta",
    });
    expect(await t.run((ctx) => ctx.db.get(placeId))).toMatchObject({
      kind: "coffee",
      cuisine: "pasta",
    });
    expect(await sources(t, placeId)).toMatchObject([
      { source: "editor", locked: true, expiresAt: 50 },
    ]);
    for (const now of [60, 70])
      await t.mutation(internal.placeProvenance.expireDue, {
        now,
        cursor: null,
      });
    const place = await t.run((ctx) => ctx.db.get(placeId));
    expect(place?.kind).toBeUndefined();
    expect(place?.cuisine).toBe("pasta");
    const [row] = await sources(t, placeId);
    expect(row).toMatchObject({
      source: "editor",
      locked: true,
      summary: 'type: cuisine="pasta"',
    });
    expect(row?.expiresAt).toBeUndefined();
  });

  it("drops the expiry once an editor has replaced every licensed value", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(
      t,
      placeId,
      "overture",
      "type",
      { kind: "coffee", cuisine: "pizza" },
      { expiresAt: 50 },
    );
    await t.mutation(internal.places.curate, { id: placeId, cuisine: "pasta" });
    await t.mutation(internal.places.curate, { id: placeId, kind: "dessert" });
    await t.mutation(internal.placeProvenance.expireDue, {
      now: 60,
      cursor: null,
    });
    expect(await t.run((ctx) => ctx.db.get(placeId))).toMatchObject({
      kind: "dessert",
      cuisine: "pasta",
    });
    expect((await sources(t, placeId))[0]?.expiresAt).toBeUndefined();
  });

  it("keeps the newest proposal in a review and closes it when a higher-ranked source decides", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const price = (
      source: "overture" | "foursquare" | "official",
      priceLevel: number,
      observedAt: number,
    ) => propose(t, placeId, source, "price", { priceLevel }, { observedAt });
    const review = async () =>
      (await t.run((ctx) => ctx.db.query("placeMatchReviews").collect()))[0];
    await price("overture", 2, 4);
    await price("foursquare", 4, 6);
    expect(await price("foursquare", 3, 5)).toEqual([
      "refuse_stale_observation",
    ]);
    expect((await review())?.proposedValue).toBe("price: priceLevel=4");
    await price("foursquare", 4, 8);
    expect(await price("foursquare", 3, 7)).toEqual([
      "refuse_stale_observation",
    ]);
    expect(await price("official", 1, 9)).toEqual(["apply"]);
    expect((await t.run((ctx) => ctx.db.get(placeId)))?.priceLevel).toBe(1);
    expect(await review()).toMatchObject({ status: "resolved", resolvedAt: 9 });
  });

  it("closes a conflict when the disputed value expires, so sources can fill it again", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const price = (
      source: "overture" | "foursquare",
      priceLevel: number,
      observedAt: number,
      extra = {},
    ) =>
      propose(
        t,
        placeId,
        source,
        "price",
        { priceLevel },
        { observedAt, ...extra },
      );
    await price("overture", 2, 4, { expiresAt: 50 });
    expect(await price("foursquare", 3, 6)).toEqual(["conflict"]);
    await t.mutation(internal.placeProvenance.expireDue, {
      now: 60,
      cursor: null,
    });
    const [review] = await t.run((ctx) =>
      ctx.db.query("placeMatchReviews").collect(),
    );
    expect(review).toMatchObject({ status: "resolved", resolvedAt: 60 });
    expect(review?.currentValue).toBeUndefined();
    expect(await price("foursquare", 3, 61)).toEqual(["apply"]);
  });

  it("keeps the source of a city that outlives its address", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(
      t,
      placeId,
      "overture",
      "address",
      { city: "Lisbon", address: "1 Rua" },
      { expiresAt: 50 },
    );
    await t.mutation(internal.placeProvenance.expireDue, {
      now: 60,
      cursor: null,
    });
    const [row] = await sources(t, placeId);
    expect(row).toMatchObject({
      source: "overture",
      summary: 'address: city="Lisbon"',
    });
    expect(row?.expiresAt).toBeUndefined();
    expect(
      await propose(t, placeId, "official", "address", {
        city: "Porto",
        address: "2 Rua",
      }),
    ).toEqual(["apply"]);
  });

  it.each(["editor", "overture"] as const)(
    "expires only the values a dated %s write supplied",
    async (source) => {
      const t = newConvexTest();
      const placeId = await venue(t);
      await propose(t, placeId, source, "type", { kind: "coffee" });
      await propose(
        t,
        placeId,
        source,
        "type",
        { cuisine: "pasta" },
        { observedAt: 11, expiresAt: 50 },
      );
      await t.mutation(internal.placeProvenance.expireDue, {
        now: 60,
        cursor: null,
      });
      const place = await t.run((ctx) => ctx.db.get(placeId));
      expect(place?.kind).toBe("coffee");
      expect(place?.cuisine).toBeUndefined();
      expect(await sources(t, placeId)).toMatchObject([
        { source, ...(source === "editor" ? { locked: true } : {}) },
      ]);
    },
  );

  it("does not give an editor's undated text the deadline of their earlier text", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(
      t,
      placeId,
      "editor",
      "hours",
      { summary: "Holiday" },
      { expiresAt: 50 },
    );
    await propose(
      t,
      placeId,
      "editor",
      "hours",
      { summary: "9-5 always" },
      { observedAt: 11 },
    );
    await t.mutation(internal.placeProvenance.expireDue, {
      now: 60,
      cursor: null,
    });
    expect(await sources(t, placeId)).toMatchObject([
      { source: "editor", summary: "9-5 always", locked: true },
    ]);
  });

  it("records a deadline for a stored value sent again at the same time", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const dated = { observedAt: 12, expiresAt: 50 };
    await propose(t, placeId, "overture", "type", { kind: "coffee" });
    await propose(t, placeId, "overture", "type", { cuisine: "pasta" }, dated);
    await propose(t, placeId, "overture", "type", { kind: "coffee" }, dated);
    expect(
      await propose(t, placeId, "overture", "type", { kind: "coffee" }, dated),
    ).toEqual(["unchanged"]);
    await t.mutation(internal.placeProvenance.expireDue, {
      now: 60,
      cursor: null,
    });
    const place = await t.run((ctx) => ctx.db.get(placeId));
    expect(place?.kind).toBeUndefined();
    expect(place?.cuisine).toBeUndefined();
  });

  it("keeps an editor's cleared value locked after the rest of its group expires", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(
      t,
      placeId,
      "overture",
      "type",
      { kind: "coffee", cuisine: "pasta" },
      { expiresAt: 50 },
    );
    await t.mutation(internal.places.curate, { id: placeId, cuisine: null });
    await t.mutation(internal.placeProvenance.expireDue, {
      now: 60,
      cursor: null,
    });
    expect((await t.run((ctx) => ctx.db.get(placeId)))?.kind).toBeUndefined();
    expect(
      await propose(
        t,
        placeId,
        "overture",
        "type",
        { cuisine: "pasta" },
        { observedAt: 61 },
      ),
    ).toEqual(["refuse_locked"]);
  });

  it("does not let a delayed or repeated refresh bring back an expired value", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const price = (
      source: "overture" | "foursquare",
      priceLevel: number,
      extra: Record<string, unknown>,
    ) => propose(t, placeId, source, "price", { priceLevel }, extra);
    const stored = async () =>
      (await t.run((ctx) => ctx.db.get(placeId)))?.priceLevel;
    const licensed = { observedAt: 20, expiresAt: 30 };
    await price("overture", 2, licensed);
    await expire(t, 40);
    expect(await price("overture", 1, { observedAt: 10 })).toEqual([
      "refuse_stale_observation",
    ]);
    expect(await price("overture", 2, licensed)).toEqual([
      "refuse_stale_observation",
    ]);
    expect(await stored()).toBeUndefined();
    expect(await sources(t, placeId)).toEqual([]);
    expect(await price("overture", 3, { observedAt: 21 })).toEqual(["apply"]);
    expect(await stored()).toBe(3);
  });

  it("keeps only the source and time of an expired value", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(
      t,
      placeId,
      "official",
      "hours",
      { summary: "Mon 9-5" },
      { expiresAt: 30, sourceUrl: "https://example.com/hours" },
    );
    await expire(t, 40);
    const kept = await t.run((ctx) =>
      ctx.db.query("placeFieldExpirations").collect(),
    );
    expect(
      kept.map(({ _id, _creationTime, ...row }) => {
        expect([typeof _id, typeof _creationTime]).toEqual([
          "string",
          "number",
        ]);
        return row;
      }),
    ).toEqual([
      { placeId, field: "hours", source: "official", observedAt: 10 },
    ]);
    expect(
      await propose(t, placeId, "official", "hours", { summary: "Mon 9-5" }),
    ).toEqual(["refuse_stale_observation"]);
    expect(
      await propose(
        t,
        placeId,
        "official",
        "hours",
        { summary: "Mon 8-4" },
        { observedAt: 11 },
      ),
    ).toEqual(["apply"]);
  });

  it("lets another source fill an expired group and still refuses each source's expired value", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const price = (
      source: "overture" | "foursquare",
      priceLevel: number,
      observedAt: number,
      expiresAt: number,
    ) =>
      propose(
        t,
        placeId,
        source,
        "price",
        { priceLevel },
        { observedAt, expiresAt },
      );
    await price("overture", 2, 20, 30);
    await expire(t, 40);
    expect(await price("foursquare", 3, 15, 50)).toEqual(["apply"]);
    await expire(t, 60);
    expect(await price("overture", 2, 20, 30)).toEqual([
      "refuse_stale_observation",
    ]);
    expect(await price("foursquare", 3, 15, 50)).toEqual([
      "refuse_stale_observation",
    ]);
    expect(
      await t.run((ctx) => ctx.db.query("placeFieldExpirations").collect()),
    ).toHaveLength(2);
  });

  it("refuses a licensed value that a higher-ranked source replaced before it expired", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const overture = () =>
      propose(
        t,
        placeId,
        "overture",
        "price",
        { priceLevel: 2 },
        { observedAt: 20, expiresAt: 30 },
      );
    await overture();
    expect(
      await propose(
        t,
        placeId,
        "official",
        "price",
        { priceLevel: 3 },
        { observedAt: 12, expiresAt: 25 },
      ),
    ).toEqual(["apply"]);
    await expire(t, 40);
    expect(await overture()).toEqual(["refuse_stale_observation"]);
  });

  it("does not bring back an expired address beside a kept city", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const address = () =>
      propose(
        t,
        placeId,
        "overture",
        "address",
        { city: "Lisbon", address: "1 Rua" },
        { observedAt: 20, expiresAt: 30 },
      );
    await address();
    await expire(t, 40);
    expect(await address()).toEqual(["refuse_stale_observation"]);
    expect(
      (await t.run((ctx) => ctx.db.get(placeId)))?.address,
    ).toBeUndefined();
  });

  it.each([
    { lat: 123, lng: 237 },
    { lat: 90.01, lng: 0 },
    { lat: 0, lng: -180.01 },
    { lat: Number.NaN, lng: 0 },
    { lat: 0, lng: Number.NaN },
    { lat: Number.POSITIVE_INFINITY, lng: 0 },
    { lat: 0, lng: Number.NEGATIVE_INFINITY },
    { lat: 123 },
    { lng: 237 },
    { lat: Number.NaN },
    { lat: null, lng: 237 },
  ])("rejects the point %o before writing any group", async (point) => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await expect(
      t.mutation(internal.placeProvenance.propose, {
        placeId,
        source: "editor",
        observedAt: 20,
        groups: [
          { field: "address", address: "1 Rua" },
          { field: "point", ...point },
        ],
      }),
    ).rejects.toThrow("Point is out of range");
    const place = await t.run((ctx) => ctx.db.get(placeId));
    expect(place).toMatchObject({ lat: 38.72, lng: -9.14 });
    expect(place?.address).toBeUndefined();
    expect(await sources(t, placeId)).toEqual([]);
  });

  it("accepts a point on the bounds and a valid partial one", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    expect(
      await propose(t, placeId, "editor", "point", { lat: -90, lng: 180 }),
    ).toEqual(["apply"]);
    expect(
      await propose(
        t,
        placeId,
        "editor",
        "point",
        { lat: 40 },
        { observedAt: 11 },
      ),
    ).toEqual(["apply"]);
    expect(await t.run((ctx) => ctx.db.get(placeId))).toMatchObject({
      lat: 40,
      lng: 180,
    });
  });

  it("rejects an oversized value, list or request", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const long = "a".repeat(201);
    await expect(
      propose(t, placeId, "official", "identity", { name: long }),
    ).rejects.toThrow("too long");
    await expect(
      propose(t, placeId, "official", "identity", {
        name: "Cafe",
        aliases: [long],
      }),
    ).rejects.toThrow("too long");
    await expect(
      propose(t, placeId, "official", "attributes", {
        features: Array.from({ length: 51 }, () => "wifi"),
      }),
    ).rejects.toThrow("too long");
    await expect(
      propose(
        t,
        placeId,
        "official",
        "hours",
        {},
        {
          groups: Array.from({ length: 51 }, () => ({
            field: "hours",
            summary: "Mon",
          })),
        },
      ),
    ).rejects.toThrow("Too many groups");
  });

  it("stores a draft's new confidence or source URL and settles on a replay", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const draft = (extra: Record<string, unknown>) =>
      propose(t, placeId, "ai_draft", "attributes", { draft: ["cosy"] }, extra);
    const first = { confidence: 0.2, refreshAt: 90 };
    expect(await draft(first)).toEqual(["draft"]);
    expect(await draft(first)).toEqual(["unchanged"]);
    expect(await draft({ confidence: 0.9 })).toEqual(["draft"]);
    expect(await draft({ confidence: 0.9 })).toEqual(["unchanged"]);
    const linked = { confidence: 0.9, sourceUrl: "https://example.com/a" };
    expect(await draft(linked)).toEqual(["draft"]);
    expect(await draft({ confidence: 0.9 })).toEqual(["unchanged"]);
    expect(await sources(t, placeId)).toMatchObject([
      { confidence: 0.9, refreshAt: 90, sourceUrl: linked.sourceUrl },
    ]);
  });

  it("settles when a replay omits the refresh time and source URL already stored", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const kind = (extra: Record<string, unknown>) =>
      propose(t, placeId, "overture", "type", { kind: "coffee" }, extra);
    await kind({ refreshAt: 90, sourceUrl: "https://example.com/a" });
    expect(await kind({})).toEqual(["unchanged"]);
    expect(await kind({ refreshAt: 95 })).toEqual(["apply"]);
  });

  it("refuses an older value from a source whose newer undated one was replaced", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const price = (
      source: "overture" | "official",
      priceLevel: number,
      extra: Record<string, unknown>,
    ) => propose(t, placeId, source, "price", { priceLevel }, extra);
    await price("overture", 2, { observedAt: 20 });
    await price("official", 3, { observedAt: 22, expiresAt: 30 });
    await expire(t, 50);
    expect(
      await price("overture", 1, { observedAt: 10, expiresAt: 30 }),
    ).toEqual(["refuse_stale_observation"]);
  });

  it.each(["observedAt", "refreshAt", "expiresAt"])(
    "rejects a %s that is not a finite time",
    async (key) => {
      const t = newConvexTest();
      const placeId = await venue(t);
      for (const time of [Number.NaN, Number.POSITIVE_INFINITY])
        await expect(
          propose(
            t,
            placeId,
            "overture",
            "price",
            { priceLevel: 2 },
            { [key]: time },
          ),
        ).rejects.toThrow("Times must be finite");
    },
  );

  it.each(["expiry", "official"] as const)(
    "keeps no provider value in a review closed by %s",
    async (closer) => {
      const t = newConvexTest();
      const placeId = await venue(t);
      const price = (
        source: "overture" | "foursquare" | "official",
        priceLevel: number,
      ) =>
        propose(t, placeId, source, "price", { priceLevel }, { expiresAt: 30 });
      await price("overture", 2);
      expect(await price("foursquare", 1)).toEqual(["conflict"]);
      if (closer === "official") await price("official", 3);
      await expire(t, 50);
      const review = await t.run((ctx) =>
        ctx.db.query("placeMatchReviews").unique(),
      );
      expect(review).toMatchObject({
        status: "resolved",
        existingSource: "overture",
        proposedSource: "foursquare",
      });
      expect(review?.currentValue).toBeUndefined();
      expect(review?.proposedValue).toBeUndefined();
    },
  );

  it("closes a review and drops its values when the proposed value expires", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const price = (
      source: "overture" | "foursquare",
      priceLevel: number,
      extra: Record<string, unknown> = {},
    ) => propose(t, placeId, source, "price", { priceLevel }, extra);
    const review = () =>
      t.run((ctx) => ctx.db.query("placeMatchReviews").unique());
    await price("overture", 2);
    expect(await price("foursquare", 3, { expiresAt: 30 })).toEqual([
      "conflict",
    ]);
    await expire(t, 29);
    expect((await review())?.status).toBe("open");
    await expire(t, 30);
    const closed = await review();
    expect(closed?.status).toBe("resolved");
    expect(closed?.currentValue).toBeUndefined();
    expect(closed?.proposedValue).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(placeId)))?.priceLevel).toBe(2);
    expect(await price("foursquare", 3, { expiresAt: 30 })).toEqual([
      "refuse_stale_observation",
    ]);
    expect(await price("overture", 1, { observedAt: 11 })).toEqual(["apply"]);
  });

  it("keeps a proposal's deadline until the same source sends a new one", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const price = (
      source: "overture" | "foursquare",
      priceLevel: number,
      extra: Record<string, unknown> = {},
    ) => propose(t, placeId, source, "price", { priceLevel }, extra);
    const review = () =>
      t.run((ctx) => ctx.db.query("placeMatchReviews").unique());
    await price("overture", 2);
    await price("foursquare", 3, { expiresAt: 30 });
    await price("foursquare", 3, { observedAt: 11, expiresAt: 50 });
    await expire(t, 40);
    expect((await review())?.status).toBe("open");
    await price("foursquare", 4, { observedAt: 12 });
    await expire(t, 50);
    const closed = await review();
    expect(closed?.status).toBe("resolved");
    expect(closed?.proposedValue).toBeUndefined();
  });

  it.each([
    ["has none", undefined, 30],
    ["has a later one", 500, 30],
    ["has an earlier one", 30, 500],
    ["has one and the resend is undated", 30, undefined],
  ])(
    "applies the stored source's deadline during a conflict when the value %s",
    async (_, first, resent) => {
      const t = newConvexTest();
      const placeId = await venue(t);
      const price = (
        source: "overture" | "foursquare",
        priceLevel: number,
        observedAt: number,
        expiresAt?: number,
      ) =>
        propose(
          t,
          placeId,
          source,
          "price",
          { priceLevel },
          { observedAt, ...(expiresAt === undefined ? {} : { expiresAt }) },
        );
      const stored = async () =>
        (await t.run((ctx) => ctx.db.get(placeId)))?.priceLevel;
      await price("overture", 2, 10, first);
      await price("foursquare", 3, 11);
      expect(await price("overture", 2, 12, resent)).toEqual([
        "refuse_pending_conflict",
      ]);
      expect(await stored()).toBe(2);
      await expire(t, 40);
      expect(await stored()).toBeUndefined();
      expect(await price("overture", 2, 12, resent)).toEqual([
        "refuse_stale_observation",
      ]);
      expect(await price("overture", 2, 13)).toEqual(["apply"]);
    },
  );

  it("does not date a stored value from an older or different refresh during a conflict", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(t, placeId, "overture", "price", { priceLevel: 2 });
    await propose(t, placeId, "foursquare", "price", { priceLevel: 3 });
    for (const [priceLevel, observedAt] of [
      [2, 9],
      [4, 12],
    ])
      await propose(
        t,
        placeId,
        "overture",
        "price",
        { priceLevel },
        { observedAt, expiresAt: 30 },
      );
    await expire(t, 40);
    expect((await t.run((ctx) => ctx.db.get(placeId)))?.priceLevel).toBe(2);
  });

  it("applies the stored source's deadline to hours during a conflict", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const hours = (
      source: "overture" | "foursquare",
      summary: string,
      extra: Record<string, unknown> = {},
    ) => propose(t, placeId, source, "hours", { summary }, extra);
    await hours("overture", "Mon-Fri");
    await hours("foursquare", "Mon-Sat");
    await hours("overture", "Mon-Fri", { observedAt: 12, expiresAt: 30 });
    await expire(t, 40);
    expect(await sources(t, placeId)).toEqual([]);
  });

  it("drops a proposal's source URL when the next proposal has none", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const price = (priceLevel: number, extra: Record<string, unknown>) =>
      propose(t, placeId, "foursquare", "price", { priceLevel }, extra);
    const review = () =>
      t.run((ctx) => ctx.db.query("placeMatchReviews").unique());
    await propose(t, placeId, "overture", "price", { priceLevel: 2 });
    await price(3, { sourceUrl: "https://example.com/a" });
    expect((await review())?.sourceUrl).toBe("https://example.com/a");
    await price(4, { observedAt: 11 });
    const updated = await review();
    expect(updated?.proposedValue).toBe("price: priceLevel=4");
    expect(updated?.sourceUrl).toBeUndefined();
    await price(4, { observedAt: 12, sourceUrl: "https://example.com/b" });
    expect((await review())?.sourceUrl).toBe("https://example.com/b");
  });

  it.each(["observedAt", "refreshAt", "expiresAt"])(
    "rejects a negative %s before writing anything",
    async (key) => {
      const t = newConvexTest();
      const placeId = await venue(t);
      await propose(t, placeId, "overture", "price", { priceLevel: 2 });
      for (const source of ["overture", "foursquare"] as const)
        await expect(
          propose(
            t,
            placeId,
            source,
            "price",
            { priceLevel: 3 },
            { [key]: -1 },
          ),
        ).rejects.toThrow("Times must be finite and not negative");
      const { place, reviews } = await t.run(async (ctx) => ({
        place: await ctx.db.get(placeId),
        reviews: await ctx.db.query("placeMatchReviews").collect(),
      }));
      expect(place?.priceLevel).toBe(2);
      expect(reviews).toEqual([]);
    },
  );

  it("expires a stored value and a proposal whose deadline is zero", async () => {
    const t = newConvexTest();
    const stored = await venue(t, "A");
    const disputed = await venue(t, "B");
    const dated = { expiresAt: 20 };
    await propose(t, stored, "overture", "price", { priceLevel: 2 }, dated);
    await propose(t, disputed, "overture", "price", { priceLevel: 2 });
    await propose(t, disputed, "foursquare", "price", { priceLevel: 3 }, dated);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("placeFieldSources").collect())
        if (row.expiresAt !== undefined)
          await ctx.db.patch(row._id, { expiresAt: 0 });
      for (const row of await ctx.db.query("placeMatchReviews").collect())
        await ctx.db.patch(row._id, { proposedExpiresAt: 0 });
    });
    await expire(t, 0);
    expect(
      (await t.run((ctx) => ctx.db.get(stored)))?.priceLevel,
    ).toBeUndefined();
    expect(
      await t.run((ctx) => ctx.db.query("placeMatchReviews").unique()),
    ).toMatchObject({ status: "resolved" });
  });

  it.each([
    ["a higher-ranked source", "official"],
    ["the stored value expiring", "stored expiry"],
    ["the proposed value expiring", "proposed expiry"],
  ] as const)(
    "refuses a proposal sent again after %s closed its review",
    async (_, closer) => {
      const t = newConvexTest();
      const placeId = await venue(t);
      const price = (
        source: "overture" | "foursquare" | "official",
        priceLevel: number,
        observedAt: number,
        expiresAt: number,
      ) =>
        propose(
          t,
          placeId,
          source,
          "price",
          { priceLevel },
          { observedAt, expiresAt },
        );
      const level = async () =>
        (await t.run((ctx) => ctx.db.get(placeId)))?.priceLevel;
      await price("overture", 2, 10, closer === "proposed expiry" ? 35 : 25);
      expect(await price("foursquare", 4, 20, 30)).toEqual(["conflict"]);
      if (closer === "official")
        expect(await price("official", 3, 22, 25)).toEqual(["apply"]);
      for (const now of [25, 30, 40, 40]) {
        await expire(t, now);
        for (const observedAt of [19, 20])
          if (now >= 30)
            expect(await price("foursquare", 4, observedAt, 30)).toEqual([
              "refuse_stale_observation",
            ]);
      }
      expect(await level()).toBeUndefined();
      const review = await t.run((ctx) =>
        ctx.db.query("placeMatchReviews").unique(),
      );
      expect(review?.status).toBe("resolved");
      expect(review?.currentValue).toBeUndefined();
      expect(review?.proposedValue).toBeUndefined();
      const [kept] = await t.run((ctx) =>
        ctx.db
          .query("placeFieldExpirations")
          .withIndex("by_place_and_field_and_source", (q) =>
            q
              .eq("placeId", placeId)
              .eq("field", "price")
              .eq("source", "foursquare"),
          )
          .collect(),
      );
      expect(kept).toEqual({
        _id: expect.any(String),
        _creationTime: expect.any(Number),
        placeId,
        field: "price",
        source: "foursquare",
        observedAt: 20,
      });
      expect(await price("foursquare", 4, 21, 60)).toEqual(["apply"]);
      expect(await level()).toBe(4);
    },
  );

  it.each(["Mon-Sat", "Mon-Fri"])(
    "refuses a proposal sent again after an editor set %s and it expired",
    async (chosen) => {
      const t = newConvexTest();
      const placeId = await venue(t);
      const hours = (
        source: "editor" | "overture" | "foursquare",
        summary: string,
        observedAt: number,
        expiresAt?: number,
      ) =>
        propose(
          t,
          placeId,
          source,
          "hours",
          { summary },
          { observedAt, expiresAt },
        );
      await hours("overture", "Mon-Fri", 10, 25);
      expect(await hours("foursquare", "Daily", 20, 30)).toEqual(["conflict"]);
      expect(await hours("editor", chosen, 22, 25)).toEqual(["apply"]);
      await expire(t, 25);
      await expire(t, 40);
      expect(await sources(t, placeId)).toEqual([]);
      expect(await hours("foursquare", "Daily", 20, 30)).toEqual([
        "refuse_stale_observation",
      ]);
      expect(await sources(t, placeId)).toEqual([]);
      expect(await hours("foursquare", "Daily", 41, 60)).toEqual(["apply"]);
    },
  );

  it("keeps a proposal's deadline when the same observation is sent again without it", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const price = (
      source: "overture" | "foursquare",
      priceLevel: number,
      extra: Record<string, unknown> = {},
    ) => propose(t, placeId, source, "price", { priceLevel }, extra);
    await price("overture", 2);
    await price("foursquare", 3, { expiresAt: 30 });
    await price("foursquare", 3);
    await expire(t, 30);
    expect(
      await t.run((ctx) => ctx.db.query("placeMatchReviews").unique()),
    ).toMatchObject({ status: "resolved" });
  });

  it("is not done while more expired proposals are waiting", async () => {
    const t = newConvexTest();
    for (const name of ["A", "B", "C"]) {
      const placeId = await venue(t, name);
      await propose(t, placeId, "overture", "price", { priceLevel: 2 });
      await propose(
        t,
        placeId,
        "foursquare",
        "price",
        { priceLevel: 3 },
        { expiresAt: 30 },
      );
    }
    let cursor: string | null = null;
    const done: boolean[] = [];
    for (let run = 0; run < 5 && done.at(-1) !== true; run++) {
      const report: { done: boolean; continueCursor: string } =
        await t.mutation(internal.placeProvenance.expireDue, {
          now: 40,
          cursor,
          limit: 2,
        });
      done.push(report.done);
      cursor = report.continueCursor;
    }
    expect(done).toEqual([false, true]);
    const reviews = await t.run((ctx) =>
      ctx.db.query("placeMatchReviews").collect(),
    );
    expect(reviews.map(({ status }) => status)).toEqual([
      "resolved",
      "resolved",
      "resolved",
    ]);
  });

  it("does not carry a dated AI draft past its deadline", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(
      t,
      placeId,
      "ai_draft",
      "attributes",
      { draft: ["romantic"] },
      { expiresAt: 50 },
    );
    expect((await sources(t, placeId))[0]?.expiresAt).toBe(50);
    await propose(t, placeId, "overture", "attributes", { features: ["wifi"] });
    expect((await sources(t, placeId))[0]?.draft).toBeUndefined();
  });

  it("does not rewrite provenance when a catalog import repeats", async () => {
    vi.useRealTimers();
    const t = newConvexTest();
    const cafe = {
      overtureId: "overture-a",
      name: "Cafe",
      city: "Lisbon",
      lat: 38.72,
      lng: -9.14,
      kind: "coffee" as const,
    };
    const rows = () =>
      t.run((ctx) => ctx.db.query("placeFieldSources").collect());
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [cafe],
    });
    const before = await rows();
    expect(before).toHaveLength(4);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await t.mutation(internal.places.storeCatalog, {
      release: OVERTURE_RELEASE,
      places: [cafe],
    });
    expect(await rows()).toEqual(before);
  });

  it("does not claim or expire a legacy value the source never supplied", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await t.run((ctx) => ctx.db.patch(placeId, { address: "Old" }));
    expect(
      await propose(
        t,
        placeId,
        "overture",
        "address",
        { city: "Lisbon", neighborhood: "Alfama" },
        { observedAt: 2, expiresAt: 5 },
      ),
    ).toEqual(["refuse_unattributed"]);
    await t.mutation(internal.placeProvenance.expireDue, {
      now: 10,
      cursor: null,
    });
    const place = await t.run((ctx) => ctx.db.get(placeId));
    expect(place?.address).toBe("Old");
    expect(place?.neighborhood).toBeUndefined();
    expect(await sources(t, placeId)).toEqual([]);
  });

  it("leases a due field that sorts after many fields that are not due", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 30; i++)
        await ctx.db.insert("placeFieldSources", {
          placeId,
          field: `text:a${String.fromCharCode(97 + (i % 26))}${i < 26 ? "" : "a"}`,
          source: "official",
          observedAt: 1,
          refreshAt: 1000,
        });
      await ctx.db.insert("placeFieldSources", {
        placeId,
        field: "text:zu",
        source: "official",
        observedAt: 1,
        refreshAt: 10,
      });
    });
    expect(
      await t.mutation(internal.placeProvenance.leaseDue, { now: 100 }),
    ).toEqual([{ placeId, fields: ["text:zu"] }]);
    expect(
      await t.mutation(internal.placeProvenance.leaseDue, { now: 100 }),
    ).toEqual([]);
  });

  it("leases a due refresh once and keeps a manual edit made while it is held", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(
      t,
      placeId,
      "overture",
      "identity",
      { name: "Cafe" },
      { observedAt: 1, refreshAt: 10 },
    );
    const first = await t.mutation(internal.placeProvenance.leaseDue, {
      now: 10,
    });
    expect(first).toEqual([{ placeId, fields: ["identity"] }]);
    expect(
      await t.mutation(internal.placeProvenance.leaseDue, { now: 10 }),
    ).toEqual([]);
    await propose(
      t,
      placeId,
      "editor",
      "identity",
      { name: "Edited" },
      { observedAt: 12 },
    );
    expect(
      await propose(
        t,
        placeId,
        "overture",
        "identity",
        { name: "Imported" },
        { observedAt: 11 },
      ),
    ).toEqual(["refuse_locked"]);
    const place = await t.run((ctx) => ctx.db.get(placeId));
    expect(place?.name).toBe("Edited");
    const held = await venue(t, "Held");
    await propose(
      t,
      held,
      "overture",
      "price",
      { priceLevel: 1 },
      { observedAt: 1, refreshAt: 10 },
    );
    await t.mutation(internal.placeProvenance.leaseDue, { now: 10 });
    const later = await t.mutation(internal.placeProvenance.leaseDue, {
      now: 10 + 10 * 60 * 1000,
    });
    expect(later).toEqual([{ placeId: held, fields: ["price"] }]);
  });

  it("does not let a retired reference or an AI draft change the venue", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await propose(
      t,
      placeId,
      "overture",
      "type",
      { type: "cafe" },
      { observedAt: 3 },
    );
    await t.run(async (ctx) => {
      const refs = await ctx.db.query("placeProviderRefs").collect();
      for (const ref of refs) await ctx.db.patch(ref._id, { state: "retired" });
    });
    expect(
      await propose(
        t,
        placeId,
        "overture",
        "type",
        { type: "bar" },
        { observedAt: 4 },
      ),
    ).toEqual(["refuse_retired_reference"]);
    expect(
      await propose(
        t,
        placeId,
        "ai_draft",
        "attributes",
        {},
        {
          observedAt: 4,
          groups: [{ field: "attributes", draft: ["romantic"] }],
        },
      ),
    ).toEqual(["draft"]);
    const place = await t.run((ctx) => ctx.db.get(placeId));
    expect(place?.type).toBe("cafe");
    expect(place?.features).toBeUndefined();
    const draft = (await sources(t, placeId)).find(
      (row) => row.field === "attributes",
    );
    expect(draft).toMatchObject({ source: "ai_draft", draft: ["romantic"] });
  });
});
