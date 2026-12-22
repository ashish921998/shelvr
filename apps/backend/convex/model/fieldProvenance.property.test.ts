import { describe, expect, it } from "vitest";
import * as fc from "fast-check";

import {
  auditProvenance,
  decide,
  fieldsFor,
  type FieldObservation,
  type FieldValue,
  type ProvenanceSource,
  type ProvenanceView,
} from "./fieldProvenance";

const SOURCES = [
  "editor",
  "official",
  "overture",
  "foursquare",
  "community",
  "ai_draft",
  "apple",
] as const satisfies readonly ProvenanceSource[];

const RANK: Record<ProvenanceSource, number> = {
  editor: 1,
  official: 2,
  overture: 3,
  foursquare: 3,
  community: 4,
  ai_draft: 5,
  apple: 99,
};

const FIELDS = [
  "identity",
  "point",
  "address",
  "type",
  "operatingStatus",
  "hours",
  "contact",
  "price",
  "attributes",
  "text:en",
  "text:pt-BR",
] as const;

type Shadow = {
  stored: Record<string, FieldValue | undefined>;
  provenance: Map<string, ProvenanceView>;
  pending: Set<string>;
  conflicts: { field: string; proposedSource: ProvenanceSource }[];
};

function blankShadow(): Shadow {
  return {
    stored: { name: "Cafe", city: "Lisbon", lat: 1, lng: 2 },
    provenance: new Map(),
    pending: new Set(),
    conflicts: [],
  };
}

const observation: fc.Arbitrary<FieldObservation> = fc
  .record({
    source: fc.constantFrom(...SOURCES),
    field: fc.constantFrom(...FIELDS),
    name: fc.constantFrom("Cafe", "Bistro", undefined),
    address: fc.constantFrom("1 Rua", undefined),
    priceLevel: fc.constantFrom(1, 2, undefined),
    observedAt: fc.integer({ min: 1, max: 6 }),
    summary: fc.constantFrom("weekdays", "weekends", undefined),
    retired: fc.boolean(),
    lockedSeed: fc.boolean(),
  })
  .map((row) => ({
    source: row.source,
    field: row.field,
    values: {
      ...(row.name !== undefined ? { name: row.name } : {}),
      ...(row.address !== undefined ? { address: row.address } : {}),
      ...(row.priceLevel !== undefined ? { priceLevel: row.priceLevel } : {}),
      features: row.source === "ai_draft" ? ("unknown" as const) : undefined,
    },
    observedAt: row.observedAt,
    ...(row.summary !== undefined ? { summary: row.summary } : {}),
    ...(row.source === "ai_draft" ? { draft: ["romantic"] } : {}),
    ...(row.retired ? { authority: { state: "retired" as const } } : {}),
  }));

function snapshot(stored: Record<string, FieldValue | undefined>) {
  return JSON.stringify(stored);
}

function apply(shadow: Shadow, input: FieldObservation): void {
  const beforeStored = snapshot(shadow.stored);
  const before = shadow.provenance.get(input.field);
  const beforeLocked = before?.locked === true;
  const beforePending = shadow.pending.has(input.field);
  const result = decide(
    input,
    before ?? null,
    shadow.stored,
    shadow.pending.has(input.field),
  );
  if (result.kind === "conflict") {
    shadow.pending.add(input.field);
    if (
      !shadow.conflicts.some(
        (row) =>
          row.field === input.field && row.proposedSource === input.source,
      )
    )
      shadow.conflicts.push({
        field: input.field,
        proposedSource: input.source,
      });
  } else if (result.kind === "draft") {
    shadow.provenance.set(input.field, {
      source: "ai_draft",
      observedAt: input.observedAt,
      summary: result.summary,
      draft: result.draft,
    });
  } else if (result.kind === "apply") {
    for (const [key, value] of Object.entries(result.patch)) {
      if (value === null) delete shadow.stored[key];
      else shadow.stored[key] = value;
    }
    shadow.provenance.set(input.field, {
      source: input.source,
      observedAt: input.observedAt,
      summary: result.summary,
      ...(result.locked ? { locked: true } : {}),
    });
    shadow.pending.delete(input.field);
    shadow.conflicts = shadow.conflicts.filter(
      (row) => row.field !== input.field,
    );
  } else if (result.kind === "unchanged" && input.source === "editor") {
    shadow.pending.delete(input.field);
    shadow.conflicts = shadow.conflicts.filter(
      (row) => row.field !== input.field,
    );
  }
  const changed = snapshot(shadow.stored) !== beforeStored;
  if (changed) {
    expect(input.source).not.toBe("apple");
    expect(input.source).not.toBe("ai_draft");
    if (beforeLocked) expect(input.source).toBe("editor");
    if (beforePending && before && input.source !== "editor")
      expect(RANK[input.source]).toBeLessThan(RANK[before.source]);
    if (before)
      expect(RANK[input.source]).toBeLessThanOrEqual(RANK[before.source]);
  }
  if (
    before &&
    before.source !== input.source &&
    RANK[before.source] === RANK[input.source]
  )
    expect(snapshot(shadow.stored)).toBe(beforeStored);
  if (beforeLocked && input.source !== "editor") {
    expect(snapshot(shadow.stored)).toBe(beforeStored);
    expect(shadow.provenance.get(input.field)?.source).toBe(before.source);
  }
  const group = fieldsFor(input.field) ?? [];
  if (result.kind === "apply")
    expect(Object.keys(result.patch).every((key) => group.includes(key))).toBe(
      true,
    );
  expect(
    auditProvenance({
      placeIds: ["p"],
      provenance: [...shadow.provenance.entries()].map(([field, row]) => ({
        placeId: "p",
        field,
        source: row.source,
        locked: row.locked === true,
      })),
      conflicts: shadow.conflicts.map((row) => ({
        placeId: "p",
        field: row.field,
        proposedSource: row.proposedSource,
        status: "open" as const,
      })),
      publicDraftSources: [],
    }),
  ).toEqual([]);
}

describe("provenance decisions", () => {
  it("keeps stronger data, locks and one row per field across random orders", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(observation, { minLength: 1, maxLength: 16 }),
        async (steps) => {
          const shadow = blankShadow();
          for (const step of steps) apply(shadow, step);
        },
      ),
      { numRuns: 100 },
    );
  });
});
