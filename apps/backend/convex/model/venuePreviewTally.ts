import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { isApplePlaceId } from "./applePlaceId";
import { placeKey } from "./plan";
import { savePlaceMatches } from "./savePlaces";
import {
  auditSources,
  type Occurrence,
  type Resolution,
  saveCities,
  unpairedNamesWithPin,
} from "./saveVenues";
import { addInto, type CountsOf, zeroOf } from "./countScan";
import {
  bump,
  COUNTERS,
  type Counts,
  type SAVE_PROJECTION_COUNTERS,
} from "./venuePreviewCounters";

const MIN_CITY_SAVES = 5;

export const appleIdValidator = v.object({
  appleId: v.string(),
  references: v.number(),
  saves: v.number(),
  matched: v.boolean(),
});

export const cityValidator = v.object({
  city: v.string(),
  saves: v.number(),
  occurrences: v.number(),
  matched: v.number(),
});

type AppleIdTally = typeof appleIdValidator.type;
type CityTally = typeof cityValidator.type;

export type SavesTally = {
  counts: Counts<"saves">;
  maxNames: number;
  maxPins: number;
  appleIds: Map<string, AppleIdTally>;
  cities: Map<string, CityTally>;
  owners: Set<string>;
  eligibleOwners: Set<string>;
};

export function newSavesTally(): SavesTally {
  return {
    counts: zeroOf(COUNTERS.saves),
    maxNames: 0,
    maxPins: 0,
    appleIds: new Map(),
    cities: new Map(),
    owners: new Set(),
    eligibleOwners: new Set(),
  };
}

export type SavesPage = {
  counts: Counts<"saves">;
  maxNames: number;
  maxPins: number;
  appleIds: AppleIdTally[];
  cities: CityTally[];
  owners: string[];
  eligibleOwners: string[];
};

export function savesPage(tally: SavesTally): SavesPage {
  return {
    counts: tally.counts,
    maxNames: tally.maxNames,
    maxPins: tally.maxPins,
    appleIds: [...tally.appleIds.values()],
    cities: [...tally.cities.values()],
    owners: [...tally.owners],
    eligibleOwners: [...tally.eligibleOwners],
  };
}

function mergeAppleId(into: Map<string, AppleIdTally>, part: AppleIdTally) {
  const seen = into.get(part.appleId);
  if (seen === undefined) into.set(part.appleId, { ...part });
  else {
    seen.references += part.references;
    seen.saves += part.saves;
    seen.matched ||= part.matched;
  }
}

function mergeCity(into: Map<string, CityTally>, part: CityTally) {
  const seen = into.get(part.city);
  if (seen === undefined) into.set(part.city, { ...part });
  else {
    seen.saves += part.saves;
    seen.occurrences += part.occurrences;
    seen.matched += part.matched;
  }
}

export function mergeSavesPage(total: SavesTally, page: SavesPage): void {
  addInto(total.counts, page.counts);
  total.maxNames = Math.max(total.maxNames, page.maxNames);
  total.maxPins = Math.max(total.maxPins, page.maxPins);
  for (const id of page.appleIds) mergeAppleId(total.appleIds, id);
  for (const city of page.cities) mergeCity(total.cities, city);
  for (const id of page.owners) total.owners.add(id);
  for (const id of page.eligibleOwners) total.eligibleOwners.add(id);
}

export function noteSave(
  tally: SavesTally,
  item: Doc<"items">,
  live: boolean,
): boolean {
  const { counts } = tally;
  bump(counts, "saves");
  bump(counts, `status_${item.status}`);
  if (item.status === "ready" && !live)
    bump(counts, "readySavesWithoutLiveOwner");
  if (live) tally.owners.add(item.userId);
  if (item.status !== "ready" || !live) return false;
  tally.eligibleOwners.add(item.userId);
  bump(counts, "eligibleSaves");
  const pins = item.placePins ?? [];
  const names = item.places ?? [];
  tally.maxNames = Math.max(tally.maxNames, names.length);
  tally.maxPins = Math.max(tally.maxPins, pins.length);
  bump(counts, "placeNames", names.length);
  bump(counts, "pins", pins.length);
  bump(
    counts,
    "pinsWithAppleId",
    pins.filter((pin) => isApplePlaceId(pin.appleId)).length,
  );
  bump(
    counts,
    "pinsWithoutAppleId",
    pins.filter((pin) => !isApplePlaceId(pin.appleId)).length,
  );
  bump(
    counts,
    "openMapsIntents",
    (item.intents ?? []).filter((intent) => intent.kind === "open_maps").length,
  );
  if (names.length > 0 && pins.length === 0)
    bump(counts, "savesWithNamesNoPins");
  if (saveCities(item).length > 1) bump(counts, "multiCitySaves");
  return true;
}

type ProjectionIssue =
  | "projectionForNonReady"
  | "projectionOwnerMismatch"
  | "projectionWithoutLiveOwner";

async function projectionIssue(
  row: Doc<"savePlaces">,
  item: Doc<"items">,
  ownerIsLive: () => boolean | Promise<boolean>,
): Promise<ProjectionIssue | undefined> {
  if (item.status !== "ready") return "projectionForNonReady";
  if (row.userId !== item.userId) return "projectionOwnerMismatch";
  if (!(await ownerIsLive())) return "projectionWithoutLiveOwner";
}

