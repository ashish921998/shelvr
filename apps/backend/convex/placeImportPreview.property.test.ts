import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { auditProvenance } from "./model/fieldProvenance";
import { proposeGroups } from "./model/fieldProvenanceWrite";
import { type OpenPlace, openPlaceGroups } from "./model/openPlaces";
import { releaseTime } from "./model/openRelease";
import { setProviderRef } from "./model/providerRefs";
import {
  cafe,
  everything,
  known,
  preview,
} from "./placeImportPreview.test.helpers";
import { OVERTURE_RELEASE } from "./placeRefs.test.helpers";
import {
  expectProviderRefsConsistent,
  newConvexTest,
  type TestBackend,
} from "./test.setup";

const NOW = Date.UTC(2026, 11, 22);
const RELEASES = ["2026-10-21.0", "2026-11-18.0", OVERTURE_RELEASE] as const;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

const write = (
  t: TestBackend,
  placeId: Id<"places">,
  place: OpenPlace,
  release: string,
) =>
  t.run(async (ctx) => {
    const venue = await ctx.db.get(placeId);
    if (!venue) throw new Error("No venue");
    const observedAt = releaseTime("overture", release, NOW);
    const outcomes = await proposeGroups(ctx, venue, {
      source: "overture",
      observedAt,
      ref: place.ref,
      groups: openPlaceGroups(place),
    });
    await setProviderRef(ctx, {
      placeId: placeId,
      provider: "overture",
      ref: place.ref,
      mode: "attach",
      matchedBy: "import",
      release: observedAt,
    });
    return outcomes;
  });

const NAMES = ["Cafe", "Café", "Bar"] as const;
const observation = fc.record({
  release: fc.constantFrom(...RELEASES),
  name: fc.constantFrom(...NAMES),
  lat: fc.constantFrom(38.72, 38.721),
  type: fc.constantFrom("cafe", "coffee_shop"),
  operatingStatus: fc.constantFrom("open" as const, "closed" as const),
});
const imported = ({
  release: _,
  type,
  ...facts
}: typeof observation extends fc.Arbitrary<infer T> ? T : never) =>
  cafe("a", { ...facts, path: ["cafe", type] });
const seen = {
  release: RELEASES[0],
  name: NAMES[0],
  lat: 38.72,
  type: "cafe",
  operatingStatus: "open",
} as const;
const editorStep = fc.constantFrom("lock" as const, "official" as const);

describe("a preview and the write it predicts", () => {
  it("agree on every field whatever was written before", async () => {
    const outcomes = new Set<string>();
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.oneof(observation, editorStep), { maxLength: 4 }),
        observation,
        async (history, next) => {
          const t = newConvexTest();
          const placeId = await known(t, "a");
          for (const step of history)
            if (typeof step === "string")
              await t.mutation(internal.placeProvenance.propose, {
                placeId,
                source: step === "lock" ? "editor" : "official",
                observedAt: 5,
                groups: [{ field: "identity", name: "Chosen" }],
              });
            else await write(t, placeId, imported(step), step.release);
          const before = await everything(t);
          const predicted = await preview(t, [imported(next)], next.release);
          expect(await everything(t)).toEqual(before);
          const actual = await write(t, placeId, imported(next), next.release);
          for (const outcome of actual) outcomes.add(outcome);
          const count = (...names: string[]) =>
            actual.filter((outcome) => names.includes(outcome)).length;
          const { fields } = predicted;
          expect(fields.changed + fields.refreshed).toBe(count("apply"));
          expect(fields.unchanged).toBe(count("unchanged"));
          expect(fields.locked).toBe(count("refuse_locked"));
          expect(fields.weakerSource).toBe(count("refuse_weaker_source"));
          expect(fields.stale + predicted.venues.outdated * actual.length).toBe(
            count("refuse_stale_observation"),
          );
          const after = await everything(t);
          expect(fields.changed > 0).toBe(
            JSON.stringify(after.places) !== JSON.stringify(before.places),
          );
          if (predicted.cost.projectedWrites === 0)
            expect(after).toEqual(before);
        },
      ),
      {
        examples: [
          [[seen], seen],
          [["lock"], seen],
          [[seen, "official"], { ...seen, release: OVERTURE_RELEASE }],
          [[{ ...seen, release: OVERTURE_RELEASE }], seen],
        ],
      },
    );
    expect([...outcomes]).toEqual(
      expect.arrayContaining([
        "apply",
        "unchanged",
        "refuse_locked",
        "refuse_weaker_source",
        "refuse_stale_observation",
      ]),
    );
  }, 30_000);
});

const delivery = fc.record({
  release: fc.constantFrom(0, 1, 2),
  venue: fc.constantFrom("a", "b"),
});

describe("catalog releases", () => {
  it("leave the newest facts whatever order they arrive in, and repeat for free", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(delivery, { minLength: 1, maxLength: 7 }),
        async (deliveries) => {
          const t = newConvexTest();
          const facts = (venue: string, release: number) => ({
            overtureId: venue,
            name: `${venue} ${release}`,
            city: "Lisbon",
            lat: 38 + release,
            lng: -9.14,
            kind: "coffee" as const,
          });
          const send = (venue: string, release: number) =>
            t.mutation(internal.places.storeCatalog, {
              release: RELEASES[release] ?? "",
              places: [facts(venue, release)],
            });
          const newest = new Map<string, number>();
          for (const { venue, release } of deliveries) {
            await send(venue, release);
            newest.set(venue, Math.max(newest.get(venue) ?? 0, release));
          }
          const settled = await everything(t);
          expect(settled.places).toHaveLength(newest.size);
          for (const place of settled.places) {
            const release = newest.get(place.overtureId ?? "") ?? NaN;
            expect(place).toMatchObject({
              ...facts(place.overtureId ?? "", release),
              status: "catalog",
            });
            expect(place.pickedAt).toBeUndefined();
          }
          expect(
            auditProvenance({
              placeIds: settled.places.map(({ _id }) => _id),
              provenance: settled.sources.map((row) => ({
                ...row,
                locked: row.locked === true,
              })),
              conflicts: [],
              publicDraftSources: [],
            }),
          ).toEqual([]);
          await expectProviderRefsConsistent(t);
          for (const { venue, release } of deliveries)
            await send(venue, release);
          expect(await everything(t)).toEqual(settled);
        },
      ),
      { numRuns: 40 },
    );
  });
});
