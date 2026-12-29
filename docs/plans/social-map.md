# A useful Map before you have saved much

Status: step 0 is built. Step 1 moved to Phase 7 of the [places design](../architecture/place-catalog.md#phase-7-community-statistics-and-ranking).
Steps 2 and 3 are plans only. Written 2026-11-19.

## Problem

A save is private, and `mapPlaces.listMapPlaces` reads the caller's ready saves and nothing else. Before
step 0 the Map tab showed only those pins, so a new user opened it and saw nothing.

Decided order (2026-11-19):

0. **A `places` table we fill by hand, shown on everyone's Map.** This fills the map without
   waiting for users. Built; see below.
1. Later, once there are enough users: aggregate counts ("Saved by 10+ people"). No profiles.
2. Later: add places from public reels into the same `places` table, through the reading pipeline.
3. Later: profiles and follows, seeded from shared-list members.

No gender question, and no profile step in onboarding.

**Step 1 does not fill an empty map.** It adds a count to pins you already have, and with few users
almost no place reaches the minimum. Step 0 is what fills the map.

## Step 0: a places table filled by hand

Built: the `places` table in `convex/schema.ts`, both imports, and Discover pins on the Map tab, which
read `places:inArea`. The Apple question at the end of this step is open.

### What the person sees

The Map tab shows the table's places in the area on screen as "Discover" pins, beside and under the
person's own pins, up to 300 at a time (see Reading by area in
[place-catalog.md](../architecture/place-catalog.md)). A new user who shares their location stays on
it when a Discover place is within 50 km, or when the area answer may have left a nearer one out;
otherwise, or without location, the Map opens on the busiest city of the first answer, not an empty
state. There is no switch to hide them. Tapping one opens Apple's place card, as a
saved pin does today. Where the card cannot open (before iOS 18, on Android, or when Apple has no card
for the id), it opens the place in Apple Maps, or Google Maps on Android. Search and the kind filters
cover them too, and search lists the person's own match before a Discover one.

Who picked a place is not shown. The table is ours.

`sources` on a row holds the reels or Google Maps lists we took the place from. After 200 places typed in by
hand, nobody remembers which reel each came from, so it is recorded at import.

### Filling it by hand

Two internal actions, run with `pnpm exec convex run --prod`, both matching each place against Apple
Maps through `appleMapsLookup` (`model/appleMaps.ts`). Each first asks Apple where the city is. A match
more than 80 km from that point (`keepNearby`), or no match, is skipped and listed in the result's
`missed`, not stored. A place whose `appleId` is already in the table only gains the import's source,
if it is not listed yet and the place has fewer than 3. Running an import twice adds nothing.

- `places:addByName({ city, names: [...], source? })`: type or paste up to 100 names for one city,
  with the reel they came from as `source`. Names are trimmed and blank lines dropped, then each is
  looked up on its own with a strict place lookup (`findVenue` in `model/placeImport.ts`). Apple's
  result counts only when its name is the typed name or a branch of it ("Time Out Market Lisboa" for
  "Time Out Market"), and the exact name wins over a branch when Apple offers both. When Apple offers
  only another venue, the name goes to `missed`, so a typo never
  stores the wrong place. A save's pins (`lookUp` in `placePins.ts`) take Apple's first-ranked venue
  in that case instead.
- `placesImport:importGoogleMapsList({ city, url })`: build the list in the Google Maps app, then paste
  its share link. It sits in its own file because the list reader (`fetchGoogleMapsList`,
  `model/readers/googleMaps.ts`) runs in the Node runtime, which cannot hold queries or mutations.
  Each place is searched in Apple by name near Google's point, with the same strict lookup, and kept
  only when Apple's result carries the list's name (or a branch of it) and sits within 300 m of
  Google's point (`SAME_SPOT_KM`). A place Apple knows by another name, such as a renamed or closed
  venue, goes to `missed`; add it with `addByName` under Apple's name. So does a chain branch when
  Apple ranks a farther branch first. Apple's point and id are stored, never Google's. The list's
  link is stored as the source. The reader keeps the first 150 places of a list
  (`MAX_LIST_PLACES`), and the rest are not reported, so build lists of at most 150 places.

