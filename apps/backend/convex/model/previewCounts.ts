import {
  addInto,
  type CountsOf,
  readinessOf,
  type Severity,
  zeroOf,
} from "./countScan";

type Severities = Record<string, Severity>;

export const PREVIEW_COUNTERS = {
  records: {
    total: "info",
    duplicate: "investigate",
    invalid: "blocks",
  },
  venues: {
    existing: "info",
    outdated: "investigate",
    retiredRef: "investigate",
    conflict: "blocks",
    otherIdMatch: "blocks",
    needsMatching: "blocks",
    closed: "info",
    low_confidence: "info",
    no_locality: "info",
  },
  fields: {
    changed: "info",
    refreshed: "info",
    unchanged: "info",
    locked: "info",
    weakerSource: "info",
    stale: "investigate",
    conflict: "investigate",
    refused: "investigate",
  },
  cost: {
    documentsRead: "info",
    bytesRead: "info",
    projectedWrites: "info",
    newVenueBytes: "info",
  },
} as const satisfies Record<string, Severities>;

const READINESS = {
  ...PREVIEW_COUNTERS,
  matching: {
    ambiguousMatches: "blocks",
    incompleteCandidates: "blocks",
    unknownCities: "blocks",
  },
} as const satisfies Record<string, Severities>;

type Sections = typeof PREVIEW_COUNTERS;
export type PreviewCounts = { [S in keyof Sections]: CountsOf<Sections[S]> };

const SECTIONS = Object.keys(PREVIEW_COUNTERS) as (keyof Sections)[];

export const zeroPreview = (): PreviewCounts => ({
  records: zeroOf(PREVIEW_COUNTERS.records),
  venues: zeroOf(PREVIEW_COUNTERS.venues),
  fields: zeroOf(PREVIEW_COUNTERS.fields),
  cost: zeroOf(PREVIEW_COUNTERS.cost),
});

export function previewReport(
  expected: { batches: number; records: number },
  parts: readonly PreviewCounts[],
  failedBatch?: number,
) {
  const counts = zeroPreview();
  for (const part of parts)
    for (const section of SECTIONS)
      addInto<Severities>(counts[section], part[section]);
  const scanComplete =
    failedBatch === undefined &&
    parts.length === expected.batches &&
    counts.records.total === expected.records;
  return {
    status: scanComplete ? ("complete" as const) : ("incomplete" as const),
    batchesRead: parts.length,
    ...(failedBatch === undefined ? {} : { failedBatch }),
    counts,
    readiness: readinessOf(READINESS, {
      scanComplete,
      ...counts,
      matching: {},
    }),
  };
}
