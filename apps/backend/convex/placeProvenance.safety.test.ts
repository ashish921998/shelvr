import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { Provider } from "./model/placeRefFields";
import { newConvexTest } from "./test.setup";

type Backend = ReturnType<typeof newConvexTest>;
type Source = "editor" | "official" | "overture" | "foursquare";

const NOW = Date.UTC(2026, 11, 22);
const DAY = 24 * 60 * 60 * 1000;
const NOVEMBER = "2026-11-18.0";
const DECEMBER = "2026-12-16.0";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

async function attach(
  t: Backend,
  placeId: Id<"places">,
  provider: Provider,
  ref: string,
  state: "active" | "retired" = "active",
) {
  await t.run((ctx) =>
    ctx.db.insert("placeProviderRefs", {
      placeId,
      provider,
      ref,
      state,
      matchedBy: "import",
      matchedAt: 1,
    }),
  );
}

async function venue(t: Backend, name = "Cafe") {
  const placeId = await t.run((ctx) =>
    ctx.db.insert("places", {
      name,
      city: "Lisbon",
      lat: 38.72,
      lng: -9.14,
      status: "live",
      addedAt: 1,
    }),
  );
  await attach(t, placeId, "overture", `overture-${name}`);
  await attach(t, placeId, "foursquare", `foursquare-${name}`);
  return placeId;
}

const price = (
  t: Backend,
  placeId: Id<"places">,
  source: Source,
  priceLevel: number,
  observedAt: number,
  extra: { expiresAt?: number; ref?: string } = {},
) =>
  t.mutation(internal.placeProvenance.propose, {
    placeId,
    source,
    observedAt,
    ...(source === "overture" || source === "foursquare"
      ? { ref: `${source}-Cafe` }
      : {}),
    groups: [{ field: "price", priceLevel }],
    ...extra,
  });

const level = async (t: Backend, placeId: Id<"places">) =>
  (await t.run((ctx) => ctx.db.get(placeId)))?.priceLevel;

const history = (t: Backend) =>
  t.run((ctx) => ctx.db.query("placeFieldExpirations").collect());

describe("an observation that is already past its deadline", () => {
  it.each([
    ["before now", NOW - 1],
    ["exactly now", NOW],
  ])(
    "is refused on first delivery when it expired %s",
    async (_, expiresAt) => {
      const t = newConvexTest();
      const placeId = await venue(t);
      expect(
        await price(t, placeId, "official", 2, NOW - DAY, { expiresAt }),
      ).toEqual(["refuse_expired_observation"]);
      expect(await level(t, placeId)).toBeUndefined();
    },
  );

  it("does not come back when it is sent again without the deadline", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await price(t, placeId, "official", 2, NOW - DAY, { expiresAt: NOW - 1 });
    expect(await price(t, placeId, "official", 2, NOW - DAY)).toEqual([
      "refuse_stale_observation",
    ]);
    expect(await price(t, placeId, "official", 3, NOW)).toEqual(["apply"]);
    expect(await level(t, placeId)).toBe(3);
  });

  it("is refused for a group that keeps no deadline", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    expect(
      await t.mutation(internal.placeProvenance.propose, {
        placeId,
        source: "official",
        observedAt: NOW - DAY,
        expiresAt: NOW - 1,
        groups: [
          { field: "identity", name: "Late" },
          { field: "point", lat: 1, lng: 1 },
        ],
      }),
    ).toEqual(["refuse_expired_observation", "refuse_expired_observation"]);
    expect(await t.run((ctx) => ctx.db.get(placeId))).toMatchObject({
      name: "Cafe",
      lat: 38.72,
    });
  });
});

