import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import { importContext, importPlace } from "./model/catalogImport";
import { releaseTime } from "./model/openRelease";
import { importTarget, matchIds, setProviderRef } from "./model/providerRefs";
import {
  type PreviewCounts,
  previewReport,
  zeroPreview,
} from "./model/previewCounts";
import {
  attach,
  cafe,
  everything,
  known,
  preview,
  seedLisbon,
} from "./placeImportPreview.test.helpers";
import { insertPlace, OVERTURE_RELEASE } from "./placeRefs.test.helpers";
import { newConvexTest } from "./test.setup";

const NOW = Date.UTC(2026, 11, 22);
const FOURSQUARE_ID = "0123456789abcdef01234567";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a preview batch", () => {
  it("sorts every record into exactly one place", async () => {
    const t = newConvexTest();
    await known(t, "known");
    await attach(
      t,
      await insertPlace(t, "Moved"),
      "overture",
      "gone",
      "retired",
    );
    await attach(
      t,
      await insertPlace(t, "By Foursquare"),
      "foursquare",
      FOURSQUARE_ID,
    );
    await insertPlace(t, "Twin A", { overtureId: "shared" });
    await insertPlace(t, "Twin B", { overtureId: "shared" });
    const before = await everything(t);
    const { records, venues } = await preview(t, [
      cafe("known"),
      cafe("known"),
      cafe("gone"),
      cafe("shared"),
      cafe("known-to-foursquare", { foursquareRef: FOURSQUARE_ID }),
      cafe("new", { name: "Brand new" }),
      cafe("shut", { operatingStatus: "closed" }),
      cafe("unsure", { confidence: 0.5 }),
      cafe("nowhere", { locality: undefined }),
      cafe("broken", { lat: 91 }),
    ]);
    expect(records).toEqual({
      total: 10,
      skipped: 0,
      duplicate: 1,
      invalid: 1,
    });
    expect(venues).toEqual({
      existing: 1,
      matched: 0,
      created: 1,
      outdated: 0,
      retiredRef: 1,
      conflict: 1,
      needsReview: 1,
      closed: 1,
      low_confidence: 1,
      no_locality: 1,
    });
    expect(await everything(t)).toEqual(before);
  });

  it("reports ids that name two different venues as a conflict", async () => {
    const t = newConvexTest();
    await known(t, "a");
    await attach(t, await insertPlace(t, "Other"), "foursquare", FOURSQUARE_ID);
    const { venues } = await preview(t, [
      cafe("a", { foursquareRef: FOURSQUARE_ID }),
    ]);
    expect(venues).toMatchObject({ conflict: 1, existing: 0 });
  });

  it.each([
    { overture: "retired", foursquare: undefined, sameVenue: true },
    { overture: undefined, foursquare: "retired", sameVenue: true },
    { overture: "active", foursquare: "retired", sameVenue: false },
    { overture: "retired", foursquare: "retired", sameVenue: false },
  ] as const)(
    "reports the ids a writer would send to review as a conflict: $overture, $foursquare",
    async ({ overture, foursquare, sameVenue }) => {
      const t = newConvexTest();
      const placeId = await insertPlace(t, "Cafe");
      const other = sameVenue ? placeId : await insertPlace(t, "Other");
      if (overture) await attach(t, placeId, "overture", "a", overture);
      if (foursquare)
        await attach(t, other, "foursquare", FOURSQUARE_ID, foursquare);
      const target = await t.run(async (ctx) =>
        importTarget(
          await matchIds(ctx, [
            { provider: "overture", ref: "a" },
            { provider: "foursquare", ref: FOURSQUARE_ID },
          ]),
        ),
      );
      expect(target.kind).toBe("conflict");
      const { venues } = await preview(t, [
        cafe("a", { foursquareRef: FOURSQUARE_ID }),
      ]);
      expect(venues).toEqual({ ...zeroPreview().venues, conflict: 1 });
    },
  );

  it.each([
    { sent: "a", overture: "a", foursquare: "another" },
    { sent: "b", overture: "a", foursquare: FOURSQUARE_ID },
  ])(
    "reports a second id for one provider as a conflict: $sent",
    async ({ sent, overture, foursquare }) => {
      const t = newConvexTest();
      const placeId = await insertPlace(t, "Cafe");
      await attach(t, placeId, "overture", overture);
      await attach(t, placeId, "foursquare", foursquare);
      const { venues } = await preview(t, [
        cafe(sent, { foursquareRef: FOURSQUARE_ID }),
      ]);
      expect(venues).toEqual({ ...zeroPreview().venues, conflict: 1 });
    },
  );

  it.each([true, false])(
    "covers 100 known venues in two queries within the limits, Foursquare id known %s",
    async (foursquareKnown) => {
      const t = newConvexTest({ transactionLimits: true });
      const places = Array.from({ length: 100 }, (_, i) =>
        cafe(`o${i}`, {
          name: `New ${i}`,
          address: "R. de S. Bento 1",
          foursquareRef: String(i).padStart(24, "a"),
        }),
      );
      await t.mutation(internal.places.storeCatalog, {
        release: "2026-11-18.0",
        places: places.map(({ ref, lat, lng }) => ({
          overtureId: ref,
          name: `Old ${ref}`,
          city: "Lisboa",
          lat,
          lng,
          kind: "coffee" as const,
        })),
      });
      if (foursquareKnown)
        await t.run(async (ctx) => {
          for (const row of await ctx.db.query("places").collect()) {
            const place = places.find(({ ref }) => ref === row.overtureId);
            await ctx.db.insert("placeProviderRefs", {
              placeId: row._id,
              provider: "foursquare",
              ref: place?.foursquareRef ?? "",
              state: "active",
              matchedBy: "import",
              matchedAt: 1,
            });
          }
        });
      const first = await preview(t, places);
      const second = await t.query(internal.placeImportPreview.previewBatch, {
        provider: "overture",
        release: OVERTURE_RELEASE,
        places: places.slice(first.next),
        now: Date.now(),
        carried: first.changed,
      });
      expect(first.next + second.next).toBe(100);
      expect(first.venues.existing + second.venues.existing).toBe(100);
    },
    30_000,
  );

  it("projects the writes that the same import makes", async () => {
    const t = newConvexTest();
    await t.mutation(internal.places.storeCatalog, {
      release: "2026-11-18.0",
      places: [
        {
          overtureId: "a",
          name: "Cafe",
          city: "Lisboa",
          lat: 38.72,
          lng: -9.14,
          kind: "coffee",
        },
      ],
    });
    const place = cafe("a", { name: "New", lat: 38.721 });
    const { fields, cost } = await preview(t, [place]);
    const written = await t.run(async (ctx) => {
      const run = await importContext(ctx, {
        provider: "overture",
        observedAt: releaseTime("overture", OVERTURE_RELEASE, NOW),
      });
      await importPlace(ctx, run, place);
      return (await ctx.meta.getTransactionMetrics()).documentsWritten.used;
    });
    expect(fields.changed).toBeGreaterThan(1);
    expect(cost.projectedWrites).toBe(written);
    expect(cost.insertedBytes).toBeGreaterThan(0);
  });

  it("counts the release stamp when an editor owns every fact, and nothing on a repeat", async () => {
    const t = newConvexTest();
    const placeId = await known(t, "a", await seedLisbon(t));
    await t.mutation(internal.placeProvenance.propose, {
      placeId,
      source: "editor",
      observedAt: 1,
      groups: [
        { field: "identity", name: "Chosen" },
        { field: "point", lat: 38.7, lng: -9.1 },
        { field: "type", kind: "food" },
      ],
    });
    const first = await preview(t, [cafe("a")]);
    expect(first.fields).toMatchObject({ locked: 3, changed: 0 });
    expect(first.cost.projectedWrites).toBe(1);
    const released = releaseTime("overture", OVERTURE_RELEASE, NOW);
    await t.run((ctx) =>
      setProviderRef(ctx, {
        placeId: placeId,
        provider: "overture",
        ref: "a",
        mode: "attach",
        matchedBy: "import",
        release: released,
      }),
    );
    const again = await preview(t, [cafe("a")]);
    expect(again.venues).toMatchObject({ existing: 1, outdated: 0 });
    expect(again.fields).toEqual(first.fields);
    expect(again.cost.projectedWrites).toBe(0);
  });

  it("counts a field an editor locked as protected", async () => {
    const t = newConvexTest();
    const placeId = await known(t, "a");
    await t.mutation(internal.placeProvenance.propose, {
      placeId,
      source: "editor",
      observedAt: 1,
      groups: [{ field: "identity", name: "Chosen" }],
    });
    const { fields } = await preview(t, [cafe("a", { name: "Imported" })]);
    expect(fields).toMatchObject({ locked: 1 });
  });

  it.each(["latest", "2027-01-20.0"])(
    "refuses the release %s",
    async (release) => {
      await expect(preview(newConvexTest(), [], release)).rejects.toThrow(
        "release",
      );
    },
  );

  it("refuses more than 100 records", async () => {
    const places = Array.from({ length: 101 }, (_, i) => cafe(String(i)));
    await expect(preview(newConvexTest(), places)).rejects.toThrow("too large");
  });
});

