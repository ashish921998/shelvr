# Places execution tracker

This tracks the phases of the [global places design](../architecture/place-catalog.md): what is
merged, what is deployed, and which production steps are still to run. The design is the source of
truth for what each phase does; this page records only where each one stands.

## Phase 1: architecture, migration audit and preview

- **PR:** #1249, merged 21 December 2026 as `9f5307685444cc8c07496ed39d4e282e84ce6b38`.
- **Deployed:** yes. The Deploy workflow for that commit succeeded at 02:48 UTC.
- **Production preview:** the Phase 2B brief reports it ran (449 historical saves, 591 candidate
  Apple ids). This tracker did not re-check it.

## Phase 2A: optional place fields, staged indexes and city identities

- **PR:** #1256, merged 21 December 2026 as `b37e038cceaa0c8acb0193ea8313cfa7ba0c4b21`.
- **Deployed:** yes. The Deploy workflow for that commit succeeded at 05:43 UTC, and its log shows
  the six staged indexes added: `places.by_brand_key`, `by_city_id_and_picked_at`,
  `by_city_id_and_type`, `by_merged_into`, `by_slug` and `search_folded_name_by_city`.
- **Staged index backfill:** not verified. Convex reports it only in the dashboard. Check each
  index there before Phase 2C removes its staged flag.

## Phase 2B: provider references, match reviews and the catalog backfill

- **PR:** #1257, branch `claude/shelvr-phase-2b-places-f127c1`. Open, not merged, not deployed.
- **Built:** `placeProviderRefs`, `placeMatchReviews`, `setProviderRef` as the only writer of refs
  and mirrors, every catalog writer moved onto it, `reconcileVerifiedPair` merging instead of
  deleting, and `placeRefs:dryRun`, `placeRefs:backfillPage` and `placeRefs:audit`. See "PR 2 as
  built" in the design.
- **Production steps still to run**, after the PR merges and its Deploy succeeds, in the order of
  the [Provider reference backfill](../architecture/place-catalog.md#provider-reference-backfill)
  runbook:
  1. `placeRefs:dryRun`, and stop on any `brokenOwners` or `conflicts`.
  2. `placeRefs:audit`, kept as the starting numbers.
  3. `placeRefs:backfillPage` from `{"cursor":null}`, until a `place_refs_backfilled` line shows
     `done: true`.
  4. `placeRefs:audit` again, which must show `scanComplete: true` and `readiness.ready: true`.
  5. `placeRefs:dryRun` again, which must count no writes.
- **Production readiness:** not claimed. Phase 2B is ready on production only once steps 1 to 5
  are done and their results recorded here.

## Next phase

Phase 2C removes the staged flags from the six `places` indexes, once the dashboard shows each
backfilled, and moves `searchCatalog` to `search_folded_name_by_city`. It does not start before the
Phase 2B audit passes on production.
