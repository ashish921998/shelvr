// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import type { WithoutSystemFields } from "convex/server";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { PreviewReport } from "./saveVenuePreview";
import { insertSave, newConvexTest, type TestBackend } from "./test.setup";

type Pin = NonNullable<Doc<"items">["placePins"]>[number];

const TABERNA: Pin = {
  name: "Taberna Moderna",
  lat: 38.7101,
  lng: -9.1401,
  city: "Lisbon",
  appleId: "apple-taberna",
};
const PASTEIS: Pin = {
  name: "Pastéis de Belém",
  lat: 38.6975,
  lng: -9.2033,
  city: "Lisbon",
  appleId: "apple-pasteis",
};
const RAMIRO: Pin = {
  name: "Cervejaria Ramiro",
  lat: 38.7206,
  lng: -9.1356,
  city: "Lisbon",
};

function placeSave(
  userId: Id<"users">,
  fields: Partial<WithoutSystemFields<Doc<"items">>>,
): WithoutSystemFields<Doc<"items">> {
  return {
    userId,
    type: "link",
    status: "ready",
    tags: [],
    searchText: "",
    ...fields,
  };
}

async function seedCatalog(ctx: MutationCtx) {
  await ctx.db.insert("places", {
    name: "Taberna Moderna",
    city: "Lisbon",
    lat: 38.7102,
    lng: -9.1402,
    appleId: "apple-taberna",
    status: "live",
    addedAt: 0,
  });
}

type Seeded = {
  ana: Id<"users">;
  ben: Id<"users">;
  cara: Id<"users">;
  orphan: Id<"items">;
};

async function seed(backend: TestBackend): Promise<Seeded> {
  return await backend.run(async (ctx) => {
    await seedCatalog(ctx);
    const ana = await ctx.db.insert("users", {});
    const ben = await ctx.db.insert("users", {});
    const cara = await ctx.db.insert("users", {});
    await ctx.db.insert("users", {});

    await insertSave(
      ctx,
      placeSave(ana, {
        cities: ["Lisbon"],
        places: ["Taberna Moderna", "Pastéis de Belém", "Miradouro Secreto"],
        placePins: [TABERNA, PASTEIS],
      }),
    );
    await insertSave(
      ctx,
      placeSave(ana, {
        cities: ["Lisbon"],
        places: ["Pastéis de Belém"],
        placePins: [PASTEIS],
      }),
    );
    await insertSave(
      ctx,
      placeSave(ben, {
        cities: ["Lisbon", "Porto"],
        places: ["Taberna Moderna", "Cervejaria Ramiro"],
        placePins: [TABERNA, RAMIRO],
      }),
    );
    await insertSave(ctx, placeSave(ben, { type: "note", tags: ["todo"] }));
    await insertSave(
      ctx,
      placeSave(ben, { status: "processing", places: ["Taberna Moderna"] }),
    );
    await insertSave(
      ctx,
      placeSave(ben, { status: "failed", places: ["Taberna Moderna"] }),
    );

    await insertSave(
      ctx,
      placeSave(cara, {
        cities: ["Lisbon"],
        places: ["Taberna Moderna"],
        placePins: [TABERNA],
      }),
    );
    await ctx.db.patch(cara, { deleting: true });

    const orphan = await insertSave(
      ctx,
      placeSave(ana, { cities: ["Lisbon"], places: ["Tasca do Chico"] }),
    );
    await ctx.db.delete(orphan);
    return { ana, ben, cara, orphan };
  });
}

async function snapshot(backend: TestBackend) {
  return await backend.run(async (ctx) => ({
    users: await ctx.db.query("users").collect(),
    items: await ctx.db.query("items").collect(),
    savePlaces: await ctx.db.query("savePlaces").collect(),
    places: await ctx.db.query("places").collect(),
    placeRemovals: await ctx.db.query("placeRemovals").collect(),
  }));
}

function withoutPages(report: PreviewReport) {
  const { pages: _pages, ...rest } = report;
  return rest;
}

