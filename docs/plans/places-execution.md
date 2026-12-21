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
  (`GET /api/get_indexes`). Each `places` index below has `backfill.state` `done` and is still
  staged. `cities.by_slug` is a separate index and is already enabled.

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
- **Audit before.** `scanComplete: true`, `readiness.ready: false`. The only blocker was
  `places.uniqueIdsWithoutRef` = 4. Places 4, Apple ids 4, Overture ids 0, refs 0, open reviews 0.
  Every other place, ref, and review counter was 0.
- **Save preview before.** Read-only `saveVenuePreview:preview`, `scanComplete: true`,
  `readiness.ready: true`, blocking empty. 451 saves (449 ready, 2 failed, 0 processing), 1,520
  place occurrences, 1,189 pins, 644 distinct provider ids, 893 candidates, 0 catalog matches.
  Projection rows 449, with 0 orphans, 0 stale, 0 duplicates, 0 missing and 0 owner mismatches.
  0 unrepresented sources and 0 sources claimed twice. Investigate, not blocking:
  `saves.excluded_address` 39 and `saves.unpairedNamesWithPin` 10. The Phase 1 note of 449 saves
  and 1,519 occurrences predates this preview.
- **Catalog backfill.** `placeRefs:backfillPage` from `{"cursor":null}` on 21 December 2026.
  One page examined 4 venues and logged `place_refs_backfilled` with `done: true` and
  `paused: false`. Created 4 active refs, 0 retired refs, and 0 reviews. No continuation was
  scheduled.
- **Audit after.** `scanComplete: true`, `readiness.ready: true`, blocking and investigate empty.
  `uniqueIdsWithoutRef` 0. Apple ids 4, Overture ids 0. Refs 4, all active. Every other counter
  was 0.
- **Idempotency.** A second `placeRefs:dryRun` counted 4 existing refs and 0 writes.
  `scanComplete: true`. The backfill was not run again.
- **Save preview after.** Same aggregates as the preview before, including 0 catalog matches.
  Matching still reads `places.by_apple_id`. No save provider id is one of the four catalog ids.
- **Production readiness:** the catalog-only backfill is complete on production. It did not
  migrate saves, write `savePlaces` or `savePlaceLinks`, or change venue facts.

## Outstanding risks

- The live catalog is four public venues. The backfill created only active Apple refs. It did not
  exercise a retired ref, a shared id or a conflict review.
- No venue has an Overture id.
- `saves.excluded_address` 39 and `saves.unpairedNamesWithPin` 10 were unchanged by the backfill.
- Phase 2C enables the six indexes in schema and moves `searchCatalog`, but production still has
  those indexes staged until this pull request deploys. Nothing in production can query them yet.

## Phase 2C: enable the staged indexes and move catalog search

- **Code:** this pull request. Not merged, and not deployed. Do not treat the indexes as active on
  production until the Deploy workflow for its merge commit succeeds and the checks below pass.
- **What it changes.** Removes `staged: true` from the six `places` indexes listed under Phase 2A,
  keeping each name and field list. `searchCatalog` reads `search_folded_name_by_city` with the
  same `status` filter it used on `search_folded_name`, and still does not pass `cityId`.
  `search_name` still supplies rows that have no `searchName`.
- **What it leaves.** `search_name`, `search_folded_name`, the geographic indexes, the provider
  identifier indexes, and `cities.by_slug`. No client change. `searchCatalog`'s arguments and
  returns stay the same, so installed iOS, Android and Expo builds keep calling it.
- **Why one deploy.** Convex 1.48.0 enables a staged index by dropping `staged` from an unchanged
  definition. The deploy reports that as `enabled_indexes`, which is the existing backfilled index
  becoming readable, not a new index. Functions in that deploy are registered only after the
  indexes in it are ready. Production's backfill is already `done`, so this deploy does not wait
  on a rebuild. `search_folded_name` stays in the schema as the rollback reader.

### Readiness checked before this change

Checked 21 December 2026 with read-only calls. No production mutation ran.