describe("a licensed observation that was refused", () => {
  it("cannot return undated after a newer proposal in the same review outranks it", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await price(t, placeId, "overture", 1, NOW - 5 * DAY);
    await price(t, placeId, "foursquare", 2, NOW - 2 * DAY);
    expect(
      await price(t, placeId, "foursquare", 3, NOW - 3 * DAY, {
        expiresAt: NOW + 10,
      }),
    ).toEqual(["refuse_stale_observation"]);
    expect(await history(t)).toMatchObject([
      { placeId, source: "foursquare", observedAt: NOW - 3 * DAY },
    ]);
  });

  it("cannot return undated once the stronger value is gone", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await price(t, placeId, "official", 1, NOW - DAY, { expiresAt: NOW + 10 });
    expect(
      await price(t, placeId, "foursquare", 4, NOW - DAY, {
        expiresAt: NOW + 20,
      }),
    ).toEqual(["refuse_weaker_source"]);
    vi.setSystemTime(NOW + 15);
    await t.mutation(internal.placeProvenance.expireDue, {
      now: NOW + 15,
      cursor: null,
    });
    expect(await level(t, placeId)).toBeUndefined();
    expect(await price(t, placeId, "foursquare", 4, NOW - DAY)).toEqual([
      "refuse_stale_observation",
    ]);
    expect(await level(t, placeId)).toBeUndefined();
    expect(await price(t, placeId, "foursquare", 4, NOW)).toEqual(["apply"]);
  });

  it("is remembered when it only repeats another source's value", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await price(t, placeId, "overture", 2, NOW - DAY);
    expect(
      await price(t, placeId, "foursquare", 2, NOW - DAY, {
        expiresAt: NOW + 20,
      }),
    ).toEqual(["unchanged"]);
    await price(t, placeId, "overture", 3, NOW);
    expect(await price(t, placeId, "foursquare", 2, NOW - DAY)).toEqual([
      "refuse_stale_observation",
    ]);
    expect(
      await t.run((ctx) => ctx.db.query("placeMatchReviews").collect()),
    ).toEqual([]);
  });

  it("writes its memory once however often it is sent", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await price(t, placeId, "editor", 1, NOW - DAY);
    const send = () =>
      price(t, placeId, "official", 2, NOW - DAY, { expiresAt: NOW + 20 });
    await send();
    const before = await history(t);
    expect(before).toHaveLength(1);
    await send();
    expect(await history(t)).toEqual(before);
  });

  it("leaves no memory when it had no deadline", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await price(t, placeId, "editor", 1, NOW - DAY);
    await price(t, placeId, "official", 2, NOW - DAY);
    expect(await history(t)).toEqual([]);
  });
});

describe("values that share one group deadline", () => {
  it("all clear at the earliest one, and a newer observation refills them", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    const type = (
      values: { kind?: "coffee" | "food"; cuisine?: "coffee" | "pasta" },
      observedAt: number,
      expiresAt?: number,
    ) =>
      t.mutation(internal.placeProvenance.propose, {
        placeId,
        source: "official",
        observedAt,
        ...(expiresAt === undefined ? {} : { expiresAt }),
        groups: [{ field: "type", ...values }],
      });
    await type({ kind: "coffee" }, NOW - DAY, NOW + 10);
    await type({ cuisine: "coffee" }, NOW - DAY, NOW + 90);
    const expire = async (now: number) => {
      vi.setSystemTime(now);
      await t.mutation(internal.placeProvenance.expireDue, {
        now,
        cursor: null,
      });
      return await t.run((ctx) => ctx.db.get(placeId));
    };
    expect(await expire(NOW + 9)).toMatchObject({
      kind: "coffee",
      cuisine: "coffee",
    });
    const cleared = await expire(NOW + 10);
    expect(cleared?.kind).toBeUndefined();
    expect(cleared?.cuisine).toBeUndefined();
    expect(await type({ cuisine: "coffee" }, NOW - DAY, NOW + 90)).toEqual([
      "refuse_stale_observation",
    ]);
    expect(await type({ cuisine: "coffee" }, NOW, NOW + 90)).toEqual(["apply"]);
  });
});

describe("provider authority", () => {
  it.each(["nobody", "old"])(
    "remembers a dated value refused for its reference (%s) until a newer one arrives",
    async (ref) => {
      const t = newConvexTest();
      const placeId = await venue(t);
      await attach(t, placeId, "overture", "old", "retired");
      const time = NOW - DAY;
      const expiresAt = NOW + DAY;
      await price(t, placeId, "overture", 4, time, { ref, expiresAt });
      for (const deadline of [{}, { expiresAt }])
        expect(await price(t, placeId, "overture", 4, time, deadline)).toEqual([
          "refuse_stale_observation",
        ]);
      expect(await level(t, placeId)).toBeUndefined();
      expect(
        await price(t, placeId, "overture", 2, time + 1, { expiresAt }),
      ).toEqual(["apply"]);
    },
  );

  it.each(["overture", "foursquare"] as const)(
    "comes from the venue's stored %s reference, not from the caller",
    async (source) => {
      const t = newConvexTest();
      const placeId = await venue(t);
      const other = await venue(t, "Other");
      await attach(t, placeId, source, "old", "retired");
      const attempt = (ref?: string) =>
        price(t, placeId, source, 2, NOW, { ref });
      expect(await attempt("old")).toEqual(["refuse_retired_reference"]);
      for (const ref of [undefined, "nobody", `${source}-Other`])
        expect(await attempt(ref)).toEqual(["refuse_unverified_reference"]);
      expect(await level(t, placeId)).toBeUndefined();
      expect(await level(t, other)).toBeUndefined();
      expect(await attempt(`${source}-Cafe`)).toEqual(["apply"]);
    },
  );

  it("ends in the transaction after the reference is retired", async () => {
    const t = newConvexTest();
    const placeId = await venue(t);
    await price(t, placeId, "overture", 2, NOW - DAY);
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("placeProviderRefs")
        .withIndex("by_provider_and_ref", (q) =>
          q.eq("provider", "overture").eq("ref", "overture-Cafe"),
        )
        .unique();
      if (row) await ctx.db.patch(row._id, { state: "retired" });
    });
    expect(await price(t, placeId, "overture", 3, NOW)).toEqual([
      "refuse_retired_reference",
    ]);
    expect(await level(t, placeId)).toBe(2);
  });

  it("refuses an id that two venues claim", async () => {
    const t = newConvexTest();
    const twins = await t.run(async (ctx) => {
      const row = {
        name: "Twin",
        city: "Lisbon",
        lat: 38.72,
        lng: -9.14,
        overtureId: "shared",
        status: "catalog" as const,
        addedAt: 1,
      };
      return [
        await ctx.db.insert("places", row),
        await ctx.db.insert("places", row),
      ];
    });
    for (const placeId of twins)
      expect(
        await price(t, placeId, "overture", 2, NOW, { ref: "shared" }),
      ).toEqual(["refuse_unverified_reference"]);
  });
});

