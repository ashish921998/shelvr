import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setProviderRef } from "./model/providerRefs";
import {
  attach,
  cafe,
  everything,
  preview,
} from "./placeImportPreview.test.helpers";
import { insertPlace } from "./placeRefs.test.helpers";
import { newConvexTest, type TestBackend } from "./test.setup";

const OCTOBER = "2026-10-01.0";
const NOVEMBER = "2026-11-18.0";
const DECEMBER = "2026-12-16.0";
const IMPORTED_AT = Date.UTC(2026, 11, 20, 10, 30);

const venue = {
  name: "Lisbon Cafe",
  overtureId: "o1",
  city: "Lisbon",
  lat: 38.72,
  lng: -9.14,
  kind: "coffee" as const,
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  vi.useRealTimers();
});

const send = (
  t: TestBackend,
  release: string,
  fields: Partial<typeof venue> & { appleId?: string } = {},
) =>
  t.mutation(internal.places.storeCatalog, {
    release,
    places: [{ ...venue, ...fields }],
  });

const curate = (t: TestBackend, name: string, appleId: string, lat = 41.15) =>
  t.mutation(internal.places.store, {
    city: "Porto",
    places: [{ name, appleId, lat, lng: -8.61 }],
  });

const only = async (t: TestBackend) => {
  const [place] = (await everything(t)).places;
  if (!place) throw new Error("No venue");
  return place;
};

const mirrored = (t: TestBackend) =>
  t.run((ctx) =>
    ctx.db.insert("places", {
      ...venue,
      source: "overture",
      status: "catalog",
      addedAt: IMPORTED_AT,
    }),
  );

const ownEveryFact = (t: TestBackend, placeId: Id<"places">) =>
  t.mutation(internal.placeProvenance.propose, {
    placeId,
    source: "editor",
    observedAt: 1,
    groups: [
      { field: "identity", name: "Chosen" },
      { field: "point", lat: 38.7, lng: -9.1 },
      { field: "address", city: "Lisbon" },
      { field: "type", kind: "food" },
    ],
  });

describe("an older catalog release", () => {
  it.each([false, true])(
    "cannot change provider ownership, second venue %s",
    async (other) => {
      const t = newConvexTest();
      await send(t, "2026-11-01.0");
      if (other) await curate(t, "Porto Cafe", "a1");
      const before = await everything(t);
      expect(
        await send(t, OCTOBER, { appleId: "a1", name: "Old Cafe" }),
      ).toEqual({ added: 0, existing: 0, conflicts: 0, stale: 1 });
      expect(await everything(t)).toEqual(before);
    },
  );

  it("cannot open a review", async () => {
    const t = newConvexTest();
    await send(t, NOVEMBER, { appleId: "a1" });
    const before = await everything(t);
    await send(t, OCTOBER, { appleId: "a2" });
    await send(t, OCTOBER, { overtureId: "o2", appleId: "a1" });
    expect(await everything(t)).toEqual(before);
  });

  it("cannot open a review through an Apple id that two venues share", async () => {
    const t = newConvexTest();
    await insertPlace(t, "One", { appleId: "a1" });
    await insertPlace(t, "Two", { appleId: "a1" });
    await send(t, NOVEMBER);
    const before = await everything(t);
    expect(await send(t, OCTOBER, { appleId: "a1" })).toMatchObject({
      conflicts: 0,
      stale: 1,
    });
    expect(await everything(t)).toEqual(before);
  });

  it("cannot change a venue that a newer release was merged into", async () => {
    const t = newConvexTest();
    await send(t, NOVEMBER);
    await curate(t, "Cafe", "a1", 38.72);
    expect(await send(t, DECEMBER, { appleId: "a1" })).toMatchObject({
      existing: 1,
    });
    const before = await everything(t);
    expect(before.places.filter((row) => row.mergedInto)).toHaveLength(1);
    for (const appleId of [undefined, "a1", "a2"])
      expect(await send(t, NOVEMBER, { appleId })).toMatchObject({ stale: 1 });
    expect(await everything(t)).toEqual(before);
  });

  it("cannot change a venue whose every fact an editor owns", async () => {
    const t = newConvexTest();
    await send(t, NOVEMBER);
    const { _id: placeId } = await only(t);
    await ownEveryFact(t, placeId);
    const before = await everything(t);
    expect(before.sources.every((row) => row.source === "editor")).toBe(true);
    await send(t, OCTOBER, { appleId: "a1" });
    expect(await everything(t)).toEqual(before);
  });

  it("cannot fill a field the newer release left empty", async () => {
    const t = newConvexTest();
    await send(t, NOVEMBER);
    const { _id: placeId } = await only(t);
    const status = (observedAt: number) =>
      t.mutation(internal.placeProvenance.propose, {
        placeId,
        source: "overture",
        observedAt,
        ref: "o1",
        groups: [{ field: "operatingStatus", operatingStatus: "open" }],
      });
    expect(await status(Date.parse("2026-10-01"))).toEqual([
      "refuse_stale_observation",
    ]);
    expect(await status(Date.parse("2026-11-18"))).toEqual(["apply"]);
  });
});