describe("a preview report", () => {
  const part = (total: number): PreviewCounts => {
    const counts = zeroPreview();
    counts.records.total = total;
    return counts;
  };

  const whole = { batches: 2, records: 107, unidentified: 0, problems: [] };

  it("is incomplete, and never ready, when a batch or a record is missing", () => {
    for (const parts of [[], [part(100)], [part(100), part(6)]]) {
      const report = previewReport(whole, parts, parts.length);
      expect(report.status).toBe("incomplete");
      expect(report.readiness.ready).toBe(false);
    }
  });

  it("is incomplete when a batch failed, even if the counts add up", () => {
    const report = previewReport(whole, [part(100), part(7)], 2, 3);
    expect(report).toMatchObject({ status: "incomplete", failedBatch: 3 });
    expect(report.readiness.ready).toBe(false);
  });

  it("is ready once every batch answered with every count", () => {
    const report = previewReport(whole, [part(100), part(7)], 2);
    expect(report).toMatchObject({
      status: "complete",
      counts: { records: { total: 107 } },
      readiness: { ready: true, blocking: [], missing: [], investigate: [] },
    });
  });

  it("is complete but still not ready while the matcher's counts are missing", () => {
    const { matching: _, ...unmatched } = part(7);
    const report = previewReport(whole, [part(100), unmatched], 2);
    expect(report).toMatchObject({
      status: "complete",
      counts: { records: { total: 107 } },
      readiness: {
        ready: false,
        blocking: [],
        missing: [
          "matching.ambiguousMatches",
          "matching.incompleteCandidates",
          "matching.unknownCities",
        ],
      },
    });
  });

  it("is not ready for an empty dataset, an altered one or invalid records", () => {
    const empty = previewReport(
      { ...whole, batches: 0, records: 0, problems: ["empty"] },
      [],
      0,
    );
    expect(empty.readiness).toMatchObject({
      ready: false,
      blocking: ["dataset.empty"],
    });
    const small = { ...whole, batches: 1, records: 7 };
    const altered = previewReport(
      { ...small, problems: ["altered"] },
      [part(7)],
      1,
    );
    expect(altered).toMatchObject({
      status: "incomplete",
      readiness: { ready: false, blocking: ["dataset.altered"] },
    });
    const broken = part(7);
    broken.records.invalid = 1;
    const invalid = previewReport(small, [broken], 1);
    expect(invalid).toMatchObject({
      status: "complete",
      readiness: { ready: false, blocking: ["records.invalid"] },
    });
  });
});