- Production is `amiable-setter-120` (`https://amiable-setter-120.convex.cloud`), project `shelvr`.
  `placeRefs:audit` returned `scanComplete: true`, `readiness.ready: true`, blocking and
  investigate empty, 4 places, 4 active refs, 0 open reviews.
- `placeRefs:dryRun` returned `scanComplete: true`, 4 existing refs and 0 writes.
- `GET /api/get_indexes` on that deployment: each of the six `places` indexes has
  `backfill.state` `done` and `staged: true`. `cities.by_slug` is a different index, backfill
  `done`, `staged: false`.
- The default dev deployment `amicable-antelope-639` has the same six indexes backfilled and
  staged. The project deployments list had no preview deployment. `deploy.yml` publishes this
  schema only to production, from `main`.

`convex-test` builds indexes from the schema directly. Its passing queries show the enabled
definitions are usable. They are not evidence that production has finished backfill; the
`get_indexes` read above is.

### Compatibility

- Live and catalog venues stay searchable. Hidden and merged-away venues stay out of
  `searchCatalog`.
- A missing `cityId` does not drop a venue. The public search never filters on it.
- Ranking, exact and prefix matching, accent and case folding, punctuation, the 16-term index
  query, the 160-character cap, the 80-candidate reads and the 20-result cap stay as they are.
- The cutover is four search reads, the same number as before: two statuses on
  `search_folded_name_by_city`, and two on `search_name`.

### Rollback

Point `searchCatalog` back at `search_folded_name` and deploy that reader. Leave the six indexes
enabled and do not delete them or the rows they cover. `search_folded_name` is unchanged, so the
old reader works as soon as that deploy is live. Putting `staged: true` back is not the rollback:
it would make the index unreadable again, and it is unnecessary if the reader has moved off it.

### After this pull request deploys

Run these in order. Do not run them against production before the deploy.

1. The push to `main` passed CI.
2. The Deploy workflow for that commit succeeded, and its Convex production job checked out that
   commit onto `amiable-setter-120`.
3. `GET /api/get_indexes`: the six `places` indexes are `staged: false`.
4. The same response: each still has `backfill.state` `done`.
5. A catalog search for a known venue name returns the same public cards as before this deploy.
   The function body now calls `search_folded_name_by_city`.
6. Search each of the four existing catalog venues by name. None of them has a `cityId`, and
   each still comes back. A venue with `cityId` is not required for this check. Phase 3 is what
   fills `cityId`. If one exists by then, the same unfiltered search returns it too.
7. Discover (`places:inArea`) still returns the live Apple venues and omits catalog rows.
8. `pnpm exec convex run --prod placeRefs:audit '{}'` — `readiness.ready: true`, and the place,
   ref and review counters match the Phase 2B baseline except for venues created after it.
9. `pnpm exec convex run --prod placeRefs:dryRun '{}'` — `scanComplete: true` and no new ref
   writes (`refsActive`, `refsRetired`, and `reviewsNew` stay 0). Do not run
   `placeRefs:backfillPage`.
10. `pnpm exec convex run --prod saveVenuePreview:preview '{}'` — `readiness.ready: true`. Compare
    the save aggregates with the Phase 2B preview (451 saves, 1,520 place occurrences, 0 catalog
    matches). New saves since that preview change those aggregates. The preview does not report
    whether a catalog row's status changed.
11. Compare the audit's place count, active refs, and open reviews with the Phase 2B baseline of
    4 places, 4 active refs, and 0 open reviews. A venue created after that baseline changes the
    counts.
12. Read steps 8 and 9 as aggregate ref consistency. They do not show that every venue kept its
    status, or that no ref was written before the dry run. The audit looks at status only on a
    merged row (`visibleMergedPlaces` in `model/placeRefAudit.ts`). Hiding an unmerged venue
    leaves the place, ref, and review counters unchanged. The dry run counts ref plans, not
    status. A per-row status and ref snapshot taken before the deploy is what would show a
    row-level change. This phase does not require that snapshot.

## Next phase

Phase 3 is catalog ingestion. It waits until the Phase 2C deploy checks above have passed.
It does not belong in this pull request.