describe("catalog batch size", () => {
  const batch = (count: number, name: string, apple: boolean) =>
    Array.from({ length: count }, (_, i) => ({
      overtureId: `o-${i}`,
      name: `${name} ${i}`,
      city: name,
      lat: 38 + i / 100 + (name === "New" ? 0.0001 : 0),
      lng: -9,
      kind: name === "New" ? ("food" as const) : ("coffee" as const),
      ...(apple ? { appleId: `a-${i}` } : {}),
    }));

  const forgetReleases = (t: Backend) =>
    t.run(async (ctx) => {
      for (const row of await ctx.db.query("placeProviderRefs").collect())
        await ctx.db.patch(row._id, { newestRelease: undefined });
    });

  it.each([
    [100, false],
    [50, true],
  ])("fits %i changed places in one transaction", async (count, apple) => {
    const t = newConvexTest({ transactionLimits: true });
    const store = (release: string, name: string) =>
      t.mutation(internal.places.storeCatalog, {
        release,
        places: batch(count, name, apple),
      });
    expect(await store(NOVEMBER, "Old")).toMatchObject({ added: count });
    await forgetReleases(t);
    expect(await store(DECEMBER, "New")).toMatchObject({
      existing: count,
    });
  });

  it("fits 50 merges in one transaction", async () => {
    const t = newConvexTest({ transactionLimits: true });
    await t.mutation(internal.places.storeCatalog, {
      release: NOVEMBER,
      places: batch(50, "Old", false),
    });
    await forgetReleases(t);
    await t.mutation(internal.places.store, {
      city: "Old",
      places: batch(50, "Old", true).map(({ appleId = "", lat, lng }) => ({
        name: "Picked",
        appleId,
        lat,
        lng,
      })),
    });
    expect(
      await t.mutation(internal.places.storeCatalog, {
        release: DECEMBER,
        places: batch(50, "Old", true),
      }),
    ).toEqual({ added: 0, existing: 50, conflicts: 0 });
  });

  it("counts a place with an Apple id twice", async () => {
    const t = newConvexTest();
    await expect(
      t.mutation(internal.places.storeCatalog, {
        release: DECEMBER,
        places: batch(51, "Old", true),
      }),
    ).rejects.toThrow("too large");
  });
});

describe("catalog releases", () => {
  const cafe = {
    overtureId: "o-1",
    name: "Cafe",
    city: "Lisbon",
    lat: 38.72,
    lng: -9.14,
    kind: "coffee" as const,
  };
  const store = (t: Backend, release: string, place: Partial<typeof cafe>) =>
    t.mutation(internal.places.storeCatalog, {
      release,
      places: [{ ...cafe, ...place }],
    });
  const stored = (t: Backend) =>
    t.run((ctx) => ctx.db.query("places").unique());

  it("does not let an older release overwrite a newer one", async () => {
    const t = newConvexTest();
    await store(t, DECEMBER, { name: "New Cafe", lat: 38.73 });
    await store(t, NOVEMBER, { name: "Old Cafe", lat: 38.71 });
    expect(await stored(t)).toMatchObject({ name: "New Cafe", lat: 38.73 });
  });

  it("remembers a newer release that changed nothing", async () => {
    const t = newConvexTest();
    await store(t, "2026-10-21.0", {});
    await store(t, DECEMBER, {});
    await store(t, NOVEMBER, { name: "Skipped Cafe" });
    expect(await stored(t)).toMatchObject({ name: "Cafe" });
  });

  it("orders a patch release after the release it fixes", async () => {
    const t = newConvexTest();
    await store(t, "2026-09-23.1", { name: "Fixed" });
    await store(t, "2026-09-23.0", { name: "Broken" });
    expect(await stored(t)).toMatchObject({ name: "Fixed" });
  });

  it.each(["latest", "2026-02-30.0", "2026-12-16", "", "2027-01-20.0"])(
    "refuses the release %j before writing",
    async (release) => {
      const t = newConvexTest();
      await expect(store(t, release, {})).rejects.toThrow("release");
      expect(await stored(t)).toBeNull();
    },
  );
});

