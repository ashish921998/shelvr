import { v, type VFloat64 } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { AmbiguityReason, ExclusionReason } from "./saveVenues";

export type Severity = "blocks" | "investigate" | "info";

function family<P extends string, K extends string>(
  prefix: P,
  severities: Record<K, Severity>,
): Record<`${P}${K}`, Severity> {
  return Object.fromEntries(
    Object.entries(severities).map(([key, severity]) => [
      `${prefix}${key}`,
      severity,
    ]),
  ) as Record<`${P}${K}`, Severity>;
}

const ITEM_STATUSES: Record<Doc<"items">["status"], Severity> = {
  processing: "info",
  ready: "info",
  failed: "info",
};

const PLACE_STATUSES: Record<Doc<"places">["status"], Severity> = {
  live: "info",
  catalog: "info",
  hidden: "investigate",
};

const AMBIGUITY: Record<AmbiguityReason, Severity> = {
  catalog_duplicate: "investigate",
  city_conflict: "info",
  point_conflict: "info",
  save_conflict: "info",
};

const EXCLUSIONS: Record<ExclusionReason, Severity> = {
  removed: "info",
  address: "investigate",
  generic: "info",
  locality: "info",
  sensitive: "info",
};

const USER_COUNTERS = {
  users: "info",
  deletingUsers: "info",
  usersWithSaves: "info",
  usersWithEligibleSaves: "info",
} as const satisfies Record<string, Severity>;

const SAVE_COUNTERS = {
  saves: "info",
  ...family("status_", ITEM_STATUSES),
  eligibleSaves: "info",
  readySavesWithoutLiveOwner: "investigate",
  projectionMissing: "blocks",
  projectionStale: "blocks",
  projectionDuplicate: "blocks",
  projectionOwnerMismatch: "blocks",
  projectionForNonReady: "blocks",
  projectionWithoutLiveOwner: "investigate",
  placeNames: "info",
  pins: "info",
  pinsWithAppleId: "info",
  pinsWithoutAppleId: "info",
  openMapsIntents: "info",
  savesWithNamesNoPins: "info",
  multiCitySaves: "info",
  savesWithoutPlaces: "info",
  removalsTruncated: "blocks",
  occurrences: "info",
  hiddenOccurrences: "info",
  correctedOccurrences: "info",
  occurrencesWithoutCity: "info",
  matched: "info",
  ...family("matched_", PLACE_STATUSES),
  candidates: "info",
  ambiguous: "info",
  ...family("ambiguous_", AMBIGUITY),
  missingProviderId: "info",
  nameOnly: "info",
  excluded: "info",
  ...family("excluded_", EXCLUSIONS),
  unrepresentedSources: "blocks",
  sourcesClaimedTwice: "blocks",
  unpairedNamesWithPin: "investigate",
} as const satisfies Record<string, Severity>;

const PROJECTION_COUNTERS = {
  projectionRows: "info",
  projectionOrphans: "blocks",
  projectionForNonReady: "blocks",
  projectionOwnerMismatch: "blocks",
  projectionWithoutLiveOwner: "investigate",
} as const satisfies Record<string, Severity>;

export const COUNTERS = {
  users: USER_COUNTERS,
  saves: SAVE_COUNTERS,
  projection: PROJECTION_COUNTERS,
} as const;

export type Section = keyof typeof COUNTERS;

export type Counts<S extends Section> = Record<
  keyof (typeof COUNTERS)[S],
  number
>;

export function zeroCounts<S extends Section>(section: S): Counts<S> {
  return Object.fromEntries(
    Object.keys(COUNTERS[section]).map((name) => [name, 0]),
  ) as Counts<S>;
}

export function countsValidator<S extends Section>(section: S) {
  return v.object(
    Object.fromEntries(
      Object.keys(COUNTERS[section]).map((name) => [name, v.number()]),
    ) as Record<keyof (typeof COUNTERS)[S], VFloat64<number>>,
  );
}

export function bump<S extends Section>(
  counts: Counts<S>,
  name: keyof Counts<S>,
  by = 1,
): void {
  counts[name] += by;
}

export function addCounts<S extends Section>(
  total: Counts<S>,
  part: Counts<S>,
): void {
  for (const name of Object.keys(part) as (keyof Counts<S>)[])
    total[name] += part[name];
}

export const readinessValidator = v.object({
  ready: v.boolean(),
  blocking: v.array(v.string()),
  missing: v.array(v.string()),
  investigate: v.array(v.string()),
});

export type Readiness = typeof readinessValidator.type;

export type ReadinessInput = { scanComplete: boolean } & Record<
  Section,
  Readonly<Partial<Record<string, number>>>
>;

export function evaluateReadiness(report: ReadinessInput): Readiness {
  const counters = (Object.keys(COUNTERS) as Section[]).flatMap((section) =>
    Object.entries(COUNTERS[section]).map(([name, severity]) => ({
      name: `${section}.${name}`,
      severity,
      value: report[section][name],
    })),
  );
  const required = counters.filter(({ severity }) => severity !== "info");
  const missing = required.filter(
    ({ value }) => typeof value !== "number" || !Number.isFinite(value),
  );
  const fired = (severity: Severity) =>
    required
      .filter((counter) => counter.severity === severity)
      .filter(({ value }) => typeof value === "number" && value !== 0)
      .map(({ name }) => name);
  const blocking = fired("blocks");
  return {
    ready: report.scanComplete && blocking.length === 0 && missing.length === 0,
    blocking,
    missing: missing.map(({ name }) => name),
    investigate: fired("investigate"),
  };
}