export async function noteProjection(
  counts: CountsOf<typeof SAVE_PROJECTION_COUNTERS>,
  item: Doc<"items">,
  live: boolean,
  rows: readonly Doc<"savePlaces">[],
): Promise<void> {
  if (rows.length > 1) bump(counts, "projectionDuplicate");
  if (rows.length === 0 && item.status === "ready" && live)
    bump(counts, "projectionMissing");
  const issues = new Set<ProjectionIssue | "projectionStale">();
  for (const row of rows) {
    const issue = await projectionIssue(row, item, () => live);
    if (issue !== undefined) issues.add(issue);
    else if (!savePlaceMatches(row, item)) issues.add("projectionStale");
  }
  for (const issue of issues) bump(counts, issue);
}

export async function noteProjectionRow(
  counts: Counts<"projection">,
  row: Doc<"savePlaces">,
  item: Doc<"items"> | null,
  ownerIsLive: (userId: string) => Promise<boolean>,
): Promise<void> {
  bump(counts, "projectionRows");
  if (item === null) return bump(counts, "projectionOrphans");
  const issue = await projectionIssue(row, item, () => ownerIsLive(row.userId));
  if (issue !== undefined) bump(counts, issue);
}

function noteResolution(counts: Counts<"saves">, resolution: Resolution) {
  switch (resolution.status) {
    case "matched":
      bump(counts, "matched");
      return bump(counts, `matched_${resolution.placeStatus}`);
    case "candidate":
      return bump(counts, "candidates");
    case "ambiguous":
      bump(counts, "ambiguous");
      return bump(counts, `ambiguous_${resolution.reason}`);
    case "missing_id":
      return bump(counts, "missingProviderId");
    case "name_only":
      return bump(counts, "nameOnly");
    case "excluded":
      bump(counts, "excluded");
      return bump(counts, `excluded_${resolution.reason}`);
  }
}

function noteAppleId(
  tally: SavesTally,
  appleId: string,
  firstInSave: boolean,
  matched: boolean,
) {
  const seen = tally.appleIds.get(appleId) ?? {
    appleId,
    references: 0,
    saves: 0,
    matched: false,
  };
  seen.references++;
  if (firstInSave) seen.saves++;
  seen.matched ||= matched;
  tally.appleIds.set(appleId, seen);
}

function noteCity(
  tally: SavesTally,
  key: string,
  firstInSave: boolean,
  matched: boolean,
) {
  const seen = tally.cities.get(key) ?? {
    city: key,
    saves: 0,
    occurrences: 0,
    matched: 0,
  };
  seen.occurrences++;
  if (matched) seen.matched++;
  if (firstInSave) seen.saves++;
  tally.cities.set(key, seen);
}

export function noteOccurrences(
  tally: SavesTally,
  item: Doc<"items">,
  occurrences: readonly Occurrence[],
  resolutions: readonly Resolution[],
): void {
  const { counts } = tally;
  if (occurrences.length === 0) bump(counts, "savesWithoutPlaces");
  const savedIds = new Set<string>();
  const savedCities = new Set<string>();
  occurrences.forEach((occurrence, index) => {
    const matched = resolutions[index].status === "matched";
    bump(counts, "occurrences");
    if (occurrence.hidden) bump(counts, "hiddenOccurrences");
    if (occurrence.corrected) bump(counts, "correctedOccurrences");
    if (occurrence.city === undefined) bump(counts, "occurrencesWithoutCity");
    noteResolution(counts, resolutions[index]);
    if (occurrence.appleId) {
      noteAppleId(
        tally,
        occurrence.appleId,
        !savedIds.has(occurrence.appleId),
        matched,
      );
      savedIds.add(occurrence.appleId);
    }
    const key = occurrence.city ? placeKey(occurrence.city) : "";
    if (key === "") return;
    noteCity(tally, key, !savedCities.has(key), matched);
    savedCities.add(key);
  });
  const audit = auditSources(item, occurrences);
  bump(counts, "unrepresentedSources", audit.unclaimed);
  bump(counts, "sourcesClaimedTwice", audit.claimedTwice);
  bump(counts, "unpairedNamesWithPin", unpairedNamesWithPin(item, occurrences));
}

export const providerIdsValidator = v.object({
  distinct: v.number(),
  matched: v.number(),
  unmatched: v.number(),
  referencedMoreThanOnce: v.number(),
  duplicateReferences: v.number(),
  inSeveralSaves: v.number(),
});

export const smallCitiesValidator = v.object({
  count: v.number(),
  occurrences: v.number(),
  matched: v.number(),
});

export function foldCoverage(tally: SavesTally) {
  const ids = [...tally.appleIds.values()];
  const all = [...tally.cities.values()];
  const small = all.filter((city) => city.saves < MIN_CITY_SAVES);
  return {
    providerIds: {
      distinct: ids.length,
      matched: ids.filter((id) => id.matched).length,
      unmatched: ids.filter((id) => !id.matched).length,
      referencedMoreThanOnce: ids.filter((id) => id.references > 1).length,
      duplicateReferences: ids.reduce(
        (sum, id) => sum + Math.max(0, id.references - 1),
        0,
      ),
      inSeveralSaves: ids.filter((id) => id.saves > 1).length,
    },
    largestSave: { names: tally.maxNames, pins: tally.maxPins },
    cities: all
      .filter((city) => city.saves >= MIN_CITY_SAVES)
      .sort(
        (a, b) => b.occurrences - a.occurrences || (a.city < b.city ? -1 : 1),
      ),
    smallCities: {
      count: small.length,
      occurrences: small.reduce((sum, city) => sum + city.occurrences, 0),
      matched: small.reduce((sum, city) => sum + city.matched, 0),
    },
  };
}