it("adds a venue with its facts from a release over 60 days old", async () => {
  const t = newConvexTest();
  expect(await send(t, OCTOBER)).toMatchObject({ added: 1 });
  expect((await everything(t)).sources).toHaveLength(4);
});

describe("a repeat of the accepted release", () => {
  it.each([
    { expires: false, kind: "food" },
    { expires: true, kind: undefined },
  ])(
    "keeps a newer Overture observation, expired $expires",
    async ({ expires, kind }) => {
      const t = newConvexTest();
      await send(t, DECEMBER);
      const { _id: placeId } = await only(t);
      const expiresAt = Date.now() + 60_000;
      await t.mutation(internal.placeProvenance.propose, {
        placeId,
        source: "overture",
        ref: "o1",
        observedAt: IMPORTED_AT,
        ...(expires ? { expiresAt } : {}),
        groups: [{ field: "type", kind: "food" }],
      });
      vi.setSystemTime(expiresAt + 1);
      await t.mutation(internal.placeProvenance.expireDue, {
        now: expiresAt + 1,
        cursor: null,
      });
      expect((await only(t)).kind).toBe(kind);
      await send(t, DECEMBER);
      expect((await only(t)).kind).toBe(kind);
    },
  );
});

describe("an editor's correction", () => {
  const replaceApple = (t: TestBackend, placeId: Id<"places">, ref: string) =>
    t.run((ctx) =>
      setProviderRef(ctx, {
        placeId,
        provider: "apple",
        ref,
        mode: "replace",
        matchedBy: "editor",
      }),
    );

  it("applies whatever release is stored, and no import undoes it", async () => {
    const t = newConvexTest();
    await send(t, NOVEMBER, { appleId: "wrong" });
    const { _id: placeId } = await only(t);
    expect(await replaceApple(t, placeId, "right")).toMatchObject({
      kind: "written",
    });
    for (const release of [OCTOBER, NOVEMBER, DECEMBER])
      await send(t, release, { appleId: "wrong" });
    expect((await only(t)).appleId).toBe("right");
  });
});

