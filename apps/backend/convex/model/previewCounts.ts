import type { RecordResult, VenueOutcome } from "./catalogImport";
import { type CountsOf, readinessOf, type Severity, zeroOf } from "./countScan";

type Severities = Record<string, Severity>;

const DECISION_COUNTERS = {
  records: {
    total: "info",
    skipped: "info",
    duplicate: "investigate",
    invalid: "blocks",
  },
  venues: {
    existing: "info",
    matched: "info",
    created: "info",
    outdated: "investigate",
    retiredRef: "investigate",
    conflict: "investigate",
    needsReview: "investigate",
    closed: "info",
    low_confidence: "info",
    no_locality: "info",
  },
  matching: {
    ambiguousMatches: "investigate",
    incompleteCandidates: "investigate",
    unknownCities: "investigate",
  },
  changes: {
    updated: "info",
    unchanged: "info",
    newReferences: "info",
    openedReviews: "investigate",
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
} as const satisfies Record<string, Severities>;

export const PREVIEW_COUNTERS = {
  ...DECISION_COUNTERS,
  cost: {
    documentsRead: "info",
    bytesRead: "info",
    projectedWrites: "info",
    insertedBytes: "info",
  },
} as const satisfies Record<string, Severities>;

const DATASET_PROBLEMS = {
  empty: "blocks",
  altered: "blocks",
  invalidRelease: "blocks",
  invalidCoverage: "blocks",
  unreadableSource: "blocks",
  unreadableBatch: "blocks",
  oversizedBatch: "blocks",
  otherRelease: "blocks",
  otherCounts: "blocks",
  repeatedId: "blocks",
  invalidRecord: "blocks",
  outsideCoverage: "blocks",
} as const satisfies Severities;

const READINESS = {
  ...PREVIEW_COUNTERS,
  dataset: { ...DATASET_PROBLEMS, unidentified: "investigate" },
} as const satisfies Record<string, Severities>;

export type DatasetProblem = keyof typeof DATASET_PROBLEMS;
type Decisions = typeof DECISION_COUNTERS;
type Sections = typeof PREVIEW_COUNTERS;
export type DecisionCounts = { [S in keyof Decisions]: CountsOf<Decisions[S]> };
export type PreviewCounts = { [S in keyof Sections]: CountsOf<Sections[S]> };
export type CountTable = Record<string, Record<string, number>>;

const FIELD_COUNTER: Record<string, keyof DecisionCounts["fields"]> = {
  unchanged: "unchanged",
  conflict: "conflict",
  refuse_pending_conflict: "conflict",
  refuse_locked: "locked",
  refuse_weaker_source: "weakerSource",
  refuse_stale_observation: "stale",
};

const MATCHING_COUNTER = {
  ambiguous_match: "ambiguousMatches",
  incomplete_candidates: "incompleteCandidates",
} as const satisfies Partial<
  Record<VenueOutcome, keyof DecisionCounts["matching"]>
>;

export const zeroDecisions = (): DecisionCounts => ({
  records: zeroOf(DECISION_COUNTERS.records),
  venues: zeroOf(DECISION_COUNTERS.venues),
  matching: zeroOf(DECISION_COUNTERS.matching),
  changes: zeroOf(DECISION_COUNTERS.changes),
  fields: zeroOf(DECISION_COUNTERS.fields),
});

export const zeroPreview = (): PreviewCounts => ({
  ...zeroDecisions(),
  cost: zeroOf(PREVIEW_COUNTERS.cost),
});

export function tallyRecord(
  counts: DecisionCounts,
  result: RecordResult | "duplicate" | "invalid" | "skipped",
): void {
  counts.records.total++;
  if (typeof result === "string") {
    counts.records[result]++;
    return;
  }
  const { outcome, fields } = result;
  if (outcome === "ambiguous_match" || outcome === "incomplete_candidates") {
    counts.venues.needsReview++;
    counts.matching[MATCHING_COUNTER[outcome]]++;
  } else counts.venues[outcome]++;
  if (result.unknownCity) counts.matching.unknownCities++;
  counts.changes.newReferences += result.attached;
  counts.changes.openedReviews += result.openedReviews;
  if (outcome === "existing" || outcome === "matched")
    counts.changes[
      fields.some(({ changesVenue }) => changesVenue) ? "updated" : "unchanged"
    ]++;
  if (outcome === "created") return;
  for (const { outcome: field, changesVenue } of fields)
    counts.fields[
      field === "apply"
        ? changesVenue
          ? "changed"
          : "refreshed"
        : (FIELD_COUNTER[field] ?? "refused")
    ]++;
}

export function addCounts(
  total: CountTable,
  part: CountTable,
  table: Record<string, Severities>,
): void {
  for (const [section, counters] of Object.entries(table)) {
    const into = (total[section] ??= {});
    for (const name of Object.keys(counters))
      into[name] = (into[name] ?? 0) + (part[section]?.[name] ?? NaN);
  }
}

export const addDecisions = (total: CountTable, part: CountTable) =>
  addCounts(total, part, DECISION_COUNTERS);

export function previewReport(
  expected: {
    batches: number;
    records: number;
    unidentified: number;
    problems: readonly DatasetProblem[];
  },
  parts: readonly CountTable[],
  batchesRead: number,
  failedBatch?: number,
) {
  const counts: CountTable = zeroPreview();
  for (const part of parts) addCounts(counts, part, PREVIEW_COUNTERS);
  const scanComplete =
    failedBatch === undefined &&
    !expected.problems.includes("altered") &&
    batchesRead === expected.batches &&
    counts.records.total === expected.records;
  return {
    status: scanComplete ? ("complete" as const) : ("incomplete" as const),
    batchesRead,
    ...(failedBatch === undefined ? {} : { failedBatch }),
    exact: Object.keys(DECISION_COUNTERS),
    estimated: ["cost"],
    counts,
    readiness: readinessOf(READINESS, {
      scanComplete,
      ...(counts as PreviewCounts),
      dataset: {
        ...zeroOf(DATASET_PROBLEMS),
        ...Object.fromEntries(expected.problems.map((problem) => [problem, 1])),
        unidentified: expected.unidentified,
      },
    }),
  };
}
