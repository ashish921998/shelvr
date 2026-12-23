import { describe, expect, it } from "vitest";
import { type Severity, zeroOf } from "./countScan";
import {
  COUNTERS,
  evaluateReadiness,
  type Section,
} from "./venuePreviewCounters";

function clean() {
  return {
    scanComplete: true,
    users: zeroOf(COUNTERS.users),
    saves: zeroOf(COUNTERS.saves),
    projection: zeroOf(COUNTERS.projection),
  };
}

function named(severity: Severity): string[] {
  return (Object.keys(COUNTERS) as Section[]).flatMap((section) =>
    Object.entries(COUNTERS[section])
      .filter(([, each]) => each === severity)
      .map(([name]) => `${section}.${name}`),
  );
}

describe("evaluateReadiness", () => {
  it("is ready when the scan finished and every required counter is 0", () => {
    expect(evaluateReadiness(clean())).toEqual({
      ready: true,
      blocking: [],
      missing: [],
      investigate: [],
    });
  });

  it("is not ready when the scan stopped early, even with clean counters", () => {
    expect(evaluateReadiness({ ...clean(), scanComplete: false }).ready).toBe(
      false,
    );
  });

  it("is not ready when a required counter is missing", () => {
    const { projectionForNonReady: _gone, ...saves } = zeroOf(COUNTERS.saves);
    const readiness = evaluateReadiness({ ...clean(), saves });
    expect(readiness.ready).toBe(false);
    expect(readiness.missing).toEqual(["saves.projectionForNonReady"]);
  });

  it("names each blocking counter that fired and is not ready", () => {
    const report = clean();
    report.saves.projectionForNonReady = 1;
    report.projection.projectionOrphans = 2;
    expect(evaluateReadiness(report)).toMatchObject({
      ready: false,
      blocking: ["saves.projectionForNonReady", "projection.projectionOrphans"],
    });
  });

  it("lists counters to investigate without blocking", () => {
    const report = clean();
    report.saves.unpairedNamesWithPin = 3;
    report.projection.projectionWithoutLiveOwner = 1;
    expect(evaluateReadiness(report)).toEqual({
      ready: true,
      blocking: [],
      missing: [],
      investigate: [
        "saves.unpairedNamesWithPin",
        "projection.projectionWithoutLiveOwner",
      ],
    });
  });

  it("classifies every inconsistency counter on purpose", () => {
    expect(named("blocks")).toEqual([
      "saves.projectionMissing",
      "saves.projectionStale",
      "saves.projectionDuplicate",
      "saves.projectionOwnerMismatch",
      "saves.projectionForNonReady",
      "saves.removalsTruncated",
      "saves.unrepresentedSources",
      "saves.sourcesClaimedTwice",
      "projection.projectionOrphans",
      "projection.projectionForNonReady",
      "projection.projectionOwnerMismatch",
    ]);
    expect(named("investigate")).toEqual([
      "saves.readySavesWithoutLiveOwner",
      "saves.projectionWithoutLiveOwner",
      "saves.matched_hidden",
      "saves.ambiguous_catalog_duplicate",
      "saves.excluded_address",
      "saves.unpairedNamesWithPin",
      "projection.projectionWithoutLiveOwner",
    ]);
  });
});
