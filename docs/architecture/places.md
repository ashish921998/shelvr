# Place emoji and cuisine

Status: built, in #695, #696 and #697. Old saves were not backfilled. The shared catalog
of places is a separate design: [place-catalog.md](place-catalog.md).

## Goal

The city map and the Map tab show each place as an emoji, with filter chips by kind. Before this work the emoji
came from Apple's category, then the save's tags. In Austin nearly
every pin was 🍽️, because Apple calls them all `Restaurant` and a save's tags describe the whole reel,
not each place. A burger bar should be 🍔, a taco truck 🌮, a coffee shop ☕.

That needs one fact per place: what kind of food or drink it serves.

## Design

Keep everything about places where it is: pins on the save, visits in `placeVisits`, removals in
`placeRemovals`, copies in `sharedListPlaces` and `tripStops`. Add the per-place kind to the save,
next to the pins it describes.

### 1. The model names each place's kind

The extraction schema in `ai.ts` already returns `places` (names) and `placeLocations` (name and
location clue), and an optional `placeCuisines` list of `{ name, cuisine }` in the same
call, with an entry only for a place that serves food or drink and whose cuisine is clear. `cuisine` is one value of a closed enum in `convex/model/placeKinds.ts`, with
one entry for each emoji a word of the place name can give in `MapPinEmoji` (burger, pizza, tacos,
sushi, noodles, dumplings, bbq, steak, seafood, curry, pasta, donuts, ice cream, bakery, bagels,
dessert, coffee, tea, beer, wine, cocktails, brunch, sandwiches, salad, chicken). The model never
writes an emoji; code derives it from `cuisine`, and nothing stores one.

### 2. The save stores it

`items.placeCuisines`, an optional array, written by `finalizeItem` from the run's classification under
the same rules as `places` (`model/settlement.ts`):

- Not written when AI is declined.
- Cleared with `places` when a re-read changes them.
- Dropped when the person edits the save's places (`placesEdited`). An edited place list has no
  stable identity to match a name-keyed kind against (a renamed or replaced place would keep the old
  cuisine), so the save loses `placeCuisines` for good (a re-read keeps the person's places and writes
  none) and its pins fall back to the name and Apple's category.
- Split with `places` when a Google Maps list becomes one save per city: each save keeps only the
  cuisines of its own places (`items.addPlaceListParts`), under the same AI permission check.

Public item reads strip it, as they strip `placeLocations`.
It is an optional field, so it stays declared `v.optional` on rollback once rows carry it.

### 3. Pins carry it

`placePins.storePins` copies `cuisine` onto each pin whose name matches a `placeCuisines` entry, as it
already copies `city`, `appleId` and `category`. The match is by name only, since `placeCuisines`
carries no Apple id or point: both sides go through `placeKey`, and when one save names two places
with the same key the first `placeCuisines` entry wins. A renamed place matches nothing and keeps no
cuisine; edits drop `placeCuisines` anyway (section 2). Every pin write sets the cuisine of every pin
from the save's current `placeCuisines`, kept pins included (`keepPins` and edited saves), and takes it
off a pin the save no longer gives one; no pin moves. `placePins:backfillPage` repairs pins whose
cuisines differ from their save's by patching them directly, with no Apple Maps call. The pin validators have an optional `cuisine`.

### 4. The phone picks the emoji

`MapPinEmoji` picks it: `emoji` in `apps/ios/ShelvrKit/Sources/ShelvrKit/Map/MapPinEmoji.swift`
and `of` in `apps/android/kit/src/main/kotlin/app/shelvr/kit/map/MapPinEmoji.kt`. It tries, in
order:

1. When the category is missing or broad (Restaurant, Cafe, Bakery, Nightlife), the pin's
   `cuisine`, then the first whole word of the place name that names a dish or a kind of venue
   ("Burger", "Taquería", "Café"). A word for a country's cooking ("Thai") or a loose one
   ("Grill") gives no emoji.
2. The category's emoji. A specific category (Museum, Park, Brewery) wins over the name, so a
   market keeps its cart whatever its name says.
3. The emoji of the place's first kind in the order coffee, dessert, drinks, food, stay,
   shopping, activities.

For the filter chips, `placeKinds(category, tags)` in `convex/model/placeKinds.ts` takes a
`cuisine` argument that maps it to a kind (coffee to `coffee`, cocktails to `drinks`) and decides the
food or drink kind ahead of the category and the save's tags. `refinable` is the one rule both
the emoji and the kinds apply: a place Apple gives a specific category (a museum, a shop, a market)
ignores its cuisine, so its pin and its filter chips cannot disagree. `listMapPlaces` in
`convex/mapPlaces.ts` (the Map tab) passes `pin.cuisine`. Without that threading the chips stay per-save while the emoji is per-place.
It dedupes a venue across saves with `mergeVenueKinds` (`convex/model/placeKinds.ts`), with
the same rule it has for `category`: the kept pin's `cuisine` wins, and a later duplicate's `cuisine` fills it only when the kept one has none.

### Old saves

Saves read before this shipped have no `placeCuisines`, so they fall back to name matching and Apple's
category. No backfill was built. One would cost a model call per save, and would have to check
`aiAllowed` for the save and its owner before each call.

## Open question

Apple's developer agreement (Schedule 6) is reported to allow keeping Maps data only temporarily, and
Apple engineers have declined to interpret it on the developer forums
([thread](https://developer.apple.com/forums/thread/708672)). This design stores no more Apple data
than today: `cuisine` comes from the model, not from Apple.
