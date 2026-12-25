# Catalog matcher: removing the text searches (Phase 3B.4C)

For every record it might add, the import matcher ran one or two full-text searches beside its two exact-name
indexes. This change removes them. The decision is the same for every record. Only one thing can differ: which five
venues an `incomplete_candidates` review lists.

How to read the numbers:

- **Measured** means counted while running this branch's code on `convex-test`, an in-memory simulator of Convex, with
  synthetic places.
- **Not yet measured** means it needs a real Convex runtime. This session could not download one.
- The [Lisbon pilot](lisbon-catalog-pilot.md#13-performance-measurements) measured 71% fewer documents without the
  searches. That is history from other data and an earlier commit, not a result of this change.

## Why the decision cannot change

The matcher reads venues with the record's exact folded name through two indexes, up to 100 rows each:

- `by_search_name_and_lat`: those within `LATITUDE_REACH`, about 50.5 km north or south.
- `by_search_name_and_apple_id`: those with an Apple id, anywhere.

Neither read changed.

1. **Neither read is full.** Together they hold every venue of that name that is in the band or has an Apple id. The
   old code dropped search results with any other folded name, so a venue that only the search found had the same name,
   no Apple id and a latitude outside the band. Distance on the globe is never less than the distance in latitude, so
   it is more than 50 km away. The matcher skips such a venue before it reads anything else about it. Every list in this
   case is sorted by distance and then id, so the order of the reads does not matter either.
2. **Either read is full.** The answer is `incomplete_candidates`, whatever the searches found. It always depended on
   these two reads alone.

So kind, chosen venue and review reason are equal in both cases, and the list of venues is equal in the first.

## The one difference

When either read is full, the old list was the nearest five of whatever the reads and searches returned. The latitude
index returns the 100 most southern venues of the band, so without the searches a venue next to the record could be
missing. The matcher therefore reads the same index again in a narrower band when the latitude read is full: 5 km, and
then 300 m if that is full too. Each read takes at most 100 rows.

| Case                                                                         | Before                                                | Now                                                                                |
| ---------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Same name within 300 m, crowded band                                         | Listed only if a read happened to hold it             | Listed, nearest first                                                              |
| Branches within 5 km, fewer than 100 of that name in the 10 km high strip    | A sample                                              | The nearest ones                                                                   |
| Branches 0.3 to 5 km away, 100 or more of that name in that strip            | Listed if a search of the record's city returned them | Can be missing                                                                     |
| Branches more than 5 km away, crowded band                                   | Listed if a search returned them                      | Can be missing, even the closest one, if 100 venues of that name are further south |
| No Apple id and more than 50 km of latitude away                             | Could be listed, before Apple venues                  | Never listed. It could not be the venue                                            |
| Apple venue in the record's city, with 100 or more Apple venues of that name | Listed if a search returned it                        | Can be missing, if no index read returned it                                       |

- The 300 m row does not hold when 100 or more venues of one name share a strip 600 m high that runs around the globe.
- A strip runs around the globe, because the index holds latitude and not longitude, so venues of that name in other
  countries count towards its 100.
- The rows that say a venue can be missing, and the last one, are losses for the reviewer. No index holds folded name and
  city, and this phase may not add one. The record still goes to review, as before.
- An open review that a repeat import meets again gets the new list, as it would after any change in the catalog.

## What was compared

The previous matcher is kept, unchanged except for import paths, in
`apps/backend/convex/placeMatcher.previous.test.helpers.ts`. Only tests load it.

| Test file                               | What it compares                                                                                                                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `placeMatcher.test.ts`                  | 45 named cases: cities, branches, scripts and accents, Apple points, merges, distance limits up to the poles, 99, 100 and 101 rows in each index                  |
| `placeMatcher.property.test.ts`         | Random catalogs: decision, venue and reason always equal, lists equal unless a read is full, and a full read lists the nearest venues                             |
| `placeMatcher.imports.property.test.ts` | Two backends given the same random imports, repeats and older releases: equal counts, venues, references, facts and reviews, and each preview equal to its import |

A run of 5,000 random catalogs (`FC_RUNS=2500`, seeds 77 and 78) gave no difference in decision, venue or reason:

| Result                                | Catalogs |
| ------------------------------------- | -------: |
| `ambiguous_match`                     |    1,689 |
| New                                   |    1,400 |
| `incomplete_candidates`, same list    |      691 |
| `incomplete_candidates`, another list |      828 |
| Outdated                              |      185 |
| Match                                 |      109 |
| `provider_conflict`                   |       98 |

All 828 other lists come from a full read, the one difference above. The tests were also checked against six broken
matchers: a band 2% narrower, no Apple read, an ignored Apple limit, a limit off by one, no narrower bands and
only one narrower band. Each one failed.

`convex-test` returns search results in the order rows were written, while Convex ranks them. That affects only the old
matcher's list when a read is full. The argument above does not depend on the order.

## Measured reads

**Ordinary**: 1,000 synthetic venues in one city, with shared words in most names, chains of five branches and some repeated venues.

Both matchers decided the same: 983 created, 15 conflicts, 2 ambiguous, 0 incomplete, 10 unknown cities.

| Measured                                         |  Before |    Now | Change |
| ------------------------------------------------ | ------: | -----: | -----: |
| Import: records that reach the matcher           |   1,000 |  1,000 |     0% |
| Import: text searches                            |   1,990 |      0 |  -100% |
| Import: matcher queries                          |   5,449 |  3,459 |   -37% |
| Import: documents the matcher read               |  94,996 |  2,184 |   -98% |
| Import: documents the import batches read        | 107,819 | 15,007 |   -86% |
| Repeat import: records that reach the matcher    |      17 |     17 |     0% |
| Repeat import: text searches                     |      34 |      0 |  -100% |
| Repeat import: matcher queries                   |     182 |    148 |   -19% |
| Repeat import: documents the matcher read        |   1,998 |    196 |   -90% |
| Repeat import: documents the import batches read |  31,613 | 29,811 |    -6% |
| Preview: records that reach the matcher          |   1,000 |  1,000 |     0% |
| Preview: text searches                           |   1,990 |      0 |  -100% |
| Preview: matcher queries                         |   3,990 |  2,000 |   -50% |
| Preview: documents the matcher read              |       0 |      0 |      – |
| Preview: documents the preview batches read      |   1,980 |  1,980 |     0% |

Simulator time: 17.5 s before and 15.6 s now for the import and 39.6 s before and 42.6 s now for the repeat.

**Crowded**: the same 1,000 and then 130 branches of one name, so the last branches fill the latitude read.

Both matchers decided the same: 1,083 created, 17 conflicts, 21 ambiguous, 9 incomplete, 11 unknown cities.

| Measured                                         |  Before |    Now | Change |
| ------------------------------------------------ | ------: | -----: | -----: |
| Import: records that reach the matcher           |   1,130 |  1,130 |     0% |
| Import: text searches                            |   2,249 |      0 |  -100% |
| Import: matcher queries                          |  17,519 | 15,279 |   -13% |
| Import: documents the matcher read               | 127,568 | 21,838 |   -83% |
| Import: documents the import batches read        | 141,757 | 36,026 |   -75% |
| Repeat import: records that reach the matcher    |      47 |     47 |     0% |
| Repeat import: text searches                     |      94 |      0 |  -100% |
| Repeat import: matcher queries                   |     302 |    238 |   -21% |
| Repeat import: documents the matcher read        |   8,158 |  5,417 |   -34% |
| Repeat import: documents the import batches read |  40,928 | 38,187 |    -7% |
| Preview: records that reach the matcher          |   1,130 |  1,130 |     0% |
| Preview: text searches                           |   2,249 |      0 |  -100% |
| Preview: matcher queries                         |   4,509 |  2,269 |   -50% |
| Preview: documents the matcher read              |       0 |      0 |      – |
| Preview: documents the preview batches read      |   2,238 |  2,238 |     0% |

Simulator time: 28.1 s before and 23.7 s now for the import and 55.0 s before and 53.5 s now for the repeat.

- **Batch totals** cover `importBatch` and `previewBatch`. They leave out `start`, `status` and `finish`, which this change
  does not touch.
- **Counts are `convex-test` counts**: documents returned by a query. Real Convex charges documents much the same way, but
  also reads the text index itself, which nothing here measures.
- **Do not read the times as a speedup.** The simulator scans whole tables for every query and ran each version once,
  before first and now second.
- A preview of an empty catalog reads almost no stored documents, so there it saves queries only.
- **The most the matcher can read for one record** is under 200 documents of that name when neither read is full. With the
  latitude read full it is 400. Before, it was 400 for a record with a known city and 300 without one, so a crowded name in an
  unknown city can cost 100 documents more than it did.

## Not yet measured: a real Convex runtime

`convex init` stopped in this session because the network refused `version.convex.dev`, so there is no local
backend here. Time inside Convex, bytes read and text index reads are not known for this change. To measure them without any Lisbon data, compare two
checkouts:

1. Make two worktrees, one of the commit before this change and one of this branch:

   ```sh
   git worktree add ../shelvr-matcher-before 2e105bf1c
   ```

   ```sh
   git worktree add ../shelvr-matcher-after origin/claude/catalog-import-matching-opt-mysv7f
   ```

2. In each one, follow [section 20 of the pilot report](lisbon-catalog-pilot.md#20-exact-reproduction-commands) from
   `pnpm install` to a running `convex dev`: clear the deployment variables, create the anonymous local backend, and
   **go on only if the printed target starts with `anonymous:` or `local:`**. Run one backend at a time.
3. Write one synthetic file, from the checkout of this branch. The arguments are the output, the number of venues and
   the number of branches of one crowded name:

   ```sh
   node tools/synthetic-places.mjs /tmp/synthetic.geojsonl 8000 130
   ```

4. In each checkout, with its backend running, seed the synthetic city, then prepare, preview and import:

   ```sh
   pnpm --filter backend exec convex run cityIdentity:seedCity '{"name":"Synthetic City","countryCode":"PT","lat":38.75,"lng":-9.15,"timezone":"Europe/Lisbon","wikidataId":"Q900100","names":[{"name":"Synthetic City"}]}'
   ```

   ```sh
   node tools/place-import.mjs prepare overture 2026-12-16.0 /tmp/synthetic.geojsonl /tmp/synthetic-$(basename "$PWD") --coverage=-9.2,38.7,-9.1,38.8
   ```

   ```sh
   node tools/place-import.mjs preview /tmp/synthetic-$(basename "$PWD")
   ```

   ```sh
   node tools/place-import.mjs start /tmp/synthetic-$(basename "$PWD")
   ```

   ```sh
   node tools/place-import.mjs audit
   ```

5. Save the backend's own function log, and stop the command once it goes quiet:

   ```sh
   pnpm --filter backend exec convex logs --success --history 100000 --jsonl > /tmp/$(basename "$PWD").jsonl
   ```

6. Add up the import calls:

   ```sh
   node -e 'const rows=require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter((l)=>l.startsWith("{")).map((l)=>JSON.parse(l)).filter((r)=>r.kind==="Completion"&&/placeImports.*importBatch/.test(r.identifier));const sum=(f)=>rows.reduce((n,r)=>n+f(r),0);console.log({calls:rows.length,seconds:sum((r)=>r.executionTime),documentsRead:sum((r)=>r.usageStats.databaseReadDocuments),bytesRead:sum((r)=>r.usageStats.databaseReadBytes),textIndexBytes:sum((r)=>r.usageStats.textIndexQueryBytes)})' /tmp/$(basename "$PWD").jsonl
   ```

Both imports should print equal `counts`, `textIndexBytes` should be 0 for this branch, and `documentsRead` should fall. The
commands in steps 3 and `prepare` ran in this session. The others were not run, because they need the backend.

## Repeat the checks here

```sh
pnpm --filter backend exec vitest run convex/placeMatcher
```

```sh
cd apps/backend && MATCHER_REPORT=1 FC_RUNS=2500 FC_SEED=77 pnpm exec vitest run --disable-console-intercept=true convex/placeMatcher.property
```

```sh
cd apps/backend && MATCHER_BENCHMARK_VENUES=1000 MATCHER_BENCHMARK_REPORT=/tmp/matcher pnpm exec vitest run --silent=true convex/placeMatcher.benchmark
```

The last one writes `/tmp/matcher.ordinary.json` and `/tmp/matcher.crowded.json`.
