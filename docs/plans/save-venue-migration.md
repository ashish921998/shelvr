# Link existing saves to the shared place catalog

Proposed rollout for Shelvr, 19 December 2026, revised 27 December 2026. Reviewed against main at `558108ee1`. No migration has run.

This plan covers how saves get linked to the shared catalog: Phase 1 (this PR), Phase 5 (link new and changed saves) and Phase 6 (link history) of the roadmap in the [place catalog design](../architecture/place-catalog.md#roadmap). That design is the authority for the tables, the identity rules for venues and the order of the phases; this plan does not repeat them.

## Decision

Keep every save ID. Add a private relationship for each place on a save. Keep the current reads and writes working throughout. A successful first release changes which questions the backend can answer, with no visible change to people's maps or plans. Publishing places, ranking them and changing planner results are separate releases.

The relationships are **`savePlaceLinks`**, named to distinguish them from the existing **`savePlaces`** table, which contains one lightweight copy per ready save. Do not rename or repurpose that table. The current sync helper replaces whole rows and would erase extra fields on them.

## Baseline and acceptance criteria

A read-only production check on 19 December found 410 items, 408 ready, and 408 distinct matching `savePlaces` rows. There were zero differences in owner, cities, names or pins. Of 1,115 pins, 960 carried 598 distinct Apple IDs and 155 lacked an ID. Another 35 ready saves had place names but no pins. The largest save had 30 names and the largest pin array had 28 pins. These are observations, not limits. The earlier estimate of 710 venues used a proximity heuristic. Never use it as a merge rule or expected row count.

Repeat the baseline immediately before launch. Compare against current data in the same transaction per item, since people can keep saving. A save with no places needs no links. A save with three different places needs three links even if another save mentions the same three. Count distinct accounts per venue only when calculating popularity later.

## Phase 1 result

Phase 1 adds a pure mapping and a read-only preview. It adds no table, no index, no public function and no writer. No row changes and nothing is scheduled.

### What the audit found

These facts shape the schema and constrain Phase 5.

- **Three sources describe one save's places.** They are the names in `items.places`, the pins in `items.placePins`, and the `open_maps` intents that readers use as labels. A pin's `name` is the save's own wording, not Apple's. `items.latitude` and `items.longitude` hold a photo's capture point, never a place.
- **Pairing rules differ between readers.** The map, the planners and `savePlaces` each pair a name with its pin in a slightly different way. The removal code matches a name to a pin on the part before the first comma, so `Joe's Pizza, Soho` names the pin `Joe's Pizza`. The mapping does the same when exactly one free pin fits. The preview counts the names it still leaves without a pin while some pin has the same venue name (`unpairedNamesWithPin`), one per name, not per save. Phase 5 must choose one rule and keep the old readers on theirs until each one switches.
- **`placeKey` has no word boundaries.** It folds case and accents and keeps only letters and digits, so `Bar Tola` and `Bart Ola` share a key. Inside one save this is acceptable. It is not a safe identity across saves.
- **Removals apply at read time.** `visibleItemPlaces` hides a `placeRemovals` venue only on saves created at or before the removal. No code path has written a removal since #1165 (PLACE-03). A link keeps a hidden place as an `excluded` link with reason `removed`. Dropping it would lose the place for good if the removal is later restored. That resolution is fixed when the link is written, so any future code that adds or restores a removal must queue a reconcile of the owner's saves it affects.
- **A correction lives on the save.** `placesEdited: true` replaces the names and pins, and `completionPatch` keeps them across a retry. A link must copy the corrected pin, never the classifier's.
- **A retry deletes the `savePlaces` row** while the save processes and writes a new one when it settles. Links built from the same rule flap the same way. A reader that switches to links must treat a processing save as "no answer", not as "no places".
- **Clients send raw identities back.** The map's place ID is `saved-apple:<appleId>` or `<itemId>:<name>:<lat>:<lng>`. `setVisited`, `markVisitedBefore`, `addSavePlaces` and `addTripStop` take `{itemId, name}`. A link must never rename a place or move its pin, or those calls stop matching.
- **Several tables copy a place and never re-sync it.** They are `sharedListPlaces`, `tripStops`, `savedDatePlans.stops`, `planShares.places` and `placeVisits.stampPlaces`. Deleting a save keeps them, as the rules require. Links must not try to repair them.
- **The catalog's Apple ID index is not unique.** `places.store` reads `by_apple_id` with `.first()`, and `storeCatalogPlace` uses `.unique()`, which throws on a duplicate. The mapping reads two rows and treats a second row as ambiguous.
- **Catalog rows are searchable.** `places:searchCatalog` returns `live` and `catalog` rows. Linking a private occurrence to a new catalog row would publish it. Phase 1 never writes `places`.
- **`places:inArea` needs an Apple ID.** A pin without one can never become a Discover pin through a link.
- **`spaceItems` intents are not mapped.** `placesFromAnySource` also reads a space membership's intents. They belong to the hidden space behind a city's plans, not to the save, so the mapping leaves them out. Phase 5 must keep that reader on its current source.

### Proposed `savePlaceLinks` schema

One row per place occurrence on a ready save of a live owner. A save with no places has no rows.

| Field               | Type                      | Notes                                                                                                                                                                                                                           |
| ------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `userId`            | `Id<"users">`             | The save's owner. Never from a client.                                                                                                                                                                                          |
| `itemId`            | `Id<"items">`             | The save.                                                                                                                                                                                                                       |
| `savedAt`           | `number`                  | The save's `_creationTime`, so removals can be applied by date.                                                                                                                                                                 |
| `key`               | `string`                  | The occurrence key: the place key, with `#2`, `#3` for repeats in one save. `~` when the name has no letters or digits.                                                                                                         |
| `order`             | `number`                  | Position in the save.                                                                                                                                                                                                           |
| `name`              | `string`                  | The save's own wording. Private.                                                                                                                                                                                                |
| `aliases`           | `string[]?`               | The occurrence's other name spellings, which share its key. Exclusions read them. Private.                                                                                                                                      |
| `pinName`           | `string?`                 | The pin's own name, set whenever the occurrence has a pin. It can differ from `name`, as in `Orchid, Alfama` paired with a pin named `Orchid`. The map shows this name and removals match it. Private.                          |
| `city`              | `string?`                 | From the pin, else the only city of the save, else the one save city that its name, pin and map labels name between them. Labels that name two cities leave it empty. Never guessed for an unlabelled pin in a multi-city save. |
| `point`             | `{lat, lng}?`             | The save's pin, corrected if the person corrected it.                                                                                                                                                                           |
| `appleId`           | `string?`                 | From the pin.                                                                                                                                                                                                                   |
| `category`          | `string?`                 | The pin's Apple category, so readers that filter by it today can read the link.                                                                                                                                                 |
| `cuisine`           | `Cuisine?`                | The pin's cuisine, for the same reason.                                                                                                                                                                                         |
| `corrected`         | `boolean`                 | Copied from `placesEdited`.                                                                                                                                                                                                     |
| `sources`           | `{kind, index}[]`         | Which names, pins and intents this occurrence came from, in that order and each by index.                                                                                                                                       |
| `placeId`           | `Id<"places">?`           | Set only for a `matched` resolution. Kept when the provider ID that matched it is retired.                                                                                                                                      |
| `restrictedVenueId` | `Id<"restrictedVenues">?` | The shared restricted record of the ID. Set only on a `candidate`, while no verified venue has the ID. See [The shared record](#the-shared-record-of-an-unverified-id).                                                         |
| `resolution`        | union                     | `matched`, `candidate`, `ambiguous`, `missing_id`, `name_only` or `excluded`.                                                                                                                                                   |
| `matchedRef`        | `{provider, ref}?`        | The provider ID that matched, set with `placeId`. A split re-resolves the links whose `matchedRef` moved.                                                                                                                       |
| `reason`            | `string?`                 | Why an `ambiguous` or `excluded` occurrence did not link: the mapping's reason, such as `save_conflict` or `address`.                                                                                                           |
| `mappingVersion`    | `number`                  | The mapping version that wrote the row. Raising it makes the reconciler rewrite older rows, save by save.                                                                                                                       |
| `resolvedAt`        | `number`                  | When the writer last resolved it. The sweep finds unresolved links by `appleId` and `resolution` (`by_apple_id_and_resolution`), not by this time.                                                                              |

Indexes are `by_item_and_key` (`itemId`, `key`), `by_user_and_saved_at` (`userId`, `savedAt`), `by_place_and_user` (`placeId`, `userId`) and `by_apple_id_and_resolution` (`appleId`, `resolution`), which lets the sweep link a `candidate` once its venue arrives. Phase 5B adds `by_resolution_and_apple_id` (`resolution`, `appleId`), which lists the IDs that wait. Phase 6 adds `by_restricted_venue` (`restrictedVenueId`), which tells whether a shared record is still in use. The schema change goes in Phase 5's first pull request, with the account-deletion drain and its tests. There is no separate `hidden` flag: a removed place is stored as `excluded` with reason `removed`, and readers still apply removals when they read. The validators are in the design's [proposed schema](../architecture/place-catalog.md#proposed-schema).

**Phase 5A.** `schema.ts` declares this table and its indexes, and the account-deletion drain in `users.ts` removes a person's links before their saves, at most 100 rows a pass. A pass that removes links stops there, so links never use the read limit that a person's saves, trips and spaces need. Phase 5B adds the writer, and nothing reads a link yet. The drain queues no recount, because `placeStatsQueue` does not exist: the phase that adds it must add that step.

The schema checks field types and that `resolution` is one of the six values. It does not check these rules, which the Phase 5B writer must keep:

- One row per `itemId` and `key`. Convex indexes are not unique.
- `userId` and `savedAt` come from the item the mutation has just read, never from an argument, and the owner passes `liveOwner` in that same mutation.
- `placeId` and `matchedRef` are set together, and only on a `matched` link. Every other resolution has neither.
- `restrictedVenueId` is set only on a `candidate`, and its record has the same ID as the link.
- `reason` is set only on an `ambiguous` or `excluded` link.
- Deleting one save removes its links in the same transaction.

The 20 December revision changed three things here. It added `category` and `cuisine`, which today's map filters and emoji read from a pin. It split the reason out of `resolution`, so a reader can filter by `resolution` with one closed set. It added `resolvedAt`. Nothing else in the mapping changed. A second revision the same day added `matchedRef` and `mappingVersion`, so a link keeps its place across a provider change and a mapping change never needs a delete by range (design: [A link outlives its provider id](../architecture/place-catalog.md#a-link-outlives-its-provider-id)).

### Identity rules

`saveOccurrences` in `convex/model/saveVenues.ts` builds the occurrences and `resolveOccurrence` resolves each one. Labels are read in `convex/model/venueLabel.ts`, on top of the removal code's `parseLabel` and `namesPin`. The rules are as follows.

1. Names are matched in a fixed order, sorted by their text, so an occurrence takes the wording of its name that sorts first, and the occurrences then follow the order of their earliest names in the save. The other spellings are kept as `aliases`, and the address, generic and locality exclusions read every spelling and the pin's own name, so they do not depend on name order or on which spelling names the occurrence. The occurrence's city still comes from every name it holds. So the order of the save's names never decides a pairing or which occurrence a name or intent joins; pin order still decides which of two identical branches a name joins. Every name is first tried for an exact match: it pairs with the first unclaimed pin that has the same key, where a trailing part that spells the save's one city in any form, commas included (`Washington, DC` for `Washington, D.C.`), is dropped. Only the names left over are then tried loosely: it pairs with the one unclaimed pin that the removal code's label rule (`namesPin` in `model/placeRemovals.ts`) says it names: the same venue before the first comma, with no contradicting area or city. A trailing city that holds a comma, such as `Washington, DC`, is read as that one city first, so it is never taken for an area. A city named in either label, or the pin's own city, must not contradict the other side. A pin in Lisbon never pairs with a name that says Porto. A name that adds an area never pairs loosely with a pin that has a city but no area, because the mapping cannot tell a neighbourhood from a city the save does not list; such a name stays unpaired and `unpairedNamesWithPin` counts it. When two pins fit, it pairs with neither. A pin that two names fit pairs with neither, unless the names share a key and fit each other. A pin whose fitting names together name two cities pairs with none of them, in either pass, so a city-free pin never takes one of those cities. A name with no pin joins an earlier occurrence with that key, else it becomes name-only. Every pin left over becomes its own occurrence. Each `open_maps` intent joins the first occurrence with its key, else the one occurrence that rule says it names, else it becomes intent-only.
2. Every merge, exact or loose, keeps the cities that the labels and the pin's own city name. Cities are compared by `placeKey`, so `St. Louis` and `St Louis`, or `São Paulo` and `Sao Paulo`, are one city, reported in the save's spelling. A save that lists both spellings has one city, in the spelling it lists first. A label names a city when everything after one of its commas spells it, so `Tigre, Washington, D.C` names `Washington DC`. The catalog row's city is compared the same way. Two sources join only when together they name at most one save city. A single label or pin that names two cities becomes its own occurrence, flagged `cityConflict`. Resolution checks run in this order: exclusions, a missing Apple ID, `save_conflict`, then `city_conflict`. So a flagged occurrence reports the first reason that applies, for example `excluded` for a pharmacy or `save_conflict` when another place in the save uses its Apple ID. Whatever the reason, it stays unlinked.
3. Every source position belongs to exactly one occurrence. A name and its pin count once. Two pins with one name stay two occurrences, so branches stay apart.
4. An occurrence with a pin is hidden when a removal hides that pin. One without a pin is hidden when a removal hides all its sources. An occurrence is excluded and stays private when it is hidden, looks like a street address (including a leading or trailing house number), is a generic name, names one of the save's own cities, or has a sensitive category (`Hospital`, `Pharmacy`, `Police`, `School`), in any letter case and with any spaces or punctuation.
5. In this mapping only an Apple ID can link. With no ID the occurrence is `missing_id` when it has a point and `name_only` when it has none.
6. One Apple ID in one save under two place keys, in two cities, on pins more than `SAME_PLACE_KM` apart, or with a sensitive category on only some of its pins is a `save_conflict`. Repeats of one venue, with one key, one city and pins close together, stay linkable. Two catalog rows with the ID are a `catalog_duplicate`. A catalog row in another city is a `city_conflict`, and one more than `SAME_PLACE_KM` (0.3 km) from the pin is a `point_conflict`. All four stay unresolved.
7. An ID with no catalog row is a `candidate`. It never becomes a `places` row automatically. With [evidence that it is a public venue](#the-shared-record-of-an-unverified-id), it gets one shared restricted record, which holds the provider and the ID and nothing else. The owner revised this on 27 December 2026: before that, a candidate had only its private link.
8. Names and distance never link on their own.

The house-number rule is conservative. A name such as `Studio 54` is excluded as an address. Losing a link costs less than publishing an address.

### Running the preview

`saveVenuePreview:preview` is an internal action. It pages through `users`, `items` and `savePlaces` with internal queries of at most 100 rows and 4 MB each. The users pass reads no saves; it takes its save counts from the saves pass. The saves and `savePlaces` pages check `ctx.meta.getTransactionMetrics()` after each save or row, while they read a save's removals, and before each catalog lookup. That count comes from the runtime, so every document read is included, a deleting owner's too. Each owner is read once per page. A page that has read more than 8 MB returns `{ kind: "overBudget" }` and is read again at half the page size, down to one row. This keeps each query well under Convex's 16 MiB read limit. A single save that passes the budget on its own stops that pass: the saves or `savePlaces` after it are not counted, and the report is incomplete. The action folds the counts in memory and returns one report. It reads the catalog only by `by_apple_id`, makes no provider call, writes nothing and schedules nothing. It logs one `save_venue_preview` line with counts only. The report holds counts, the largest save's sizes and, for each city with at least five saves, that city's `placeKey` and counts, so two spellings of one city share a row. Smaller cities are added up into one `smallCities` entry. It holds no names, Apple IDs, user IDs or item IDs. Every counter is reported, with 0 when it never fired. `pageSize` sets the rows per page (1 to 100, default 25). `maxPages` sets one page budget for all three passes together (default 2,000). A page that Convex stops at its one-second limit is read again in the same way: half the size, from the same place, with every try counted in `maxPages`. After twenty good pages in a row the size doubles again, up to the size asked for. A report with `scanComplete: false` ran out of page budget or time, met a save whose reads alone passed the byte budget, or cut off a save's removals. The counts do not depend on the page size, so a rerun on unchanged data gives the same report.

The function is not deployed. After the deploy that carries it, run it from `apps/backend`:

```bash
pnpm exec convex run --prod saveVenuePreview:preview '{}'
```

Read `readiness` first. `scanComplete` says only that every row was read. `readiness.ready` is true only when the scan is complete, no blocking counter fired and no required counter is missing. `readiness.blocking` names each blocking counter that fired and `readiness.missing` each required counter the report lacks. `readiness.investigate` names the counters to explain before Phase 5; they do not block. `evaluateReadiness` in `convex/model/venuePreviewCounters.ts` decides this from one table that gives each counter its class:

| Class       | Counters                                                                                                                                                                                                                 | Why                                                                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Blocks      | `projectionMissing`, `projectionStale`, `projectionDuplicate`, `projectionOwnerMismatch`, `projectionForNonReady` (both passes), `projectionOrphans`, `removalsTruncated`, `unrepresentedSources`, `sourcesClaimedTwice` | The projection or the mapping disagrees with the save. `writeSavePlace` deletes a non-ready save's row, so a failed save that keeps one is an inconsistency. |
| Investigate | `readySavesWithoutLiveOwner`, `projectionWithoutLiveOwner` (both passes), `matched_hidden`, `ambiguous_catalog_duplicate`, `excluded_address`, `unpairedNamesWithPin`                                                    | Expected while an account deletion drains, or a decision listed under Phase 5 readiness.                                                                     |
| Info        | Everything else: sizes, statuses, resolutions and coverage                                                                                                                                                               | Compared with the baseline, not with 0.                                                                                                                      |

The two passes count different things. The saves section counts saves: it reads at most two `savePlaces` rows for each save, which is enough to see a duplicate, and counts each problem those rows show once for the save. The projection section reads every row and classifies each one. A save with a third row is still caught by `projectionDuplicate`; read the projection section for what each row holds.

Then compare `pins`, `pinsWithAppleId`, `pinsWithoutAppleId`, `savesWithNamesNoPins` and `providerIds.distinct` with the baseline above, and explain every difference before Phase 5.

The production baseline was not repeated in Phase 1. Production reads need a deploy or a production-data permission that this phase did not have.

### Risks and mitigations

| Risk                                                                                      | Mitigation                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A link renames or moves a place and breaks `setVisited`, `addTripStop` or a map place ID. | A link stores the save's own name and pin, never the catalog's. A reader keeps returning the save's fields.                                                                                                                                                    |
| A retry removes the projection, and a reader shows a save as having no places.            | A reader falls back to the save while it processes. The preview counts `status_processing`.                                                                                                                                                                    |
| A removal is lost, or applied to a newer save.                                            | Hidden occurrences are kept and flagged. Removals stay read-time, keyed by `savedAt`.                                                                                                                                                                          |
| A private place becomes searchable through the catalog.                                   | No automatic insert into `places`. Only `matched` links to an existing row. A catalog import is its own reviewed change.                                                                                                                                       |
| Duplicate catalog rows for one Apple ID link a save to the wrong row.                     | Read two rows; a second row makes the occurrence ambiguous. Fix the duplicates before linking.                                                                                                                                                                 |
| Apple's terms limit storing its coordinates.                                              | Links store the save's existing pin. The shared catalog gets no new Apple coordinates from this migration.                                                                                                                                                     |
| The address rule drops a real venue whose name holds a number.                            | The occurrence stays private and unresolved, not lost. The preview counts `excluded_address` so the rule can be tuned.                                                                                                                                         |
| Readers disagree on how names pair with pins.                                             | `unpairedNamesWithPin` measures what the mapping leaves unpaired. Each reader switches only after a side-by-side check.                                                                                                                                        |
| A deleting account's saves are linked.                                                    | The preview and the future writer act only for `liveOwner`. The preview counts `readySavesWithoutLiveOwner`.                                                                                                                                                   |
| One user's removals exceed a page.                                                        | For each save the preview reads up to 201 of the owner's removals made since the save and applies the first 200. If there are more, it counts `removalsTruncated` and reports `scanComplete: false`. The Phase 5 writer must read them by index without a cap. |

### Phase 5 readiness

The mapping and its rules are ready to back a writer. The tests cover two accounts and one venue, one account with several saves of a venue, several venues in one save, same-named places in different cities, two branches in one city, missing IDs, points and cities, conflicting IDs, corrections, removals, deleted saves, deleting accounts, legacy saves, Google Maps list imports, multi-city saves and saves without places. Property tests show that every source is claimed exactly once, that keys are distinct, that the mapping is deterministic and that nothing links without an Apple ID.

Phase 5 should not start until these steps are done:

1. Deploy this change and run the preview on production. `readiness.ready` must be true, every `readiness.investigate` counter and every difference from the baseline must be explained.
2. Decide what to do with `catalog_duplicate` rows and with the `excluded_address` count.
3. Choose one name-to-pin pairing rule and list each reader that keeps its own until it switches.
4. Write the account-deletion drain for `savePlaceLinks` and its tests before any writer is enabled. Built in Phase 5A; it must be deployed before the writer is.
5. Ship roadmap Phase 2, so links resolve through `placeProviderRefs` (`by_provider_and_ref`). For an Apple ID held by one row, the mirror on `places` must equal the active ref (until a provider exit retires it, when the mirror keeps the last one); an ID held by more rows has no ref and must have an open `possible_duplicate` review, and its links stay `ambiguous`.

### Compatibility with the revised design

The preview needs no change for the revised design, and none was made. Its one catalog read is `places.by_apple_id`, which Phase 2 keeps: `appleId` stays on `places` as the mirror of the active Apple ref. An Apple ID held by two rows keeps both rows' `appleId` until an editor merges them, so the preview still reports it as `ambiguous_catalog_duplicate`. Its resolutions are the proposed `resolution` values, and the mapping's reasons (`AmbiguityReason` and `ExclusionReason` in `model/saveVenues.ts`) are the `reason` strings. The preview's counters prefix the reason with the resolution (`excluded_address`, `ambiguous_save_conflict`); a stored link keeps the bare reason. A `matched` occurrence on a hidden row (`matched_hidden`) is a `matched` link, as Phase 5 says; `readiness.investigate` lists it so its count is explained before Phase 5, not because it blocks linking. The mapping in `model/saveVenues.ts` is unchanged, so no differential run against the earlier head was needed.

## Phase 5: link new and changed saves

- Keep `items` authoritative and `savePlaces` as the existing read model. Reuse `places` for venues. Leave `users` unchanged.
- Add `savePlaceLinks` with owner from the item, item ID, saved time, stable per-item occurrence key, original order, private name and city, the pin's category and cuisine, any local correction, and optional `placeId`. Index by item and occurrence, by owner and saved time, and by place and owner. Keep the source positions for names and pins so an audit can detect omissions, duplicate matches and reordering. No new public endpoint needs to return these rows.
- Derive occurrences with `saveOccurrences`, the Phase 1 mapping. A name and its matching pin represent one occurrence. Preserve distinct branches, repeated source positions, pins without names in the names array, name-only entries and intent-only places used by current readers. Never infer a city from a multi-city save when the pin is unlabelled.
- Link only a unique, consistent provider ID match to a `places` row of any status, resolved by an indexed lookup on `placeProviderRefs` inside the writing mutation, reading refs in either state. A matched link keeps its `placeId` when its ref is retired, for example when Shelvr leaves Apple; it changes only when the save changes, its place is merged, or its ref moves in a split. A save never inserts or edits a `places` row (rule 3 of the design): an ID with no venue stays a `candidate` with a shared restricted record, and a later sweep links it once Phase 3's import or an editor adds the venue. A hidden row still links: hiding a place keeps it on its savers' own Map (rule 6 of the design), so the preview's `matched_hidden` is stored as `matched` with its `placeId`. Ambiguous matches, conflicting cities and private addresses stay private with no `placeId`. Never merge on name or distance alone. Do not send save content to providers or copy a save's coordinates into the shared catalog.
- **Privacy gate** — `places:searchCatalog` already returns both `live` and `catalog` rows, so a catalog row is searchable. Linking records which public venue a private occurrence names and changes nothing about that venue. Never promote a hidden venue, add a private source URL or expose a save through search, Suggestions, a list or a count.

### Capture ongoing changes before copying history

Deploy the additive schema, account deletion support and disabled controls first. Keep separate controls for link synchronization, the historical job and each new reader. Account and item deletion cleanup stays active even with all controls off.

Use `model/savePlaces.ts` as the common integration point. Audit every item writer, including direct picked places, settlement, retries, later pin lookup and identification, multi-city list splits, corrections, removal, re-save and deletion. Reconcile the complete desired set by item and occurrence key. Insert missing links, update changed links and remove stale ones. No provider calls on the save path.

For isolation, enqueue small reconciliation jobs transactionally with the existing save write, carrying only item ID. Each worker re-reads current state, checks `liveOwner` inside the mutation and reconciles from scratch. A missing, non-ready or deleting item cannot recreate links. Stale jobs cannot replay an earlier pin or undo a correction. On item deletion remove links in the deletion transaction. Extend the bounded `users.ts` deletion drain and account-deletion tests before enabling any link writes. Preserve trip stops and shared-list snapshots that intentionally outlive deleted saves.

Track failures and reconcile missed jobs with a bounded sweep. Until a reader can verify freshness against the source, it must keep using the existing data. Test scheduling failure, retry, duplicate delivery, out-of-order completion and concurrent deletion. Enable synchronization in development first, then production with all reads unchanged.

### Phase 5B as built

`model/savePlaceLinks.ts` holds the one reconciler. `savePlaceLinks.ts` holds its jobs, and `model/savePlaceLinkAudit.ts` its audit. It is
off unless the backend's `SAVE_PLACE_LINKS_ENABLED` is exactly `true`.

- **Queue.** Every save writer already goes through `syncSavePlace` or `syncSavePlaceOf`. Those now also put the item ID in
  `savePlaceLinkJobs` and schedule `savePlaceLinks:reconcile`, in the save's own transaction. The `savePlaces` backfill does not, so
  running it never starts the historical run by accident.
- **Reconcile.** It reads the current save, its removals and its owner, derives every occurrence with `saveOccurrences`, and inserts, updates or
  removes links until they agree. A missing, unready or deleting save ends with none. When nothing changed it writes no link.
- **Resolve.** An Apple ID resolves through `ownership` in `model/providerRefs.ts`: refs in either state, the mirrors, and one step of `mergedInto`. Two owners give
  `catalog_duplicate`. A broken merge or a doubled ref gives `catalog_broken`. A matched link keeps its venue as described in
  [A link outlives its provider id](../architecture/place-catalog.md#a-link-outlives-its-provider-id).
- **Recover.** Every 10 minutes `savePlaceLinks:recover` schedules the jobs that are still waiting, with a longer wait each time. After five attempts it
  stops until the next audit or the next edit of that save.
- **Audit and sweep.** Once a day `savePlaceLinks:audit` compares every save with its links, repairs at most 1,000 saves a run, and logs counts only.
  This is also what links a waiting `candidate` once its venue is verified. A save with no link and no job is history: it is counted as
  `unlinkedSaves` and left for Phase 6.
- **Deletion.** Deleting a save removes its links and its job in the same transaction, and account deletion removes both, whether links are on or off.

**What the audit's counts mean.** `readiness.ready` is false when a blocking count is not 0.

| Count                                      | Class       | Meaning                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `staleSaves`, `orphanLinks`                | blocks      | A difference with no known cause. Expected once after links were off while linked saves changed.                                                                                                                                                                                                                                                                                                        |
| `failedJobs`, `failedRepairs`              | blocks      | A save that cannot be reconciled. The backend log has the error.                                                                                                                                                                                                                                                                                                                                        |
| `unlinkedSaves`                            | investigate | Saves from before links were on. It must not grow while they are on.                                                                                                                                                                                                                                                                                                                                    |
| `matchedWithoutRef`                        | investigate | A match whose provider ID was deleted. The link stays.                                                                                                                                                                                                                                                                                                                                                  |
| `unrepairedSaves`                          | investigate | More than one run could repair, the run was `readOnly`, or links were switched off during it.                                                                                                                                                                                                                                                                                                           |
| `catalogChangedSaves`, `olderMappingSaves` | info        | Explained: a venue was verified, merged or given another's ID, a corrected venue now fits a waiting link, a waiting place has no shared record yet or lost its evidence, one save has an ID on both a sensitive and another pin (a rule that applies from the Phase 6 merge, once for each such save), or the mapping version went up. A matched link is not checked against a corrected city or point. |

#### The shared record of an unverified ID

The owner decided on 27 December 2026 that a private row for each save is not enough. Every eligible new, edited and older save must lead to one durable
shared identity for each valid provider ID, even with no verified venue. `model/restrictedVenues.ts` holds it.

- **What gets created.** One `restrictedVenues` row for each eligible ID: `provider` (`apple`) and `ref` (the ID). Convex adds an ID and a creation time to every
  row. It has no name, city, coordinates, category, status, source, count or person, not even a placeholder.
- **What stays private.** The save's words, pin, city, category and owner stay on its `savePlaceLinks` row, which points at the shared row. Nothing points back.
- **Why not a `places` row.** That table needs a name, a city and a point, and search, Discover and the planners read it. A separate table cannot appear in them by mistake.
- **Which places.** Each occurrence is judged first, by the rules above, and only a `candidate` can get a record. An address, a sensitive, generic, removed or
  city name, a conflict, a missing ID and a name with no pin never do, even when another place or person has the same ID.
- **What it takes.** The owner decided on 27 December 2026 that a record also needs evidence that the place is a public venue. `venueEvidence` asks for all of these:
  - **One valid result.** In one Apple lookup by our server, exactly one result has the name we asked for or the ID, and it has both, with a category, a valid point and a city. A second result with that name or ID, one that cannot be read, or the same ID with other facts in the second search makes it ambiguous, and nothing is recorded. A name that needed a second search near the other places does not count either.
  - **The wording agrees.** Every full label about that place is read: the save's names, pins and map labels, and the map labels that its spaces keep. A label is about the place when it contains the place's name, when it gives a shorter form of the name with more parts after it, or when it is an address that shares a word with the name. The exceptions are a label with the name of another venue that Apple confirmed in the same save, one that names another of its cities, and one whose first part is only the name of one of its cities. Its first part must be exactly the pin's name, so an extra word there, such as `Rose Cottage Rua das Flores`, is a conflict. A digit anywhere, or a name that is a street, is an address. Each other part of a label, and each part of the source's location clue, must be the result's city, district, region, country or street. A clue such as `near the station` is therefore not enough. If the whole location clue repeats both its own place name and the pin name, it adds no geographic detail. This comparison trims the ends, normalizes Unicode to NFC and treats a right curly apostrophe like a straight apostrophe. It preserves case, internal spaces and extra wording. Multi-part names and other clues still go through the full checks.
  - **Whole names.** Names, areas and streets are compared at full length. The app's own matching key keeps only the first 80 characters, so it can still pair a long name with a pin, but it proves nothing here.
  - **All the labels, or none.** The labels that a save's spaces keep are read once for each plan or answer, up to 100 spaces and 1 MB. A save with more has no evidence: its links stay private, and it leaves a shared record it had. Its ordinary links and pins are not affected.
  - **The city agrees.** The result's city is the pin's city. A district counts for nothing on its own, and a district that is another city of the save is a conflict.
  - **Nothing changed.** `items.confirmedPlaces` holds Apple's result (ID, category, point, city, district, region, country and street) beside the pin it confirmed (name, point and city). The pin must still be exactly that, within `SAME_PLACE_KM` of Apple's point. A correction that changes its position, city, name, ID or category removes the evidence, and changing it back does not restore it. Once a person has corrected a save, an Apple answer to a lookup that began when its pins were different is not evidence either.
  - **No pin disagrees.** Every pin in the save with that ID, even a removed one, has exactly the same category. Another spelling, an unknown category or none blocks sharing. Existing links to a verified venue are not affected.
  - The category is on a short list: `AmusementPark`, `Aquarium`, `Bakery`, `Beach`, `Brewery`, `Cafe`, `Castle`, `Distillery`, `FoodMarket`, `Fortress`, `Hotel`, `Landmark`, `MovieTheater`, `Museum`,
    `MusicVenue`, `NationalMonument`, `NationalPark`, `Nightlife`, `Park`, `Planetarium`, `Restaurant`, `Stadium`, `Store`, `Theater`, `Winery` and `Zoo`.
- **Hotels and shops.** The owner settled this on 27 December 2026: hotels, resorts, hostels and retail shops follow the same rules as every other public venue. Apple gives the first three the category `Hotel`. The place a person stays at on a trip is `tripPlans.stay`. It is not part of a save, so nothing here reads it.
- **One function decides.** `model/placeEvidence.ts` answers both when the evidence is recorded and each time a link is planned, so live saves, the audit and the backfill cannot disagree, and evidence recorded while the controls were off is checked again before it is used.
- **What is not evidence.** A category from an app, a correction or a model, one kept from an older pin, and an ID of any shape. An app can send any text as an ID, and no pattern tells a private note from an ID that Apple might issue,
  so the ID's format proves nothing here. A lookup can also return the best ranked venue with another name, such as the bakery next to a named home. Its ID and category go on the pin as before, but they are not evidence.
- **Who writes the evidence.** Only `placePins:storePins`, from the lookups that already run. A new answer for the same ID or spot replaces its evidence, or removes it when that answer does not confirm it.
  It is written whatever the controls say, so that the preview can show the coverage before anything is switched on. It is private to the save, no app reads it, and it goes when the save does.
- **Everything else waits.** It stays a private `candidate`, loses nothing, and still links to a verified venue once one has its ID. That includes every save made before the evidence was kept,
  a place that a person picked in a correction or in the app's own search, a chain or other venue whose name Apple returns twice, one that Apple puts in a suburb or under a translated city, one with a digit in its name, one whose clue has words that Apple does not use, and one with no category or a translated name.
- **What becomes searchable.** A shared record never does: it has nothing to show. A venue appears in search only when `places` has it from a source we may display, through an import or the editor, with the same ID. Search eligibility (`catalog`) and approval as a pick for Discover and plans (`live`) stay separate, and neither follows from a save.
- **When a verified venue has the ID**, in any status, the link goes to it, and no record is created.
- **One writer.** `planLinks` and `applyLinks` do this for live jobs, for candidates that already exist (through the daily audit), for repairs and for older saves. Creating looks the ID up in
  an index and inserts in the same transaction, so of two saves at once Convex runs one again, and it finds the first one's record.
- **Its own control.** A record is created only while `SAVE_PLACE_VENUES_ENABLED` and `SAVE_PLACE_LINKS_ENABLED` are both exactly `true`. It ships unset, because
  `SAVE_PLACE_LINKS_ENABLED` is already on in production. While it is off, a new candidate still joins a record that exists, and nothing is removed or counted as a difference.
- **Once verified**, the next audit moves every link to the one venue. The record then has no link, and the sweep removes it. Text, pins and links are all kept.
- **Cleanup.** `savePlaceLinks:sweepVenues` runs once a day, whatever the controls say. It removes a record only when no link points at it, checked in the same
  transaction. A record outlives its last link by up to a day, so a save that is retried or edited gets the same one back.

**From a private candidate to a verified venue.** A save never adds or changes a `places` row. `savePlaceLinks:candidates` lists the Apple IDs that wait,
and nothing about who saved them or in what words. It checks each one against the current save, its owner and the catalog, so a stale link
lists nothing. Text that is not shaped like a provider ID is never listed or linked. Pass `next` back as `after` until there is no `next`; a page can be empty. An operator checks the venue and the ID from a page they may use, and then either adds
the ID in the [venue editor](../architecture/place-editor.md), to the existing venue or to a new one, or runs a reviewed `places:storeCatalog` import that carries it.
Then the next audit links the saves. Approval for plans stays a separate decision.

**Before switching it on in production**, with approval, and recorded in [places execution](places-execution.md) apart from the merge:

1. Run `saveVenuePreview:preview` and `placeRefs:audit` again. Explain every difference from the last record.
2. `pnpm exec convex env set --prod SAVE_PLACE_LINKS_ENABLED true`
3. Save, edit and delete one test save. Run `pnpm exec convex run --prod savePlaceLinks:audit '{"readOnly":true}'`.
4. Read the daily `save_place_links_audit` log line. Phase 6 needs two weeks with no unexplained difference.

**Before switching on the shared records in production**, with approval, and recorded apart from the merge. Merging creates none.

1. Every daily audit since links went on is `ready`, or its difference is explained.
2. `pnpm exec convex run --prod savePlaceBackfill:preview '{}'`. It writes nothing. `newVenues` is the number of records that current and older saves need together.
   Every `candidate` is in one of five counts: `candidates_confirmed` can share a record, `candidates_category_missing` has no category, `candidates_category_untrusted` has one that
   our server did not confirm or no longer can, `candidates_category_conflict` has another pin with its ID that disagrees, and `candidates_category_not_eligible` has a confirmed one that is not on the list. `excluded_*` counts the places that no evidence can share.
   Saves from before the evidence was kept count as missing or untrusted, so give new saves some days before you judge the coverage.
3. `pnpm exec convex env set --prod SAVE_PLACE_VENUES_ENABLED true`
4. The next daily audit gives existing candidates their record, for at most 1,000 saves a run. It counts those saves under `catalogChangedSaves`. Later audits must report 0 for them.
   `duplicateRestrictedVenues`, `danglingVenueLinks` and `inconsistentLinks` must be 0.

One count can appear after the merge, with every control as it is. A stored link whose category is another spelling of `Hospital`, `Pharmacy`, `Police` or `School`, such as `hospital` or `Hospital `, becomes `excluded`, and the audit repairs it and reports it under `staleSaves`. Apple and the apps send the exact names, so expect none.
If there are more than the 1,000 saves that one run repairs, `unrepairedSaves` is above 0 and later audits report the rest. Check each audit until both are 0.
A save with two pins for one ID, of which only one has such a category, becomes `ambiguous` and is counted once under `catalogChangedSaves`. This is rare.

To stop creating records, set it to `false`. Records and links stay, matched links and deletion keep working, and a running backfill pauses.

**To stop links**, set `SAVE_PLACE_LINKS_ENABLED` to `false`. Queued jobs then write nothing and wait. The links stay, because nothing reads them, and deletion still
removes them. Keep the code that removes them deployed while the table has rows. After switching on again, the first audit repairs linked saves that changed in between.
A save that was new or never linked while it was off waits for Phase 6.

**Why some places do not link.** The preview counts both. They stay private and lose nothing.

- `excluded_address`: a name that starts or ends with a number, or reads as a street address. It catches real venues such as `Studio 54`. The rule stays,
  because a missed link costs less than treating a home address as a venue.
- `unpairedNamesWithPin`: a name that shares its venue name with a pin but could mean another one, such as two branches, two cities, or an area
  the pin does not give. The name and the pin become two occurrences, and the pin can still link by its ID.

**Pairing rule.** Links use the pairing in `saveOccurrences`. The map, the planners and `savePlaces` keep their own until each switches.

`tools/verify-save-place-links.mjs` walks this on an empty local backend, set up as in
[the editor's check](../architecture/place-editor.md#check-it-on-a-local-backend). `savePlaceLinks.workflow.test.ts` runs the same steps on `convex-test`.

## Phase 6: backfill and verify history

1. Verify a recent protected backup and rehearse recovery in isolation. Run the preview against production. Stop on unexplained baseline differences or privacy exposure.
2. Follow the cursor pattern in `convex/savePlaces.ts` with a separate internal job and a saved checkpoint. The job calls the same per-save reconciler as Phase 5, so the two never disagree about a save and the checkpoint records progress only, never which links the job owns. Start with 10 items, one batch in flight, and bound both bytes and fan-out. Re-read each current source in the reconciliation mutation. Advance the checkpoint after successful work. Pause on errors, unexpected mismatches or increased save latency. Retry from the last checkpoint. Restarting from zero must also be safe.
3. Audit the first batch, complete remaining pages, drain queued work and run a second full reconciliation. Unchanged input must produce zero inserts, updates or deletes. Sweep links in reverse to catch deleted items and dangling venue IDs. A missing venue should leave the private occurrence intact and unresolved.
4. Require zero missing or duplicated occurrences, wrong owners, orphan links, unexpected public results or changes to existing save projections. Count unresolved matches separately. A preserved unresolved name is a valid result.
5. Compare old and proposed outputs side by side for the same account and filters. Check map pin identity, images, order, edits, removals, city counts, search, visits, Passport, shared lists, trip and date candidates. Compare planner inputs before any external lookup. Include zero saves and offline/reconnect behavior. Check bounded query costs and latency against baseline. Do not log actual user content.

### Phase 6 as built

`savePlaceBackfill.ts` holds the job, and `model/savePlaceBackfill.ts` its planner and counts. It runs only while
`SAVE_PLACE_LINKS_ENABLED`, `SAVE_PLACE_VENUES_ENABLED` and `SAVE_PLACE_BACKFILL_ENABLED` are all exactly `true`. Only the first is on in production, and no cron or
deploy starts the job.

- **One writer.** Each batch plans and writes with `planLinks` and `applyLinks`, the same two steps as `savePlaceLinks:reconcile`. A backfilled link
  equals the link a new save would get, with the same shared record. The job never writes a save, its `savePlaces` row or a `places` row.
- **Checkpoint.** One `savePlaceLinkRuns` row holds the state, the page cursor and the counts of each pass, and nothing about a person. A batch writes its links and
  moves the checkpoint in one transaction, so neither happens without the other. Each batch carries a step number, so a repeated or late one does nothing.
- **Limits.** The first run uses ten saves a batch, with one batch in flight and a second between batches. A batch over 8 MB of reads, 3,000 queries or 1,000 link and record writes
  is planned again at half the size before it writes. So is one that Convex stops at its one-second limit: an action runs each batch, and a small mutation of its own then halves the size at the same checkpoint. The stopped batch wrote nothing. When one save alone takes too long the run pauses with `error` and says `limit`. A batch of one save is written whatever it costs. A pass covers the saves that existed when it began; the live writer links newer ones.
- **The first batch is always ten saves or fewer.** Until it is written, `resume` ignores a larger `batchSize`, whatever paused the run.
- **It pauses when saves slow down.** While all three controls are on, `saveLatencies` gets two numbers for ordinary saves: `ready`, from the start of processing a link to the end, and `linked`, from when its link job was added until the link was written. A row is a stage, milliseconds and the time of measuring, and nothing about a person or a save. Old rows go after two weeks. A small job of its own writes each row, and the checks go by the time of measuring, so a late row cannot count for another run. Because the job is separate, a measurement that cannot be stored or queued never undoes a save or its links. It only leaves the sample out.
  - `start` needs a baseline: at least 20 samples of each stage from the last seven days and after the last run ended. Without it nothing starts.
  - Before each batch the job reads the samples since its last check. If the 75th percentile of a stage with at least 20 samples is over 1.5 times its baseline plus 500 ms, it pauses with `latency`.
  - After ten batches without 20 samples of each stage it pauses with `latency_unknown`.
  - Neither pause ends by itself. An operator looks at `watch` and `recentLatency` in `savePlaceBackfill:status`, and `resume` begins a new check against the same baseline.
- **It pauses** also after the first batch, after each pass, on an error while it plans a batch, when a control turns off, and after a batch, or a whole pass, with a blocking count: `staleSaves`, a wrong `savePlaces` row, or a
  source that no link or two links claim. From the second pass on, an `unlinkedSaves` pauses it too. A pause for `error` wrote nothing. A pause for `difference` comes
  after the batch wrote its links. An error while it writes undoes the whole batch and pauses with `error` too. If the backend stops between two batches, the run still says `running` with an old `updatedAt`: `pause`, then `resume`.
- **It finishes** only when a pass after the first one writes nothing and has no blocking count. A new pass does not begin while link jobs are queued. After ten passes it asks for the cause.
- **`savePlaceBackfill:verify`** scans every save against its links, and every link back to its save, owner and venue. `complete` is true only when the last run
  finished, the scan was complete and no link is wrong, waiting or missing. It does not read `savePlaces` again; the previews do. Candidates and other private places are counted under `links_*` and never as failures, but a confirmed candidate without its shared record keeps `complete` false.
- **Daily audit.** `savePlaceLinks:audit` now has the same reverse checks: `wrongOwnerLinks`, `duplicateLinks`, `inconsistentLinks` and `danglingVenueLinks` block, and it repairs
  them from the current save. `duplicateRestrictedVenues` blocks too. `mergedVenueLinks` is information, and so are `restrictedVenues`, `restrictedVenueLinks`,
  `unlinkedRestrictedVenues` (the next sweep removes them) and `verifiedRestrictedVenues` (one venue now owns the ID, so the next audit moves the links).

**Checked** on `convex-test` and on an isolated self-hosted backend. `tools/verify-save-place-backfill.mjs` runs there too. In its step 4, live saves of one person and a batch of older saves of another start together, on ten IDs that have no record yet. Each ID ends with one record and both private links. `savePlaceBackfill.parity.test.ts` compares every reader of saved places, and the date and trip inputs, before and after.
A load test on that backend is from before the batches created shared records, and it was not repeated since, so it says nothing about their cost. With 410 saves of about 12 KB, a batch of ten read at most 139 KB with 173 queries and took 118 ms at most. A save took 43 ms at p95 with no run and 41 ms during one.
These numbers come from one run of a separate load script on one machine, which is not in the repository. Production will differ.

#### Run it in production

Each step needs approval, and merging starts none of them. Record the dates and counts in [places execution](places-execution.md). Run from `apps/backend`.

1. **Gate.** [The shared records are on](#phase-5b-as-built), and at least one daily audit since then was `ready`. Phase 5B has run in production for two weeks, and every daily `save_place_links_audit` in that time was `ready`, with each `investigate` count explained. There is a recent protected backup, and someone has restored one in isolation.
2. **Preview.** Both must report `readiness.ready`, and every count and difference from the last record must be explained. The first resolves venues by `places.appleId`
   alone, and the second as the writer does, so `matched` can differ.

   ```bash
   pnpm exec convex run --prod saveVenuePreview:preview '{}'
   ```

   ```bash
   pnpm exec convex run --prod savePlaceBackfill:preview '{}'
   ```

3. **First ten.** Turn the control on, which starts the measuring, and wait for 20 ordinary saves. Until then `start` says how many samples it has. Then start, wait for the pause `first_batch` (`pass_done` if ten saves or fewer exist), and compare its counts with the audit. It wrote ten saves at most, even if the run was paused before it.

   ```bash
   pnpm exec convex env set --prod SAVE_PLACE_BACKFILL_ENABLED true
   ```

   ```bash
   pnpm exec convex run --prod savePlaceBackfill:start '{}'
   ```

   ```bash
   pnpm exec convex run --prod savePlaceBackfill:status '{}'
   ```

   ```bash
   pnpm exec convex run --prod savePlaceLinks:audit '{"readOnly":true}'
   ```

4. **Rest of the pass.** Resume. At a pause for `latency`, find the cause before you resume. If saves stay slower for another reason, cancel, wait for 20 new samples of each stage and start again for a new baseline.
   At `latency_unknown`, wait until `recentLatency` has 20 samples of each stage and compare them with the baseline yourself. With few saves a day this pause comes every ten batches, so a `batchSize` up to 100 means fewer of them, and each step then writes more before anyone looks.

   ```bash
   pnpm exec convex run --prod savePlaceBackfill:resume '{}'
   ```

5. **Second pass.** The first pass is over when it has a `finishedAt` in `status`. The pause is then `pass_done`, or `difference` if any batch met one, even one that the run repaired. The first pass's `inserts` must match the preview, except for saves that changed since, and for links that a queued link job or the daily audit added first. The same goes for `newVenues`.
   At every `difference`, find the cause and record it before you resume, even when the run repaired it. Resume again, until `state` is `finished`.
6. **Verify.** `complete` must be true. Run both previews again. Apart from saves and venues changed since, `saveVenuePreview:preview` must be the same as before. In `savePlaceBackfill:preview`,
   `inserts`, `updates`, `removes`, `newVenues`, `unlinkedSaves`, `pendingSaves`, `catalogChangedSaves`, `olderMappingSaves` and `staleSaves` must all be 0, and every other count the same as before.

   ```bash
   pnpm exec convex run --prod savePlaceBackfill:verify '{}'
   ```

7. Set `SAVE_PLACE_BACKFILL_ENABLED` to `false`.
8. **Phones.** On an iPhone and on an Android phone, check save, edit, retry, delete, planning and offline reconnect. Fix and check again anything that fails. Phase 6 is complete only when every check passes on both, and each result is in [places execution](places-execution.md).

**To stop**, run `savePlaceBackfill:pause`, or set `SAVE_PLACE_BACKFILL_ENABLED` to `false`. New saves keep linking, and deletion keeps removing links. `resume` also revives a
run that says `running` but no longer moves. A run that cannot go on is ended with `savePlaceBackfill:cancel`. Keep all three controls on, wait for 20 new samples of each stage, and `start` then begins from zero, which is safe.

**To repair a wrong mapping**, follow [Stop and roll back](#stop-and-roll-back): fix it, raise `MAPPING_VERSION` and deploy. Then set all three controls to `true` again, cancel the open run if there is one, wait for 20 new samples of each stage, and start a new run. It rewrites older links from each current save.

**If a preview is incomplete**, `scanStopped` says why: `limit` (one save alone is too much), `pages` (raise `maxPages`), `time` (eight minutes passed) or `error` (read the backend log). Its counts are partial and `ready` is false. The audits, `saveVenuePreview:preview` and `verify` stop in the same way and log `scanStopped`.

**To rehearse it**, set up an empty local backend as in [the editor's check](../architecture/place-editor.md#check-it-on-a-local-backend) and run `node ../../tools/verify-save-place-backfill.mjs`. It must print
ten numbered lines and `The save place backfill workflow passed`. `savePlaceBackfill.workflow.test.ts` runs the same steps on `convex-test`.

### Check older saves against Apple

A save gets evidence only when our server looks its places up, so saves from before that have none and stay private. This job asks Apple again about those. It adds private
evidence to a save and does nothing else: no pin, name, link, record or search text changes, and nothing is published. `savePlaceReverify.ts` holds it, and
`model/savePlaceReverify.ts` its rules. It runs only while `SAVE_PLACE_REVERIFY_ENABLED` is exactly `true`. That ships unset, no cron or deploy starts the job, and starting it needs the owner's approval.

- **What it may ask about.** A place in a ready save that is a `candidate`, has an Apple ID and a category on the short public list, has no evidence yet, and whose every label in the save gives one plain name. The person must be a live account that has not turned AI off, and must not have corrected the save's places. Everything else is skipped and counted, without a call.
- **A place with no category is always skipped.** The rule needs the pin's category to match Apple's, and this job never changes a pin. Those saves stay private until an ordinary lookup or the person changes them.
- **What it sends.** First only the Apple ID, to Apple's place lookup. That answer has a name, a point and a city, but may omit the category, so one more lookup is needed: it searches with Apple's own name, city and point from the first answer. If Apple's name is not the pin's name, the second lookup does not happen. No label, pin, link or text of a person is sent.
- **When it counts as proof.** Apple must return the same ID both times, agree with itself on the city, the point, any street the first answer gives and any category it gives (`answers_differ` if not), and be the only result with that name or ID. Then the same rules as for a new save decide, with the current save: name, branch, street, city, distance, category and one category for each ID.
- **It checks again** after token retrieval and before every Apple lookup, including fallback searches and in the write: the switch, the run, AI permission, the account, the save's version and whether the place is still eligible. Any change means it stores nothing.
- **Limits.** One save at a time, one call at a time, and a second between saves with calls. A place costs at most three calls and each save one more for a token. `maxCalls` is from 20 to 10,000, and Apple allows 25,000 a day for the whole team, the app included. The calls of a save are reserved before the first one, and what was not used is given back. A step that dies keeps its reservation, so the count can only be too high.
- **It pauses** with `canary` after five answers (a few more if someone pauses and resumes it during a lookup), with `call_limit` before a save it cannot afford, with `refused` at once when Apple rejects the key, with `unavailable` after three tries a minute or two apart, with `switched_off`, `operator` or `error`. If the pilot splits a save it resumes at the next place, including when earlier matches failed. If that save changed in the meantime, some of its places can be passed over without a count. They stay in `places_eligible`, and a second run asks about them. After an interruption it continues at the save where it stopped, and asks again only about places of that save with no evidence.
- **One at a time.** It does not start while a backfill is open, and a backfill does not start while it is open.
- **What it keeps.** One `savePlaceReverifyRuns` row with counts, times and an opaque cursor. While a save is only partly done, the row also holds when that save was made and the position of its next place. Status and logs show counts only.

#### Run it in production

Each step needs approval, and merging starts none of them. Record the dates and counts in [places execution](places-execution.md). Run from `apps/backend`.

1. **Estimate.** This works while the switch is off and calls nobody. `places_eligible` is what it would ask about, `mostCalls` a conservative allowance of four calls per place for one pass, excluding retries and interruptions, and `venues` the different Apple IDs. `scanComplete` must be true.

   ```bash
   pnpm exec convex run --prod savePlaceReverify:preview '{}'
   ```

2. **First five.** Keep `SAVE_PLACE_BACKFILL_ENABLED` and `SAVE_PLACE_VENUES_ENABLED` off, so new evidence has no effect yet. `approved` says that the owner agreed to real calls.

   ```bash
   pnpm exec convex env set --prod SAVE_PLACE_REVERIFY_ENABLED true
   ```

   ```bash
   pnpm exec convex run --prod savePlaceReverify:start '{"approved":true,"maxCalls":100}'
   ```

   ```bash
   pnpm exec convex run --prod savePlaceReverify:status '{}'
   ```

   Wait for the pause `canary` and read `counts`. `confirmed` and each reason for skipping should be believable before anything goes on.

3. **The rest.** Give it a limit from the estimate.

   ```bash
   pnpm exec convex run --prod savePlaceReverify:resume '{"approved":true,"maxCalls":4000}'
   ```

4. When `state` is `finished`, set the switch to `false` and run the estimate again. `places_already_confirmed` should have grown by about `confirmed`. A place that Apple did not confirm stays eligible, so a second run would ask again.

**Retry only repeated location clues.** When an ordinary run pauses between saves at `call_limit`, read its status. With approval for new provider calls, use `savePlaceReverify:start` with `approved`, `maxCalls` and `retryRepeatedNamesFrom` equal to that run’s numeric `startedAt`. Do not cancel the old run separately. The mutation checks the timestamp and pause, reads the first unprocessed save, and atomically closes the old run and starts a new one ending strictly before that save. An invalid boundary or a split save prevents replacement. The scoped run shows `repeatedOnly: true` and has its own five-place pause. Resume only after inspecting it. It checks currently eligible repeated names in the processed prefix. The earlier counts cannot tell which individual lookups failed, so this can include earlier name mismatches. No ordinary save beyond that boundary is processed. A later full run must start separately.

A failed proof now reports `category_differs`, `point_differs`, `city_differs` or `location_differs` for conflicting wording or geographic clues. Other failures still use `not_proven`. No individual names or coordinates are reported.

**To stop**, run `savePlaceReverify:pause` or set the switch to `false`. No call starts after that, and at most the one in flight ends. `savePlaceReverify:cancel` ends the run for good. If it says `running` with an old `updatedAt`, `pause` and then `resume`.

**To roll back**, keep `SAVE_PLACE_VENUES_ENABLED` and the backfill off. Without them the evidence is read by nobody and shown to nobody. There is no bulk undo: evidence from this job looks the same as evidence from an ordinary lookup, so it cannot be picked out later. That is why the first five are checked before the rest. If the rule itself was wrong, fix it and raise `MAPPING_VERSION`, because the rule is applied again each time a link is planned.

**To rehearse it**, use an empty local backend and run `node ../../tools/verify-save-place-reverify.mjs`. It pushes a copy of the backend whose Apple address is a fake server on this machine, with made-up keys, and puts the real code back at the end. No request leaves the machine. It must print seven numbered lines and `The save place re-verification workflow passed`. Its last step reads more than 600 saves, 31 of them dense, through both previews.

## Switch readers only where it helps

Start with an internal venue lookup. Keep existing map and planner responses until there is a demonstrated reason to switch. For each change, use a compatibility adapter with identical arguments, response fields, IDs, ordering and limits. When links are incomplete, stale or unresolved, use the original source for that save. Never combine two partial lists and double-count places.

Roll out one reader at a time to internal accounts, a small stable cohort, then everyone after parity checks. Run backend regression and account-deletion suites, the public Convex contract check, and old Expo, iOS and Android compatibility checks before expanding. Verify save, edit, retry, delete and planning on device. No forced update. Preserve existing request permissions, Pro checks and AI preferences.

## Stop and roll back

On any ownership, privacy, deletion or result mismatch, switch the affected reads back immediately. Pause backfill and disable new synchronization if it is implicated. Keep the links: while no reader uses them they change nothing anyone sees, and they include links Phase 5 wrote for saves made or changed during the backfill. Never delete links by a checkpoint range or a time range. Workers check the control before writing. Keep deletion cleanup deployed. Existing item fields and projections have continued receiving changes. Repair the mapping, raise `mappingVersion`, replay current items through the reconciler, which rewrites or removes each save's stale links from that save's current state, and repeat both audits before resuming. If a link must go without a replay (a privacy fault in one field, say), delete it in a mutation that re-reads its save, checks `liveOwner` and the link's `mappingVersion`, and removes only links from the faulty version. Do not restore an old production snapshot over newer saves.

Removing embedded fields is outside this migration. Consider it only after all readers and writers are inventoried, old client contracts are supported, provider provenance and fallback data are resolved, and rollback no longer depends on the old fields. Keep the projection if it remains faster.

## Proposed pull requests

1. Phase 1: read-only preview, mapping rules and synthetic fixtures, and the revised design (PR #1249). The production baseline comparison runs after its deploy.
2. Phase 5: the table with the account-deletion drain and tests; then the writer behind a control that defaults off; then the sweep and the daily audit.
3. Phase 6: the resumable backfill; then the reverse audit, the parity reports and the rollback rehearsal.
4. After Phase 6: one optional reader change per PR.

Review each against [the repository procedure](../../REVIEW.md). Deploy backend changes in order. Record production verification separately from merge and CI status.