When Apple is rate-limited or down, both imports stop with "Apple Maps is unavailable" instead of
reporting every name as missed. Nothing from that run is stored; run it again.

A row can also be edited or hidden in the Convex dashboard. A dashboard write does not update the
geospatial index, so after changing a row's `status`, `lat` or `lng`, run `places:reindexPage` from
cursor `null` and wait for `done: true`.

**Which cities first:** the 10 to 20 cities where users' saves land most (`items.cities`), at about 30
to 60 places each. With the Google Maps import, a city takes about an hour.

### Not in the first version

- **Saving a Discover place to your own saves.** The Add sheet takes only a link today. Options: a save
  made from the place itself, or adding it to a shared list (which already takes a place). Decide once
  people tap Discover pins.
- **Discover pins on the city page map and on Home.** The Map tab first.
- **Opening on the nearest filled city.** A new user far from every filled city opens on the busiest
  one.
- **City guides.** See Phase 10 of the [places design](../architecture/place-catalog.md#phase-10-public-city-guides-and-community-discovery).

### Metric

New users' first-week retention, before and after, in filled cities against others; the share of
`map_place_opened` taps on Discover pins; and the share of new users whose first `map_opened` showed
no pins at all, which should fall toward zero in filled cities.

### Open question for step 0

Apple's developer agreement (Schedule 6) is reported to allow keeping Maps data only temporarily
(`places.md`, "Open question"). This table keeps Apple's point and id for places we chose, for every
user. Today the app keeps them only on a person's own saves. Check before launch. If it is not
allowed, keep the name and city we typed and look the point up on the device when the Map opens.

## Constraints from earlier decisions

The long-term place model is [place-catalog.md](../architecture/place-catalog.md): one
`places` row per venue and a private `savePlaceLinks` row per place a save names. Step 2 is held to
its [rules](../architecture/place-catalog.md#rules): its places come from our own curation, not from a
user's pin, each has the city we curated it for, and a person reviews each one before it goes live.

The privacy rules in `docs/architecture/invariants.md` still hold. Notably, public item reads
strip `places` and `placeLocations`, and `sharedListPlaces` copies no save title or text. Nothing below
loosens either rule.

## Measure first (no build)

Run these as one-off reads before deciding on Phase 7's counts. Ask the owner first, because they read
production.

- **Coverage.** The share of ready saves' pins that have an `appleId`. Only those pins can be counted.
- **Overlap.** How many distinct Apple ids have at least 5 distinct live savers today, and what share
  of an average user's pins they cover. If almost no place reaches 5, the counts show almost nothing.
  Step 2 then matters more, and the counts can wait.
- **The empty map's cost.** From PostHog: `map_opened` with `count = 0`, as a share of new users in
  their first week, and their day-7 retention compared with new users whose first `map_opened` had
  `count > 0`. This is the number that justifies step 2. It is measurable today.

## Step 1: "Saved by N people"

Replaced by Phase 7 of the places design: see
[Community statistics](../architecture/place-catalog.md#community-statistics). Step 1 cannot change the empty map, so
the decision on step 2 rests on the empty-map measure above, not on the counts.

## Step 2: curated reel-sourced places

Reel places go into the `places` table, with an optional `platform` and `creator` added to each of
its `sources`. A second small table records each reel that was read and its outcome, so a reel is never read twice.

### What the person sees

In the top 10 to 20 cities, the Map shows "Shelvr picks" pins under your own. They have a different
look (a muted tint, with your own pins drawn above). Tapping one opens a card with:

- the place name
- "From @creator", linking out to the reel
- the Apple place card, when it can open
- **Save**, which creates an ordinary link save of the reel URL through the existing capture path, so
  `claimSave` and the free-save limit apply as usual

`places:inArea` returns no sources today, so the card needs a new query or field that returns only the approved reel's link and
creator. It must not return all of `sources`, which can hold our Google Maps list links.

A new user in a curated city no longer sees the empty state.

### Not an "editorial user"

Curated reels must **not** go in as saves of a staff account. They would count in Phase 7, use free
saves, go through settlement, and show up as a person's data in every drain and test.
They get a run-by-hand action, like the existing imports.

We store no media: no poster, no caption text and no transcript.

### Ingestion through the existing pipeline

`editorial:ingestReel({ url, city })`, an internal action run by hand with
`pnpm exec convex run --prod editorial:ingestReel '{...}'`:

1. `readPage(url, { claimPaidRead })` from `model/pageRead.ts`. It takes no item, so it can be reused
   as it is. `storePoster` is **not** called.
2. Classification. `classifyLink` in `ai.ts` takes a `LinkCall` that is built from the item today.
   Extract the prompt builder so it takes the page reading and a city, and call it from both
   `analyzeLinkItem` and the new action. Only the `places`, `placeLocations` and `placeCuisines`
   fields are kept.
3. Speech (`fromSpeech`) takes an item, and costs a paid Treg call when `VIDEO_TRANSCRIPTS_ENABLED` is
   on. Leave it out of the first version: captions name most places in curated reels. Add it if the
   "no places" rate is high.
4. Apple lookup for each place through `appleMapsLookup` (`model/appleMaps.ts`), with the curated city
   as the clue, keeping only matches in that city. A place with no Apple match is dropped.
5. Write rows that stay off the Map until reviewed. For a place we may already have, look the Apple id up with `matchIds` and
   obey `importTarget`, as the other imports do: two rows can share an id, and a retired id authorizes nothing. Store the reel
   as a proposed source, not on the row.

The owner reviews each place by hand before it goes `live`, and each reel before it is added to a place that already is. That
place stays visible meanwhile. Hiding a place is how a creator's
takedown request is honoured.

### Cost per city

The cost per city is `R × (one Gemini call + P Apple lookups [+ one Treg transcript])` plus the time to
pick reels. R is the number of reels, about 30 to 50 per city, and P is about 3 to 5 places per reel.

- The model is `gemini-3.1-flash-lite` (`model/aiProvider.ts`), so model cost is small next to
  everything else.
- Apple lookups count against the Maps Server API daily quota, not money.
- A TikTok caption read can be a paid read (`claimVideoRead("tikTokCaption")`), and a transcript is a
  paid Treg call. Check both prices before running, rather than estimating them here.

The real cost is people: choosing good reels and reviewing drafts takes 1 to 2 hours per city. That
is 2 to 5 days for 15 cities, plus a refresh every few months as places close.

### Platform terms to check before building

- **Instagram and TikTok.** Read their terms on automated collection, and the terms of the oEmbed and
  embed endpoints the readers use (`model/readers/instagram.ts`, `tiktok.ts`). Today a user's own save
  triggers the read. Here we read on our own behalf, for content we publish to every user, which is a
  different use.
- **Creator credit and consent.** Showing "@handle" and a link is credit, not permission. Ask creators
  first. A short DM ("we'd like to feature your Lisbon reel, with credit and a link") also starts the
  creator relationships that step 3's profiles need. Publish a takedown address.
- **Apple Maps data.** `places.md` already notes that Apple's developer agreement (Schedule 6) is
  reported to allow only temporary storage of Maps data. Editorial rows store an Apple id and a point
  we looked up, for every user, indefinitely. Decide whether to store the point from our own curation
  (for example a reviewed copy) and keep the Apple id only as a reference. Get advice before
  launching.

### Metric to decide on step 3

For new users in curated cities against other new users, over their first 14 days:

- the share who open a "Shelvr picks" pin
- the share who save from one
- day-7 retention

Step 3 is worth building if editorial pins lift retention and people tap "From @creator". That would
show that people care who a place comes from, which is the premise of follows.

### Size

- Backend and client: not estimated again since step 0 and the places design changed what is left to build.
- Curation: 2 to 5 days of the owner's time for 15 cities, after the terms check.

## Step 3: profiles and follows, later

### What changes

Following someone is the first time one person sees another's places outside a shared list, so it
ends private-by-default for anyone who opts in. Visibility is set per account: "Show my places to
people who follow me", off by default, with follow requests approved by hand. What a follower sees is
place name, point, city and kind, never the save, its title, the reel or a photo. That matches what
`sharedListPlaces` copies today.

### When to ask for a profile

Only when it is needed, never in onboarding:

- **The first shared-list join**: members already see each other's first
  name (`users.name`, set by `setMyName`, read by `firstNameOf`). Ask for a username and an optional
  photo there.
- **The first follow, or the first "Show my places" switch.**

### Seeding

On the profile screen, suggest people you already share a list with (`sharedListMembers`), only when
they also have a profile. This reveals nothing new: list members already see each other.

### Data model

```ts
profiles: defineTable({
  userId: v.id("users"),
  username: v.string(),          // unique, lowercase
  photoStorageId: v.optional(v.id("_storage")),
  placesVisible: v.boolean(),
  createdAt: v.number(),
})
  .index("by_user", ["userId"])
  .index("by_username", ["username"]),

follows: defineTable({
  followerId: v.id("users"),
  followeeId: v.id("users"),
  status: v.union(v.literal("requested"), v.literal("accepted")),
  createdAt: v.number(),
})
  .index("by_follower", ["followerId"])
  .index("by_followee_and_status", ["followeeId", "status"])
  .index("by_pair", ["followerId", "followeeId"]),

blocks: defineTable({ blockerId: v.id("users"), blockedId: v.id("users"), createdAt: v.number() })
  .index("by_blocker", ["blockerId"])
  .index("by_pair", ["blockerId", "blockedId"]),

reports: defineTable({
  reporterId: v.id("users"),
  targetUserId: v.id("users"),
  reason: v.string(),
  createdAt: v.number(),
  status: v.union(v.literal("open"), v.literal("actioned"), v.literal("dismissed")),
}).index("by_status", ["status"]),
```

The names are kept separate from `users` so that `users.ts`, the account deletion drain, changes only for the drain.

### Public functions (all new)

- `profiles:getMine`, `profiles:claim({ username })`, `profiles:setPhoto`, and
  `profiles:setPlacesVisible`.
- `follows:request`, `follows:respond`, `follows:remove`, `follows:listMine`, and
  `follows:suggestions` (from shared lists).
- `follows:placesOf({ username })`: visible only when you have an accepted follow, the person has
  `placesVisible` on, and neither has blocked the other.
- `safety:block`, `safety:unblock`, and `safety:report`.

Every function uses `authedQuery` or `authedMutation`, with no client `userId`.

### Rules it must keep

- **Usernames and photos are user-generated content.** Before App Review, check the current text of
  App Store Review Guideline 1.2: filtering objectionable material, reporting, blocking, and published
  contact details.
- **Photo moderation.** Moderating photos with Gemini sends content out, so it needs `aiAllowed`.
  Without permission, use manual review or no photo.
- **Age.** No gender, ever. Ask for a birth date only if the App Store age rating for user-generated
  content requires it. Check the current age rating questionnaire, and whether Apple's declared age
  range API can answer the question without a birth date.
- **The photo is a `_storage` blob.** Follow the `.agents/skills/image-import-storage` skill before
  writing its upload and cleanup.
- **Account deletion.** The drain deletes the profile and photo, follows in both directions, blocks in
  both directions, and reports the user filed. Whether to keep reports about the user for a period is
  an open question.

### Metric that would justify more

The share of shared-list members who claim a profile when asked, the follows per profile, and the
share of profiles that turn on "Show my places". If few turn it on, follows have nothing to show, and
step 2's editorial and creator layer is the better investment.

### Size

About 2 to 3 weeks: backend 1 week, client 1 to 1.5 weeks (profile, follow, block, report and
moderation flows, copy in nine catalogs), plus App Review time.

## Open questions

1. Run the three "Measure first" reads against production? They are reads only, but they touch every
   save.
2. Step 2's Apple storage question: may we keep Apple-looked-up points for curated places
   indefinitely?
3. Ask creators before featuring them, or credit them and honour takedowns?
4. Which 10 to 20 cities? Ranking cities by where new users' first saves land (`items.cities`) points
   the curation at real demand.
5. Step 3: are follows one-way with approval (as proposed), or mutual only? And how long are reports
   kept after an account is deleted?