describe("saveVenuePreview.preview", () => {
  it("reports the mapping of every save without writing anything", async () => {
    const backend = newConvexTest();
    await seed(backend);
    const before = await snapshot(backend);

    const report = await backend.action(internal.saveVenuePreview.preview, {});

    expect(await snapshot(backend)).toEqual(before);
    expect(report.scanComplete).toBe(true);
    expect(report.users).toEqual({
      users: 4,
      deletingUsers: 1,
      usersWithSaves: 2,
      usersWithEligibleSaves: 2,
    });
    expect(report.saves).toMatchObject({
      saves: 7,
      status_ready: 5,
      status_processing: 1,
      status_failed: 1,
      eligibleSaves: 4,
      readySavesWithoutLiveOwner: 1,
      savesWithoutPlaces: 1,
      multiCitySaves: 1,
      placeNames: 6,
      pins: 5,
      pinsWithAppleId: 4,
      pinsWithoutAppleId: 1,
      occurrences: 6,
      matched: 2,
      matched_live: 2,
      candidates: 2,
      missingProviderId: 1,
      nameOnly: 1,
      unrepresentedSources: 0,
      sourcesClaimedTwice: 0,
      projectionWithoutLiveOwner: 1,
      projectionForNonReady: 0,
      projectionMissing: 0,
      projectionStale: 0,
    });
    expect(report.projection).toEqual({
      projectionRows: 6,
      projectionWithoutLiveOwner: 1,
      projectionOrphans: 1,
      projectionForNonReady: 0,
      projectionOwnerMismatch: 0,
    });
    expect(report.providerIds).toEqual({
      distinct: 2,
      matched: 1,
      unmatched: 1,
      referencedMoreThanOnce: 2,
      duplicateReferences: 2,
      inSeveralSaves: 2,
    });
    expect(report.largestSave).toEqual({ names: 3, pins: 2 });
  });

  it("gives the same answer for any page size and on a rerun", async () => {
    const backend = newConvexTest();
    await seed(backend);
    const reports = await Promise.all(
      [1, 2, 3, 100].map((pageSize) =>
        backend.action(internal.saveVenuePreview.preview, { pageSize }),
      ),
    );
    const again = await backend.action(internal.saveVenuePreview.preview, {
      pageSize: 2,
    });
    for (const report of [...reports, again])
      expect(withoutPages(report)).toEqual(withoutPages(reports[0]));
    expect(reports[0].pages).toBeGreaterThan(reports[3].pages);
  });

  it("gives the same answer after the provider reference backfill, which leaves every save alone", async () => {
    const backend = newConvexTest();
    await seed(backend);
    await backend.run(async (ctx) => {
      for (const name of ["Pastéis A", "Pastéis B"])
        await ctx.db.insert("places", {
          name,
          city: "Lisbon",
          lat: 38.6975,
          lng: -9.2033,
          appleId: "apple-pasteis",
          status: "catalog",
          addedAt: 0,
        });
      await ctx.db.insert("places", {
        name: "Ramiro",
        city: "Lisbon",
        lat: 38.7206,
        lng: -9.1356,
        overtureId: "overture-ramiro",
        status: "catalog",
        addedAt: 0,
      });
    });
    const before = await backend.action(internal.saveVenuePreview.preview, {});
    const saves = await snapshot(backend);
    await backend.mutation(internal.placeRefs.backfillPage, { cursor: null });
    const after = await snapshot(backend);
    expect(after.items).toEqual(saves.items);
    expect(after.savePlaces).toEqual(saves.savePlaces);
    expect(after.places).toEqual(saves.places);
    expect(
      await backend.run((ctx) => ctx.db.query("placeProviderRefs").collect()),
    ).toHaveLength(2);
    expect(
      withoutPages(await backend.action(internal.saveVenuePreview.preview, {})),
    ).toEqual(withoutPages(before));
  });

  it("stops at its page budget and says the answer is partial", async () => {
    const backend = newConvexTest();
    await seed(backend);
    const report = await backend.action(internal.saveVenuePreview.preview, {
      pageSize: 1,
      maxPages: 3,
    });
    expect(report.scanComplete).toBe(false);
    expect(report.pages).toBe(3);
  });

  it("rejects a page size outside the bounds", async () => {
    const backend = newConvexTest();
    await expect(
      backend.query(internal.saveVenuePreview.previewSavesPage, {
        cursor: null,
        pageSize: 0,
      }),
    ).rejects.toThrow("pageSize");
    await expect(
      backend.query(internal.saveVenuePreview.previewSavesPage, {
        cursor: null,
        pageSize: 101,
      }),
    ).rejects.toThrow("pageSize");
  });

  it("finds a projection that drifted from its save", async () => {
    const backend = newConvexTest();
    await backend.run(async (ctx) => {
      const ana = await ctx.db.insert("users", {});
      const id = await insertSave(
        ctx,
        placeSave(ana, { cities: ["Lisbon"], places: ["Taberna Moderna"] }),
      );
      await ctx.db.patch(id, { placePins: [TABERNA] });
      const missing = await ctx.db.insert(
        "items",
        placeSave(ana, { cities: ["Lisbon"], places: ["Pastéis de Belém"] }),
      );
      expect(missing).toBeDefined();
    });
    const report = await backend.action(internal.saveVenuePreview.preview, {});
    expect(report.saves).toMatchObject({
      projectionStale: 1,
      projectionMissing: 1,
    });
  });

  it("drops a deleted save and its projection together", async () => {
    const backend = newConvexTest();
    const userId = await backend.run(async (ctx) => {
      const ana = await ctx.db.insert("users", {});
      await insertSave(
        ctx,
        placeSave(ana, {
          cities: ["Lisbon"],
          places: ["Taberna Moderna"],
          placePins: [TABERNA],
        }),
      );
      return ana;
    });
    const asUser = backend.withIdentity({ subject: `${userId}|session` });
    const [item] = await backend.run((ctx) => ctx.db.query("items").collect());
    await asUser.mutation(api.items.deleteItem, { id: item._id });
    const report = await backend.action(internal.saveVenuePreview.preview, {});
    expect(report.saves.saves).toBe(0);
    expect(report.projection.projectionRows).toBe(0);
  });

  it("never maps a photo's capture point, and applies a stored removal", async () => {
    const backend = newConvexTest();
    await backend.run(async (ctx) => {
      const ana = await ctx.db.insert("users", {});
      await insertSave(
        ctx,
        placeSave(ana, { type: "image", latitude: 38.71, longitude: -9.14 }),
      );
      await insertSave(
        ctx,
        placeSave(ana, {
          cities: ["Lisbon"],
          places: ["Taberna Moderna", "Pastéis de Belém"],
          placePins: [TABERNA, PASTEIS],
        }),
      );
      await ctx.db.insert("placeRemovals", {
        userId: ana,
        name: TABERNA.name,
        city: "Lisbon",
        lat: TABERNA.lat,
        lng: TABERNA.lng,
        appleId: TABERNA.appleId,
      });
    });
    const report = await backend.action(internal.saveVenuePreview.preview, {});
    expect(report.saves).toMatchObject({
      eligibleSaves: 2,
      savesWithoutPlaces: 1,
      occurrences: 2,
      hiddenOccurrences: 1,
      excluded_removed: 1,
      candidates: 1,
      unrepresentedSources: 0,
    });
  });

  it("says the answer is partial when a save has more removals than it reads", async () => {
    const backend = newConvexTest();
    await backend.run(async (ctx) => {
      const ana = await ctx.db.insert("users", {});
      await insertSave(
        ctx,
        placeSave(ana, {
          cities: ["Lisbon"],
          places: ["Taberna Moderna"],
          placePins: [TABERNA],
        }),
      );
      for (let index = 0; index < 201; index++)
        await ctx.db.insert("placeRemovals", {
          userId: ana,
          name: `Removed ${index}`,
          city: "Lisbon",
          lat: 38.7,
          lng: -9.1,
        });
    });
    const report = await backend.action(internal.saveVenuePreview.preview, {});
    expect(report.saves.removalsTruncated).toBe(1);
    expect(report.scanComplete).toBe(false);
  });

  it("splits a page that would read too much and still gives the full answer", async () => {
    const backend = newConvexTest();
    const longName = "x".repeat(4000);
    await backend.run(async (ctx) => {
      for (let owner = 0; owner < 12; owner++) {
        const user = await ctx.db.insert("users", {});
        await insertSave(
          ctx,
          placeSave(user, {
            cities: ["Lisbon"],
            places: ["Taberna Moderna"],
            placePins: [TABERNA],
          }),
        );
        for (let index = 0; index < 200; index++)
          await ctx.db.insert("placeRemovals", {
            userId: user,
            name: `${longName} ${index}`,
            city: "Lisbon",
            lat: 38.7,
            lng: -9.1,
          });
      }
    });
    const whole = await backend.action(internal.saveVenuePreview.preview, {
      pageSize: 100,
    });
    const single = await backend.action(internal.saveVenuePreview.preview, {
      pageSize: 1,
    });
    expect(whole.scanComplete).toBe(true);
    expect(whole.saves).toEqual(single.saves);
    expect(whole.saves.eligibleSaves).toBe(12);
    expect(whole.pages).toBeGreaterThan(3);
  });

  it("returns a partial report when one save alone reads too much", async () => {
    const backend = newConvexTest();
    const hugeName = "x".repeat(100_000);
    await backend.run(async (ctx) => {
      const ana = await ctx.db.insert("users", {});
      await insertSave(
        ctx,
        placeSave(ana, {
          cities: ["Lisbon"],
          places: ["Taberna Moderna"],
          placePins: [TABERNA],
        }),
      );
      for (let index = 0; index < 100; index++)
        await ctx.db.insert("placeRemovals", {
          userId: ana,
          name: `${hugeName} ${index}`,
          city: "Lisbon",
          lat: 38.7,
          lng: -9.1,
        });
    });
    const report = await backend.action(internal.saveVenuePreview.preview, {});
    expect(report.scanComplete).toBe(false);
  });

  it("counts two spellings of one city in one coverage row", async () => {
    const backend = newConvexTest();
    await backend.run(async (ctx) => {
      for (const city of ["Sao Paulo", "São Paulo"])
        for (let i = 0; i < 3; i++) {
          const user = await ctx.db.insert("users", {});
          await insertSave(
            ctx,
            placeSave(user, { cities: [city], places: ["Tigre"] }),
          );
        }
    });
    const report = await backend.action(internal.saveVenuePreview.preview, {});
    expect(report.cities).toEqual([
      { city: "saopaulo", saves: 6, occurrences: 6, matched: 0 },
    ]);
  });

  it("hides cities with too few saves from the coverage table", async () => {
    const backend = newConvexTest();
    await backend.run(async (ctx) => {
      await seedCatalog(ctx);
      for (let i = 0; i < 5; i++) {
        const user = await ctx.db.insert("users", {});
        await insertSave(
          ctx,
          placeSave(user, {
            cities: ["Lisbon"],
            places: ["Taberna Moderna"],
            placePins: [TABERNA],
          }),
        );
      }
      const lone = await ctx.db.insert("users", {});
      await insertSave(
        ctx,
        placeSave(lone, { cities: ["Porto"], places: ["Majestic Café"] }),
      );
    });
    const report = await backend.action(internal.saveVenuePreview.preview, {});
    expect(report.cities).toEqual([
      { city: "lisbon", saves: 5, occurrences: 5, matched: 5 },
    ]);
    expect(report.saves.occurrences).toBe(6);
    expect(report.smallCities).toEqual({
      count: 1,
      occurrences: 1,
      matched: 0,
    });
  });
});
