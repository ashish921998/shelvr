# Catalog ranking for dates and trips (Phase 9A)

Phase 9A picks and orders reviewed catalog venues for the date and trip planners. It is a set of server-side
functions. [Phase 9B](places-planner-suggestions.md) calls them, behind controls that are off by default. The
[places design](../architecture/place-catalog.md#recommendations) wins if they disagree.

It adds no table, no index, no public function and no network call. It writes and logs nothing.

## The parts

| Export                                                      | What it answers                                                               |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `resolvePlannerCity` in `model/plannerCity.ts`              | Which one stored city this name means, or `null`                              |
| `rankCatalogCandidates` in `model/catalogRanking.ts`        | Which approved venues suit this request, best first                           |
| `visitWindow`, `visitLength` in `model/venueTiming.ts`      | Whether a visit fits the venue's hours, when it can start, and how long it is |
| `catalogDateSlot`, `venueInterest` in `model/venueRoles.ts` | Which stop of a date a venue can be, and which trip interest it serves        |

All but the first are pure: the same input gives the same answer, in any input order, with no clock and no chance.

## City names

A name resolves only when every stored spelling that folds to it leads to one city, in any country. A merged city
leads to the one that replaced it. The answer is `null` when:

- the name is unknown, empty, or longer than 80 characters (a cut name could match another city);
- two cities share it, across countries or inside one, or an alias of one is the name of another;
- it has more rows than one lookup reads, or any row leads to a city that is missing or merged twice.

"Lisbon, Portugal" is not a stored spelling, so it gives `null`. Pass the name as the person typed it, before
any clipping. A `null` means the planner stays on saves only, as today. It never means "take the first".

## Who is left out

The caller passes venues an editor approved. Approval is not on the row, so **the ranker cannot check it**: the reader
from Phase 4A must return approved venues only. Rows with status `catalog` and `live` are both accepted.

The ranker drops a venue that is in another city, hidden, merged, closed or closed for now, without a usable name or
point, a place to stay, or of a type the import refuses. It drops an excluded id, the row an excluded row was merged
into when both are passed in, and any other row for the same venue. It keeps the better of two rows for one venue, by the rule the date
planner already uses (`sameVenue`), so a bar named after the restaurant next door can be dropped with it.

A row is stale when nobody added, changed, verified or picked it in the two years before `startAtMs`. A
Pick made in the place editor counts from when it was picked; editing its words does not. Hours are
stale when their details row is over a year older than the visit; they then count as unknown. Without `startAtMs`
nothing is stale, because the function reads no clock.

## Unknown is not a fact

| Fact               | When it is missing                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hours or time zone | Kept and ranked below a venue known to be open. `visitWindow` says `unknown`, never `open`                                                         |
| Price              | Kept under a price limit, below a known match. Never worked out from the cost per person                                                           |
| Visit length       | The usual length for its kind, with `known: false`                                                                                                 |
| Operating status   | Kept, unless another row for the same venue, with the same name, says it closed                                                                    |
| Kind               | Read from the type, then Apple's category. Still unknown: kept for a trip, no stop on a date                                                       |
| Sort of activity   | Kept for a trip that asks for culture, sights or outdoors, below a known match. A match on another word asked for, such as a vibe, counts as known |

## Order

A date looks at the kind of stop first: dinner, then drinks or dessert for `classic`; coffee, then a park, beach or
viewpoint for `lowkey`. `surprise` offers both. A trip that names any of the app's interests keeps to those; other words,
such as a cuisine or a vibe, only raise a match.

Known to be open comes first, then a known price within the limit, then a known match with an interest. Nothing below
those can outweigh them, so an unknown fact never beats a known match inside one group. After them come a Pick, time of day, reviewed words and complete facts.
No count of saves or visits is read. The list then takes turns between date stops, or between trip
interests, and spreads types and brands inside each. **The list order is the answer.** `score` is the venue's own score before that
spread, so sorting by it again would undo the variety. Ties break by id. A call returns at most 100 venues, chosen from the best 200 of each date stop or interest.
The caller bounds what it passes in: 300, the cap in the places design.

## Connecting it (Phase 9B)

1. Check the control that turns catalog planning on. This code has none of its own: 9B adds it, off by default.
2. `resolvePlannerCity(ctx, city)`. On `null`, plan from saves only.
3. `readEditorialCandidates(ctx, cityId, limit)` from Phase 4A. The ranker takes its `EditorialCandidate` as is.
4. Read the city row and pass its `timezone`. It is used only for a venue with no zone, so never pass the phone's zone.
5. Pass the ids the person removed or already used as `excludedPlaceIds`. The ranker reads no table, so follow
   `mergedInto` first and pass the surviving ids too: a merged row is hidden and will not be among the candidates. Also run each result through the
   person's own removals and visits: those match by name and pin, which the ranker never sees.
6. Rank, then put the person's saves first and use the catalog to fill what is missing.

**A date.** `startAtMs` is when the first stop begins. A first stop must be open for the whole visit from then. Pass `minutes` when the
plan gives the stop a fixed length; otherwise the venue's own usual length is used. A second
stop is kept when a visit can start 30 minutes to 3 hours later. That is a filter, not a schedule, so check
the pair again:

```ts
const dinner = visitWindow(first, { fromMs: startAtMs, timezone });
const leaveAt =
  dinner.hours === "open"
    ? dinner.endAtMs
    : startAtMs + visitLength(first).minutes * 60_000;
const drinks = visitWindow(second, {
  fromMs: leaveAt,
  untilMs: leaveAt + 60 * 60_000,
  timezone,
});
```

The 1.5 km walk stays with the caller: `MAX_WALK_KM` in `model/datePlan.ts`. `pairs` there also refuses two stops
that are both `suggested`, so with zero saves it rejects every catalog evening. 9B has to decide how a catalog pair is allowed.

**A trip.** `startAtMs` only decides what is stale. The ranker hides nothing for its hours, because a venue closed on
Monday morning may suit Tuesday night. For each slot, call `visitWindow` with the slot's start as `fromMs`
and its end as `untilMs`. `untilMs` is the latest start, not the latest end, so also check `endAtMs` when the visit must finish inside the slot. A window can
be up to 16 days long.

**Showing it.** Say a stop is open only when `visitWindow` returned `open`. `unknown` needs its own words, or none. The
result holds whole catalog rows, so map it to the planner's fields before returning anything to an app.

Interests, exclusions and the price limit belong to one person. Do not store them on a shared row or log them.

## Checks

```sh
pnpm --filter backend exec vitest run convex/model/catalogRanking.test.ts convex/model/venueTiming.test.ts convex/model/plannerCity.test.ts
```

Every venue in the tests is invented. `convex-test` runs the city lookup and one path from a typed name to a ranked
evening. To check the new modules load on a real, isolated backend, use a separate checkout with no `.env.local`. A deploy key
left in the shell would win over the anonymous mode, so clear it first:

```sh
unset CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT_TOKEN CONVEX_DEPLOYMENT CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY
pnpm install --frozen-lockfile
cd apps/backend && export CONVEX_AGENT_MODE=anonymous
pnpm exec convex init
grep -E '^CONVEX_DEPLOYMENT=(anonymous|local):' .env.local
```

Stop unless the last line prints an `anonymous:` or `local:` deployment. Then:

```sh
pnpm exec convex env set GOOGLE_GENERATIVE_AI_API_KEY unused-on-this-backend
pnpm exec convex dev --once
git diff --exit-code convex/_generated
```

The diff must be empty: it proves the committed
`api.d.ts` is what the generator writes. No function is registered here, so there is nothing to `convex run`.

## Not decided yet

- The points in `model/catalogRanking.ts` and the usual visit lengths are first guesses. Tune them once a real city is reviewed.
- Hours have no date of their own, so the details row's date stands in. A change to any other fact makes old hours look
  newer than they are.
- A row whose type the code does not know, such as a park filed under a new name, gets no stop on a date until the
  table in `model/venueRoles.ts` lists it.

## Rollback

Revert the pull request. Nothing calls this code and it stores nothing, so there is no data to undo.