describe("merging two venues", () => {
  const pair = { overtureId: "o-1", appleId: "a-1" };
  const setup = async (t: Backend) => {
    const [curated, catalog] = await t.run(async (ctx) => {
      const row = { name: "Cafe", city: "Lisbon", lat: 38.72, lng: -9.14 };
      return [
        await ctx.db.insert("places", {
          ...row,
          appleId: pair.appleId,
          status: "live",
          addedAt: 1,
        }),
        await ctx.db.insert("places", {
          ...row,
          overtureId: pair.overtureId,
          source: "overture",
          status: "catalog",
          addedAt: 1,
        }),
      ];
    });
    await attach(t, catalog, "foursquare", "f-1");
    return { curated, catalog };
  };
  const before = Date.parse("2026-12-16");
  const merge = (t: Backend) =>
    t.mutation(internal.places.storeCatalog, {
      release: DECEMBER,
      places: [
        {
          ...pair,
          name: "Cafe",
          city: "Lisbon",
          lat: 38.72,
          lng: -9.14,
          kind: "coffee",
        },
      ],
    });

  it("keeps an expired value from returning through the surviving venue", async () => {
    const t = newConvexTest();
    const { curated, catalog } = await setup(t);
    await price(t, catalog, "official", 3, NOW - DAY, { expiresAt: NOW + 1 });
    await t.mutation(internal.placeProvenance.expireDue, {
      now: NOW + 1,
      cursor: null,
    });
    expect(await merge(t)).toMatchObject({ existing: 1, conflicts: 0 });
    expect(await price(t, curated, "official", 3, NOW - DAY)).toEqual([
      "refuse_stale_observation",
    ]);
    expect(await price(t, curated, "official", 3, NOW)).toEqual(["apply"]);
  });

  it("keeps a live deadline's value from returning undated", async () => {
    const t = newConvexTest();
    const { curated, catalog } = await setup(t);
    await price(t, catalog, "official", 3, NOW - DAY, { expiresAt: NOW + 9 });
    await merge(t);
    expect(await price(t, curated, "official", 3, NOW - DAY)).toEqual([
      "refuse_stale_observation",
    ]);
  });

  it("closes the losing venue's conflicts and keeps a licensed proposal's limit", async () => {
    const t = newConvexTest();
    const { curated, catalog } = await setup(t);
    await price(t, catalog, "overture", 2, before, { ref: "o-1" });
    expect(
      await price(t, catalog, "foursquare", 4, before, {
        ref: "f-1",
        expiresAt: NOW + 9,
      }),
    ).toEqual(["conflict"]);
    await merge(t);
    const review = await t.run((ctx) =>
      ctx.db.query("placeMatchReviews").unique(),
    );
    expect(review?.status).toBe("resolved");
    expect(review?.proposedValue).toBeUndefined();
    expect(
      await price(t, curated, "foursquare", 4, before, { ref: "f-1" }),
    ).toEqual(["refuse_stale_observation"]);
  });

  it("lets an undated proposal nobody reviewed reach the surviving venue again", async () => {
    const t = newConvexTest();
    const { curated, catalog } = await setup(t);
    const send = (placeId: Id<"places">, source: Source, value: number) =>
      price(t, placeId, source, value, before, {
        ref: source === "overture" ? "o-1" : "f-1",
      });
    await send(catalog, "overture", 2);
    expect(await send(catalog, "foursquare", 4)).toEqual(["conflict"]);
    await merge(t);
    expect(await send(curated, "overture", 2)).toEqual(["apply"]);
    expect(await send(curated, "foursquare", 4)).toEqual(["conflict"]);
  });

  it("keeps the later time when both venues remember the source", async () => {
    const t = newConvexTest();
    const { curated, catalog } = await setup(t);
    const remember = (placeId: Id<"places">, observedAt: number) =>
      t.run((ctx) =>
        ctx.db.insert("placeFieldExpirations", {
          placeId,
          field: "price",
          source: "official",
          observedAt,
        }),
      );
    await remember(curated, NOW - 5);
    await remember(catalog, NOW - 9);
    await merge(t);
    const kept = (await history(t)).filter((row) => row.placeId === curated);
    expect(kept.map((row) => row.observedAt)).toEqual([NOW - 5]);
  });
});
