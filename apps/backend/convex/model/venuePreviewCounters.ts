import type { Doc } from "../_generated/dataModel";
import {
  type CountsOf,
  family,
  type Readiness,
  type ReadinessReport,
  readinessOf,
  type Severity,
} from "./countScan";
import type { AmbiguityReason, ExclusionReason } from "./saveVenues";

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

export const AMBIGUITY: Record<AmbiguityReason, Severity> = {
  catalog_duplicate: "investigate",
  city_conflict: "info",
  point_conflict: "info",
  save_conflict: "info",
};

export const EXCLUSIONS: Record<ExclusionReason, Severity> = {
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

export const SAVE_PROJECTION_COUNTERS = {
  projectionMissing: "blocks",
  projectionStale: "blocks",
  projectionDuplicate: "blocks",
  projectionOwnerMismatch: "blocks",
  projectionForNonReady: "blocks",
  projectionWithoutLiveOwner: "investigate",
} as const satisfies Record<string, Severity>;

const SAVE_COUNTERS = {
  saves: "info",
  ...family("status_", ITEM_STATUSES),
  eligibleSaves: "info",
  readySavesWithoutLiveOwner: "investigate",
  ...SAVE_PROJECTION_COUNTERS,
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

export type Counts<S extends Section> = CountsOf<(typeof COUNTERS)[S]>;

export function bump<K extends string>(
  counts: Record<K, number>,
  name: K,
  by = 1,
): void {
  counts[name] += by;
}

export function evaluateReadiness(
  report: ReadinessReport<typeof COUNTERS>,
): Readiness {
  return readinessOf(COUNTERS, report);
}