describe("a venue imported before releases were recorded", () => {
  const unstamp = (t: TestBackend, importedAt: number) =>
    t.run(async (ctx) => {
      for (const row of await ctx.db.query("placeProviderRefs").collect())
        await ctx.db.patch(row._id, { newestRelease: undefined });
      for (const row of await ctx.db.query("placeFieldSources").collect())
        await ctx.db.patch(row._id, { observedAt: importedAt });
    });
  const legacy = async (importedAt = IMPORTED_AT) => {
    const t = newConvexTest();
    await send(t, NOVEMBER);
    await unstamp(t, importedAt);
    return t;
  };

  it.each([IMPORTED_AT, Date.parse("2026-11-18")])(
    "refuses an older release when an editor owns every fact, stored time %s",
    async (importedAt) => {
      const t = await legacy(importedAt);
      const { _id: placeId } = await only(t);
      await ownEveryFact(t, placeId);
      await curate(t, "Picked", "a1");
      const before = await everything(t);
      expect(await send(t, OCTOBER, { appleId: "a1" })).toMatchObject({
        stale: 1,
      });
      expect(await everything(t)).toEqual(before);
      expect(await send(t, DECEMBER)).toMatchObject({ existing: 1 });
    },
  );

  it("refuses an older release after the venue was merged", async () => {
    const t = newConvexTest();
    await send(t, NOVEMBER);
    await curate(t, "Cafe", "a1", 38.72);
    await send(t, NOVEMBER, { appleId: "a1" });
    await unstamp(t, IMPORTED_AT);
    const before = await everything(t);
    expect(before.places.some((row) => row.mergedInto)).toBe(true);
    for (const appleId of [undefined, "a1", "a2"])
      expect(await send(t, OCTOBER, { appleId })).toMatchObject({ stale: 1 });
    expect(await everything(t)).toEqual(before);
    expect(await send(t, DECEMBER)).toMatchObject({ existing: 1 });
  });

  it.each([false, true])(
    "refuses an older proposal for an empty field, merged %s",
    async (merged) => {
      const t = await legacy();
      if (merged) {
        await curate(t, "Cafe", "a1", 38.72);
        await send(t, NOVEMBER, { appleId: "a1" });
        await unstamp(t, IMPORTED_AT);
        await t.run(async (ctx) => {
          for (const row of await ctx.db
            .query("placeFieldExpirations")
            .collect())
            await ctx.db.delete(row._id);
        });
      }
      const place = (await everything(t)).places.find((row) => !row.mergedInto);
      if (!place) throw new Error("No venue");
      const propose = (observedAt: number) =>
        t.mutation(internal.placeProvenance.propose, {
          placeId: place._id,
          source: "overture",
          ref: "o1",
          observedAt,
          groups: [{ field: "operatingStatus", operatingStatus: "open" }],
        });
      expect(await propose(Date.parse("2026-10-01"))).toEqual([
        "refuse_stale_observation",
      ]);
      expect(await propose(Date.parse("2026-12-16"))).toEqual(["apply"]);
    },
  );

  it("takes a correction from a release dated before that import ran", async () => {
    const t = await legacy();
    const place = cafe("o1", { name: "New Cafe" });
    const { venues, fields } = await preview(t, [place], DECEMBER);
    expect(venues).toMatchObject({ existing: 1, outdated: 0 });
    expect(fields.stale).toBe(0);
    expect(await send(t, DECEMBER, { name: "New Cafe" })).toMatchObject({
      existing: 1,
    });
    expect(await only(t)).toMatchObject({ name: "New Cafe" });
    const settled = await everything(t);
    expect(
      new Set(settled.sources.map(({ observedAt }) => observedAt)),
    ).toEqual(new Set([Date.parse("2026-12-16")]));
    expect(await send(t, NOVEMBER, { appleId: "a1" })).toMatchObject({
      stale: 1,
    });
    expect(await everything(t)).toEqual(settled);
  });

  it("takes a fact again after the source that replaced it expired", async () => {
    const t = await legacy();
    const { _id: placeId } = await only(t);
    const now = Date.now();
    const expiresAt = now + 60_000;
    expect(
      await t.mutation(internal.placeProvenance.propose, {
        placeId,
        source: "official",
        observedAt: now,
        expiresAt,
        groups: [{ field: "type", kind: "food" }],
      }),
    ).toEqual(["apply"]);
    vi.setSystemTime(expiresAt + 1);
    await t.mutation(internal.placeProvenance.expireDue, {
      now: expiresAt + 1,
      cursor: null,
    });
    expect((await only(t)).kind).toBeUndefined();
    await send(t, DECEMBER);
    expect((await only(t)).kind).toBe("coffee");
  });

  it("refuses a release too old to be the one that was imported", async () => {
    const t = await legacy();
    const before = await everything(t);
    const { venues } = await preview(t, [cafe("o1")], OCTOBER);
    expect(venues).toMatchObject({ existing: 0, outdated: 1 });
    expect(await send(t, OCTOBER, { appleId: "a1" })).toMatchObject({
      stale: 1,
    });
    expect(await everything(t)).toEqual(before);
  });

  it("refuses an older release on a Discover venue the import gave an id", async () => {
    const t = newConvexTest();
    await curate(t, "Cafe", "a1", 38.72);
    await send(t, NOVEMBER, { appleId: "a1" });
    await unstamp(t, IMPORTED_AT);
    const before = await everything(t);
    expect(before.sources).toEqual([]);
    expect(await send(t, OCTOBER, { appleId: "a9" })).toMatchObject({
      stale: 1,
    });
    expect(await everything(t)).toEqual(before);
    expect(await send(t, DECEMBER)).toMatchObject({ existing: 1 });
  });

  it("takes a correction after a retired id of the venue was stamped first", async () => {
    const t = await legacy();
    const { _id: placeId } = await only(t);
    await attach(t, placeId, "overture", "old", "retired");
    await send(t, DECEMBER, { appleId: "a1" });
    await unstamp(t, IMPORTED_AT);
    await send(t, DECEMBER, { overtureId: "old", appleId: "a1" });
    await send(t, DECEMBER, { name: "New Cafe" });
    expect((await only(t)).name).toBe("New Cafe");
  });

  it.each([
    { release: "2026-10-22.0", report: { stale: 1 } },
    { release: "2026-10-23.0", report: { existing: 1 } },
  ])(
    "takes $release after a backfill on 22 December gave a mirrored id its reference",
    async ({ release, report }) => {
      const t = newConvexTest();
      await mirrored(t);
      await t.mutation(internal.placeRefs.backfillPage, { cursor: null });
      expect((await everything(t)).refs).toHaveLength(1);
      expect(await send(t, release)).toMatchObject(report);
    },
  );

  it("accepts any release when it holds only a mirrored id", async () => {
    const t = newConvexTest();
    await mirrored(t);
    expect(await send(t, OCTOBER, { appleId: "a1" })).toMatchObject({
      existing: 1,
    });
    expect(await only(t)).toMatchObject({ appleId: "a1" });
  });
});
