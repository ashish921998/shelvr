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
- Phase 2C is deployed. The six indexes are enabled. See the verification under Phase 2C.

## Phase 2C: enable the staged indexes and move catalog search

- **PR:** #1262, merged 21 December 2026 as `f452106ad6e5f4b55244c4e0a8d15188fe0427a7`.
- **CI:** the push to `main` passed,
  [CI run 50862958375](https://github.com/ashish921998/shelvr/actions/runs/50862958375).
- **Deployed:** yes. [Deploy run 50863603697](https://github.com/ashish921998/shelvr/actions/runs/50863603697)
  succeeded. The Convex production job checked out that commit and deployed to
  `amiable-setter-120` (`https://amiable-setter-120.convex.cloud`). The deploy log lists the six
  `places` indexes under "These indexes are now enabled".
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
  on a rebuild. `search_folded_name` stays in the schema as the rollback reader, until
  Phase 3B.4A uses it for `live` rows.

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

Until Phase 3B.4A, the rollback was to point `searchCatalog` back at `search_folded_name` for both statuses.
That is no longer safe. Convex does not refresh a cached query that searches one index twice with
different filters, so a restored or added venue can stay missing from an identical earlier search.
Now `searchCatalog` reads `live` rows by `search_folded_name` and `catalog` rows by
`search_folded_name_by_city`. A reader that replaces it must search each index once per query, which
`places.test.ts` checks. If `search_folded_name_by_city` fails, search `search_folded_name`
once without the `status` filter, with twice the limit, and pick the `live` and `catalog` rows in code.
That needs no index backfill, but it has not been tried, and hidden rows then share the limit.
Leave the six indexes enabled and do not delete them or the rows they cover. Putting `staged: true`
back is not a rollback: it would make the index unreadable.

### Verified after the deploy

Checked 21 December 2026 with read-only calls. No production mutation ran.

1. Main CI for `f452106ad` passed.
2. Deploy run 50863603697 checked out that commit onto `amiable-setter-120` and reported the six
   indexes enabled.
3. `GET /api/get_indexes`: `by_slug`, `by_city_id_and_type`, `by_city_id_and_picked_at`,
   `by_brand_key`, `by_merged_into` and `search_folded_name_by_city` are `staged: false` and
   `backfill.state` `done`. None of the six remains staged.
4. `places:searchCatalog` on production, as a signed-in account, returned Memmo Alfama, Verride
   Palácio Santa Catarina, Hotel Mundial and Quiosque das Portas do Sol. The deployed function
   reads `search_folded_name_by_city`. None of the four rows has a `cityId`.
5. `places:inArea` for the Lisbon box returned those four live venues and `complete: true`.
   Production has no `catalog`, `hidden` or merged row, so there was nothing further to exclude.
6. `placeRefs:audit` returned `scanComplete: true`, `readiness.ready: true`, blocking and
   investigate empty, 4 places, 4 active Apple refs, 0 Overture refs, 0 open reviews.
7. `placeRefs:dryRun` returned `scanComplete: true`, 4 existing refs, and 0 active, retired or
   review writes. `placeRefs:backfillPage` was not run.
8. `saveVenuePreview:preview` returned `scanComplete: true`, `readiness.ready: true`. Saves 471
   (was 451), place occurrences 1,543 (was 1,520), catalog matches 0. `excluded_address` 40
   (was 39) and `unpairedNamesWithPin` 10. The extra saves and one excluded address are new
   activity since the Phase 2B preview. Projection rows 469, with 0 orphans, 0 stale, 0 duplicates
   and 0 owner mismatches.

## Phase 3A: provenance, locks, conflicts, refresh and expiration

- **PR:** #1263, merged 22 December 2026 at 06:29 UTC as
  `7555924cb4f34d1e867c3a5fcc880a102309b8aa`.
- **CI:** the push to `main` passed,
  [CI run 50990662364](https://github.com/ashish921998/shelvr/actions/runs/50990662364).
- **Deployed:** yes. [Deploy run 50991323682](https://github.com/ashish921998/shelvr/actions/runs/50991323682)
  succeeded at `3acf3e77432500d713101eba010bc177b323aa26`, which contains that merge.
- **Verified on production:** no. The deploy succeeded, but nobody has read the new tables or called
  the new functions there. No production writer of provenance has run since, as far as this tracker knows.
- **What it adds.** `placeFieldSources`, one row per venue and field group. `model/fieldProvenance.ts`
  decides an update. `model/fieldProvenanceWrite.ts` applies the decision, records a
  `value_conflict`, leases a due refresh and expires a due group. `placeProvenance:propose`,
  `leaseDue` and `expireDue` are internal. No cron is registered.
- **Source rank.** Editor, then official, then Overture and Foursquare together, then community,
  then an AI draft. Apple is refused as a durable source. A retired provider ref is refused.
  An editor write locks the group. Only a later editor write can change it, and the lock stays.
  The same source may refresh when `observedAt` is greater than or equal to the stored one. An
  older observation is refused. A different source of the same rank that disagrees opens one
  `value_conflict` and does not change the venue. A later disagreement from the
  same source updates that open conflict in place. It keeps the proposal's deadline unless it brings
  a new one, and its source URL replaces or clears the old one. An older
  one is refused. While it is open, an editor or a source that outranks the stored one may set the
  value, which resolves the conflict. Every other automated write to the group is refused, a refresh
  by the stored source included. If that refresh repeats a stored value, its time and any earlier
  deadline are still recorded, so the value does not outlive the deadline its source sent.
  An update that supplies nothing never replaces a stored summary or takes the group. An automated
  source that outranks the stored one must supply every filled field of the group, or it is
  refused. An editor may change one field. A deadline covers only the values it
  came with, listed in `expiringKeys`. A later partial write keeps the deadline on the values it did
  not replace, and a value written without a deadline by an editor does not get one. When two
  deadlines meet in one group, the earlier one covers both.
  An AI draft is stored on the provenance row and does not change `places`.
- **Input limits.** `proposeGroups` checks the whole request before it writes. A point must pass
  `validPoint`; when only `lat` or `lng` is sent, the stored other half completes it. A string is at
  most 200 characters, a list 50 entries, and a request 50 groups. A longer `summary` or `draft` is
  clipped. Times must be finite and not negative.
- **Field groups.** `identity` (name, aliases, brand), `point` (lat, lng), `address` (city,
  cityId, street, neighbourhood, region, country, postal code, timezone), `type`, `operatingStatus`,
  `price` (`priceLevel`), `attributes` (`features`). `hours`, `contact`, `booking` and `text:<locale>`
  record provenance and a public summary only. `placeDetails` and `placeTexts` are not created.
- **Legacy rows.** A populated group with no provenance row is not given a guessed source. An
  automated observation may claim it, and fill its empty keys, only when it supplies the stored
  value of every populated key. Otherwise it is refused, because the row would let that source
  replace or expire values it never supplied.
- **Writers.** New catalog rows record Overture provenance for the groups they set, so a later
  Overture refresh can update those groups. `places.store`, `addByName` and
  `placesImport.importGoogleMapsList` still create a live row from Apple, and a later Apple
  observation cannot replace a stored group. Promoting a catalog row to live no longer copies
  Apple's name, city, point or category over the catalog facts. A repeated catalog import writes
  only the groups whose values changed (Phase 3B.1 replaced this rule with the release date). `places.curate` is an editor write and
  locks the groups it sets.
- **Reviews.** `placeMatchReviews` gains optional `placeId`, `existingSource`, `proposedSource`,
  `sourceUrl`, `currentValue`, `proposedValue`, `proposedObservedAt` and `proposedExpiresAt`, and `by_place_and_field_and_status`. Existing
  provider reviews are unchanged. An editor write, or one by a source that outranks
  the stored one, resolves open value conflicts for that group. A resolved conflict keeps its sources
  and times and drops both values, because either may be licensed. However it closes, the proposing source and
  its `observedAt` go to `placeFieldExpirations` first, so the same proposal sent again is refused and
  a newer one is accepted.
- **Refresh.** `leaseDue` reads `by_refresh_at` up to 50 due rows and leases exactly those rows
  for 10 minutes by moving `refreshAt`. A venue with more due groups gets the rest in a later call. A second worker does not see them until the
  lease ends. The completion path is `propose`, which checks rank and locks again.
- **Expiration.** `expireDue` reads `by_expires_at` one page at a time. It clears the fields
  in `expiringKeys`, resolves the group's open value conflicts. It also resolves
  a conflict whose proposed value has passed `proposedExpiresAt`, up to one page a call, and reports
  `done` only when none is left. The
  provenance row stays while the group still holds a value or is locked, so a kept `city` keeps its
  source. Otherwise the row is deleted. `placeFieldExpirations` then keeps the venue, group, source
  and `observedAt` of what expired, and no value. An observation from that source at or before that
  time is refused, so a delayed or repeated refresh cannot bring the value back. A newer one is
  accepted, and other sources are not held back. A value that another source replaces is recorded
  the same way. It does not clear `name`, `city`, `lat`,
  `lng` or `cityId`. `identity` and `point` cannot store `expiresAt`. A row that already has one
  has the deadline cleared and the venue left as it is, so those rows do not sit at the front of
  the due index. A lock does not keep a licensed field past `expiresAt`. Point expiration stays
  disabled until Phase 3D.
- **Not in this pull request.** Overture or Foursquare import, website fetches, AI calls, a
  production schedule, an admin screen, `placeDetails`, `placeTexts`, save links, and any public
  API change.

### Deployment

Deploy the backend before any client that assumes provenance exists. Nothing in the installed apps
calls the new functions. Rollback: stop calling `leaseDue` (it is not scheduled).
Keep calling `expireDue` until it reports `done` and no row has an `expiresAt` or `proposedExpiresAt`, or clear those fields
by hand: once it stops, a licensed value past its `expiresAt` stays on `places`. Nothing in this
phase sets `expiresAt` in production, so today there is nothing to clear.
Leave `placeFieldSources`, `placeFieldExpirations` and the new optional review fields in place. Do
not delete either table while rows exist. To stop the new decisions, point catalog refresh back at its
direct patch in a later contract; do not do that in the same deploy that adds the table.
First drain every `expiresAt` row, because a direct patch does not update the row and a deadline
left behind would clear the new value. Keep `places.curate` on `proposeGroups` throughout. A direct
edit records no lock, so a later Overture update could overwrite it once decisions resume.

## Phase 3B: ingestion, matching and the first pilot

One pull request a step, each reviewed and merged before the next starts. Every step calls `propose` instead
of patching a venue field, keep point expiration off, and do not match Apple ids to open data until the
provider decision in the architecture is settled.

| Step  | Scope                                                                                                          | State                                                               |
| ----- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 3B.1  | Phase 3A limitations, normalization, vocabulary, validation, read-only preview                                 | Merged and deployed                                                 |
| 3B.2  | Canonical matching, city resolution, provider refs, conflicts, bounded and resumable ingestion, `placeDetails` | Merged and deployed                                                 |
| 3B.3  | Lisbon pilot: isolated development import, dry-run report, repeat-import check, performance, runbook           | Merged in #1287. Nothing imported into production                   |
| 3B.4A | Safe catalog rollback and venue visibility controls                                                            | Merged in #1288. Checked on a real local backend                    |
| 3B.4B | Identity review resolution and controlled catalog-to-catalog merging                                           | In review. The check on a real local backend has not run            |
| 3B.4C | Import matcher performance optimization and verification                                                       | Proposed                                                            |
| 3B.5  | Controlled central Lisbon production pilot                                                                     | Proposed. Needs explicit approval and the readiness decisions below |

### Phase 3B.1

- **PR:** #1270, merged as `62e52445cfeffc163438ea99bfee5f2d3fc260d9`.
- **Deployed:** yes, by
  [Deploy run 51062703308](https://github.com/ashish921998/shelvr/actions/runs/51062703308). The merge commit
  is in this repository's history. That the deploy succeeded is as reported in the Phase 3B.2 brief; this
  tracker did not query production.
- **Built.** See "Phase 3B.1 as built" in the design. The new modules are `model/openRelease.ts`,
  `model/placeVocab.ts`, `model/openPlaces.ts`, `model/previewCounts.ts`, `model/importPreview.ts`,
  `model/catalogRelease.ts`, `model/placeReleaseBackfill.ts`, `placeImportPreview.ts` and `tools/place-import.mjs`. One optional field,
  `placeProviderRefs.newestRelease`. No cron, public function or client change.
- **Phase 3A limitations.**

  | Limitation                                                       | Result                                                                 |
  | ---------------------------------------------------------------- | ---------------------------------------------------------------------- |
  | An observation that had already expired was accepted             | Fixed: refused by the server's clock                                   |
  | A refused licensed observation could return without its deadline | Fixed: its source and time are remembered                              |
  | A merge lost the losing venue's expiration history               | Fixed: copied to the surviving venue                                   |
  | Several deadlines in one group use the earliest                  | Reviewed and kept. It can clear a value early and never keeps one late |
  | A replayed old dataset could overwrite newer facts               | Fixed: an import is dated by its release                               |
  | A replayed old dataset could attach an id or merge two venues    | Fixed: an older release cannot change a venue we hold                  |
  | Phase 3A rows are dated by the import run, not the release       | Fixed: `placeProvenance:backfillReleases` converts them once           |
  | The caller asserted that its provider ref was active             | Fixed: checked against the database in the same transaction            |

- **Tested.** Regression tests for each row above in `placeProvenance.safety.test.ts` and
  `catalogRelease.test.ts`. A property test in `catalogRelease.property.test.ts` sends older, identical
  and newer releases with different Overture and Apple ids. Property tests
  that a preview predicts the write and that release order does not matter, in
  `placeImportPreview.property.test.ts`. An isolated local backend previewed 6,048 real Lisbon records
  from 61 batches, and a repeated and an older `storeCatalog` batch of 100 left every row the same.
- **Not verified.** The Foursquare adapter has only synthetic rows, because its download needs an
  account. Nothing ran on the shared development deployment or on production.
- **Deploy and rollback.** The only changed entry points are internal: `places:storeCatalog` now needs
  `release`, and `placeProvenance:propose` takes `ref` instead of `authority`. No schedule calls them.
  Once an import has run on a deployment, a revert must keep `placeProviderRefs.newestRelease` declared
  as optional, because stored rows carry it. Before the first
  import with a `release` on a deployment that ran a Phase 3A import, follow the Release time backfill
  runbook in the design. Then import the newest release first, because the order inside 60 days of the
  old times is unknown. The backfill has not run on any deployment.

### Phase 3B.2

- **PR:** #1286, merged 23 December 2026 at 16:31 UTC as `e02c95a31ea18cfa4b00a206a3d1f1a6c2a56d8c`.
- **CI:** the push to `main` passed,
  [CI run 51382573518](https://github.com/ashish921998/shelvr/actions/runs/51382573518).
- **Deployed:** yes. [Deploy run 51383578178](https://github.com/ashish921998/shelvr/actions/runs/51383578178)
  succeeded on that commit.
- **Production after the deploy,** as Codex reported it in the Phase 3B.3 brief: both new indexes and the
  new internal functions are there, the provider and import audits pass, production still holds four live
  venues, and no dataset has been imported. This tracker did not query production again.
- **Built.** See "Phase 3B.2 as built" in the design. Two tables, `placeDetails` and `placeImportRuns`, and two
  indexes on `places`, `by_search_name_and_lat` and `by_search_name_and_apple_id`, and one optional field, `placeMatchReviews.lastSeenAt`. New internal functions in `placeImports.ts`. No cron, public
  function or client change.
- **Tested.** Examples of every matching, conflict, city, release and run rule in `placeImports.test.ts`,
  `placeImports.runs.test.ts` and `placeDetails.test.ts`. Property tests in
  `placeImports.property.test.ts`: random imports and edits keep the catalog sound and do what the preview
  said; an import that is stopped, repeated and raced ends like one that ran once; and random rejected
  rows, areas, releases and cancellations dismiss exactly the reviews whose record left the source.
  `placeImports.workflow.test.ts` runs the operator's tool and the local check on `convex-test`.
- **Real local backend.** Codex ran the local check at `aa2c32418`, when it had 12 steps, and all passed:
  246 synthetic venues and 246 references, and both audits clean. The same review found four faults,
  which are fixed since:

  | Found by Codex                                               | Now                                                                      |
  | ------------------------------------------------------------ | ------------------------------------------------------------------------ |
  | A venue joined one with another confirmed city and country   | An `ambiguous_match` review, by name and by Foursquare id                |
  | A rejected source row let the next import dismiss its review | Rows left out are sent as an id alone, and an unidentified row stops all |
  | An import could be cancelled after it had dismissed reviews  | A `finalizing` state that only completes                                 |
  | A preview was ready for a dataset that `validate` refused    | One dataset check for `validate`, `preview`, `start` and `resume`        |

- **Local check, all 16 steps.** Codex ran it on a real local backend at `5249ea7f2`: 348 synthetic venues,
  348 references and both audits clean. Phase 3B.3 ran it again at `e02c95a31` on a new local backend: 16
  of 16, exit code 0, 184 seconds.
- **Not verified.** The Foursquare adapter still has only synthetic rows. Phase 3B.3 measured transaction
  times on a real catalog.
- **Rollback.** Revert the code. If any import ran, first `cancel` open runs, or `finish` one that is `finalizing`, and keep the two tables, the
  indexes, `placeProviderRefs.newestRelease` and `placeMatchReviews.lastSeenAt` declared. The design says what to do with a
  `placeDetails` value that expires.
- **Open decisions.**
  1. Which contact fields of Overture and Foursquare we may keep, and how to leave out personal ones. The
     importer drops all of them until this is answered.
  2. Whether an import should refresh facts of a `live` venue, such as one that closed. Today it does not.
  3. Whether the two text searches are worth their cost beside the exact-name index. The
     pilot found the same catalog without them, for 71% fewer reads.

### Phase 3B.3

- **PR:** #1287, merged as `8bd6f12`. Completed.

The full results are in the [Lisbon catalog pilot](../reports/lisbon-catalog-pilot.md). **The
pilot added nothing to production**, which already had four live Lisbon venues.

- **What ran.** The code of `e02c95a31`, unchanged, on isolated local Convex backends, with real Overture releases
  `2026-12-16.0` and `2026-11-18.0`. Overture is the one provider. Contact fields stayed off.
- **Results.**

  | Area                                    | Source rows | Venues created | Reviews | Preview equal to import | Audits |
  | --------------------------------------- | ----------: | -------------: | ------: | ----------------------- | ------ |
  | Central Lisbon                          |      10,616 |          3,116 |      44 | Yes                     | Clean  |
  | A wider box, not the exact municipality |      53,157 |          9,584 |   1,341 | Yes                     | Clean  |

- **Verified.** A repeat import changes no catalog row. A killed, paused, cancelled or resumed import, changed data,
  another release and an interrupted cleanup all behave as designed. An older real release changes nothing. A real monthly
  refresh loses no venue and keeps an editor's locked name.
- **Code changes.** None. No importer fault was confirmed.
- **Limitations.** No hours, price, quality, photos or features. Landmarks repeat under names in other languages. Every
  Foursquare row is kept out by its placeholder confidence. Venues that left the source stay. Times come from a local
  backend, not a hosted one.
- **Not measured.** The share of people's saved venues that the catalog holds, whose target is 95%. It needs production
  saves.
- **Readiness.** The importer is ready. A production import is not, until a tested internal function can hide imported venues
  and another can settle identity reviews and merge catalog venues. After that, central Lisbon only, as `catalog` rows.
  Not ready for Discover, date or trip suggestions.
- **Decisions needed.** Foursquare rows inside Overture; website links; where attribution shows; new venue types; what to do with
  a venue that closed or left the source. The report's section 18 has the detail.
- **What the next phase needs.** The hide and settle functions above, the two text searches removed before a larger import, neighbouring cities seeded for any wider
  area, a screen to settle reviews, and a source for hours. Audits must be split before about 75,000 venues.

### Phase 3B.4A

Safe catalog rollback and venue visibility controls. Merged in #1288 on 24 December 2026, after the check on a real local backend passed.
Confirm its production deploy before any import.

- **Why.** The pilot found that an imported venue shows in search at once and that nothing could hide it.
- **Built.** See "Phase 3B.4A as built" in the design. `places.importRunId`, `places.hiddenBy`, the index
  `by_import_run_id`, and the tables `placeVisibilityOperations`, `placeVisibilityChanges` and `placeVisibilityChecks`. Internal functions in
  `placeVisibility.ts` and the operator's tool `tools/place-visibility.mjs`. `places.updatedAt` is now set with every change
  of a fact. No cron, public function or client change.
- **Tested.** Every protection, both directions, stale previews, interruption, overlap, repeated cycles and later imports in
  `placeVisibility.test.ts`; random imports, hides, restores and stops in `placeVisibility.property.test.ts`; the tool in
  `tools/place-visibility.test.mjs`; and all 15 steps of the local check on `convex-test` in `placeVisibility.workflow.test.ts`.
- **Verified on a real backend.** 24 December 2026, with the backend from Convex's official image, revision `26984c6`, the build the Lisbon
  pilot used. All 15 steps of `tools/verify-place-visibility.mjs` passed on an empty anonymous local deployment, and all 16 of
  `tools/verify-place-import.mjs` on another. The first run stopped at step 12: a restored venue stayed out of an identical earlier
  search. `searchCatalog` searched one index twice with different filters, and Convex never refreshed the cached answer. See "Search and
  Discover" in the design.
- **Not verified.** Speed at the size of central Lisbon. Nothing ran on the shared development deployment or on production.
- **Deploy.** Before any production import, because a venue imported by older code has no owner on record and cannot be rolled back.
- **Rollback.** Finish, cancel or restore every operation, revert the code, and keep the fields, the index and the tables declared. Keep
  `model/catalogSearch.ts`, its call in `searchCatalog` and its test too, or the stale search results come back.

### Phase 3B.4B

Identity review resolution and controlled catalog-to-catalog merging. Merged on 26 December 2026 in #1316, and deployed.

- **Why.** The pilot left open reviews and duplicates that an import cannot settle, and nothing could answer them.
- **Built.** See "Phase 3B.4B as built" in the design. The tables `placeReviewDecisions` and `placeMerges`, internal functions in
  `placeIdentityReviews.ts` and `placeMerges.ts`, and the operator's tool `tools/place-identity.mjs`. No cron, public function or client change.
- **Supported.** Settle an open `ambiguous_match`, `provider_conflict` or `incomplete_candidates` as an existing catalog venue or a new one. Merge one
  catalog venue into another, with its ids, redirects, reviews and private links.
- **Refused.** Anything with Apple data, a live, hidden or merged venue, a loser with editorial facts, city and field reviews, a record that a newer
  import did not confirm, and any id that would have to be taken from another venue.
- **Changed in the importers.** They respect an operator's answer, and every open review of a record takes the values of the newest release. A review about a second id stores its record, and no other record changes it. A new record with a second id
  that an operator retired goes to review near that id's venue, and always when that venue has an Apple point. `places:storeCatalog` waits for an open merge
  and no longer merges away a venue that others were merged into.
- **Tested.** On `convex-test`: `placeIdentityReviews.test.ts`, `placeMerges.test.ts` with a Lisbon-style case beside four live Apple venues, random imports, answers,
  merges, hides and restores in `placeIdentity.property.test.ts`, the tool in `tools/place-identity.test.mjs`, and all 16 steps of the local check
  in `placeIdentity.workflow.test.ts`.
- **Checked on a real backend.** The first 14 steps of `tools/verify-place-identity.mjs` passed on an isolated self-hosted Convex backend. The pull request links the run.
- **Not verified.** Steps 15 and 16 on a real backend, which must pass before the merge.
  Real overlap of two operators, speed at the size of central Lisbon, and any run on the shared development deployment or on production.
- **Deploy.** Two new tables and four optional fields on `placeMatchReviews`: `proposedRef`, `countryCode`, `region` and `kind`, so any order with other work is safe.
- **Rollback.** Finish every open merge, revert the code and keep both tables and the fields declared. A merge itself stays.
- **Left for 3B.5.** The pilot's copy was imported by older code, so import it again with this code before settling anything as new. The Apple question, so duplicates of the four live venues can be settled. The decisions on Foursquare rows and attribution. An operator's pass over the
  pilot's duplicates and reviews, on a local copy first. A split for a wrong merge is not built and not planned here.

### Phase 5B

Link sync for new and changed saves, its recovery, sweep and daily audit. Built and on in production.

- **Built.** See [Phase 5B as built](save-venue-migration.md#phase-5b-as-built). The table `savePlaceLinkJobs`, two crons, and the Apple Place ID in the venue editor.
- **On.** The owner reported on 27 December 2026 that `SAVE_PLACE_LINKS_ENABLED` is `true` in production.
- **Not done.** The production preview was not refreshed. The last record has 734 distinct Apple IDs and 0 matches.
- **Activation.** Its date, preview and first audit are not recorded yet. Record them here: the Phase 6 backfill waits for two weeks of clean audits from that date.

### Phase 6

The backfill that links older saves, its audits, and one shared restricted record for each eligible ID with no verified venue. Merged on 27 December 2026 in #1334, and deployed. Both controls ship off.

- **Built.** See [Phase 6 as built](save-venue-migration.md#phase-6-as-built). The tables `savePlaceLinkRuns`, `restrictedVenues` and `saveLatencies`, a daily sweep of unused records, internal functions in `savePlaceBackfill.ts`, and more checks in the daily audit.
  No public function or client change, and no cron starts the backfill.
- **Decision, 27 December 2026.** A private candidate for each save is not enough. New, edited and older saves share one restricted record for each eligible ID. Later that day: only a place that one Apple lookup by our server confirmed, by name, city or point, ID and a category on a short list, is eligible. Everything else stays private. The final decision that day adds hotels and shops to that list, under the same rules, and leaves the place a person stays at on a trip out of it. A record is never searchable by itself. See [the shared record](save-venue-migration.md#the-shared-record-of-an-unverified-id).
- **Not behind a control.** Each lookup that already runs also keeps its evidence in `items.confirmedPlaces`, from the merge on. No app can read it.
- **Off.** `SAVE_PLACE_VENUES_ENABLED` and `SAVE_PLACE_BACKFILL_ENABLED` are not set anywhere. Merging creates no record and starts no backfill.
- **Checked on a real backend.** All ten steps of `tools/verify-save-place-backfill.mjs`, and all eleven of `tools/verify-save-place-links.mjs`, passed on an isolated self-hosted Convex backend.
- **Preview, 27 December 2026.** The owner reported 576 saves and 1,124 candidate places, none confirmed: 1,016 with no evidence and 108 with no category. It only finished at one save a page, so previews and batches now read smaller pages by themselves after a timeout.
- **Older saves.** [A separate job](save-venue-migration.md#check-older-saves-against-apple) can ask Apple about the 1,016. It is built and off: `SAVE_PLACE_REVERIFY_ENABLED` is not set anywhere, and it has never called Apple. Record its estimate, first five and final counts here.
- **Not verified.** Anything on production, a restored backup, and save, edit, retry, delete, planning and offline reconnect on an iPhone and an Android phone.
- **Rollout.** Not started. First the shared records, for current saves, with a clean audit. Then the backfill, which waits for Phase 5B's two weeks of clean audits. Record here the preview, the first ten saves, each pass's counts, the second pass's zero writes and the final `verify`.
- **Rollback.** Turn both controls off, keep every link and record, and keep the tables and both fields (`savePlaceLinks.restrictedVenueId` and `items.confirmedPlaces`) declared.

### Phases 3B.4C and 3B.5, proposed

- **3B.4C: import matcher performance optimization and verification.** Remove the two text searches that the pilot found redundant, and
  show that the catalog stays the same. The matcher searches one index twice with different cities in one mutation, so Convex may miss a
  conflict on that read. The read of `by_search_name_and_lat` still conflicts for a namesake nearby.
- **3B.5: controlled central Lisbon production pilot.** Only with explicit approval, and after 3B.4A and 3B.4B, the decisions on
  Foursquare rows and attribution in the [pilot report](../reports/lisbon-catalog-pilot.md#18-outstanding-provider-decisions), and
  its [conditions](../reports/lisbon-catalog-pilot.md#19-production-rollout-recommendation). The number of the phases after Phase 3 in
  the design does not change.
