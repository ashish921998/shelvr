# Catalog suggestions in the date and trip planners (Phase 9B)

The existing planners can suggest reviewed places from our own catalog. Someone with no saves can plan a date in a covered
city, and a trip prefers reviewed places before it asks Apple Maps. The planners read the venues an editor approved,
and everything is off by default: see [The connection](#the-connection).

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

- `DATE_CATALOG_ENABLED`: dates, and the city search that lets someone pick a covered city they have no saves in.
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

## The connection

`apps/backend/convex/model/plannerCatalogSource.ts` is the only connection point. It holds three functions:

| Function                                                    | Phase | What the planners rely on                                                                        |
| ----------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------ |
| `resolvePlannerCity` in `model/plannerCity.ts`              | 9A    | One city for a name, or `null`. On `null` the planner goes on without the catalog                |
| `readEditorialCandidates` in `model/editorialCandidates.ts` | 4A    | Only venues approved in the [venue editor](../architecture/place-editor.md) and fit to plan with |
| `rankCatalogCandidates` in `model/catalogRanking.ts`        | 9A    | The order, and what is too old. A Pick made in the editor counts from when it was made           |

The planners also use 9A's own answers for which stop of a date a venue can be, which trip interest it serves, and
whether it is open for a visit. Hours over a year older than the visit count as unknown.

- Taking back approval, hiding a venue or closing it removes it from the next plan. Saved dates and trips keep it.
- For a date, the ranker gets the time the date starts for both stops. It works out the later second stop itself.
  Both check opening hours for the time the plan gives a stop, not for the venue's own shortest or usual visit.
- Two years without a check makes a venue too old. That is judged at the planned time, so a trip with no start date and
  a date from an app that sends no time leave nothing out for age.
- Turning a control on shows nothing until a city has approved venues. A date needs a restaurant and a bar or dessert
  place, or a cafe and a park, beach or viewpoint, within 1.5 km of each other.

`convex/plannerCatalog.integration.test.ts` runs all of this with nothing replaced: it adds and approves invented Lisbon
venues with the editor's functions, then plans as a person with no saves who declined AI. `convex/plannerCatalog.test.ts` covers
the planners' own rules with a stand-in for this one file.

## Check it on a computer

The logic, with no backend, account or network:

```sh
pnpm install --frozen-lockfile
pnpm --filter backend exec vitest run convex/plannerCatalog.test.ts convex/plannerCatalog.integration.test.ts convex/model/openHours.test.ts convex/model/tripCatalog.test.ts convex/datePlans.test.ts convex/tripPlanner.test.ts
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
the functions deploy, and the committed generated files match. Suggestions stay empty there until a venue is approved.
To see some, add the city and approve invented venues on that same backend with the [venue editor](../architecture/place-editor.md#open-it). Never do this on a shared backend.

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

- iOS: someone with saves in exactly one city sees the city search from Go out only while `DATE_CATALOG_ENABLED` is on. Their city is
  listed under it. With the control off they go straight to that city once the server has answered.
- iOS: until the server has said whether the control is on, for example offline or after an error, the two ways in differ.
  From the map with a city in view, Go out opens that city. Otherwise it opens the city chooser, which lists the saved
  city to tap. After an error, the next Go out asks again.
- iOS: with saves in two or more cities, Go out from the map still opens the saved city in view. To reach the search, zoom
  the map out first. While the search is on and the saved cities are loading or failed to load, it opens the city
  chooser, which offers Retry in place of the list and the search if loading fails again. The next Go out also reloads
  a list that failed, and an older copy on the phone does not count until the server answers.
- Android has no start time for a date. It plans for the usual start of the chosen day, and with no day it does not check hours by date.
- A date uses at most 30 reviewed places for each stop, from the first 300 that the reader returns.
- The ranker returns at most 100 places for a trip, so a city with more approved venues never shows them all at once.
- The planners cut a city name at 80 characters before looking it up. A longer name could in theory match a shorter one.
