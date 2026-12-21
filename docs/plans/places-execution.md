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
- **Staged index backfill:** verified 21 December 2026 on production `amiable-setter-120`
  through the deployment indexes endpoint the dashboard reads (`GET /api/get_indexes`). Each
  `places` index below has `backfill.state` `done` and is still `staged`. The enabled
  `cities.by_slug` index is a different index. Do not remove the staged flags in this record.

  | Index                               | Backfill | Staged |
  | ----------------------------------- | -------- | ------ |
  | `places.by_slug`                    | done     | yes    |
  | `places.by_city_id_and_type`        | done     | yes    |
  | `places.by_city_id_and_picked_at`   | done     | yes    |
  | `places.by_brand_key`               | done     | yes    |
  | `places.by_merged_into`             | done     | yes    |
  | `places.search_folded_name_by_city` | done     | yes    |

## Phase 2B: provider references, match reviews and the catalog backfill

- **PR:** #1257, merged 21 December 2026 at 12:28 UTC as
  `1cdfe93644c87c24679f341b61b8e4834d42ed9f`. That commit was the tip of `main` when this
  record was written.
- **CI:** the push to `main` passed,
  [CI run 50800668591](https://github.com/ashish921998/shelvr/actions/runs/50800668591).
- **Deployed:** yes. [Deploy run 50801307139](https://github.com/ashish921998/shelvr/actions/runs/50801307139)
  succeeded, and the Deploy Convex production job checked out that commit. The selected
  production deployment is `amiable-setter-120` (`https://amiable-setter-120.convex.cloud`).
  `placeRefs:dryRun`, `placeRefs:audit`, `placeRefs:backfillPage` and `saveVenuePreview:preview`
  are present there.
- **Built:** `placeProviderRefs`, `placeMatchReviews`, `setProviderRef` as the only writer of refs
  and mirrors, every catalog writer moved onto it, `reconcileVerifiedPair` merging instead of
  deleting, and `placeRefs:dryRun`, `placeRefs:backfillPage` and `placeRefs:audit`. See "PR 2 as
  built" in the design.
- **Production dry run, before any write.** `scanComplete: true`, one page. 4 catalog venues, all
  4 holding a provider id. The audit splits those ids: 4 Apple, 0 Overture. Writes the backfill
  would make: 4 active refs, 0 retired refs, 0 new reviews. Already present: 0 refs, 0 reviews.
  `brokenOwners` 0, `invalidIds` 0, `conflicts` 0, `laterHolders` 0.
- **Audit before.** `scanComplete: true`, `readiness.ready: false`, `missing` empty, `investigate`
  empty. The only blocker was `places.uniqueIdsWithoutRef` = 4, the expected gap before the first
  backfill. Places 4, merged places 0, Apple ids 4, Overture ids 0, refs 0, open reviews 0. Zero
  broken merges, circular merges, missing merge targets, invalid cities, mirror mismatches, shared
  ids, orphan refs and duplicate ref rows.
- **Save preview before.** Read-only `saveVenuePreview:preview`, `scanComplete: true`,
  `readiness.ready: true`, blocking empty. 451 saves (449 ready, 2 failed, 0 processing), 1,520
  place occurrences, 1,189 pins, 644 distinct provider ids, 893 candidates, 0 catalog matches.
  Projection rows 449, with 0 orphans, 0 stale, 0 duplicates, 0 missing and 0 owner mismatches.
  0 unrepresented sources and 0 sources claimed twice. Investigate, and not blocking:
  `saves.excluded_address` 39 (address-like names the preview leaves unmatched) and
  `saves.unpairedNamesWithPin` 10 (name sources that share a key with a pin and were not joined).
  These counts were already there. The Phase 1 note of 449 saves and 1,519 occurrences is older
  than this preview; the growth was present before the backfill.
- **Catalog backfill.** `placeRefs:backfillPage` from `{"cursor":null}` on 21 December 2026.
  One page examined 4 venues and logged `place_refs_backfilled` with `done: true` and
  `paused: false`. Created 4 active refs and 0 retired refs. Preserved 0 existing refs. Created
  0 conflict reviews. No errors. The page did not schedule a continuation, and a scan of 500
  scheduled jobs found none for `placeRefs`.
- **Audit after.** `scanComplete: true`, `readiness.ready: true`, `missing` empty, `investigate`
  empty, blocking empty. `uniqueIdsWithoutRef` 0. Apple ids 4, Overture ids 0. Refs 4, all active,
  0 retired. 0 orphan refs, 0 duplicate ref rows, 0 multiple-active-ref violations, 0 mirror
  mismatches, 0 broken merges, 0 shared ids, 0 open reviews.
- **Idempotency.** A second `placeRefs:dryRun` would write 0 active refs, 0 retired refs and 0
  reviews. It counted 4 existing refs. `brokenOwners` 0, `conflicts` 0, `scanComplete: true`.
  The backfill was not run again.
- **Save preview after.** The same command returned the same aggregates as the preview before,
  including 0 catalog matches, 0 new projection defects and the same two investigate counts.
  Matching still reads `places.by_apple_id`, not `placeProviderRefs`, so creating refs does not
  by itself change which saves match. No save's provider id is one of the four public catalog ids.
- **Production readiness:** the catalog-only backfill is complete on production. It did not
  migrate saves, write `savePlaces` or `savePlaceLinks`, or change venue facts.

## Outstanding risks

- The live catalog is four public venues. The backfill created only active Apple refs. It did not
  exercise a retired ref, a shared id or a conflict review.
- No venue has an Overture id.
- The six Phase 2A indexes are backfilled and still staged, so nothing can query them yet.
- The save preview's address exclusions and unpaired name/pin sources are unchanged and are not
  catalog defects. They stay for a person to look at before a later save migration.

## Next phase

Phase 2C is the index cutover only. The audit above is the gate it was waiting on.

1. Remove `staged: true` from the six `places` indexes listed under Phase 2A. Each backfill is
   already `done`.
2. In that same backend change, move `searchCatalog` to `search_folded_name_by_city` only once
   the search index is no longer staged.
3. Deploy the backend before any client that would query those indexes.
4. Leave editor merge and split, review resolution, and any ref reader outside the catalog for a
   later phase, as the design defers them past this cutover.
5. Do not migrate historical saves, import a dataset, or resolve duplicate venues in the Phase 2C
   pull request.
