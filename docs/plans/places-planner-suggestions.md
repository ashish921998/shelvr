# Catalog suggestions in the date and trip planners (Phase 9B)

The existing planners can suggest reviewed places from our own catalog. Someone with no saves can plan a date in a covered
city, and a trip prefers reviewed places before it asks Apple Maps. Everything is off by default, and nothing real is
connected yet: see [Finish the connection](#finish-the-connection).

## What a person gets

| Situation                | Date                                                                            | Trip                                                    |
| ------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Enough saves             | Saves only, as today                                                            | Saves only, as today                                    |
| Some saves               | Saves first, then a save with a reviewed place, then a save with an Apple place | Saves, then reviewed places, then Apple                 |
| No saves, covered city   | Two reviewed places at most 1.5 km apart                                        | Reviewed places for the chosen interests, then Apple    |
| No saves, any other city | The same empty answer as today                                                  | Apple only, as today                                    |
| Shared list              | List places only                                                                | List places; reviewed ones only if interests are chosen |
| No interests chosen      | Not applicable                                                                  | No suggestions, as today                                |
| Chosen first stop        | It stays first. Reviewed places can only be the second stop                     | Not applicable                                          |
| AI permission declined   | Reviewed places still work, with no Apple request                               | The same                                                |

Places the person saved, visited or removed are never suggested again. Reviewed places come from our own database, so
reading them sends nothing to another company. Only counts are logged.

## Controls

Both are Convex environment variables. Only the exact value `true` turns one on. They are independent.

- `DATE_CATALOG_ENABLED`: dates, and the city search that lets someone with no saves pick a covered city.
- `TRIP_CATALOG_ENABLED`: trips.

With a control off, the catalog is not read. A catalog error is logged as `planner_catalog_failed`, and the planner
continues without the catalog.

## Installed apps

- `datePlans:makeDatePlan` and `datePlanData:listDateKinds` gained the optional `curated` argument. Only an app that sends
  `curated: true` can receive the stop source `catalog` or the optional `keepsOrder` and `dependsOnTime`
  fields. Released apps do not send it.
- `makeDatePlan` also gained the optional `when`: the day, and the start minute for each kind, on the city's clock.
- `datePlanData:curatedCity` is new.
- Trips have no API change. A reviewed place is stored as `suggested`, which every released app reads.
- No table changed, and no row stores `catalog`: a saved date keeps only the place's own fields.
- Deploy the backend before releasing the apps. The new apps send arguments that an older backend refuses.

## Opening hours

- A date place is left out if it is known to be closed for the planned visit. The second stop is checked at its own later time.
- `keepsOrder` marks a place that would be closed if the two stops traded places. iOS then hides Reverse. Android has no Reverse.
- iOS plans again when the day or time changes, only if the answer says `dependsOnTime` (the catalog was read), and keeps the shown places that still fit.
- A trip is checked after its days are laid out, at the times the apps show. A closed suggestion trades days, gives its
  slot to a similar open place, or moves to the unplanned list. The person's own places never move.
- Unknown hours rank lower for a date with a known time and are never described as open. A trip with no start date moves
  only a place that is closed at that hour every day of the week.

## Finish the connection

`apps/backend/convex/model/plannerCatalogSource.ts` is the only connection point. It is `null`, so both planners behave as
today even with a control on. These modules belong to other phases and were not on `main` when this was written:

- Phase 4A: `model/editorialCandidates.ts`, `readEditorialCandidates`
- Phase 9A: `model/catalogRanking.ts`, `rankCatalogCandidates`
- Phase 9A: `model/plannerCity.ts`, `resolvePlannerCity`

Once all three are on `main`, the whole file becomes:

```ts
import { rankCatalogCandidates } from "./catalogRanking";
import { readEditorialCandidates } from "./editorialCandidates";
import type { PlannerCatalogSource } from "./plannerCatalog";
import { resolvePlannerCity } from "./plannerCity";

export const plannerCatalogSource: PlannerCatalogSource | null = {
  rankCatalogCandidates,
  readEditorialCandidates,
  resolvePlannerCity,
};
```

Then:

1. Run typecheck. It fails if either phase changed the agreed shape. If 9A exports `CatalogRankRequest` or 4A exports
   `EditorialCandidate`, import those types in `model/plannerCatalog.ts` instead of the copies there.
2. Run `pnpm run verify:codegen`. This file is already listed there, so connecting it generates nothing new.
3. Run `convex/plannerCatalog.test.ts`. Its test double replaces only this file.
4. Check that `readEditorialCandidates` returns approved places only. The planner removes hidden, merged and closed places,
   but approval belongs to 4A.
5. Check a covered city with at least two reviewed restaurants and two bars within 1.5 km of each other.

## Check it on a computer

The logic, with no backend, account or network:

```sh
pnpm install --frozen-lockfile
pnpm --filter backend exec vitest run convex/plannerCatalog.test.ts convex/model/openHours.test.ts convex/model/tripCatalog.test.ts convex/datePlans.test.ts convex/tripPlanner.test.ts
(cd apps/android && ./gradlew :kit:test)
```

The functions on a real, empty, local backend, in a separate checkout so your own `.env.local` stays as it is:

```sh
git worktree add ../shelvr-planner-check <commit>
cd ../shelvr-planner-check && pnpm install --frozen-lockfile
cd apps/backend && export CONVEX_AGENT_MODE=anonymous
pnpm exec convex init
pnpm exec convex env set GOOGLE_GENERATIVE_AI_API_KEY unused-on-this-backend
pnpm exec convex env set DATE_CATALOG_ENABLED true
pnpm exec convex env set TRIP_CATALOG_ENABLED true
pnpm exec convex dev --once
git diff --exit-code convex/_generated
```

`.env.local` must name an `anonymous:` or `local:` deployment before you set anything. The last two commands must succeed:
the functions deploy, and the committed generated files match. Suggestions stay empty there until the connection is made.

The iOS code, on a Mac, without booting a simulator:

```sh
swift test --package-path apps/ios/ShelvrKit --skip Live
xcodebuild build -project apps/ios/Shelvr.xcodeproj -scheme Shelvr -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO
```

The Android app, with the Android SDK installed:

```sh
(cd apps/android && ./gradlew :app:assembleDebug)
```

## Roll back

Remove the variable, or set it to anything but `true`. The next request plans as before. Saved dates and trips stay and
still open, because they hold ordinary places. Apps already released keep working: they receive no `catalog` stops. No data
needs cleaning up.

## Known limits

- iOS: someone with saves in exactly one city goes straight to that city from Go out, as today, so they do not see the search there.
- Android has no start time for a date. It plans for the usual start of the chosen day, and with no day it does not check hours by date.
- A date uses at most 30 reviewed places for each stop, from the first 300 that the reader returns.
