# Places: one global catalog

This is the authoritative design for Shelvr's places: the shared catalog, a person's private links to
it, and the order in which they are built. The [save migration plan](../plans/save-venue-migration.md)
covers only how existing saves get linked, and it follows this design.

Status, 21 December 2026: a revision of the design decided on 2026-11-20, revised again the same
day after review (city identity, visit links, links across provider changes, deletion indexes and
rollback). What is built is listed
under [Today](#today). Phases 1, 2A, 2B, 2C and 3A are merged and deployed: the `places` fields,
`cities`, `cityNames`, `placeProviderRefs`, `placeMatchReviews`, `placeFieldSources` and
`placeFieldExpirations` are in `schema.ts`, and the six Phase 2A `places` indexes are enabled.
Phase 3B.1, the ingestion foundation, and Phase 3B.2, the matcher and the importer, are merged and deployed.
Phase 3B.3 imported real Lisbon data into an isolated local backend: see the
[Lisbon catalog pilot](../reports/lisbon-catalog-pilot.md). Phase 3B.4A adds the way back: hiding and restoring
[what an import created](#hide-and-restore-imported-venues). Phase 3B.4B lets an operator
[settle an identity review and merge two catalog venues](#settle-a-review-or-merge-two-venues). No import has run against production. The rest of
[Proposed schema](#proposed-schema) is still a proposal. Progress and the production steps still to
run are tracked in [places execution](../plans/places-execution.md).

## Goal

Every verified public venue has one Shelvr identity: its `places` row. Every feature that shows,
counts, ranks or plans a place points at that row instead of copying a name and a point. Each person
benefits from the shared catalog, and their saves, notes, wording, corrections and private points stay
theirs.

The catalog must eventually power these features without another large migration:

- Discovery: a map of places worth going to, Shelvr Picks, popular, trending and hidden-gem lists,
  and nearby suggestions.
- A full page for each place: descriptions, photos, hours, booking, and what it is good for.
- Links from saves: places read from Instagram, TikTok and other saves point at catalog rows.
- Date and trip plans that work with no personal saves at all.
- Editorial guides and public city pages.
- An internal dashboard to curate places by hand and import them in bulk.
- Later, published tips and reviews, and creator recommendations.

The design holds at any number of people and places: no row is written by every save that names it,
no query reads every place, and no map pin loads a description, a photo gallery or a review.

## Reference product: Corner

The 2026-12-20 revision set out to study six public Corner pages: one guide, three place pages, the
guide index and the Milan "popular" chart. **None of them were observed.** Every automated request
met a Vercel bot check (HTTP 429), and opening them in a browser was not permitted in this session.
This section is therefore written from the list of things to examine, and every statement in it is
an assumption to check against the real pages before Phase 8.

| What to examine                                           | Assumed behaviour (not observed)                        | Where this design covers it                              |
| --------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------- |
| One page per venue, with an opaque id such as `p6J88KyL…` | Each branch of a business has its own page and id       | `places` row per branch; `brandKey` groups branches      |
| Neighbourhood, category, cuisine, price, hours, booking   | Shown as structured facts on the page                   | `places` and `placeDetails`                              |
| Vibes, best occasions, typical crowd, insider tips        | A mix of chips (structured) and short written text      | Chips in `placeDetails`, text in `placeTexts`            |
| Photo gallery                                             | Several photos per place with some attribution          | `placeMedia`, with rights and moderation on every row    |
| Community saves                                           | A count, and possibly faces of people who saved it      | `placeStats`, bucketed counts only; no faces (see below) |
| Editorial guides by city and occasion                     | A titled list with a blurb per place, under a city path | `guides` and `guidePlaces`                               |
| Popular, trending and hidden-gem charts per city          | Ranked lists over a recent time window                  | `placeStats` scores, read by `cityId`                    |

Two choices differ from what a social product would do, on purpose. Shelvr shows no list of who
saved a place, because saves are private and the app has no profiles (see
[Community statistics](#community-statistics)). And no text is copied from Corner or any other
product: our descriptions are written by us, by a reviewed AI draft from public sources, or by a
person who chose to publish them.

## Today

What exists on `main` on 20 December 2026:

- **A save keeps its places on its own document**: `items.places` (names), `items.placePins`
  (name, point, city, Apple id, category, cuisine), `items.placeLocations` and `items.placeCuisines`.
  `savePlaces` holds one lightweight copy per ready save for the map, city pages and planners
  (`model/savePlaces.ts:writeSavePlace`).
- **`places` holds two kinds of venue**, told apart by `status`:
  - `live`: hand-picked Discover places with an Apple id, shown on everyone's Map through the
    geospatial index (`places:inArea`), filled by `places:addByName`,
    `placesImport:importGoogleMapsList` and `places:store`.
  - `catalog`: open-data venues imported from Overture for search only (`places:storeCatalog`),
    returned by `places:searchCatalog` and never shown as Discover pins.
  - `hidden`: a Discover place taken off the Map, a row merged into another (`mergedInto`), or an imported
    venue that an operator hid (`hiddenBy`). Hiding never removes a place from a person's own
    Map.
- **The `places` fields** are `name`, `searchName` (folded for search), `city`, `lat`, `lng`,
  `appleId`, `overtureId`, `source` (`overture`), `category` (Apple's), `cuisine`, `kind`, `features`
  (four values), `sources` (up to three URLs), `status` and `addedAt`. Its indexes are `by_status`,
  `by_apple_id`, `by_overture_id` and `by_city_and_name_and_lat`, and two search indexes.
- **`tripStops`, `sharedListPlaces`, `placeVisits`, `placeRemovals`, `savedDatePlans.stops` and
  `planShares.places`** copy a name and a point into their own rows, and match places by a
  normalized name.
- **Links from saves to venues** are private `savePlaceLinks` rows. `model/savePlaceLinks.ts` keeps them in step with
  each new or changed save, but only while `SAVE_PLACE_LINKS_ENABLED` is `true`. No reader uses them. An eligible Apple id with no
  venue gets one shared `restrictedVenues` row, once `SAVE_PLACE_VENUES_ENABLED` is `true`, and that ships unset. See
  [Phase 5B as built](../plans/save-venue-migration.md#phase-5b-as-built). Older saves get theirs from a backfill that also ships
  off: [Phase 6 as built](../plans/save-venue-migration.md#phase-6-as-built). Older saves have no evidence for a shared record until
  [a job that also ships off](../plans/save-venue-migration.md#check-older-saves-against-apple) asks Apple about them.
- **Phase 2's identity tables.** PR #1256 added the optional `places` fields, five `places`
  indexes, and `cities` and `cityNames`. Phase 2B adds `placeProviderRefs` and `placeMatchReviews`,
  with `setProviderRef` (`model/providerRefs.ts`) as the only writer of refs and of the `appleId`
  and `overtureId` mirrors, and the ref backfill and audit in `placeRefs.ts`. Until that backfill
  has run on a deployment, most venues there have a mirror and no ref. Phase 2C drops `staged` from
  those indexes and from `search_folded_name_by_city`. `searchCatalog` reads that search index by
  `status` only. `search_folded_name` remains, and Phase 3B.4A reads `live` rows by it again. Production queries the new index only
  after the Phase 2C deploy.

## Rules

These rules bind every phase. A change that breaks one needs its own decision.

1. **A shared row never holds one person's input.** A save's wording, a list's points, a correction,
   a note and the model's guesses from a save live on that person's private rows. Save content never
   enriches the public catalog, even with AI permission.
2. **Shelvr's id is the identity.** A `places` `_id` never changes. A provider id is an optional,
   replaceable reference to it, held in `placeProviderRefs`. A provider's name, point and category are
   a copy that we refresh, under that provider's terms.
3. **A save never edits a shared row.** In Phase 5 a save links to an existing row or stays
   unresolved. New public venues come only from a reviewed import or an editor.
4. **Being in `places` shows nothing to anyone.** `status` decides what Discover and search show,
   and `pickedAt` what Shelvr Picks shows. Counts show only above a minimum.
5. **Every query is bounded**: by person, by save, by place, by city or by map area.
6. **Hiding a `places` row hides it from Discover and search only**, never from a person's own Map.
7. **Account deletion removes everything a person owns**: links, visits and their links, removals,
   published reviews, contributed photos and creator guides (see [Account deletion](#account-deletion)). `places` rows hold no personal data and stay. Every write for a person
   checks `liveOwner` in the mutation that writes.
8. **Unknown stays unknown.** An optional field that is absent means we do not know. A boolean is
   written only when the answer is known, so `outdoor: false` means "no outdoor seating", never "not
   checked".
9. **An editor's decision wins.** A field group an editor set is locked, and no import, refresh or
   AI pass writes it again. A person's correction wins on their own link and never reaches the
   shared row.

## Entities and relationships

Each table has one job, and each ships in the first phase that writes it. The split follows one
Convex fact: a query reads whole documents, and a patch re-runs every query that read the patched
document. So the row that map pins read stays small and changes rarely, and the heavy or busy parts
live beside it.

| Table               | One row per                                           | Public?              | Ships in | Why it is separate                                                             |
| ------------------- | ----------------------------------------------------- | -------------------- | -------- | ------------------------------------------------------------------------------ |
| `places`            | venue (one per physical branch)                       | when `status` allows | exists   | The map projection: small, read hundreds at a time                             |
| `cities`            | city or town                                          | yes                  | 2        | Two cities can share a name; a chart, a guide and a page need one identity     |
| `cityNames`         | (city, spelling)                                      | no                   | 2        | Lookup by any spelling in one index                                            |
| `placeProviderRefs` | (venue, provider id)                                  | no                   | 2        | Several ids per provider, merges, history, new providers with no schema change |
| `placeFieldSources` | (venue, field group)                                  | no                   | 3        | Provenance and refresh dates without a copy per field                          |
| `placeMatchReviews` | identity question for a person to decide              | no                   | 2        | Ambiguous matches wait for an editor instead of guessing                       |
| `placeDetails`      | venue                                                 | yes                  | 3        | Structured facts for the place page and ranking; too heavy for pins            |
| `placeTexts`        | (venue, language)                                     | yes, once reviewed   | 4        | Written descriptions, one row per language                                     |
| `placeMedia`        | photo or video of a venue                             | yes, once approved   | 4        | A gallery per place, with rights and moderation on each item                   |
| `savePlaceLinks`    | place on a person's save                              | no                   | 5        | The private relationship; designed in Phase 1                                  |
| `restrictedVenues`  | provider ID that eligible saves hold and no venue has | no                   | 6        | One shared identity before a venue is verified, with nothing to show or leak   |
| `placeVisitLinks`   | visited branch on a person's "We went" mark           | no                   | 7        | One visit row can name several branches                                        |
| `placeStatsQueue`   | change to recount                                     | no                   | 7        | Append-only, so a save never contends on a popular row                         |
| `placeStats`        | venue with enough savers                              | bucketed only        | 7        | Written by one job, read by charts                                             |
| `guides`            | editorial guide, per language                         | yes, once published  | 10       | Reusable lists by city and occasion                                            |
| `guidePlaces`       | place in a guide                                      | with its guide       | 10       | The same venue in many guides, with a blurb per guide                          |
| `placeReviews`      | tip, review or recommendation a person published      | yes, once approved   | 10       | Explicitly published content, never derived from saves                         |

Tables and fields considered and not added: a separate `brands` table (a `brandKey` string
groups branches until a brand needs its own page), a `tags` field (search reads the labels of the
type, features, vibes and cuisines instead), a per-field provenance copy (one `placeFieldSources` row
per field group instead), and star ratings (see `placeReviews`).

```mermaid
erDiagram
    users ||--o{ items : owns
    items ||--o{ savePlaceLinks : "names places"
    users ||--o{ savePlaceLinks : owns
    places |o--o{ savePlaceLinks : "matched by"
    places ||--o{ placeProviderRefs : "known to providers as"
    places ||--o| placeDetails : "described by"
    places ||--o{ placeTexts : "written up in"
    places ||--o{ placeMedia : "shown by"
    places ||--o{ placeFieldSources : "sourced from"
    places ||--o| placeStats : "counted in"
    places ||--o{ placeStatsQueue : "recount requested"
    places ||--o{ guidePlaces : "listed in"
    guides ||--o{ guidePlaces : contains
    placeMedia |o--o{ guides : "covers"
    places ||--o{ placeReviews : "reviewed in"
    users ||--o{ placeReviews : writes
    users |o--o{ placeMedia : contributes
    users ||--o{ placeVisits : marks
    placeVisits ||--o{ placeVisitLinks : "names branches"
    places |o--o{ placeVisitLinks : "matched by"
    cities ||--o{ places : contains
    cities ||--o{ cityNames : "spelled as"
    cities ||--o{ guides : "covered by"
    users |o--o{ guides : "writes (creator)"
    places |o--o{ placeMatchReviews : "questioned in"
```

Private tables are on the left of each relationship that starts at `users` or `items`. No arrow
runs from a public table back to a private one: a public row never names a save, a link or a person,
except `placeReviews.userId`, `placeMedia.contributorId` and a creator guide's `authorId`, which a
person chose to publish, and which account deletion removes (rule 7).

## Proposed schema

This is the target shape. Each table is added, in full or in part, by the phase named above. Every
new field on `places` is `v.optional`, because existing rows lack it. Vocabularies that will grow
(types, vibes, occasions, dietary needs) are plain strings checked by lists in code, so a new value
never fails a deploy (see "A table field is a one-way door" in `AGENTS.md`). Closed unions are kept
only for small sets whose meaning is fixed.

```ts
// Shared shapes. Lists of allowed strings live in code (model/placeVocab.ts, Phase 3).
const providerValidator = v.union(
  v.literal("apple"),
  v.literal("overture"),
  v.literal("google"),
  v.literal("foursquare"),
);
const sourceValidator = v.union(
  v.literal("editor"), // a person at Shelvr, through the dashboard
  v.literal("official"), // the venue's own website or account
  v.literal("overture"),
  v.literal("foursquare"),
  v.literal("apple"), // temporary: see "Provider data"
  v.literal("ai_draft"), // a model reading public sources; never shown unreviewed
  v.literal("community"), // something a person chose to publish
);
const timeRangeValidator = v.object({
  opens: v.number(), // minutes after local midnight, 0 to 1,439
  closes: v.number(), // may pass 1,440 for a range that ends after midnight
});

// places: the existing table. Existing fields keep their validators and meaning,
// except `features`, which widens from a closed union to strings (Phase 2).
places: defineTable({
  // existing
  name: v.string(),
  searchName: v.optional(v.string()),
  city: v.string(),
  lat: v.number(),
  lng: v.number(),
  appleId: v.optional(v.string()), // mirror of the active Apple ref, or the last one after a provider exit
  overtureId: v.optional(v.string()), // mirror of the active Overture ref, likewise
  source: v.optional(v.literal("overture")),
  category: v.optional(v.string()), // Apple's point-of-interest category
  cuisine: v.optional(cuisineValidator), // primary cuisine; drives today's emoji
  kind: v.optional(placeKindValidator),
  features: v.optional(v.array(v.string())), // was v.array(placeFeatureValidator)
  sources: v.optional(v.array(v.object({ url: v.string() }))),
  status: v.union(v.literal("live"), v.literal("hidden"), v.literal("catalog")),
  addedAt: v.number(), // the created timestamp

  // identity (Phase 2)
  slug: v.optional(v.string()), // set at first publication, never reused
  aliases: v.optional(v.array(v.string())), // public alternative names, at most 10
  brandKey: v.optional(v.string()), // folded brand name shared by branches
  mergedInto: v.optional(v.id("places")), // set on the losing row of a merge

  // location (Phase 2 fields, filled from Phase 3)
  address: v.optional(v.string()), // street and number, public venues only
  neighborhood: v.optional(v.string()),
  region: v.optional(v.string()), // state, province or region
  countryCode: v.optional(v.string()), // ISO 3166-1 alpha-2
  postalCode: v.optional(v.string()),
  timezone: v.optional(v.string()), // IANA, such as "Europe/Lisbon"
  cityId: v.optional(v.id("cities")), // the city it is in; absent until resolved

  // classification (Phase 2 fields, filled from Phase 3)
  type: v.optional(v.string()), // ours: an Overture taxonomy id
  sourceType: v.optional(v.string()), // Overture's type, refreshed
  cuisines: v.optional(v.array(v.string())), // every cuisine, `cuisine` first
  emoji: v.optional(v.string()), // an editor's override; otherwise derived from type
  priceLevel: v.optional(v.number()), // 1 to 4

  // lifecycle (Phase 2)
  verification: v.optional(v.union(v.literal("matched"), v.literal("editor"))),
  verifiedAt: v.optional(v.number()),
  operatingStatus: v.optional(
    v.union(
      v.literal("open"),
      v.literal("temporarily_closed"),
      v.literal("closed"),
    ),
  ),
  pickedAt: v.optional(v.number()), // a Shelvr Pick since this time
  updatedAt: v.optional(v.number()), // the last change of a stored fact

  // import ownership and rollback (Phase 3B.4A)
  importRunId: v.optional(v.id("placeImportRuns")), // the run that created it, never changed
  hiddenBy: v.optional(v.id("placeVisibilityOperations")), // only while that operation hides it
})
  .index("by_import_run_id", ["importRunId"])
  // existing indexes stay
  .index("by_status", ["status"])
  .index("by_apple_id", ["appleId"])
  .index("by_overture_id", ["overtureId"])
  .index("by_city_and_name_and_lat", ["city", "name", "lat"])
  // new (Phase 2), declared staged because the table is not empty
  .index("by_slug", ["slug"])
  .index("by_city_id_and_type", ["cityId", "type"])
  .index("by_city_id_and_picked_at", ["cityId", "pickedAt"])
  .index("by_brand_key", ["brandKey"])
  .index("by_merged_into", ["mergedInto"])
  .searchIndex("search_name", {
    searchField: "name",
    filterFields: ["status", "searchName"],
  })
  .searchIndex("search_folded_name", {
    searchField: "searchName",
    filterFields: ["status", "cityId"], // cityId added in Phase 2
  }),

// cities: one row per city or town, with Shelvr's own id (Phase 2).
cities: defineTable({
  name: v.string(), // display name in English, such as "Portland"
  region: v.optional(v.string()), // ISO 3166-2 name of the region code, such as "Oregon"
  regionCode: v.optional(v.string()), // ISO 3166-2, such as "US-OR"
  countryCode: v.string(), // ISO 3166-1 alpha-2
  lat: v.number(), // the centre, for distance checks and the map
  lng: v.number(),
  timezone: v.string(), // IANA
  slug: v.optional(v.string()), // set at first publication: "portland-oregon"
  wikidataId: v.optional(v.string()), // "Q6106"; CC0, a reference, never the identity
  mergedInto: v.optional(v.id("cities")), // set on the losing row of a merge
  addedAt: v.number(),
})
  .index("by_slug", ["slug"])
  .index("by_wikidata_id", ["wikidataId"]),

// cityNames: every spelling a city is known by, in any language (Phase 2).
cityNames: defineTable({
  cityId: v.id("cities"),
  name: v.string(), // as written: "Lisboa", "Lisbon", "Lissabon"
  folded: v.string(), // placeKey(name): "lisboa"
  countryCode: v.string(), // copied from the city, so a lookup reads one index
  locale: v.optional(v.string()), // the language, when the spelling is a translation
})
  .index("by_folded_and_country_code", ["folded", "countryCode"])
  .index("by_city_id", ["cityId"]),

placeProviderRefs: defineTable({
  placeId: v.id("places"),
  provider: providerValidator,
  ref: v.string(), // the provider's id, exactly as the provider gives it
  // active: mirrored on `places` and used for calls to the provider.
  // retired: neither, but it still names this place (see "Identity").
  state: v.union(v.literal("active"), v.literal("retired")),
  matchedBy: v.union(
    v.literal("import"), // came with the imported record
    v.literal("checked_search"), // one candidate passed the name and distance check
    v.literal("editor"),
  ),
  matchedAt: v.number(),
  checkedAt: v.optional(v.number()), // last time the ref was confirmed
  newestRelease: v.optional(v.number()), // time of the newest dataset release accepted under this ref
})
  .index("by_provider_and_ref", ["provider", "ref"])
  .index("by_place_and_provider", ["placeId", "provider"])
  .index("by_matched_at", ["matchedAt"]), // the sweep reads refs written since its last run

placeFieldSources: defineTable({
  placeId: v.id("places"),
  field: v.string(), // a field group: "identity", "point", "address", "type", "hours", ...
  source: sourceValidator,
  sourceUrl: v.optional(v.string()), // public page the value came from
  confidence: v.optional(v.number()), // 0 to 1, for model and fuzzy sources only
  observedAt: v.number(),
  refreshAt: v.optional(v.number()), // when to read the source again
  expiresAt: v.optional(v.number()), // when the value must be deleted (provider terms)
  locked: v.optional(v.literal(true)), // an editor's decision: never overwritten
  draft: v.optional(v.array(v.string())), // AI-drafted detail words awaiting review; never read by the app
})
  .index("by_place_and_field", ["placeId", "field"])
  .index("by_refresh_at", ["refreshAt"])
  .index("by_expires_at", ["expiresAt"]),

placeMatchReviews: defineTable({
  reason: v.union(
    v.literal("ambiguous_match"),
    v.literal("provider_conflict"), // a ref already belongs to another place
    v.literal("possible_duplicate"),
    v.literal("value_conflict"), // two different sources of equal rank disagree
    v.literal("incomplete_candidates"), // a matcher search hit its cap, so the list is partial
    v.literal("unknown_city"), // the city lookup could not place the record
  ),
  placeIds: v.array(v.id("places")), // at most 5; for incomplete_candidates, the first 5 found
  provider: v.optional(providerValidator), // with ref: the import record in question
  ref: v.optional(v.string()),
  name: v.optional(v.string()), // the import record's display name
  city: v.optional(v.string()), // the import record's city, as the source gives it
  searchName: v.optional(v.string()), // the import record's folded name
  lat: v.optional(v.number()), // the import record's point
  lng: v.optional(v.number()),
  field: v.optional(v.string()),
  status: v.union(v.literal("open"), v.literal("resolved"), v.literal("dismissed")),
  createdAt: v.number(),
  resolvedAt: v.optional(v.number()),
})
  .index("by_status_and_created_at", ["status", "createdAt"])
  .index("by_provider_and_ref_and_status", ["provider", "ref", "status"]),

placeDetails: defineTable({
  placeId: v.id("places"),
  // recommendation attributes: words from lists in code
  vibes: v.optional(v.array(v.string())), // "cozy", "romantic", "buzzy", "minimal"
  occasions: v.optional(v.array(v.string())), // "date_night", "first_date", "brunch", "celebration"
  groups: v.optional(v.array(v.string())), // "solo", "couple", "friends", "family", "large_group"
  dayparts: v.optional(v.array(v.string())), // "morning", "lunch", "afternoon", "evening", "late_night"
  seasons: v.optional(v.array(v.string())), // "spring", "summer", "autumn", "winter"
  visitMinutes: v.optional(v.object({ min: v.number(), max: v.number() })),
  noise: v.optional(
    v.union(v.literal("quiet"), v.literal("moderate"), v.literal("lively"), v.literal("loud")),
  ),
  seating: v.optional(
    v.object({ indoor: v.optional(v.boolean()), outdoor: v.optional(v.boolean()) }),
  ),
  accessibility: v.optional(
    v.object({
      stepFreeEntrance: v.optional(v.boolean()),
      accessibleRestroom: v.optional(v.boolean()),
      accessibleSeating: v.optional(v.boolean()),
    }),
  ),
  dietary: v.optional(v.array(v.string())), // "vegetarian", "vegan", "halal", "gluten_free"
  reservations: v.optional(
    v.union(
      v.literal("required"),
      v.literal("recommended"),
      v.literal("accepted"),
      v.literal("not_taken"),
    ),
  ),
  walkIns: v.optional(v.boolean()),
  dressCode: v.optional(
    v.union(v.literal("casual"), v.literal("smart_casual"), v.literal("formal")),
  ),
  costPerPerson: v.optional(
    v.object({ min: v.number(), max: v.number(), currency: v.string() }), // ISO 4217
  ),
  // contact and booking
  website: v.optional(v.string()),
  instagram: v.optional(v.string()), // handle, no URL
  tiktok: v.optional(v.string()), // handle, no URL
  phone: v.optional(v.string()), // E.164
  menuUrl: v.optional(v.string()),
  booking: v.optional(v.object({ url: v.string(), provider: v.optional(v.string()) })),
  // hours, in the place's timezone
  hours: v.optional(
    v.object({
      weekly: v.array(
        v.object({ day: v.number(), ranges: v.array(timeRangeValidator) }), // day 1 = Monday
      ),
      exceptions: v.optional(
        v.array(
          v.object({
            date: v.string(), // YYYY-MM-DD
            ranges: v.array(timeRangeValidator), // empty = closed that day
            note: v.optional(v.string()),
          }),
        ),
      ),
      verifiedAt: v.number(),
    }),
  ),
  updatedAt: v.number(),
}).index("by_place", ["placeId"]),

placeTexts: defineTable({
  placeId: v.id("places"),
  locale: v.string(), // a locale from locales/localization.config.json
  summary: v.optional(v.string()), // one line, at most 160 characters
  description: v.optional(v.string()), // at most 1,200 characters
  vibe: v.optional(v.string()),
  crowd: v.optional(v.string()),
  bestFor: v.optional(v.string()),
  tips: v.optional(v.array(v.string())), // at most 5
  source: sourceValidator, // "editor", "ai_draft" or "official"
  reviewedAt: v.optional(v.number()), // absent: never shown
  updatedAt: v.number(),
}).index("by_place_and_locale", ["placeId", "locale"]),

placeMedia: defineTable({
  placeId: v.id("places"),
  type: v.union(v.literal("photo"), v.literal("video")),
  storageId: v.optional(v.id("_storage")), // our copy, when the rights allow one
  url: v.optional(v.string()), // a permitted external file, when they do not
  width: v.number(),
  height: v.number(),
  role: v.union(v.literal("cover"), v.literal("gallery")),
  order: v.number(),
  source: sourceValidator,
  rights: v.union(
    v.literal("owned"), // taken or commissioned by Shelvr
    v.literal("licensed"), // under a written licence
    v.literal("open_licence"), // such as CC BY 4.0; see attribution
    v.literal("contributor"), // a person uploaded it and granted us a licence
    v.literal("official"), // supplied by the venue for this use
  ),
  licence: v.optional(v.string()), // "CC-BY-4.0", a contract reference, ...
  attribution: v.optional(v.object({ text: v.string(), url: v.optional(v.string()) })),
  contributorId: v.optional(v.id("users")),
  moderation: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected")),
  verifiedAt: v.optional(v.number()),
  expiresAt: v.optional(v.number()), // a licence end or a refresh deadline
  addedAt: v.number(),
})
  .index("by_place_and_moderation_and_order", ["placeId", "moderation", "order"])
  .index("by_contributor", ["contributorId"])
  .index("by_expires_at", ["expiresAt"]),

// Phase 1 design, adjusted (see the migration plan).
savePlaceLinks: defineTable({
  userId: v.id("users"),
  itemId: v.id("items"),
  savedAt: v.number(),
  key: v.string(),
  order: v.number(),
  name: v.string(),
  aliases: v.optional(v.array(v.string())),
  pinName: v.optional(v.string()),
  city: v.optional(v.string()),
  point: v.optional(v.object({ lat: v.number(), lng: v.number() })),
  appleId: v.optional(v.string()),
  category: v.optional(v.string()), // the pin's, for today's readers
  cuisine: v.optional(cuisineValidator), // the pin's, for today's readers
  corrected: v.boolean(),
  sources: v.array(
    v.object({
      kind: v.union(v.literal("name"), v.literal("pin"), v.literal("intent")),
      index: v.number(),
    }),
  ),
  placeId: v.optional(v.id("places")),
  matchedRef: v.optional(v.object({ provider: providerValidator, ref: v.string() })), // the ref that matched
  restrictedVenueId: v.optional(v.id("restrictedVenues")), // the id's shared record, on a candidate only
  resolution: v.union(
    v.literal("matched"),
    v.literal("candidate"),
    v.literal("ambiguous"),
    v.literal("missing_id"),
    v.literal("name_only"),
    v.literal("excluded"),
  ),
  reason: v.optional(v.string()), // the mapping's reason: "save_conflict", "address", ...
  mappingVersion: v.number(), // the version of the mapping that wrote the row
  resolvedAt: v.number(),
})
  .index("by_item_and_key", ["itemId", "key"])
  .index("by_user_and_saved_at", ["userId", "savedAt"])
  .index("by_place_and_user", ["placeId", "userId"])
  .index("by_restricted_venue", ["restrictedVenueId"]) // whether a shared record is in use
  .index("by_apple_id_and_resolution", ["appleId", "resolution"]), // the sweep finds unresolved links

// restrictedVenues: one row per provider id that a confirmed save holds and no venue has (Phase 6).
restrictedVenues: defineTable({ provider: providerValidator, ref: v.string() })
  .index("by_provider_and_ref", ["provider", "ref"]),

// placeVisitLinks: one row per visited branch on a "We went" mark (Phase 7).
placeVisitLinks: defineTable({
  userId: v.string(), // as on placeVisits
  visitId: v.id("placeVisits"),
  key: v.string(), // the branch: "apple:<id>", "list:<listPlaceId>", "at:<lat>,<lng>" or "name"
  visitedAt: v.optional(v.number()), // when the person marked this branch; unset when unknown
  appleId: v.optional(v.string()), // the branch's Apple id, when it has one
  placeId: v.optional(v.id("places")),
  matchedRef: v.optional(v.object({ provider: providerValidator, ref: v.string() })),
  resolution: v.union(
    v.literal("matched"),
    v.literal("candidate"),
    v.literal("ambiguous"),
    v.literal("missing_id"),
    v.literal("name_only"),
  ),
  mappingVersion: v.number(),
  resolvedAt: v.number(),
})
  .index("by_visit_and_key", ["visitId", "key"])
  .index("by_user", ["userId"])
  .index("by_place_and_user", ["placeId", "userId"])
  .index("by_apple_id_and_resolution", ["appleId", "resolution"]),

placeStatsQueue: defineTable({ placeId: v.id("places") }),

placeStats: defineTable({
  placeId: v.id("places"),
  cityId: v.optional(v.id("cities")), // copied so a chart reads one index
  savers: v.number(), // distinct live accounts with a matched link
  saveRefs: v.number(), // matched links, repeats included
  visitors: v.number(), // distinct accounts that marked "We went"
  savers7d: v.number(), // accounts whose first link is at most 7 days old
  savers30d: v.number(),
  visits7d: v.number(),
  visits30d: v.number(),
  popularity: v.number(),
  trending: v.number(),
  computedAt: v.number(),
})
  .index("by_place", ["placeId"])
  .index("by_city_id_and_popularity", ["cityId", "popularity"])
  .index("by_city_id_and_trending", ["cityId", "trending"]),

placeReviews: defineTable({
  placeId: v.id("places"),
  userId: v.id("users"),
  kind: v.union(v.literal("tip"), v.literal("review"), v.literal("recommendation")),
  body: v.string(), // at most 2,000 characters
  reaction: v.optional(
    v.union(v.literal("loved"), v.literal("liked"), v.literal("not_for_me")),
  ),
  visitedOn: v.optional(v.string()), // YYYY-MM
  occasion: v.optional(v.string()),
  group: v.optional(v.string()),
  locale: v.string(),
  visibility: v.union(v.literal("public"), v.literal("friends")),
  moderation: v.union(
    v.literal("pending"),
    v.literal("approved"),
    v.literal("rejected"),
    v.literal("removed"),
  ),
  createdAt: v.number(),
  updatedAt: v.number(),
})
  .index("by_place_and_moderation_and_created_at", ["placeId", "moderation", "createdAt"])
  .index("by_user_and_place", ["userId", "placeId"]),

guides: defineTable({
  slug: v.string(),
  locale: v.string(),
  translationOf: v.optional(v.id("guides")),
  cityId: v.id("cities"),
  area: v.optional(v.string()), // a neighbourhood or region inside the city
  title: v.string(),
  description: v.string(),
  category: v.optional(v.string()), // a kind or type
  occasion: v.optional(v.string()),
  tags: v.array(v.string()),
  coverMediaId: v.optional(v.id("placeMedia")),
  author: v.object({
    kind: v.union(v.literal("editorial"), v.literal("creator")),
    name: v.string(),
  }),
  authorId: v.optional(v.id("users")), // the creator's account, on translations too; absent for editorial guides
  status: v.union(v.literal("draft"), v.literal("published"), v.literal("archived")),
  publishedAt: v.optional(v.number()),
  updatedAt: v.number(),
})
  .index("by_locale_and_slug", ["locale", "slug"])
  .index("by_city_id_and_status_and_published_at", ["cityId", "status", "publishedAt"])
  .index("by_author_id", ["authorId"]),

guidePlaces: defineTable({
  guideId: v.id("guides"),
  placeId: v.id("places"),
  position: v.number(),
  blurb: v.optional(v.string()), // this guide's words for the place
  mediaId: v.optional(v.id("placeMedia")),
  rationale: v.optional(v.string()), // why it is in the guide; internal
})
  .index("by_guide_and_position", ["guideId", "position"])
  .index("by_place", ["placeId"]),
```

Notes on the schema:

- **`places.status` keeps its meaning.** `live` shows on Discover, `catalog` shows only in search,
  `hidden` shows nowhere public. The other lifecycle states are fields beside it:
  publication is `status`, editorial selection is `pickedAt`, verification is `verification` and
  `verifiedAt`, business state is `operatingStatus`, and enrichment state lives on
  `placeFieldSources`. A permanently closed venue stays `live` until an editor hides it, so a
  person's link never dangles; its page says it has closed.
- **`features` widens to strings in Phase 2.** Every stored value is already a string, so the
  widening needs no data change. The public `returns` validators (`mapPlaceValidator`,
  `catalogPlaceValidator`) keep the closed list of four, and `placeCard` drops any other value, so an
  installed app never meets a feature it cannot decode.
- **`kind` and `cuisine` stay closed.** The installed apps decode both, and the seven kinds already
  cover every venue: a park, a museum, a viewpoint or a beach is `activities`, and its `type`
  says which. `cuisines` holds the full list as strings, with `cuisine` first when set.
- **No `createdAt`.** `addedAt` and Convex's `_creationTime` already record creation.
- **Emoji and display labels are derived** from `type` in code, so they can change without a data
  pass. `emoji` exists only for an editor's override.
- **`appleId` and `overtureId` stay on `places`.** `inArea`, `discoverCards`, `storeCatalogPlace`
  and the installed apps read them. From Phase 2 they are a mirror of the active
  `placeProviderRefs` row, written by the same helper, so while an active ref exists they never
  disagree for an id held by one row. An Apple id held by two rows keeps its mirrors and has no active ref until an editor merges
  them (see "Identity"). Leaving a provider retires its refs but keeps the mirror, because Apple
  Place IDs and Overture ids may be stored permanently and installed apps read them; a mirror is
  cleared only when its ref moves to another place. A Google or Foursquare id lives only in
  `placeProviderRefs`.
- **A city is a row, not a string.** Two cities can share a name within one country (Portland,
  Oregon and Portland, Maine), so a place, a stats row and a guide point at a `cities` row. See
  [Cities](#cities). `places.city` keeps the name the source gave, for today's readers.
- **A visit links per branch.** One `placeVisits` row can hold several branches of one venue name,
  so the visit's places go in `placeVisitLinks`, one row per branch. See
  [Visits](#visits).
- **Indexes added to a non-empty `places` table start `staged`.** A deploy does not wait for the
  backfill, and nothing can read the index until a later deploy removes the flag. Phase 2C removes
  it from `by_slug`, `by_city_id_and_type`, `by_city_id_and_picked_at`, `by_brand_key`,
  `by_merged_into` and `search_folded_name_by_city` after their production backfill completed.
  `searchCatalog` then reads `search_folded_name_by_city` the way it read `search_folded_name`:
  by `status`, with no `cityId` argument. `search_name` still covers rows with no `searchName`.
  Since Phase 3B.4A it reads `live` rows by `search_folded_name` and `catalog` rows by the other, so both are in use.
  `search_folded_name`, the older geographic and provider indexes, and `cities.by_slug` stay.
  Exception, accepted for Phase 3B.2: `by_search_name_and_lat` and `by_search_name_and_apple_id` are
  not staged. The table held a handful of venues, so the deploy hardly waits, and the importer cannot
  run without them. An index added after an import has filled the table starts `staged` again.

## Data dictionary

Ownership says who may write the field. "Ours" fields are never written by an import or a refresh.

### `places`

| Field                   | Meaning                                                                  | Owner                | Filled from                                  | Refresh                                         |
| ----------------------- | ------------------------------------------------------------------------ | -------------------- | -------------------------------------------- | ----------------------------------------------- |
| `_id`                   | Shelvr's permanent venue id                                              | Convex               | insert                                       | never                                           |
| `slug`                  | Public URL name, such as `nami-counter-los-angeles`                      | ours                 | the first publication                        | never reused; a rename adds a redirect          |
| `name`                  | Display name                                                             | source, then editor  | the import's record                          | each open-data release, unless locked           |
| `searchName`            | `name` folded for search                                                 | derived              | `name` and `aliases`                         | with `name`                                     |
| `aliases`               | Other public names: an old name, a local spelling                        | editor               | imports and the dashboard                    | by hand                                         |
| `brandKey`              | Groups branches of one business                                          | editor               | an import's brand field, or the dashboard    | by hand                                         |
| `mergedInto`            | Set on a duplicate after a merge; readers follow it                      | editor               | the merge action                             | changed by a later merge; cleared by a split    |
| `address`, `postalCode` | Street address of a public venue                                         | source               | open data, the official site                 | each release                                    |
| `neighborhood`          | Area name people use                                                     | source, then editor  | open data; editor for well-known areas       | each release, unless locked                     |
| `city`                  | City name as the source gives it                                         | source, then editor  | the import                                   | each release, unless locked                     |
| `cityId`                | The `cities` row the place is in                                         | derived, then editor | the import's locality, region and point      | when `city` or the point changes, unless locked |
| `region`, `countryCode` | Region name, and ISO 3166-1 alpha-2 code                                 | source               | open data                                    | each release                                    |
| `lat`, `lng`            | The pin                                                                  | source               | open data; Apple points are temporary        | each release; Apple points within 30 days       |
| `timezone`              | IANA zone that hours are read in                                         | derived              | the point, at import                         | when the point moves                            |
| `kind`                  | What you go there for: one of seven                                      | ours                 | the type's kind, or an editor                | by hand                                         |
| `type`                  | What it is exactly: an Overture taxonomy id                              | ours                 | `sourceType` at first import, then an editor | by hand                                         |
| `sourceType`            | Overture's type                                                          | source               | Overture                                     | each release                                    |
| `category`              | Apple's category                                                         | source               | Apple lookups (today)                        | temporary with other Apple data                 |
| `cuisine`, `cuisines`   | Primary and all cuisines                                                 | ours                 | the type, an AI draft reviewed by an editor  | by hand                                         |
| `features`              | What it is like: rooftop, terrace, view, in hotel, …                     | ours                 | guide titles, reviewed AI drafts, editors    | by hand                                         |
| `priceLevel`            | 1 to 4, relative to the city                                             | ours                 | official menus, editors                      | yearly                                          |
| `emoji`                 | Override of the type's emoji                                             | editor               | the dashboard                                | by hand                                         |
| `status`                | Who can see the row                                                      | editor               | the import (`catalog`) or an editor          | by hand                                         |
| `pickedAt`              | A Shelvr Pick since this time                                            | editor               | the dashboard                                | by hand                                         |
| `verification`          | `matched` by a checked provider match, or by an `editor`                 | derived              | the match or the review                      | with each check                                 |
| `verifiedAt`            | When identity and point were last confirmed                              | derived              | the same                                     | yearly, sooner for busy places                  |
| `operatingStatus`       | Open, temporarily closed or closed                                       | source, then editor  | open data's operating status, official sites | monthly for picked places, each release for all |
| `appleId`, `overtureId` | Mirrors of the active provider refs; after a provider exit, the last one | derived              | `placeProviderRefs`                          | with the ref                                    |
| `addedAt`, `updatedAt`  | Created, and the last change of a stored fact                            | derived              | the writer; `writePlace`                     | each change of a fact, never a hide or restore  |
| `importRunId`           | The import run that created the row. Absent means unknown                | derived              | `insertVenue`, in the same write             | never                                           |
| `hiddenBy`              | The visibility operation that hides the row now                          | derived              | `placeVisibility:advance`                    | set by a hide, cleared by its restore           |

### Other tables

| Table and field                                                              | Meaning                                                     | Owner               | Filled from                                          | Refresh                                  |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------- | ---------------------------------------------------- | ---------------------------------------- |
| `placeProviderRefs.ref`                                                      | A provider's id for the venue                               | source              | the import, a checked search, an editor              | `checkedAt` yearly; Google per its terms |
| `placeProviderRefs.state`                                                    | `retired` after a merge, an id change or leaving a provider | derived             | the merge, the refresh or the provider exit          | kept; still names its place              |
| `placeProviderRefs.newestRelease`                                            | The newest dataset release this ref was accepted from       | derived             | `storeCatalog`, in the same write as the ref         | only forward; moves with the ref         |
| `cities.*`                                                                   | A city's Shelvr id, region, centre and zone                 | editor              | the dashboard, seeded from Wikidata (CC0)            | by hand                                  |
| `cityNames.*`                                                                | Each spelling of a city, folded by `placeKey`               | editor              | Wikidata labels, imports' locality names, editors    | by hand                                  |
| `placeFieldSources.*`                                                        | Which source last set a field group, and when to look again | derived             | every writer of a field group                        | drives the refresh job                   |
| `placeDetails.vibes`, `occasions`, `groups`                                  | Recommendation words, from lists in code                    | ours                | reviewed AI drafts from public text, editors         | yearly, or on a reported change          |
| `placeDetails.noise`, `seating`, `dressCode`                                 | Practical facts                                             | ours                | official sites, editors, published reviews (counted) | yearly                                   |
| `placeDetails.accessibility`, `dietary`                                      | Facts people rely on                                        | source, then editor | official sites, open data, editors                   | yearly; never inferred by a model alone  |
| `placeDetails.costPerPerson`                                                 | Range per person in local currency                          | ours                | official menus, editors                              | yearly                                   |
| `placeDetails.website`, `instagram`, `tiktok`, `phone`, `menuUrl`, `booking` | Public contact and booking links                            | source, then editor | open data, official sites                            | each release; a dead link is cleared     |
| `placeDetails.hours`                                                         | Weekly hours and dated exceptions                           | source, then editor | official sites, open data; never Google              | monthly for picked places                |
| `placeTexts.*`                                                               | Written description per language                            | ours                | editors; reviewed AI drafts; translations            | when the facts change                    |
| `placeMedia.*`                                                               | A photo or video with its rights                            | ours or contributor | editors, licensed sources, people who upload         | by `expiresAt`                           |
| `savePlaceLinks.*`                                                           | A place on a person's save                                  | the person          | their save, through the mapping                      | on every change to the save              |
| `placeVisitLinks.*`                                                          | A branch on a person's "We went" mark                       | the person          | their visit, through the same resolution             | on every change to the visit             |
| `placeStats.*`                                                               | Counts and scores                                           | derived             | `savePlaceLinks` and `placeVisitLinks`               | daily                                    |
| `placeReviews.*`                                                             | What a person published                                     | the person          | the person                                           | when they edit it                        |
| `guides.*`, `guidePlaces.*`                                                  | Editorial lists                                             | editor or creator   | the dashboard                                        | by hand                                  |

## Example records

All of these are invented: the names, points, ids and links describe no real venue or person. Each
record carries every field its validator requires, so it is a whole row as a later phase would store
it. System fields other than `_id` are left out, and an id such as `places:k17a` stands for a Convex
id. On 20 December 2026 every record below was inserted into a scratch Convex test built from the
[proposed schema](#proposed-schema), and every insert passed. The check is not committed, because
the validators are not code yet; Phase 2 adds it as a test when they reach `schema.ts`.

Two cities that share a name in one country, each with its own row:

```json
{
  "cities": [
    {
      "_id": "cities:pdx",
      "name": "Portland",
      "region": "Oregon",
      "regionCode": "US-OR",
      "countryCode": "US",
      "lat": 45.5152,
      "lng": -122.6784,
      "timezone": "America/Los_Angeles",
      "slug": "portland-oregon",
      "addedAt": 1765843200000
    },
    {
      "_id": "cities:pwm",
      "name": "Portland",
      "region": "Maine",
      "regionCode": "US-ME",
      "countryCode": "US",
      "lat": 43.6591,
      "lng": -70.2568,
      "timezone": "America/New_York",
      "slug": "portland-maine",
      "addedAt": 1765843200000
    }
  ],
  "cityNames": [
    {
      "cityId": "cities:pdx",
      "name": "Portland",
      "folded": "portland",
      "countryCode": "US"
    },
    {
      "cityId": "cities:pwm",
      "name": "Portland",
      "folded": "portland",
      "countryCode": "US"
    }
  ]
}
```

Both spellings fold to `portland` with country `US`, so a lookup by name returns two rows and is
settled by the region or the point (see [Cities](#cities)). The `wikidataId` of each is left out
here rather than invented.

A sushi counter in Los Angeles, picked by an editor:

```json
{
  "cities": {
    "_id": "cities:lax",
    "name": "Los Angeles",
    "region": "California",
    "regionCode": "US-CA",
    "countryCode": "US",
    "lat": 34.0522,
    "lng": -118.2437,
    "timezone": "America/Los_Angeles",
    "addedAt": 1765843200000
  },
  "cityNames": {
    "cityId": "cities:lax",
    "name": "Los Angeles",
    "folded": "losangeles",
    "countryCode": "US"
  },
  "places": {
    "_id": "places:k17a",
    "name": "Nami Counter",
    "slug": "nami-counter-los-angeles",
    "city": "Los Angeles",
    "cityId": "cities:lax",
    "region": "California",
    "countryCode": "US",
    "neighborhood": "Sawtelle",
    "address": "100 Example Blvd",
    "postalCode": "90025",
    "lat": 34.0401,
    "lng": -118.4432,
    "timezone": "America/Los_Angeles",
    "kind": "food",
    "type": "sushi_restaurant",
    "sourceType": "japanese_restaurant",
    "cuisine": "sushi",
    "cuisines": ["sushi", "japanese"],
    "priceLevel": 3,
    "features": ["counter seating"],
    "status": "live",
    "pickedAt": 1766102400000,
    "verification": "editor",
    "verifiedAt": 1766102400000,
    "operatingStatus": "open",
    "appleId": "I-example-nami",
    "overtureId": "08f0-example-nami",
    "addedAt": 1765843200000,
    "updatedAt": 1766102400000
  },
  "placeDetails": {
    "placeId": "places:k17a",
    "vibes": ["intimate", "minimal"],
    "occasions": ["date_night"],
    "groups": ["couple", "solo"],
    "dayparts": ["evening"],
    "noise": "quiet",
    "seating": { "indoor": true, "outdoor": false },
    "reservations": "recommended",
    "walkIns": true,
    "costPerPerson": { "min": 60, "max": 90, "currency": "USD" },
    "website": "https://nami.example",
    "booking": {
      "url": "https://book.example/nami",
      "provider": "example-booking"
    },
    "hours": {
      "weekly": [
        { "day": 2, "ranges": [{ "opens": 1050, "closes": 1320 }] },
        { "day": 3, "ranges": [{ "opens": 1050, "closes": 1320 }] }
      ],
      "verifiedAt": 1766102400000
    },
    "updatedAt": 1766102400000
  },
  "placeTexts": {
    "placeId": "places:k17a",
    "locale": "en",
    "summary": "Twelve seats around one chef, omakase or hand rolls.",
    "source": "editor",
    "reviewedAt": 1766102400000,
    "updatedAt": 1766102400000
  },
  "placeProviderRefs": [
    {
      "placeId": "places:k17a",
      "provider": "overture",
      "ref": "08f0-example-nami",
      "state": "active",
      "matchedBy": "import",
      "matchedAt": 1765843200000
    },
    {
      "placeId": "places:k17a",
      "provider": "apple",
      "ref": "I-example-nami",
      "state": "active",
      "matchedBy": "checked_search",
      "matchedAt": 1765843200000
    }
  ]
}
```

Only two days have hours, so the place is closed on the other five, and `walkIns: true` is known.
`accessibility` is absent: nobody has checked it, so the page says nothing about it. The city is
found by `placeKey("Los Angeles")`, which is `losangeles`: the folding drops spaces as well as
accents and case.

A person's link to that place, from a save of a reel:

```json
{
  "savePlaceLinks": {
    "userId": "users:u1",
    "itemId": "items:i1",
    "savedAt": 1766016000000,
    "key": "namicounter",
    "order": 0,
    "name": "Nami Counter",
    "pinName": "Nami Counter",
    "city": "Los Angeles",
    "point": { "lat": 34.0401, "lng": -118.4432 },
    "appleId": "I-example-nami",
    "category": "Restaurant",
    "cuisine": "sushi",
    "corrected": false,
    "sources": [
      { "kind": "name", "index": 0 },
      { "kind": "pin", "index": 0 }
    ],
    "placeId": "places:k17a",
    "matchedRef": { "provider": "apple", "ref": "I-example-nami" },
    "resolution": "matched",
    "mappingVersion": 1,
    "resolvedAt": 1766016000000
  }
}
```

When Shelvr leaves Apple, the Apple ref above becomes `retired` and this link does not change: it
keeps `placeId`, because nothing about the save changed (see
[Identity](#identity-provider-references-and-deduplication)).

A café in Lisbon, imported from open data and not yet reviewed:

```json
{
  "places": {
    "_id": "places:c42b",
    "name": "Café Exemplo",
    "city": "Lisbon",
    "cityId": "cities:lis",
    "countryCode": "PT",
    "neighborhood": "Príncipe Real",
    "lat": 38.7166,
    "lng": -9.1488,
    "timezone": "Europe/Lisbon",
    "kind": "coffee",
    "type": "cafe",
    "sourceType": "cafe",
    "status": "catalog",
    "verification": "matched",
    "overtureId": "08f0-example-cafe",
    "addedAt": 1765843200000
  },
  "placeFieldSources": [
    {
      "placeId": "places:c42b",
      "field": "identity",
      "source": "overture",
      "observedAt": 1765843200000,
      "refreshAt": 1768435200000
    },
    {
      "placeId": "places:c42b",
      "field": "hours",
      "source": "official",
      "sourceUrl": "https://cafe.example/horario",
      "observedAt": 1765843200000,
      "refreshAt": 1768435200000
    }
  ]
}
```

It has no `placeDetails` row beyond its hours and no `placeTexts` row, so it can appear in search
and in a plan's candidates, but not as a Pick or in a guide.

A museum in Porto, an attraction:

```json
{
  "places": {
    "_id": "places:m09c",
    "name": "Museu do Exemplo",
    "city": "Porto",
    "cityId": "cities:opo",
    "countryCode": "PT",
    "lat": 41.1496,
    "lng": -8.611,
    "kind": "activities",
    "type": "museum",
    "status": "live",
    "timezone": "Europe/Lisbon",
    "addedAt": 1765843200000
  },
  "placeDetails": {
    "placeId": "places:m09c",
    "occasions": ["rainy_day", "first_visit"],
    "groups": ["solo", "couple", "family"],
    "dayparts": ["morning", "afternoon"],
    "visitMinutes": { "min": 60, "max": 120 },
    "accessibility": { "stepFreeEntrance": true },
    "reservations": "accepted",
    "costPerPerson": { "min": 12, "max": 12, "currency": "EUR" },
    "hours": {
      "weekly": [{ "day": 2, "ranges": [{ "opens": 600, "closes": 1080 }] }],
      "exceptions": [
        { "date": "2026-12-25", "ranges": [], "note": "Closed for the holiday" }
      ],
      "verifiedAt": 1766102400000
    },
    "updatedAt": 1766102400000
  }
}
```

A museum has no `cuisine`, `dressCode` or `noise`: they are absent, not false. `visitMinutes`
lets a trip plan budget the stop.

A park in Lisbon:

```json
{
  "places": {
    "_id": "places:j33d",
    "name": "Jardim do Exemplo",
    "city": "Lisbon",
    "cityId": "cities:lis",
    "countryCode": "PT",
    "lat": 38.7139,
    "lng": -9.1335,
    "kind": "activities",
    "type": "park",
    "features": ["view"],
    "status": "live",
    "addedAt": 1765843200000
  },
  "placeDetails": {
    "placeId": "places:j33d",
    "occasions": ["picnic", "sunset"],
    "groups": ["friends", "family", "couple"],
    "dayparts": ["afternoon", "evening"],
    "seasons": ["spring", "summer", "autumn"],
    "visitMinutes": { "min": 30, "max": 90 },
    "seating": { "outdoor": true },
    "costPerPerson": { "min": 0, "max": 0, "currency": "EUR" },
    "updatedAt": 1766102400000
  },
  "placeMedia": [
    {
      "placeId": "places:j33d",
      "type": "photo",
      "storageId": "_storage:s1",
      "role": "cover",
      "order": 0,
      "source": "editor",
      "rights": "owned",
      "moderation": "approved",
      "width": 1600,
      "height": 1200,
      "addedAt": 1766102400000
    }
  ]
}
```

A park with no `hours` is unknown, not "always open". Free entry is a known fact, so it is stored
as a zero cost.

One "We went" mark that holds two branches of one coffee chain, as `placeVisits.test.ts` builds it
("leaves another branch's mark when one branch is taken back"), and its two visit links:

```json
{
  "placeVisits": {
    "_id": "placeVisits:v1",
    "userId": "users:u1",
    "key": "bluebottlecoffee",
    "name": "Blue Bottle Coffee",
    "visitedAt": 1766188800000,
    "spots": [
      { "lat": 48.8566, "lng": 2.3522, "appleId": "A" },
      { "lat": 48.857, "lng": 2.3525, "appleId": "B" }
    ]
  },
  "placeVisitLinks": [
    {
      "userId": "users:u1",
      "visitId": "placeVisits:v1",
      "key": "apple:A",
      "visitedAt": 1766102400000,
      "appleId": "A",
      "placeId": "places:b1",
      "matchedRef": { "provider": "apple", "ref": "A" },
      "resolution": "matched",
      "mappingVersion": 1,
      "resolvedAt": 1766102400000
    },
    {
      "userId": "users:u1",
      "visitId": "placeVisits:v1",
      "key": "apple:B",
      "visitedAt": 1766188800000,
      "appleId": "B",
      "resolution": "candidate",
      "mappingVersion": 1,
      "resolvedAt": 1766188800000
    }
  ]
}
```

Branch A was marked a day before branch B. Marking B moved the row's `visitedAt` to B's day, and A's
link kept its own date. Branch A is in the catalog and branch B is not yet, so the visit counts once
for A and once for B when B arrives. Taking back branch B deletes only its link.

## Identity, provider references and deduplication

**One row per physical branch.** Two branches of one business are two `places` rows with the same
`brandKey`. A venue that moves to a new address is a new row; the old one becomes `closed`. A
renamed venue keeps its row and gains an alias.

**Provider ids are references.** Each id is one `placeProviderRefs` row, unique by
`by_provider_and_ref`. The helper that writes a ref (`setProviderRef`, Phase 2) reads that index in
the same mutation and refuses a ref that another place holds, active or retired; the conflict
becomes a `placeMatchReviews` row instead of a second owner, so that table ships with the helper in
Phase 2. A venue can hold several refs from one provider
(Apple sometimes issues a new id for the same venue), but only one `active` ref per provider, which
the helper mirrors into `appleId` or `overtureId`. Dropping a provider retires its refs and changes
no Shelvr id and no link (see [A link outlives its provider id](#a-link-outlives-its-provider-id)).

**Matching a new record to an existing venue**, in this order, stopping at the first that decides:

1. The same provider ref: it is that venue.
2. Another provider ref the record carries, such as an Overture record's Apple or Foursquare id:
   that venue, if the name and point agree.
3. One candidate within 50 m whose folded name matches, found through `search_folded_name_by_city` with the
   record's folded name and never filtered by `status`. A record with a `cityId` runs two searches,
   one filtered by that `cityId` and one by an unset `cityId`, because rows written before Phase 3,
   and rows the city lookup could not place, have none; a record without one searches unfiltered.
   Both searches feed one candidate list. Each search takes at most 100 rows, well inside Convex's
   1,024-result scan cap; a search that returns 100 means the list may be incomplete (a common
   name), so the record becomes an `incomplete_candidates` review (its provider, ref, name, city,
   folded name and point, and the first 5 rows found) and no identity is decided from it. The editor's
   answer is stored as a ref, through `setProviderRef`: naming a venue writes the record's provider
   and ref to that place; marking the record new creates a `catalog` row from the review's `name`, `city`
   and point (every field `places` requires) and writes the ref to it. Either way the next import run finds the record by rule 1 (the
   same provider ref) and refreshes that row, so no answer field is needed and the review closes as
   `resolved`. The import keeps no copy of the source record: each run reads the provider's current
   release, and the review row holds all an editor needs to decide and to create the row. A record that leaves the source after it is answered has its ref retired like any other. One that
   leaves before: an import run covers one provider and one area, and runs for the same provider
   and area go one at a time, as merges do (a run that starts while another is running waits for
   it), so a run never finishes after a later one that read a newer release. Only once that run has read the
   whole area and finished without error does it dismiss the open reviews whose `provider` is
   that provider, whose point is inside that area, and whose `ref` is set but absent from what it
   read. A review with no `provider` or `ref` (a `value_conflict`, say) is never dismissed this way. A failed or partial run dismisses
   nothing, and a review from another provider or area is never touched. An answer to a dismissed
   review is refused, so no row is created for a
   record the provider no longer supplies. Each returned row is
   tested first on its own folded name, its own point and its refs; only a row that passes is then
   replaced by the place its `mergedInto` points to, and candidates are counted by distinct
   surviving place. So a merged row still matches by its own name, and a merged duplicate and its
   target are one candidate. With no `status` filter, `catalog` rows are candidates too
   (the geospatial index holds only Discover-visible rows and cannot be used here). The search returns rows by name; the 50 m test is
   applied to each, with no contradicting ref: the same venue, recorded as `checked_search`.
4. Otherwise it is new. When more than one candidate fits, or a name matches beyond 50 m, it
   becomes a `placeMatchReviews` row and no link is made.

A name alone never merges two venues, and neither does distance alone. `placeKey` is not a safe
identity across saves (`Bar Tola` and `Bart Ola` share one), so the matcher folds names word by
word, as `foldedSearchName` does.

**Merging duplicates.** An editor merges B into A. A merge into a row that itself has `mergedInto` is
refused, so the target is always a surviving row. B's refs move to A, retired where A already has
an active ref from that provider, B gets `mergedInto: A` and
`status: "hidden"`, and every row whose `mergedInto` is B (read by `by_merged_into`) is re-pointed
to A, so no chain forms and a reader follows `mergedInto` once. Merges run one at a time: a merge that
touches a place with a merge job still running, as its loser or its target, waits until that job
finishes, so a later merge never strands links on a row that has just been merged away. A job
re-points B's
`savePlaceLinks`, `placeVisitLinks`, `guidePlaces`, `placeMedia` and `placeReviews` to A in bounded
batches. B's other rows stay on B and show nowhere, because B is hidden: `placeDetails`,
`placeTexts` and `placeFieldSources` (the merge view lets the editor copy what A lacks), and
`placeStats` (deleted, and A is queued for the next daily recount). Open `placeMatchReviews` rows that
name B are handled by reason. A `value_conflict` row is closed: it was about B's field sources,
which stay on B, and A's own sources raise their own conflicts. In every other row B is replaced by
A in `placeIds`, with repeats removed. A `possible_duplicate` row is then closed only when the rows the index for its
`provider` (`places.by_apple_id` for `apple`, `places.by_overture_id` for `overture`) returns for
its `ref`, each replaced by the place its `mergedInto` points to, come to one distinct place,
because its `placeIds` may list only 5 of the holders. A merged holder still counts, as its
target: if B and C share an id and B merges into A, A and C are still two possible owners. The job also
finds the open `possible_duplicate` rows for the `appleId` and `overtureId` of B and of every row
it re-points from B to A, through `by_provider_and_ref_and_status`, so a row that names neither
B nor a re-pointed holder in its `placeIds` is still checked.
Closing a `possible_duplicate` row writes an active ref for its `provider` and `ref` to that one
place through `setProviderRef`, since the backfill wrote none for a shared id. If that place
already has an active ref for the same provider, the row stays open instead: one place keeps one
active ref per provider, and the editor chooses which id stays active, which also sets the
`appleId` or `overtureId` mirror. Either way both ids end up on that place through
`setProviderRef`: the chosen one active, the other `retired` (a retired ref still resolves), so the
sweep re-resolves the saves that waited on the shared id. The row then closes; the sweep
then re-resolves the links that waited on it as `catalog_duplicate`. An `ambiguous_match` row stays open, because its `placeIds`
may be a partial list of the venues that fit; the next import run matches its record afresh and
closes the review itself if the record now resolves to one place. An `incomplete_candidates` or `unknown_city` row
always stays open: the merge decides neither the import record's identity nor a city. The stats job follows `mergedInto` for a queued B.

A merge is not undone, because the job keeps no record of which rows came from B. A mistaken merge is
fixed by a split: the editor creates a new row, or clears B's `mergedInto`, and moves the wrong refs
to it. The rows that are derived from saves and refs then re-resolve. These are `savePlaceLinks`
and `placeVisitLinks`: a sweep reads the place's links by `by_place_and_user` and re-resolves each
one whose `matchedRef` moved. And `placeStats`, which the next daily run recounts. Editorial rows (`guidePlaces` and
`placeMedia`) and published `placeReviews` are few per place, and an editor moves each one by hand.
So the dashboard asks for a merge to be confirmed, with both places' refs, points and photos side by
side.

[Phase 3B.4B](#phase-3b4b-as-built) builds this merge for catalog venues and private links, with narrower rules where the
two differ. The other tables named above do not exist yet. Each one adds its own step to that job when it is built.

**The Phase 1 rules still decide new links.** Only a provider id can link a save; today that is an
Apple id, a second catalog row with that id makes the occurrence ambiguous, and an id with no row is
a `candidate` that never becomes a `places` row. Once our server has evidence that it is a public venue, it points at the one `restrictedVenues` row of that id, which holds the provider and the id only
([the shared record](../plans/save-venue-migration.md#the-shared-record-of-an-unverified-id)). When Phase 5 writes links it resolves an id through
`placeProviderRefs` by `by_provider_and_ref`, **in either state**, and follows `mergedInto` once.
For an Apple id held by one `places` row, that is the same answer `places.by_apple_id` gives today.
An Apple id held by two rows (`by_apple_id` is not unique; `places.store` reads it with `.first()`)
gets no ref in Phase 2's backfill: it becomes a `possible_duplicate` review (provider `apple`, ref the Apple id; an Overture id held
twice gets one with provider `overture`), and both rows keep their
`appleId` and stay on Discover. With no ref, a ref lookup alone would call such an id a `candidate`,
so the Phase 5 writer also reads `places.by_apple_id` (two rows) whenever the ref lookup finds
nothing, and records `ambiguous` with reason `catalog_duplicate`, as the preview does, until an
editor merges the rows.

### A link outlives its provider id

A ref's `state` says whether we still use it, not whether it is true. `active` means it is
mirrored on `places` and used for calls to the provider; `retired` means neither. A retired ref
still names the place it was attached to, because the only operations that move a ref to another
place are a merge and a split, and both move it rather than retire it. Provider ids are never
deleted except where a provider's terms require it (Google, under "If a provider changes"). So:

1. **A matched link keeps its `placeId`** for as long as the occurrence's own identity is unchanged:
   the same `matchedRef`, the same name key, exactly the same point, the same city and
   no new correction. A distance would let several small moves carry a pin away from its venue. The reconciler compares the stored link with the occurrence it derives; when
   they agree it rewrites nothing, whatever happened to providers in between.
2. **It changes for three reasons only.** The save changed (the person corrected the place, the pin
   moved, the name changed, the save was read again), and the occurrence is resolved again from scratch. Its `placeId` now
   has `mergedInto`, and the merge job re-points it to the target. Its `matchedRef` now belongs to
   another place, because an editor split the place, and the split's sweep re-resolves it.
3. **A ref that stops resolving is not one of them.** When a ref is retired (Shelvr leaves Apple, or
   Overture issues a new GERS id for the same venue and the refresh attaches the new id as `active`
   and retires the old one) the link keeps its place. When a lookup finds no ref at all for the
   stored `matchedRef`, which happens only if a ref was deleted under a provider's terms, the link
   also keeps its place and the daily audit counts it, so a deletion that should not have happened
   is seen.
4. **A new save resolves through any ref**, active or retired. A save made after the Apple exit
   carries an open-data id instead of an Apple id: once the Mapbox build lets a person pick a place
   from open data, each pin stores the place's Overture id beside `appleId` (a field added by an
   expand step, like every pin change). The writer tries each id the pin carries, Overture first, and
   records the one that matched in `matchedRef`. Two ids that name two different places make the
   occurrence `ambiguous` with reason `ref_conflict`.
5. **Unresolved links are retried; resolved ones are not.** As built, the daily `savePlaceLinks:audit` does this instead of
   the sweep below. It derives every linked save again, so for a link that is not matched it also sees a venue whose city or point was
   corrected, which `by_matched_at` would miss. A `matched` link whose save is unchanged keeps its venue without a new check of the
   venue's city and point (rule 1), so a clean audit does not prove that older matches fit a corrected venue. A `matchedRef` that moved to
   another venue is a separate case, and the audit does see it. It can be run by hand after a review. The sweep below is the cheaper design for a larger table. After an import, a merge, an editor's new
   place or a new ref, a sweep reads the refs written since its last run (`by_matched_at`), and for
   each Apple ref reads the `candidate` and `ambiguous` save and visit links with that id
   (`by_apple_id_and_resolution`) and resolves them again. It never scans links, and it never touches
   a `matched` link except for rule 2's reasons. When pins gain an Overture id, both link tables gain
   an `overtureId` field and the same index in that expand step.

How a save's Apple id comes to name an Overture-imported row: when Phase 3's matcher matches a
Discover place, or the Apple-point pass matches a saved pin, to an open-data record, it attaches the
Apple id to that row as a ref (`matchedBy: "checked_search"`). An Apple id that no row has stays a
`candidate`. Both matches compare Apple data with open data, so both wait for the Apple §2.3 answer
(see "Needs legal confirmation"). Without that answer, saves made before the Mapbox build link only to
the rows that already hold their Apple id: today's Discover places.

Each link and visit link records `mappingVersion`, the version of the mapping that wrote it. A
mapping change that should alter existing links raises the version, and the reconciler, which
reconciles one save per mutation and re-reads the save there, rewrites any link with an older version the next time it
reconciles that save. A run over history (Phase 6) is the same reconciler applied to every save, so
it never needs its own delete.

## Cities

A city name is not an identity. Portland, Oregon and Portland, Maine share a name and a country, so
the earlier key `placeKey(city):countryCode` (`portland:us`) would have merged their charts, their
guides and their recommendations. Spellings differ too: `Lisboa` and `Lisbon` are one city, and
`placeKey` folds only case, accents, spaces and punctuation (`placeKey("Los Angeles")` is
`losangeles`), not translations.

Two designs were compared:

| Option                                                      | For                                                                                                    | Against                                                                                                                                                                                                                         |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An external locality id as the identity                     | No table to fill; ids come with imports                                                                | Overture's divisions theme, the natural source, is ODbL (see "Provider data"), so we would store OpenStreetMap ids. Wikidata covers only places that have an item. Neither lets an editor fix a wrong city. Same trap as rule 2 |
| **A `cities` table with Shelvr's id, external ids as refs** | Same shape as `places`: our id never changes, a provider's id is a reference. Holds region, zone, slug | A table to seed, and a lookup on each import                                                                                                                                                                                    |

The table wins, for the reason rule 2 gives for venues. A `cities` row is Shelvr's identity for a
city or town. `wikidataId` is an optional reference: Wikidata is CC0, so its id, labels and centre
may be stored, and it has an item for nearly every city people save. `cityNames` holds every
spelling, one row each, folded by `placeKey` and keyed with the country, so a lookup reads one index.

**Resolving a city.** Given a name, a country and usually a region and a point, as an import record
or a save's pin gives them:

1. Read `cityNames` `by_folded_and_country_code` with `placeKey(name)` and the country. A point
   that is not finite, or lies off the globe (a latitude past 90° or a longitude past 180°), is
   refused as `invalid_point` before any distance is measured.
2. Group the rows by `cityId`: two spellings of one city ("São Paulo" and "Sao Paulo") are one
   candidate, not two. Then drop every candidate the evidence contradicts: a region when the city
   has a `regionCode` or `region` and the record's region matches neither, or a point more than
   50 km from its centre. A city with no region on file is not contradicted by a region.
3. Keep only the candidates the evidence confirms: the record's region matches the city's, or the
   point is within 50 km of its centre. A name alone confirms nothing, and this applies to a single
   candidate too, so a Portland, Maine record never lands on Portland, Oregon because only Oregon is
   seeded, with or without a region on file.
4. One confirmed candidate: that city. Several with a point: keep the one whose centre is nearest
   it. Several with no point (two cities that share a name and a region), a tie, or none confirmed:
   the place gets no `cityId`, which is unknown, not wrong (rule 8). An import writes an
   `unknown_city` review naming the place it stored; a save's pin is simply left without one.
5. No row: no `cityId`, and the same reviews as step 4: an import writes an `unknown_city` review
   naming the place it stored, and a save's pin is left without one. A new `cities` row is added by
   an editor or a reviewed seed, never by an import or a save, the same way a save never adds a
   `places` row.

**What reads it.** `places.cityId`, `placeStats.cityId` and `guides.cityId` replace the earlier
`cityKey` in every index: `by_city_id_and_type`, `by_city_id_and_picked_at`,
`by_city_id_and_popularity`, `by_city_id_and_trending` and
`by_city_id_and_status_and_published_at`, and the `cityId` filter on `search_folded_name_by_city`
(the index Phase 2C enables; `search_folded_name` stays unchanged). A city
page, a chart and a guide list all start from one `cities` row, and its `slug`
(`portland-oregon`) gives the public path. A city merge (two rows found to be one) works like a
place merge: `mergedInto`, then a bounded job that re-points `places`, `placeStats`, `guides` and
`cityNames`.

**What does not change.** Per-person city matching stays as it is: Passport, city stamps, trip
cities and save cities compare `cityKey()` from `model/trip.ts` (a lower-cased tidy name), which is a
different function from the key this section replaces. Those features compare a person's own
cities with each other and never read the catalog. `places.city` stays a string, because `inArea`,
`searchCatalog` and the installed apps read it. Seeding: the first cities (decision 3) are added by
hand from Wikidata before Phase 3 imports them; each import adds the locality names it meets to
`cityNames` only for a city the lookup already resolved.

**Two lookup choices the steps above leave open.** A record with no country is looked up by name
in every country, and only its point can confirm a candidate, since a region confirms nothing
without a country; a region that conflicts with a candidate still rules it out. A record's region matches a city's `region`, its `regionCode`, or the part of the code
after the country (`OR` for `US-OR`), folded by `placeKey`.

**Seeding by hand.** `cityIdentity:seedCity` takes the city's real Wikidata id, which finds a city
already stored; the `cities` row id stays the identity. A seed gives a region code, never a region
name: the code must be a first-level code of the seed's country in the ISO 3166-2 list of the
`iso-3166` package (`FR-IDF`, not `FR-75C`), and the stored `region` is that list's name for it ("Oregon" for `US-OR`, "Lisboa" for
`PT-11`), so a region's name and code never disagree. The list proves the code is a real
subdivision of the country, not that the city's point lies inside it. A record whose region is
written another way ("Lisbon") is contradicted by the city, as any other region would be, and can
be confirmed by its point only when it gives no region. The timezone must be a named IANA zone: a
fixed offset such as `+05:30` or `−05:30` is refused. A seed whose Wikidata id is stored is the same city only
when its name is one of the city's spellings, its country, region code and slug agree and its point is within
50 km; otherwise it is refused, and a slug held by another city is refused, so two cities never
share a row. A seed with a new id is also refused when the lookup finds a stored city by any of
its spellings, but that check is a safeguard, not a guarantee: two Wikidata ids for one city, or
two seeds that share no spelling, can still store one city twice. A lookup of a spelling both
rows hold then answers `ambiguous`, or with a point the nearer copy, which is the same real city;
the copy is retired with `mergedInto` (a merged row keeps its keys). `cityIdentity:addCityName`
adds a spelling to a city an editor names. A seed carries at most 20 aliases and a city at most
200 spellings.

## Visits

A "We went" mark is a `placeVisits` row per person and name key. One row can hold several branches
of one venue: `placeVisits.test.ts` marks two Blue Bottle branches with different Apple ids on one
row, and taking one back keeps the other. A shared list's mark adds `stampPlaces`, each with its
`listPlaceId`. So a single `placeId` on the row cannot say which venue was visited.

Each visited branch therefore gets a `placeVisitLinks` row, the visit's equivalent of
`savePlaceLinks`. Its branches come from `rowSpots` (`model/placeVisits.ts`), the function Passport
reads: the row's `spots`, or, for an older mark with an `itemId` and no spots, the save's pins of
that name, Apple ids included. They are reconciled whenever the visit row is written, by the same
functions that write it today (`setVisited`, `markVisitedBefore`, `stampListPlace` and their
removals), and, for a mark with no spots, whenever its save changes: the item writer reads the
person's visit rows for the save's name keys before and after the write (`by_user_and_key`, at most
one per name) and reconciles those, so a renamed place or a removed pin drops its branch. Deleting a
save does the same in the deletion transaction for the rows whose `itemId` is that save and that
have no spots, so their branches go with the pins Passport stops showing. One row per branch, keyed by what identifies it:

| Branch on the visit row                | Key                  | Resolves by                          |
| -------------------------------------- | -------------------- | ------------------------------------ |
| A spot with an Apple id                | `apple:<appleId>`    | that id, through `placeProviderRefs` |
| A stamp from a shared-list place       | `list:<listPlaceId>` | the list place's Apple id, if any    |
| A spot or stamp with a point and no id | `at:<lat>,<lng>`     | nothing: `missing_id`                |
| A mark with no spots and no save pins  | `name`               | nothing: `name_only`                 |

**Each branch keeps its own date.** `placeVisits.visitedAt` is one date for the whole row, and it
does not say when any branch was marked: `setVisited` sets it to now for every branch on the row
when one branch is marked, and `addListSpot` keeps the old date when a shared list adds a branch.
So a link never copies it. The reconciler sets a link's `visitedAt` once, when it inserts the link,
and keeps it on every later write: another branch marked or taken back, the row's date changing, a
re-resolution or a `mappingVersion` replay. It is the write's own time only when that write marks the
branch as visited now: the spot or save pins `setVisited` marks, or the list place `stampListPlace`
stamps, and only when that call changes the branch: `setVisited` or `addListSpot` adds the spot to
the row, or `setSharedListPlaceWent` flips the person's own `went` for that list place. A repeated
mark changes nothing and dates nothing; `setSharedListPlaceWent` calls `stampListPlace` even when
`went` is unchanged, so the check is on the flip, not the call. The writer passes the changed branch
keys to the reconciler, because `addListSpot` adds no spot when the spot is already on the row: at
most `shareClaim` records the second list in that stamp's `alsoListPlaceIds`, which is the same
branch and gets no key of its own. When the first list's claim goes, `withoutClaim` promotes the next
claim to `listPlaceId`. That is still the same branch, so the reconciler patches the link's key from
`list:<old>` to `list:<new>` and keeps its date; it never deletes the link and inserts an undated
one. The two list places can differ in identity (a stamp matches a second list by name and point when
one of them has no Apple id, `matchesVisitSpot`), so when the promoted list place's Apple id differs
from the link's `appleId`, the reconciler also re-resolves the link from the new id, keeping the
date. Such a mark also dates an existing link that has no
date, and leaves a link that has one as it is, so a retry never moves a known date. Otherwise it stays unset: a branch from `markVisitedBefore` (a past visit with no date), a
branch that appears because the person edited the save's pins, and every link the Phase 7 backfill
writes, because a row's stored date cannot be pinned to one branch. Taking a branch back deletes its
link, so marking it again later starts a new date. A link without a date counts in `visitors` and
never in `visits7d` or `visits30d`; the windows fill from new marks within 30 days of the backfill.

Resolution follows the save rules: only a provider id links, names and distance never do, and a
matched visit link keeps its place across a provider change, exactly as in
[A link outlives its provider id](#a-link-outlives-its-provider-id). A list stamp writes both a spot and
a stamp, so it gives two rows for one place; counts are by distinct account, so it counts once.

What stays as it is:

- **Passport and the Map** keep reading `placeVisits`. The links are a private index for counts and
  the catalog; no current reader moves to them in Phase 7.
- **Taking a branch back** removes that spot from `placeVisits` and, in the same mutation, its link.
  Taking the whole mark back removes the row and all its links.
- **Shared-list visits** are the `stampPlaces` the list writes into the person's own `placeVisits`
  row; `sharedListPlaces.went` stays the list's own record and gets no link.
- **Historical visits** are linked by a bounded backfill in Phase 7, the same reconciler run over
  `placeVisits` by user, with the same rules as Phase 6 for saves. Their links have no date (see
  above).
- **Account deletion** drains `placeVisitLinks` `by_user` with `placeVisits` (see
  [Account deletion](#account-deletion)).

## Private and public data

| Data                                                                                                              | Class    | Who can read it                                      |
| ----------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------- |
| `items`, `savePlaces`, `savePlaceLinks`, `placeVisits`, `placeVisitLinks`, `placeRemovals`, corrections           | private  | the owner                                            |
| `tripStops`, `savedDatePlans`, `sharedListPlaces`                                                                 | private  | the owner, or the list's members under today's rules |
| `restrictedVenues`, `placeProviderRefs`, `placeFieldSources`, `placeMatchReviews`, `placeStatsQueue`, `cityNames` | internal | backend and editors                                  |
| `places` with `status: "live"` or `"catalog"`, `placeDetails`, `cities`                                           | public   | anyone signed in; later, the web                     |
| `placeTexts` with `reviewedAt`, `placeMedia` with `moderation: "approved"`                                        | public   | anyone signed in; later, the web                     |
| `placeStats`                                                                                                      | public   | bucketed counts and ranks only                       |
| `placeReviews` with `moderation: "approved"`, `guides` with `status: "published"`                                 | public   | as their `visibility` says                           |

Private data reaches public tables only through three bridges, each one way:

1. **A link points at a public row.** `savePlaceLinks.placeId` points at `places`. Nothing points
   back: a public read never returns a link, a save id or a user id.
2. **Counts above a minimum.** `placeStats` counts distinct accounts, shows buckets, and exists only
   for places with at least `MIN_SAVERS` savers (see below).
3. **Something a person chose to publish**: a review, a tip or a photo, through its own public
   function, with its own moderation. A reel thumbnail, a photo save, a note or a correction is
   never copied into `placeMedia` or `placeTexts`.

A person's private point is never written to the catalog, and a candidate Apple id from a save never
creates a `places` row. The id alone goes to `restrictedVenues`, which no public function reads. The privacy rules in `invariants.md` still hold, notably that public item reads
strip `places` and `placeLocations`, and that a shared list's place search sends Apple only the city
name.

## Account deletion

Rule 7 says deletion removes everything a person owns. Each proposed table that names a person has
an index that starts with that person, so the drain in `users.ts` can page through it:

| Table             | Owner field       | Index the drain reads   | What else goes with it                                                               |
| ----------------- | ----------------- | ----------------------- | ------------------------------------------------------------------------------------ |
| `savePlaceLinks`  | `userId`          | `by_user_and_saved_at`  | queue each linked place for a recount                                                |
| `placeVisitLinks` | `userId`          | `by_user`               | queue each linked place for a recount                                                |
| `placeReviews`    | `userId`          | `by_user_and_place`     | queue the place's `attributes` for the community recount                             |
| `placeMedia`      | `contributorId`   | `by_contributor`        | the stored file (`storageId`)                                                        |
| `guides`          | `authorId`        | `by_author_id`          | every `guidePlaces` row of the guide, read `by_guide_and_position`, before the guide |
| `guidePlaces`     | through its guide | `by_guide_and_position` | nothing                                                                              |

No other proposed table names a person: `places`, `cities`, `cityNames`, `placeProviderRefs`,
`placeFieldSources`, `placeMatchReviews`, `placeDetails`, `placeTexts`, `placeStatsQueue` and
`placeStats` hold public or derived data. A creator guide's translations carry its `authorId` too,
so the drain finds them. `guides.author.name` is the creator's chosen display name, deleted with the
guide; an editorial guide has no `authorId` and stays.

The drain stays bounded: each step deletes at most 100 rows and schedules the next, as
`users.ts` does today. A creator guide is deleted in two steps, its `guidePlaces` 100 at a time and
then the guide, so a guide of any length fits. A guide whose cover or a `guidePlaces.mediaId` was a
deleted person's photo keeps its row, and readers treat a media id that no longer exists as no
image. A community value in `placeDetails` that counted a deleted review is recomputed from the
remaining reviews and cleared if fewer than three agree. Every writer to these tables checks
`liveOwner` in its own mutation, so nothing is written for an account after its drain starts.
`accountDeletion.test.ts` gains each table in the phase that adds it, before any writer is on.

## Labels: kind, type and features

A provider's category says what the building is, not what a person goes there for. Apple files a
hotel's rooftop bar as a hotel and most cafés as restaurants. Every place therefore carries three
labels of our own:

| Label        | Answers                   | Per place | Examples                                                           |
| ------------ | ------------------------- | --------- | ------------------------------------------------------------------ |
| **Kind**     | What do you go there for? | one       | food, drinks, coffee, dessert, activities, shopping, stay          |
| **Type**     | What exactly is it?       | one       | `portuguese_restaurant`, `sushi_restaurant`, `cocktail_bar`, `pub` |
| **Features** | What is it like?          | many      | rooftop, terrace, view, waterfront, live music, late night, hidden |

The kind drives the Map's filter chips, as it does today. The type is the sub-category inside a
kind. Features cut across kinds: a rooftop can be a bar, a restaurant or a hotel pool.

Only the kind, the cuisine and four features exist today (PR #794). The type, the rest of the
features and everything under "Who fills them" and "What the app shows" are planned; the
[Roadmap](#roadmap) says when.

### Type

The type is a category id from Overture's places taxonomy, which also covers Foursquare's open
places. We adopt their list instead of writing our own, so an imported place arrives with a type
already set. Their data may be stored and shown on any map
([Overture places](https://docs.overturemaps.org/guides/places/)). Apple's terms allow only
temporary storage of its place data, so a stored point should come from an open-data match
(DPLA Attachment 6, §2.5).

A test on Lisbon (Overture release `2026-11-18.0`, 51,592 places) found:

- 9,966 food and drink places across 137 types, including `cocktail_bar`, `wine_bar`, `pub`,
  `lounge`, `hotel_bar`, `tapas_bar` and 70 national cuisines.
- Gaps: 24% of the restaurants carry only the bare `restaurant` type, 3% of all places have no
  type, and some are wrong (a rooftop bar typed `professional_service`).
- No type for a rooftop, a terrace or a view. Those are features.

So the open type is a starting point, and a type we set by hand wins. A row keeps the two apart:
`sourceType` holds Overture's type and `type` holds ours, so a refresh that changes `sourceType`
never touches a type we set. Each type maps to one kind
through the first two levels of its taxonomy path:

| Overture path                                                              | Kind                                                                                            |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `food_and_drink` > `restaurant`                                            | food                                                                                            |
| `food_and_drink` > `alcoholic_beverage_venue`                              | drinks                                                                                          |
| `food_and_drink` > `non_alcoholic_beverage_venue`                          | coffee                                                                                          |
| `food_and_drink` > `casual_eatery`                                         | by type: `bakery`, `ice_cream_shop`, `dessert_shop` → dessert; `cafe` → coffee; the rest → food |
| `lodging`                                                                  | stay                                                                                            |
| `shopping`                                                                 | shopping                                                                                        |
| `arts_and_entertainment`, `cultural_and_historic`, `sports_and_recreation` | activities                                                                                      |

The table is the first cut. `model/placeVocab.ts` holds the mapping the code uses, and it is
narrower: [Phase 3B.1 as built](#phase-3b1-as-built) lists what it leaves out.

A type will also give the pin's emoji (`pizza_restaurant` 🍕, `wine_bar` 🍷), replacing most of
today's guessing from the cuisine and the name.

The type is stored as a plain string, not a fixed list, so a new or renamed Overture category never
fails a deploy (see "A table field is a one-way door" in `AGENTS.md`). Code will keep a list of the
types we show, about 60, each with a label in every language. A type outside that list will show
only its kind.

### Features

A fixed starter list, as plain strings for the same reason:

- **Setting:** rooftop, terrace, view, waterfront, garden, outdoor seating
- **Where:** in hotel, hidden or speakeasy, food hall
- **When and how:** late night, brunch, live music, date night, good for groups, counter seating

PR #794 ships the first four (rooftop, terrace, view, in hotel) as a fixed list. Phase 2 widens the
stored field to plain strings, and the public returns keep the four until a client can show more.

### Who fills them

- **Discover places.** An import matches each venue to Overture by name and point, and keeps the
  Overture id and type. Features come from the source we import from: a guide titled "rooftop bars"
  tags every place in it. Gemini reads the guide's text for the rest. `places:curate` fixes what is
  still wrong. A Discover import holds no person's content, so it needs no AI permission check.
- **A person's saves.** The classifier already returns a cuisine for each place it names
  (`placeCuisines` in `convex/ai.ts`). It also returns a type, from the 60 we show, and features,
  for each place. They stay on that person's save, and later on their `savePlaceLinks` rows (rule 1).
  A model's guess from a save never writes to `places` (objection 7 below).
- **By hand.** `places:curate` sets the kind, cuisine and features today; it gains the type.

### What the app shows

- The kind chips stay as they are.
- Picking a kind shows a second row of chips: its common types and features in view, such as
  Drinks → cocktail bar, wine bar, rooftop.
- A place's detail lists its type and features.
- Search matches type and feature labels in the person's language. Today it matches the English
  feature words only.

## Enrichment and provenance

A venue's facts come from these sources, ranked from strongest to weakest. A writer may replace a
field group only when its source ranks at least as high as the one recorded in `placeFieldSources`,
and never when that row is `locked`.

| Rank | Source                   | Used for                                                  | Notes                                                                |
| ---- | ------------------------ | --------------------------------------------------------- | -------------------------------------------------------------------- |
| 1    | `editor`                 | anything                                                  | Locks the field group                                                |
| 2    | `official`               | hours, contact, booking, menu, prices, dietary            | The venue's own site or account, read by a fetch through `safeFetch` |
| 3    | `overture`, `foursquare` | identity, point, address, type, operating status, contact | Open data under its licence; see "Provider data"                     |
| 4    | `community`              | noise, seating, groups, through counted published reviews | Never from a single review; at least three agreeing ones             |
| 5    | `ai_draft`               | vibes, occasions, groups, dayparts, written texts         | Read from public pages only; an editor reviews before it shows       |
| —    | `apple`, Google          | temporary display only                                    | Never a stored fact past its terms (see "Provider data")             |

A person's save never appears in this table. The classifier still reads a person's save, with
their AI permission, for their own links, and its output stays on those links (rule 1).

**One provenance row per field group, not per field.** Field groups are `identity` (name, aliases,
brand), `point`, `address` (address, neighbourhood, postal code), `type`, `operatingStatus`,
`hours`, `contact`, `booking`, `price`, `attributes` (the structured `placeDetails` words) and one
row per locale of `placeTexts`. That keeps provenance to about a dozen small rows per place, read
only by writers and the dashboard, never by the app.

**Conflicts.** A newer observation from the source already recorded for a field group replaces the
value, unless the group is locked: that is how a venue's changed hours or an updated Overture record
reach the catalog. A different source of the same rank whose value differs writes nothing and opens
a `value_conflict` review. A higher-ranked source replaces the value. A lower-ranked one is ignored. So a model can fill a blank, but never overwrite a fact a person at
Shelvr or the venue itself gave.

**Refresh.** Each writer sets `refreshAt` from the source's cadence, and a daily cron reads
`by_refresh_at` in pages of 50 and schedules one refresh per place. `expiresAt` marks data that a
provider's terms let us keep only for a while: a job deletes the value when it passes and clears the
row, which is how Apple points are removed within 30 days. A refresh patches a row only when a value
changed, because each patch re-runs the queries that read it.

**AI enrichment.** A model reads public pages about a public venue (its site, open-data records,
pages an editor attached) and writes drafts: `placeTexts` with `source: "ai_draft"` and no
`reviewedAt`, and detail words in a `placeFieldSources` row's `draft` field, with a `confidence`.
Draft words never reach `placeDetails`: an editor accepts them in the dashboard, which writes them
there, so every value in `placeDetails` is reviewed and readers need no review state. Drafts show
nothing to anyone until then. No user content is sent, so no AI permission check applies,
but every page is fetched through `safeFetch`.

## Community statistics

**What is counted.** For each venue: `savers`, the distinct live accounts with a `matched` link;
`saveRefs`, all matched links; `visitors`, the distinct accounts with a matched `placeVisitLinks`
row for it; and the
same over 7 and 30 days, where a visit counts only by its link's own `visitedAt` (see
[Visits](#visits)). An account that saves one venue from three reels is one saver and three
refs. Only accounts at least 7 days old with at least 3 ready saves count, which makes a forged
count cost several real-looking accounts. An account whose AI permission is declined (`aiAllowed`
false) counts for nothing, as in the social Map plan; a change to that setting queues a recount of
every venue the person links to, in bounded batches. Becoming eligible changes no link, so it queues
too: the daily job reads `users` by creation time for the accounts that turned 7 days old since the
last run, and the link writer notices when an account's ready saves reach 3; each queues every venue
the account links to.

**How it is written without contention.** No save writes a shared row. The link writer (Phase 5)
inserts a `placeStatsQueue` row for each venue whose links changed; an insert that reads nothing
never conflicts with another. Once a day, a job drains the queue oldest first, collapses repeats, and
recomputes each venue from scratch: it walks `savePlaceLinks` and then `placeVisitLinks`
`by_place_and_user` in pages of 1,000, which returns one user's links together, so distinct savers are counted without a set in memory, and it
carries the running counts across pages in its arguments. The same daily run also recomputes every
existing `placeStats` row, because windows and the age damping move even when nothing is saved;
rows exist only for places with at least `MIN_SAVERS` savers, so this stays proportional to popular
places, not to the catalog. Nothing recounts between daily runs.

Recomputing from the links, not adding and subtracting events, settles every hard case the same way:

- **Duplicate saves** of one venue by one person count once in `savers`.
- **A removed save** deletes its links, and the recount drops it.
- **Account deletion** drains the person's links; the drain queues each venue it touches, and the
  recount drops them.
- **A replayed or duplicated job** recomputes the same numbers.
- **A link that changes venue** queues both venues.

**What is shown.** A `placeStats` row exists only while `savers` is at least `MIN_SAVERS` (5); below
that it is deleted. Public reads see buckets ("Saved by 5+", "10+", "25+", "50+", "100+") and a
place's position in a chart, never raw counts, never the `popularity` or `trending` values (a score
that moves by one saver's weight would show that one person saved), never faces or names, and never
a link to a save. Counts change only at the daily run, not on each save, so a person who watches a
place move from 4 to 5 cannot pin the change on one friend's save that hour. Trending needs at least `MIN_SAVERS` new savers in
the window. This replaces `placeSavers` and `placeSaveCounts` in
[the social Map plan](../plans/social-map.md), whose privacy reasoning it keeps.

**Scores**, all computed by the job:

- `popularity`: savers plus twice the visitors, damped by age: a save counts less each month after
  its link's `savedAt`, halving every 12 months.
- `trending`: savers in 7 days against the place's own 30-day weekly average, so a small place that
  doubles ranks above a large one that grows a little.
- **Hidden gems** are not a stored score. A chart reads places in the city's lower half by
  `popularity` whose visitors-to-savers ratio is in the top quarter, or that an editor tagged with
  the "hidden or speakeasy" feature.

**Local popularity** needs to know who is local, and Shelvr does not ask where a person lives. It is
left out until there is a privacy-safe signal, such as a person's own choice of home city.

## Recommendations

No recommendation engine is built until Phase 7. The data model is shaped so that one can be added
without a migration. Every recommendation is the same four steps over bounded reads:

1. **Read the request.** Chips in the app give structured filters directly. Free text, such as
   "quiet romantic sushi in Los Angeles for two under $100", is turned into the same filters by a
   model call; the text is the person's own words, so the call checks `aiAllowed` first. With AI
   declined, the chips still work.
2. **Pick candidates.** By city and type (`by_city_id_and_type`), or by area through the
   geospatial index, capped at 300. A Pick or a guide adds its places to the pool.
3. **Score each candidate**, reading its `placeDetails` and `placeStats` (at most 300 point reads):
   - **Fit**: how many of the request's filters it meets, and none it breaks. Unknown values neither
     meet nor break a filter, but rank below a known match.
   - **Quality**: a Pick, a place in a published guide, complete reviewed details.
   - **Community**: the place's popularity and trending percentile in its city, only where a
     `placeStats` row exists.
   - **Personal**: how close the place is to the person's own saves: the types, cuisines, vibes and
     areas of their matched links, computed when they ask and never stored on a shared row.
4. **Arrange the answer.** A date is two or three places near each other whose hours fit the
   evening. A trip groups a day's stops by neighbourhood, fits them to their hours and
   `visitMinutes`, and spreads kinds across days.

The three example requests read like this:

| Request                                                            | Filters                                                                                                                                | Candidates                                           |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Quiet romantic sushi restaurants in Los Angeles for two under $100 | `cityId` of Los Angeles, `type` sushi_restaurant, `noise` quiet, `occasions` date_night, `groups` couple, `costPerPerson.max` ≤ 50 USD | `by_city_id_and_type`                                |
| Three days in Tokyo with coffee, culture and hidden gems           | `cityId` of Tokyo, kinds coffee and activities (museum, gallery, temple types), the hidden-gem rule                                    | `by_city_id_and_type` per type, then the day planner |
| Outdoor activities near me suitable for a group of friends         | the person's area, `kind` activities, `seating.outdoor` or an outdoor type, `groups` friends                                           | geospatial index around the area                     |

**Cold start.** A person with no saves gets no personal score, and everything else still works. A
city with little community activity is ranked by editorial quality and the completeness of its
details. A city with neither is served from open data alone, labelled as such, and is the first
place to send an editor. This is why Phase 9 (plans with zero saves) depends on Phases 3 and 4,
not on Phase 7.

## Performance and scale

**Sizes.** A `places` row with every Phase 2 field is about 1 KB, so a million rows are about 1 GB.
A `placeDetails` row is 1 to 3 KB, a `placeTexts` row up to 4 KB, and a `savePlaceLinks` row about
0.5 KB. At 100,000 people with 50 links each, links are about 2.5 GB.

**Main reads**, each bounded:

| Path                       | Reads                                                                                                                                | Cost at 1M places                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| Map pins (`places:inArea`) | at most two geospatial calls, at most 300 `places` rows                                                                              | about 300 KB; unchanged by catalog size |
| Place page                 | one `places`, one `placeDetails`, one `placeTexts`, up to 20 `placeMedia`, one `placeStats`, 5 `guidePlaces`, 10 reviews             | about 40 documents                      |
| City chart                 | `placeStats` `by_city_id_and_popularity`, take 50, then 50 `places`                                                                  | about 100 documents                     |
| Guide page                 | one `guides`, up to 50 `guidePlaces`, their `places` and covers                                                                      | about 150 documents                     |
| Recommendation             | at most 300 `places`, `placeDetails` and `placeStats` each                                                                           | about 1.5 MB, inside one query's limits |
| A person's links           | `savePlaceLinks` `by_user_and_saved_at`, paginated                                                                                   | by person, never by catalog             |
| Search                     | `search_folded_name_by_city`, filtered by `status` and, when a caller has a city, `cityId`; `searchCatalog` filters by `status` only | the search index's own limits           |

**Main writes:**

| Path                     | Writes                                                                     | Contention                                            |
| ------------------------ | -------------------------------------------------------------------------- | ----------------------------------------------------- |
| A save settles (Phase 5) | its own links (at most 30), one queue insert per venue it touches          | none: rows are the person's own, inserts read nothing |
| Stats job                | one `placeStats` row per venue, from one job at a time                     | none                                                  |
| Import or refresh        | batches of 100 places, each `places` row patched only when a value changed | only with an editor on the same row                   |
| Editor in the dashboard  | one place and its provenance rows                                          | none in practice                                      |

**At each scale:**

- **10,000 places**: everything above works as is.
- **100,000 places**: the geospatial index keeps only Discover-visible rows, so `catalog` rows never
  slow the Map. A city chart reads one index. Search needs the `cityId` filter so one city's
  results are not crowded out.
- **1 million places and millions of links**: imports run as a scheduled chain, never one action
  over a whole file. The stats job's queue stays proportional to changes, not to the catalog. The
  wide-box Map read (2,000 live rows in insertion order) must be replaced by a per-cell sample or the
  counts, as "Known limits" below already says.

## Reading by area

`places:inArea({ box })` returns up to 300 Discover places inside a map area, and `complete`, which is
true only when it read the whole area. It reads in one of two ways, and both stay far below Convex's
limit of 4,096 index ranges for each query.

- A box narrower than 90° of longitude reads a geospatial index (`@convex-dev/geospatial`). The index
  holds only the rows that Discover can show, so a save never writes to it, and it grows only as large
  as Discover. A query makes at most two calls to it. In a test with 1,860 places, a box 80° wide
  read 646 index ranges.
- A wider box reads the live rows in the order they were added. It keeps the first 300 inside the box
  and looks at no more than 2,000 rows, in one index range.

The index's level options are fixed once it holds points. The component removes a point by the cells
it computes from the current options, so after a change to `minLevel` it cannot find the cells of
points indexed before. Change the options only when the index is empty.

The Map works out the visible area from the camera's centre, zoom and screen size, and from the span
that the map reports when it is rotated or tilted. It snaps the area to a grid, whose cells are never
smaller than about a kilometre however far the person zooms in, and asks again only
once the camera rests, so a pan does not open a new query on every frame, and a return to an area
reuses the answer the person already has. Convex caches `inArea` for each person, not across people,
because the query reads who is calling. A view half the world wide or wider asks for the whole world.

Before the camera reports an area, the Map asks for the whole world. For a person with no saves, the
capped answer feeds the Map's "busiest city" framing. Without the person's location, the camera opens
on that city, and when it rests there, the Map asks for that area.

With the person's location, the Map opens on them. When the camera rests, the Map asks for the area
on screen together with 50 km around the person, snapped outward to a grid so the box does not give
away where in it the person is. It waits for the answer, and moves to the busiest city
only if no place is within 50 km. When any of the person's own places are shown, only those count,
and they count at once, because they all load together. An answer that comes after the first 3
seconds is ignored, and the camera stays on the person.

A change to the Discover places in view never moves the camera. Only the first framing and a filter
change do.

### Known limits

- **A wide view shows the oldest places.** It keeps the first 300 places added inside the box, so a
  city added later can show nothing until the person zooms in. Past 2,000 Discover places, a wide
  view never reaches the rest. A sample for each area, or the counts in phase 5, will replace this
  read.
- **The busiest city comes from the same sample.** A newer city with more places can lose the
  opening framing to an older one.
- **A dense narrow view can leave part of the screen empty.** In a box with more than 300 places, the
  index returns the first 300 that it finds, in its own order.
- **The opening check sees only what one answer holds.** It asks for 50 km around the person. The
  answer stops at 300 places or when a read budget runs out (two index calls of up to 1,024 rows, or
  2,000 rows for a wide box), before any distance test, so a nearer place can be left out. When the
  answer is not `complete` and the person has no saved place of their own on the Map, it stays on
  them rather than moving to the busiest city. A server query for the nearest Discover place within
  50 km would answer this directly.
- **Search covers only what is loaded.** The Map searches the person's own places and the Discover
  places of the area last in view. A name search over `places` on the server would find the rest.
- **An empty box over dense cells is untested.** The component stops after reading 1,024 rows, but it
  checks that count only when a row falls inside the box. A box with no Discover places, whose index
  cells hold more than about 4,000 points, could pass Convex's read limits and fail. No test holds
  that many points yet.

## Provider data

Decided on 2026-11-20: **Mapbox draws the map, Google gives a place's live details, and open data
is what we store.** Apple drops out once the Mapbox map ships. The terms below were checked against
the providers' published documents on 20 December 2026. This reads the published terms; it is not
legal advice, and the items under "Needs legal confirmation" must be settled before the phase that
depends on them.

**Until then we stay on Apple, decided the same day.** The app keeps Apple's map and Apple's place
data together, as it does today, which Apple's terms allow. The Mapbox map waits until open data
finds the places people save. A check of 20 well-known Lisbon places on 2026-11-20 found all 20 in
Apple's search and 17 in Overture; Overture missed Verride, Park and Prado. Overture's types were
finer (cocktail bar, tapas bar, seafood restaurant where Apple says Nightlife or Restaurant). Both
filed two hotel bars as hotels, which our own `kind` fixes.

While we stay on Apple, Apple's own place card (`MKMapItemDetailViewController` on iOS 18 and
later) shows Apple's live hours, photos and ratings at no cost and within Apple's terms. The
SwiftUI app opens it with `.mapItemDetailSheet` in `StampPlacesView.swift`. Our own place page
(Phase 8) replaces it when the Mapbox map replaces Apple.

### What each provider allows

| Provider                    | Store permanently                       | Cache for a while                       | Fetch live, never store                           | Show on another provider's map? |
| --------------------------- | --------------------------------------- | --------------------------------------- | ------------------------------------------------- | ------------------------------- |
| Overture places             | everything we import                    | —                                       | —                                                 | yes                             |
| Foursquare open places      | everything we import                    | —                                       | —                                                 | yes                             |
| Apple Maps                  | the Place ID (`appleId`)                | other Map Data, "temporary and limited" | everything else                                   | no: Apple maps only             |
| Google Places (New)         | the `place_id`                          | a point, up to 30 consecutive days      | names, addresses, hours, ratings, reviews, photos | no                              |
| Mapbox Search Box           | nothing                                 | results, temporarily                    | —                                                 | Mapbox map only                 |
| OpenStreetMap               | only under ODbL share-alike (see below) | —                                       | —                                                 | yes, with credit                |
| Instagram and TikTok embeds | nothing                                 | —                                       | the embed itself, shown with its creator          | —                               |

The sources, all read on 2026-12-20:

- **Apple** ([DPLA](https://developer.apple.com/support/terms/apple-developer-program-license-agreement/),
  Attachment 6). Map Data may be stored only "on a temporary and limited basis" (§2.5), with no
  number of days. Place IDs are exempt: Apple's
  [Place ID guide](https://developer.apple.com/documentation/mapkit/identifying-unique-locations-with-place-ids)
  allows keeping them as a primary key. A Place ID is not unique per venue (one venue can have
  several) and can stop resolving when the venue is gone. §2.2 forbids bulk extraction and use in a
  "secondary or derived database"; §2.3 forbids comparing Apple data to build or improve another
  mapping service; §2.4 allows Map Data on a map only on an Apple map, and not without the
  corresponding Apple map. The Server API and MapKit JS share 25,000 calls a day per team.
- **Google** ([Service Specific Terms](https://cloud.google.com/maps-platform/terms/maps-service-terms),
  modified 2026-12-16; [Terms of Service](https://cloud.google.com/maps-platform/terms);
  [Places policies](https://developers.google.com/maps/documentation/places/web-service/policies)).
  `place_id` may be kept indefinitely (SST General §3). A point may be cached for up to 30
  consecutive days (SST §15.3). Places content may be shown without a map (§15.1) but not with a
  non-Google map (§15.2), and the ToS (§3.2.3(e)) also says not "near" one. The ToS forbids copying
  business names, addresses or reviews (§3.2.3(a)(iii)), creating content from Google content
  (§3.2.3(c)), and using Core Services, which include Places, "in a listings or directory service"
  (§3.2.3(d)(iii)). Photo names must not be cached. On termination, content from the Services must
  be deleted (§10.6(c)).
- **Overture** ([attribution](https://docs.overturemaps.org/attribution/)). The places theme mixes
  licences by source: CDLA Permissive 2.0 for most, Apache 2.0 for Foursquare (keep its NOTICE when
  we redistribute), CC0 for AllThePlaces, and no ODbL source. We may store, change and combine it.
  Overture's divisions, base, transportation and buildings themes are ODbL, so a neighbourhood or
  city boundary taken from them is OpenStreetMap data. [GERS ids](https://docs.overturemaps.org/gers/)
  are meant to stay stable across releases with no time guarantee; a rebrand or a move of a few
  hundred metres can change one, and after a split or merge the old id simply disappears, so a
  refresh must re-match rather than trust the id alone.
  Overture asks for the credit "Overture Maps Foundation, overturemaps.org" and, for CDLA sources,
  "Data from [provider]". A release is kept for about 60 days, so keep the downloaded file as long as
  its import may need to be explained. Its `confidence` is how likely the place is to exist. It says
  nothing about the other fields, and Overture does not calibrate it between providers. Every
  Foursquare row in both releases of the Lisbon pilot had exactly 0.77, so the importer's threshold of 0.8
  keeps all of them out.
- **Foursquare open places** (Apache 2.0): name, point, address, phone, website, social handles,
  categories, and flags such as `privatevenue`, `duplicate` and `doesnt_exist`. Hours, photos and
  tips are not in the open data. Its docs promise no stability for `fsq_place_id`. A download needs a
  Foursquare account and token, or acceptance of the Hugging Face terms, so nobody has run our
  adapter on real rows. Keep its [NOTICE](https://opensource.foursquare.com/places-notice-txt/) with
  any copy.
- **Overture and Foursquare are not independent.** Overture includes Foursquare rows, with their ids,
  and Foursquare reads Overture. Agreement between the two is not a second confirmation, and one
  venue often arrives from both. The Foursquare id inside an Overture record is the link between them.
- **Wikidata** structured data is CC0. It is a source for city identities (Phase 3B.3), not venues.
- **OpenStreetMap** (ODbL, [copyright](https://www.openstreetmap.org/copyright)). Mixing OSM data
  into `places` makes a derivative database, and once it is used publicly the share-alike terms can
  reach our other data. The OSMF Collective Database Guideline allows a field group that is all OSM
  or all non-OSM within a region. Until that is reviewed, **no OSM data is stored**, including
  Overture's ODbL themes.
- **Mapbox**: Search Box results are temporary only ([Search Box API](https://docs.mapbox.com/api/search/search-box/));
  permanent geocoding exists but returns no venues. The map needs the Mapbox logo and its credits.
- **Instagram** oEmbed allows use only in a front-end view and forbids persisting its content or
  metadata. TikTok's embed terms were not reached. So a reel's thumbnail is never `placeMedia`.

### Rules for the app

1. **A pin never comes from Google, and never from Apple once the Mapbox map ships.** Its name and
   point come from our `places` row, filled from open data. A Google point never places a pin,
   cached or not.
2. **Google's details show on a full-screen place page with no map on it.** Not in a sheet over the
   Mapbox map, and with no small map inside the page.
3. **Google's block is labelled and set apart.** The Google Maps logo sits beside it, each photo
   shows its author credit, the request asks for the place's `attributions` and the page shows
   any it returns, and our own name and type stay visibly separate from it.
4. **Only Google's place id is stored**, as a `placeProviderRefs` row with `provider: "google"`.
   Photos, rating and hours are fetched when the page opens and never written to our database.
5. **The id comes from a checked search.** An import asks Text Search for each candidate's id, name
   and point. It keeps an id only when exactly one candidate's name matches ours with its point
   within 100 m of our point. With none, or more than one, the place has no Google ref and its page
   shows only our own data. The name and point are used for the check and never stored. A place is
   checked again only when its name or point changes. A search that fails, such as a timeout or an
   error from Google, decides nothing: the place is marked as still to check.
6. **No provider's data is mixed into another provider's field.** Each field group records its
   source in `placeFieldSources`, so a provider change can find and remove exactly what came from
   that provider.

**First version of the place page: no Google API call.** The page shows our own data and an "Open
in Google Maps" button. The button is a [Maps URL](https://developers.google.com/maps/documentation/urls/get-started):
`https://www.google.com/maps/search/?api=1&query=<name, city>`, with `&query_place_id=<place id>`
when the place has one. Opening a link is not a Places API request: it needs no key, costs nothing
and stores nothing. Live details on our own page, under rules 2 to 4, come later and only if people
ask for them, behind a monthly spending cap. Google's key stays on the server, a Convex action
fetches the details, and for a place from a person's own save it checks `aiAllowed` first, like every
other path that sends a person's place to a third party. Its field mask asks only for what the page
shows, because a call is billed at its most expensive field. The prices this doc gave on 2026-11-20
($20 per 1,000 Place Details with hours, $7 per 1,000 photos, $32 per 1,000 Text Search Pro, each
with a free monthly amount) were not checked again.

### If a provider changes

Our ids never change. What a change costs, by provider:

- **Leaving Apple** (planned): delete every stored Apple point and category within 30 days
  (below), keep the Place IDs as retired refs, and re-point pins to open data. Matched links keep
  their places (see [A link outlives its provider id](#a-link-outlives-its-provider-id)).
- **Leaving Google**: delete the Google refs (whether stored ids survive §10.6(c) is unclear),
  and the place page falls back to our own data.
- **Changing the map from Mapbox**: nothing stored changes, because no Mapbox data is stored.
- **Leaving Overture**: nothing to delete. Its refs are retired, and the stored facts stay ours.

### Points that came from Apple

`places.store` and the saves' pins keep Apple's name, point and category today. That is the
"temporary and limited" storage §2.5 allows, and §2.2 makes it a hard limit: these copies must not
become a permanent catalog.

**Points that came from Apple** are kept at most 30 days once the open-data match (Phase 3) exists.
Apple's terms allow only temporary storage and name no number, so 30 days is our own limit, the
same as Google's limit for a cached point. Today nothing removes them, so a point stored more than
30 days before the match's first run is kept longer than that. This is a known exception: meeting
the limit sooner means deleting every Apple point now, which would remove every saved pin before
there is anything to replace it with. This design decided on 2026-11-20 that the first run is due
as soon as it is built, by 31 December 2026 at the latest and before the Mapbox map ships. **That
date falls before Phase 3 can be built, so it needs a new decision** (see "Decisions needed").
After the first run it runs daily on every Apple point 29 days old or more, so a point missed by
one run is at most 30 days old at the next, since saves keep using Apple until the Mapbox map
ships.

At cutover, the backend deploy that comes before the Mapbox build's release stops every Apple lookup
for every build, old ones included, and changes `withListPins` (`model/placeList.ts`), which both
`pinListPlaces` and `addPlaceListParts` use, to match each list place's Google point to an open-data
point and store that point instead, the way the import uses it only to find a match, so a list saved
later never stores a Google point. The same deploy makes the mutations that write a point
(`placePins.storePins`, `withListPins` and any other) refuse an Apple or Google point. A mutation
always runs the deployed code, so a lookup that started before the deploy and finishes after it is
refused at the write, and no draining is needed. Then one last run handles every remaining Apple or
Google point whatever its age. The Mapbox build is released only after that run finishes, so a
Mapbox map never shows an Apple or Google point. It replaces each `places` row's point with
Overture's. A row with no match keeps its Shelvr id and becomes `hidden` with no point, leaving the
geospatial index, so the links, guides and visits that name it stay valid and an editor can give it
a point later; no Apple point stays behind. It also re-points each saved place to its open-data match and drops the Apple point of one
with no match, keeping its name and city; the place then shows in lists but not as a pin until the
person sets a point. The pass does the same to every other copy of a point: `tripStops`,
`sharedListPlaces`, `savedDatePlans.stops`, `placeVisits`, `placeRemovals` and place corrections.
`savePlaces.placePins` is a copy of `items.placePins` that changes only through `syncSavePlace`, so
the pass writes each save's pins through the item writer that calls it, never `savePlaces` directly.
Each copy is re-pointed to
its open-data match; a copy with no match keeps its name and city and loses its point, and a visit
or removal then matches by name and city only.

**Point-free copies need a contract change first.** Every copy the pass may leave without a point
requires one today, in the schema and in the public returns that installed apps read: `places.lat`
and `lng`, `items.placePins` and its copy `savePlaces.placePins` (`placePinsValidator` in
`model/itemFields.ts`), `tripStops`, `sharedListPlaces`, `savedDatePlans.stops`
(`savedDateStopValidator` in `model/datePlan.ts`), `placeVisits.spots` (`visitSpotValidator`) and
`placeVisits.stampPlaces`, `placeRemovals`, and place corrections. The expand step starts by listing
every `lat` that `schema.ts` and its validators require, so a copy added later is not missed. Before the last pass, an expand step makes each point optional in storage, adds
functions whose returns allow a missing point, and moves the clients to them. The old functions
leave out a point-free row, so an old build stops showing it; that visible change is part of
decision 1 under "Decisions needed".

The expand step also changes every comparison that uses a point to tell two places apart. Today
`sameStops` in `savedDatePlans.ts` treats two stops as one when their points match and their Apple
ids, or else their names, match. Two same-named stops with no Apple id and no point would then look
equal, and moving a plan onto another plan's date could delete it as a duplicate. With no point, two
stops are equal only when both carry the same Apple id or open-data ref; when that is unknown they
are different, so a plan is never removed as a duplicate on a guess. Stops that keep a point are
compared as today.

Every point stored today came from a provider, so the pass treats all of them alike and needs no
rule to tell them apart: a pin has no origin field and `appleId` is optional, but no point was set
by a person. Most come from Apple: the automatic lookups, and a correction, which searches Apple
Maps (`placeCorrectionSearch`). The rest come from a Google Maps list: its reader
(`model/readers/googleMaps.ts`) gives each place Google's point, and `withListPins` copies that
point into the save's pins (for the first city through `pinListPlaces`, for the rest through
`addPlaceListParts`), even when the pin also carries an `appleId`.
`placesImport:importGoogleMapsList` is different: it uses Google's point only to find an Apple match
and stores Apple's point in the `places` row. Those list pins get the same pass and the same 30-day
limit. Google's 30-day allowance covers its API results, not points read from a list page. Once the
Mapbox map lets a person pick a point from open data or drop one, each pin records where its point
came from, and a point the person set that way stays. Until the pass runs, these tables,
`items.placePins` and the `places` rows still hold Apple points.

### Needs legal confirmation

- **Google's directory clause.** Whether a public catalog, city guide or chart is a "listings or
  directory service" under ToS §3.2.3(d)(iii) when Google powers its place pages. Settle it before
  Phase 8 shows any Google data.
- **Google rules 1 and 2** in writing, and whether a checked search that feeds our own catalog is
  "creating content from Google content" (§3.2.3(c)).
- **Google `place_id` on termination** (§10.6(c)), and which Service Specific Terms apply if the
  billing address is in the EEA.
- **Apple §2.3.** Whether matching Apple points to open data, to replace them, counts as comparing
  Apple data to improve another mapping service. Settle it before Phase 3's match runs on Apple
  points.
- **Google Maps list points**, which are read from a list page and are not Places API results.
- **OpenStreetMap**: whether a field group under the Collective Database Guideline is worth using.
- **Reel and TikTok media**: whether any of it may be stored or shown as venue media. Until then, no.
- **Overture attribution**: what the app shows. None is required for places beyond the licence
  texts, and a credit to the Overture Maps Foundation is suggested.

## Roadmap

This replaces the earlier "Phases" (1 to 6) and "Order" (1 to 7) lists. What they called phases 1 and
2, the hand-picked Discover places (PR #789) and Discover by area, are built and listed under
[Today](#today). The kind, cuisine and four features (PR #794) are built too.

### Order and why

The phases run in the order the revision asked for, with two changes of dependency, not of number:

- **Phase 9 depends on Phases 3 and 4, not on Phase 7.** A plan with no saves needs catalog places
  with details and editorial quality. Community counts only re-rank them. Phase 9 can start once
  Phase 4 has filled a city.
- **Phase 8's map and place page do not wait for Phase 7.** They ship with Picks, and the Popular
  and Trending tabs turn on when Phase 7's counts exist.

Two orderings are kept on purpose:

- **Phase 5 (ongoing links) before Phase 6 (history).** Copying history first would go stale while
  people keep saving. This is the Phase 1 plan's "capture ongoing changes before copying history".
- **Phase 3 before Phase 4.** The dashboard reviews what ingestion produces. Phase 3 ships its
  review queue with `convex run` functions so nothing waits on the dashboard.

Each table ships with the first phase that writes it, so no phase adds an unused table. Every phase
is backend first: a deploy adds fields, tables and internal functions, and a client reads them only
after it is released.

| Phase | Title                                       | Size | Depends on         |
| ----- | ------------------------------------------- | ---- | ------------------ |
| 1     | Architecture, migration audit and preview   | done | —                  |
| 2     | Global place schema and canonical identity  | M    | 1                  |
| 3     | Ingestion, provider matching and enrichment | L    | 2                  |
| 4     | Internal dashboard and editorial curation   | L    | 3                  |
| 5     | Ongoing saves linked through private links  | L    | 2                  |
| 6     | Historical migration and rollback rehearsal | M    | 5                  |
| 7     | Community statistics and ranking            | M    | 6                  |
| 8     | Discovery map and rich place pages          | XL   | 3, 4; 7 for charts |
| 9     | Date and trip plans from the catalog        | L    | 3, 4               |
| 10    | Public city guides and community discovery  | XL   | 4, 7, 8            |

Size is a rough guide for one engineer: S is under a week, M one to two weeks, L two to four weeks,
XL more than a month or several PRs that each need a store build.

### Phase 1: architecture, migration audit and preview

- **Goal:** know what linking existing saves would produce, before any write, and agree the design.
- **Scope:** this document, the [save migration plan](../plans/save-venue-migration.md), the pure
  mapping `model/saveVenues.ts`, the internal preview `saveVenuePreview:preview`, and their tests.
- **Non-goals:** any table, index, public function or writer; any production run.
- **Tables and indexes:** none.
- **Backend changes:** internal queries and one internal action, read only.
- **Client changes:** none.
- **Dependencies:** none.
- **Testing:** mapping property tests, preview tests with metered reads, readiness tests.
- **Migration:** none. The preview runs on production after this PR deploys.
- **Acceptance:** the PR is reviewed and merged; after its deploy, the preview's `readiness.ready`
  is true and every investigate counter is explained.
- **Rollback:** revert the PR; nothing else changed.
- **PR boundaries:** PR #1249.
- **User-visible impact:** none.

### Phase 2: global place schema and canonical identity

- **Goal:** `places` can hold every field a venue needs, and provider ids become references.
- **Scope:** the new optional `places` fields and indexes; `placeProviderRefs`; one helper,
  `setProviderRef`, that is the only writer of refs and of the `appleId` and `overtureId` mirrors;
  `features` widened to strings with the public returns kept closed; `mergedInto` handling in
  readers; `placeMatchReviews`, where the helper puts every ref it refuses; a backfill that writes
  one ref row for every `appleId` and `overtureId` held by exactly one row, and a
  `possible_duplicate` review for each one held by more; `cities` and `cityNames` with the lookup
  under [Cities](#cities), seeded by hand for the first cities.
- **Non-goals:** filling the new fields, any new public function, any client change,
  `savePlaceLinks`.
- **Tables and indexes:** `places` fields and staged indexes; `placeProviderRefs` with
  `by_provider_and_ref` and `by_place_and_provider`; `placeMatchReviews`; `cities` with `by_slug`
  and `by_wikidata_id`; `cityNames` with `by_folded_and_country_code` and `by_city_id`. Adding `cityId` to
  `search_folded_name` rebuilds that search index; if the deploy would wait on the rebuild, add a
  new search index instead and switch readers in a later deploy.
- **Backend changes:** `places.store`, `storeCatalogPlace` and `addByName` write refs through the
  helper; `placeCard` filters features; a ref backfill with a cursor, safe to restart.
- **Client changes:** none.
- **Dependencies:** Phase 1 merged.
- **Testing:** the helper refuses a ref another place holds, active or retired; the city lookup
  keeps Portland, Oregon and Portland, Maine apart, resolves two spellings of one city to it, refuses a sole candidate whose region or centre contradicts the record, resolves a city with no region on file by its point, leaves a record with no confirming region or point unresolved, and returns no city when it cannot tell; for every id held by one row that has an active ref, mirrors
  equal the active refs after every writer (a full-scan oracle like `expectSavePlacesMatch`); public returns unchanged
  (`verify-convex-api` passes with no trailer); the preview gives the same report before and after.
- **Migration:** the ref backfill; then an audit query that every `appleId` and `overtureId` held by
  one row has exactly one active ref, and every one held by more has an open review.
- **Acceptance:** zero mirror differences on production for ids held by one row; duplicate ids are
  listed for review, and their rows keep their `appleId` and stay on Discover until an editor merges
  them.
- **Rollback:** stop calling the helper; the mirrors are the old fields, so readers never noticed.
  The new fields stay declared and optional.
- **PR boundaries:** 1. fields and staged indexes; 2. refs table, helper and backfill; 3. remove the
  staged flags.
- **PR 1 as built:** the optional `places` fields; the five new `places` indexes declared staged;
  `search_folded_name` left as it is and a new staged search index, `search_folded_name_by_city`
  (filters `status` and `cityId`), so `searchCatalog` never waits on a rebuild, with readers moved
  to it after its flag is removed; `features` stored as strings, with `placeCard` dropping any value
  outside the four the apps decode; `cities` and `cityNames` with plain indexes, since both start
  empty; the lookup in `model/cityResolution.ts`; the seed rules in `model/citySeed.ts`; and
  `cityIdentity:seedCity`, `addCityName` and `resolve`, internal functions for the seeding and
  lookup rules in [Cities](#cities).
- **PR 2 as built:** `placeProviderRefs` and `placeMatchReviews` as in
  [Proposed schema](#proposed-schema), with plain indexes because both start empty; no staged
  `places` index is read. `setProviderRef` and its parts live in `model/providerRefs.ts`:
  - **Owners.** The owners of an id are the places its ref row names and the places whose
    `appleId` or `overtureId` mirror holds it, each followed through `mergedInto` once. Mirrors
    count because a deployment that has not run the backfill has refs for almost nothing. A
    self-merge, a missing target or a target that is itself merged is a broken owner, and an id
    with one never gets a ref. `ownership` is the one place that decides whether an id is free,
    owned, shared or broken; the writers, the planner, the backfill and the audit's place scan
    all read it.
  - **Modes.** `attach` (imports) adds an id and refuses a second active id for the same provider;
    `replace` makes the id active and retires the place's other ids for that provider, writing a
    retired row for a mirror that had no ref; `retire` keeps the mirror.
  - **Conflicts.** A request is planned from reads first and written only if nothing conflicts. A
    conflict writes one open review, deduplicated by the id's provider, the id, the reason and the
    provider that sent it, and nothing else:
    `possible_duplicate` when two or more surviving places claim the id, or when more places hold
    its mirror than one read takes, `provider_conflict` when
    a broken owner holds it or when an `attach` meets another active id. Writers report
    conflicts in their result (`conflicts`) instead of failing the batch, and log
    `place_ref_conflicts` or `catalog_ref_conflicts`.
  - **Import authority.** Both import writers (`storeCatalog` and `store`) and the import
    preview look ids up with `matchIds`, ask `importTarget` what they allow, and act only on its answer.
    `storeCatalog` and the preview go through `releaseTarget`, which checks the release first, and both
    ask `planProviderRef` whether each id can be attached. An id is current on
    its place when it is the place's active ref, or its mirror while the place has no active ref
    for that provider and has not retired that id. A retired id still finds its place but
    authorizes nothing there. An import writes to a place only through an id current on it: no
    metadata, coordinates, visibility, promotion or new ids from a retired one. All ids free
    inserts a new place. Only retired ids is a lookup that writes nothing; if the import also
    carries a free id, that id would be lost, so the retired id gets a `provider_conflict` review
    instead. Two places merge only when both ids are current on them; otherwise both stay and the
    retired id is reviewed. Every conflicting id in an import gets its review. Catalog fields also
    need the Overture id itself to be current. `places.property.test.ts` runs every writer against
    every mix of active, retired, legacy, shared, missing and blocked ids on two venues.
  - **Merges.** `reconcileVerifiedPair` no longer deletes the Overture row. The row gets
    `mergedInto` the curated place and `status: "hidden"`, and its refs move to the curated place
    (retired where it already has an active id). Only catalog rows are merged and never into a
    merged row, so no chain forms. `discoverCards` and `searchCatalog` skip merged rows.
  - **Backfill.** `placeRefs:backfillPage` acts on an id only at its first mirror holder in index
    order, so a shared id gets one review however the pages fall. `placeRefs:dryRun` counts what
    it would write and writes nothing; `placeRefs:audit` reads everything and reports readiness
    (see [Provider reference backfill](#provider-reference-backfill)).
  - **Deferred** past the index cutover: editor merge and split tools, resolving reviews, and any
    reader of refs outside the catalog.
- **PR 3 as built:** removes `staged` from the six `places` indexes once each production backfill
  is `done`, and moves `searchCatalog`'s folded read from `search_folded_name` to
  `search_folded_name_by_city`. The public search does not gain a `cityId` argument, does not
  require `cityId` on a row, and keeps `search_name` for rows with no `searchName`. Hidden and
  merged-away rows stay excluded. `search_folded_name` stays in the schema so the reader could move
  back without deleting data; since Phase 3B.4A it serves the `live` rows. No new public function, no client change, and no production write in
  the pull request. The indexes are not active on production until that pull request deploys; the
  readiness evidence and the post-deploy checks are in the execution tracker.
- **User-visible impact:** none.

### Phase 3A as built

Phase 3A is the provenance slice of Phase 3. It adds `placeFieldSources` and the decision in
`model/fieldProvenance.ts`. The rank, lock, same-source refresh, equal-rank conflict and AI-draft
rules above are what the code enforces. A few bounds are tighter than the later import phases:

- Apple is not a durable source. A new Discover row may still be created from an Apple result.
  A later Apple observation cannot replace a group, including when a catalog row is promoted to
  live. Retired refs cannot authorize a field change.
- A populated group with no provenance row keeps its values. The code does not invent a source
  for it. An automated observation may claim the group, and fill its empty keys, only when it
  supplies the stored value of every populated key.
- An automated source that outranks the stored one must supply every filled field of the group.
  `expiringKeys` names the values an `expiresAt` covers. Only those are cleared; the row, its source
  and its lock stay while the group still holds a value or is locked. `hours`, `contact`, `booking` and
  `text:<locale>` have no `places` column, so their expired row is deleted with its lock.
- `placeFieldExpirations` keeps the venue, group, source and `observedAt` of an expired value, and no
  value. That source must send a newer observation before it can fill the group again. Closing a
  `value_conflict`, for any reason, records the proposing source the same way.
- While a `value_conflict` is open, only an editor or a source that outranks the stored one may set
  the value, and doing so resolves it. A refresh by the stored source waits, unlike the rule above.
- `hours`, `contact`, `booking` and each `text:<locale>` group have no table yet. Their row stores
  the source and a bounded `summary`. `summary` is the one field added beyond the schema sketch,
  so a later conflict can show the previous public text. `placeDetails` and `placeTexts` are not
  created.
- `value_conflict` reviews store the venue, the group, both sources and the two public summaries.
  They are deduplicated per venue, group and proposed source.
- Refresh and expiration are internal mutations with bounded index reads. No cron calls them.
  `identity` and `point` do not store `expiresAt`. A row that already has one loses the deadline
  and keeps the venue. `name`, `city`, `lat`, `lng` and `cityId` are never cleared. Point
  expiration, and any Apple-to-Overture match, wait for the provider decision.

### Phase 3B.1 as built

Phase 3B.1 prepares open data and previews an import. It adds no way to import one: the matcher, city
resolution and the importer are [Phase 3B.2](#phase-3b2-as-built).

**Time and authority of an observation.**

- `observedAt` for a catalog import is its release date (`model/openRelease.ts`), not the time it ran.
  `places:storeCatalog` needs a `release`. Release freshness, below, says what an older, a repeated and a
  newer one may change. `latest`, a malformed date and a future release are refused. A record's own
  `update_time` is not used, because it can go backwards between releases.
- An Overture or Foursquare writer passes the provider `ref`, not a claim that it is active.
  `proposeGroups` looks the ref up in the same transaction. A retired ref, an unknown one, another
  venue's, or a missing one never changes the venue. A dated one still leaves its time in
  `placeFieldExpirations`, so attach the ref before proposing.
- An observation already past its deadline by the server's clock is refused for every group,
  including `identity` and `point`, which keep no deadline.
- A dated observation that is refused leaves its source and time in `placeFieldExpirations`. The same
  observation is then refused, with or without its deadline, until the source sends a newer time. That
  can leave a value missing, and it never shows a licensed value past its deadline.
- A merge copies that history to the surviving venue, with the losing venue's dated values and dated
  open proposals, and closes the losing venue's open `value_conflict` reviews. An undated proposal is
  not carried, so sending it again to the surviving venue applies it or opens a new review there.
- **One deadline per group stays, and the earlier wins.** This was reviewed. It never keeps a value
  past its deadline, and it can clear one early. A deadline for each key would add a stored field, and
  no approved source sends deadlines yet.

**Vocabulary** (`model/placeVocab.ts`). Sixteen discovery categories map to the seven kinds a client
knows: restaurants, cafes, bars, bakeries, desserts, museums, galleries, attractions, landmarks,
parks, beaches, viewpoints, activities, shopping, markets and accommodation. The deepest known type in
a record's taxonomy path decides, so a cafe inside `casual_eatery` is a cafe. A new category or type is
a code change and never a schema change.

- A type outside the list is counted as unsupported and never guessed. Holiday rental homes, gyms,
  groceries, pharmacies, furniture stores, car dealers and adult venues are left out on purpose. A
  Foursquare place can carry several labels: one label on the excluded list (holiday rental, adult venue) rejects it, and otherwise the first supported label decides.
- A cuisine is set only when the type names one of the 25 a client knows. An Italian restaurant gets
  its type and no cuisine.
- Overture has no type for a viewpoint. `viewpoint` is our id, used for Foursquare's Scenic Lookout.
- Nothing subjective is derived: no romantic, hidden gem or date night, and no Shelvr Pick.
- The import's type is an `overture` or `foursquare` group. An editor's type locks it.

**Normalization** (`model/openPlaces.ts`) turns one provider row into one record of public facts, or a
typed rejection. A fact the source does not state stays unset, so an absent `operating_status` is
unknown and not open. Emails, phones, websites and social links are dropped. A record that is closed,
has no locality, or has an Overture confidence under 0.8 may refresh a venue we already hold but may
not create one.

**Release freshness** (`model/catalogRelease.ts`). One rule runs before any catalog write. `releaseTarget`
takes every venue that a record's ids name and compares the record's release with the newest release
accepted for each of them. If the record is older than any of them, it writes nothing: no reference, no
merge, no fact and no review. The report counts it as `stale`. An identical release may run again, and a
newer one goes through the normal checks. An accepted record sent again changes nothing while the venue
and its reviews are unchanged. A record that names a venue only by a retired Overture id
changes nothing and stores no release. If it also brings an id that no venue has, it opens a
`provider_conflict` review and still stores no release. A record from the same release with other data
can still update the venue, so the last one sent wins. A repeat of a conflict opens a new review if an
editor closed the last one. When a stronger source replaced a fact and then expired, a repeat fills the fact only if the
replaced fact was from an older release. If it was from the same release, the fact stays empty until a
newer release. The rule is about venues we hold: an older release can still add a venue whose id no venue has.

- The accepted release is `placeProviderRefs.newestRelease` on the Overture reference. An import stores it
  in the same write as the reference (`release` in `planProviderRef`), and it only moves forward. It lives
  on the reference because a merge moves the reference, and because it stays when an editor owns every
  fact. Retired references count.
- A record that ends as a conflict does not advance it.
- `propose` applies the same rule to every fact, so an older observation cannot fill a field that the
  newer release left empty. It compares with the stored release only and stores none itself, so attach the
  reference with its `release` first. An Overture fact must carry the time of its release, not the time it was sent.
- An editor's correction is not a release. It applies whatever release is stored, and the rank and lock
  rules protect it from every later import.
- A venue whose Overture references have no stored release accepts any release.
- Phase 3A stored the time an import ran, not its release. `placeProvenance:backfillReleases` converts
  those rows once. Run it before the first dated import on a deployment that holds any: see
  [Release time backfill](#release-time-backfill). Overture keeps a release for about 60 days, so the
  imported release was at most 60 days older than the stored time. The backfill gives the reference the
  oldest release it can have been, and dates each fact, replaced fact and open proposal just before
  that. After it, an older release is refused. Inside those 60 days the order is unknown, so the first
  dated import wins even if it is older than the one Phase 3A read.

**Preview** (`placeImportPreview:previewBatch`, an internal query). It uses the writer's own decision
code, so a predicted change is the change `propose` would make with the groups in `openPlaceGroups`, which
the Phase 3B.2 importer will send. `places:storeCatalog`, today's only catalog writer, sends fewer
fields. The preview was never ready in this phase:
`ambiguousMatches`, `incompleteCandidates` and `unknownCities` needed the matcher, and a missing count
blocks readiness instead of reading as zero. Phase 3B.2 replaced it with the importer itself. See
[Preview an open-data import](#preview-an-open-data-import).

**Measured on 22 December 2026.** Overture `2026-12-16.0`, central Lisbon
(`-9.155,38.706,-9.125,38.722`), previewed on an isolated local backend that held 500 of the venues.
Nothing was imported into a shared deployment, and this is not a statement about production coverage.

| Measured                                               | Count                   |
| ------------------------------------------------------ | ----------------------- |
| Rows read                                              | 10,616                  |
| Kept after normalization                               | 6,048                   |
| Rejected: unsupported type, no type                    | 4,225, 343              |
| Already in the catalog (seeded)                        | 500                     |
| New and allowed to create a venue                      | 2,645                   |
| New, under 0.8 confidence                              | 2,900                   |
| New, closed or without a locality                      | 3                       |
| Records that share a source record with an earlier one | 115                     |
| Documents and bytes the preview read                   | 8,500 and 2.0 MB        |
| Largest batch                                          | 1,054 documents, 252 KB |

Projected, not measured: 22,172 writes and about 4 MB of documents before indexes, if every new record
became a venue.

### Phase 3B.2 as built

Phase 3B.2 adds the matcher, city resolution, the importer and `placeDetails`. It has not run on a
shared or production deployment. No public function, client or schedule changed.

**One decision path** (`model/catalogImport.ts`). `importPlace` decides and writes one record. The
preview runs that same function on `shadowWrites`, a layer that keeps every write in memory and lets
later reads see it. So preview and import cannot disagree about a rule, and records of one file see
each other, in one batch or several. A property test compares their counts for random sequences.

The shared write path stamps its rows with `Date.now()`, so the preview reads the clock inside a query,
which the Convex guidelines advise against. This is accepted: no count or decision reads those stamps,
nothing subscribes to the query, and its `now` argument already changes on every call.

**Which venue a record is**, in order:

1. A newer completed or finalizing import of the same provider covers its point, or a newer release of that provider
   opened a review for it: outdated. Nothing is written. At most 500 newer imports are compared, and with
   more the import is refused.
2. `releaseTarget`, with the record's own id and an Overture record's Foursquare id. Ids that disagree
   are a `provider_conflict` or `possible_duplicate` review, and neither venue changes. A record found by
   its own id is that venue, unless the provider moved it more than 300 m from the point that provider
   gave before: a moved business is a new venue, so an editor decides. A record found only by its
   Foursquare id must also agree on the name, the 50 m, the kind and the city and country.
3. A closed, uncertain or cityless record may refresh the venue that holds its own id. It never creates
   a venue or claims one, not even through a Foursquare id.
4. `matchVenue` (`model/placeMatcher.ts`), among venues with the same folded name.

| Venues with that folded name                                             | Result                            |
| ------------------------------------------------------------------------ | --------------------------------- |
| More than the reads can hold                                             | `incomplete_candidates`           |
| One whose merge is broken, or in the same city with only an Apple point  | `ambiguous_match`                 |
| Two or more within 50 m                                                  | `ambiguous_match`                 |
| One within 50 m that holds another id of the record's provider           | `provider_conflict`               |
| One within 50 m of another kind, such as a hotel and a cafe              | `ambiguous_match`                 |
| One within 50 m in another known city or country                         | `ambiguous_match`                 |
| One within 50 m, nothing against it                                      | The same venue (`checked_search`) |
| One from 50 to 300 m                                                     | `ambiguous_match`                 |
| One from 300 m to 50 km that this provider has not listed under other id | `ambiguous_match`                 |
| Others from 300 m to 50 km                                               | A new venue: another branch       |
| None                                                                     | A new venue                       |

- Food, drinks, coffee and dessert count as one kind, because providers disagree on them.
- **City and country** (`locationsClash` in `model/cityResolution.ts`). A side's city is its `cityId`,
  followed through a city merge. Its country is that city's country, or else the country code it was
  sent. Two known cities that differ, or two known countries that differ, never join, by name or by a
  Foursquare id. Two names of one city are the same city, and a city or country that is not known is
  against nothing. A record found by its own id is not tested, because it is already that venue: its
  provider may correct the city, and another source's city stays behind a `value_conflict` review.
- Every status is a candidate. A merged row is tested by its own name and point, then stands for the
  venue it was merged into.
- A venue whose only point came from Apple is never matched to open data by distance, and a list of
  candidates puts it last instead of ranking it. That waits for
  the Apple answer under "Needs legal confirmation", so it always goes to a person.
- **Reads.** The two `search_folded_name_by_city` searches of rule 3 above are kept. Convex text search
  returns rows that match any word, so the 100-row cap alone would send every "Café Something" in a full
  city to review. `places.by_search_name_and_lat` reads the exact folded name inside 50 km of
  latitude, whatever city a row is in. `places.by_search_name_and_apple_id` reads the venues of that
  name that hold an Apple id, wherever they are, because those are compared by city. These two reads
  decide whether every candidate was seen. So a chain with 100 venues of one name inside that band, or
  100 with an Apple id, sends its next new branch to review. A venue
  with no `searchName` would be invisible here, so `start`, every batch and the preview refuse to run
  while one exists. Every writer sets it, and `places:backfillSearchName` fills old rows. The
  [Lisbon pilot](../reports/lisbon-catalog-pilot.md#13-performance-measurements) got the same catalog without
  the searches, for 71% fewer documents read, so they should be removed before any import larger than its central
  box.

**What an import writes.**

- A new venue is `catalog`. The importer never sets `live`, `pickedAt`, an Apple id or a photo.
- **Facts change only on a `catalog` venue**, through `proposeEach`, with every Phase 3A rule. A `live` or
  `hidden` venue only gains references, as with `storeCatalog`.
- A rename keeps the old name as an alias. A fact a release leaves out stays.
- A second provider's point within 50 m, or its spelling of the same folded name, is agreement and not a
  conflict. A different address or type is a `value_conflict`.
- The city text of a venue we hold changes only with its `cityId`.
- `cityId` comes from `resolveCity` with the locality, country, region and point. No answer means none is
  stored and an `unknown_city` review. No city is ever created.

**Reviews.** Every reason in `placeMatchReviews` is used. One problem has one open review per
provider that sends it, and for a second provider id one per record, however often it is sent, dated by the newest release that sent it. A writer that
names no source, such as `storeCatalog` or a merge, keeps its own review beside them. A record that
resolves closes the reviews it opened itself and those with no source, except a `value_conflict`. It
never closes what another record asked about a shared second id. When its ids belong to two venues, the
review of that pair replaces its earlier ones about the second id. A
`provider_conflict` with no source stays open while it names a venue other than the one that now holds
the id, so two venues that a merge refused stay in review until they are one. A provider never closes, dates or rewrites a review that another provider opened. An
`unknown_city` review stays open until the venue really holds a `cityId`. Nothing else is removed when a
record disappears, neither the venue nor its reference.

**When a review is dismissed.** `finish` dismisses a review when its record has left the source: the
review is of that provider, inside the coverage, dated before the release, and outside every newer
import. A record we did not import is not a record that left, so absence has to be proved:

- **Coverage and processing are two claims.** The coverage says which area the file holds. It does not
  say that we could use every row of it. In central Lisbon 4,568 of 10,616 rows were rejected.
- **A row we leave out still travels.** `prepare` sends each rejected, repeated or out-of-area row as
  `{skipped: true, ref, foursquareRef?}`, with nothing else from it. The importer marks that record's
  own reviews as last seen in the release (`lastSeenAt`), so they stay. It writes nothing else, and
  nothing where a newer import covered the review. The review keeps the date of the facts it shows. `records.skipped` counts them.
- **A row without a usable id** could be any record. So could an Overture row whose `sources` are missing, unreadable or name two Foursquare records,
  which hold the Foursquare id that a review may be filed under. Only a row whose every source has a licence we accept
  can still import its venue (`keptUnidentified`). One with no `sources` is rejected as `unlicensed`. The header counts all of these as `unidentified`, and one
  is enough to dismiss nothing. So is one record that the backend calls invalid or outdated.
- **It is bound to the data.** Skipped rows are inside the batches and `unidentified` is inside the
  header, so the checksum and the hash chain cover both. The backend decides from the run it stored,
  not from what the tool says at the end.

A completed import with rows left out still keeps older releases out of its area. That only refuses
older facts. It never removes anything.

**Runs** (`placeImportRuns`, `placeImports.ts`). A run holds the provider, release, coverage, checksum,
checkpoint and counts, and no venue. The states are in
[State machines](state-machines.md). A batch and its checkpoint are one mutation, so a stopped, repeated or
raced import ends like one that ran once. A batch too large for one mutation continues from
`nextRecord`.

- **The operator's tool sends the batches.** The design sketched a scheduled chain. A chain would need
  the dataset stored in Convex first, and the backend keeps no copy of a source. The backend does not
  trust the tool instead: the checksum is a hash chain over the header and every batch
  (`model/openDataset.ts`), `start` checks it, and each batch must be the next link. Changed,
  reordered, missing or extra data is refused before anything is written.
- A second import of a provider is refused while one is open.
- **Reviews are dismissed only in `finalizing`.** `finish` first checks that every batch was read. Then
  the first page of 100 reviews and the move to `finalizing` are one mutation, and a last page is one
  mutation with `completed`. From `finalizing` the only way on is `completed`: it refuses `cancel` and
  `pause`, and a failure is recorded and changes no state. `placeImports:finish` goes on from the stored cursor, and
  the tool's `resume` and `finish` commands read the open reviews again from the start, which is safe to repeat. So a cancelled import dismissed nothing. A `finalizing` import already protects its area from
  older releases.

**`placeDetails`.** One row per venue, only when it holds something. It has the facts of the sketch above:
hours, contact, booking, reservations, walk-ins, cost, visit length, seating, accessibility and diet.
Left out until something can fill them honestly: vibes, occasions, groups, dayparts, seasons, noise and
dress code. `verifiedAt` is not stored, because `placeFieldSources.observedAt` says it. `placeProvenance:propose`
writes these fields with the same ranks, locks, conflicts and deadlines. A missing value means unknown,
never no.

**The importer does not fill `placeDetails`.** Overture and Foursquare send websites, phones and social
links. Whether we may keep each of them, and how to tell a business phone from a personal one, was not
confirmed: the providers' documentation could not be opened from the environment that built this. The
importer still drops them. **Decision needed** before anyone turns them on.

**Performance.** Measured with `convex-test` and Convex's transaction limits, not on a real backend:

| Per call of `importBatch`          | New venues | Venues we hold, unchanged |
| ---------------------------------- | ---------- | ------------------------- |
| Records                            | 66         | 57                        |
| Index and search reads, limit 4096 | 2,906      | 2,909                     |
| Documents read, limit 32,000       | 3,069      | 2,109                     |
| Documents written, limit 16,000    | 594        | 0                         |

With 4,000 similar names in the catalog the documents read rose to 9,669. They stop rising there, because every
read is capped. A call stops at 70% of any limit. `prepare` took 3 seconds and `validate` 2 seconds for
100,000 synthetic records, a 24 MB file.

Projected from those numbers, not measured: 10,000 new venues need about 150 calls, 100,000 about 1,500
and 1,000,000 about 15,000. Each new venue is about 9 documents and 2 KB before indexes. Each call starts
one `convex run`. The preview keeps what it predicted in memory on the operator's machine, so split a
country into cities. The [Lisbon pilot](../reports/lisbon-catalog-pilot.md#13-performance-measurements) has
the times, reads and writes measured on a real local backend, and newer projections.

**Limits to know.**

- A second provider over the same area opens many `value_conflict` reviews, one for each address or type
  that differs, and the group waits for an editor. Import one provider per area until Phase 4 has a
  review screen.
- No screen resolves a review. A new reference attached to the right venue settles it at the next import.
- An import hides nothing by itself. See [Phase 3B.4A](#phase-3b4a-as-built) for the way back.
- A record that left the source keeps its venue and its active reference.
- A run that was cancelled does not count as having covered its area.
- A record that moved out of the downloaded area is not in the file, so its review inside the area is
  dismissed as gone.
- Rows left out of an import cost calls: each is one or two index reads, and 100 fit one batch.
- The preview sends what it predicted back as one command argument of at most 128 KB on Linux. It sends
  only venues with the same name or id, and only the matched fields of the far ones.
- `placeFieldSources` and `placeDetails` of a merged venue stay on the merged row. The audit counts them.

**Rollback of the code.** Revert it and keep the schema: `placeDetails` and `placeImportRuns`
must stay declared once they have rows, as must `placeMatchReviews.lastSeenAt`, `proposedRef`, `countryCode`, `region` and `kind`, and the two indexes cost nothing to keep. End open runs first: `cancel` them, or `finish` one that is `finalizing`. Older code
does not clear expired values from `placeDetails`, so if a `placeDetails` value has an `expiresAt`, keep
`fieldProvenanceWrite.ts` as it is or clear those values first. Nothing sets one today.

**After Phase 3B.3.** The pilot used this code unchanged. Its report has the
[decisions still open](../reports/lisbon-catalog-pilot.md#18-outstanding-provider-decisions), which include the
contact fields, and the [conditions for a first production import](../reports/lisbon-catalog-pilot.md#19-production-rollout-recommendation).

### Phase 3B.4A as built

Phase 3B.4A lets an operator hide imported venues and bring them back. Everything is internal, nothing schedules
it, and it deletes nothing. The commands are in [the runbook](#hide-and-restore-imported-venues).

**Who created a venue.** `insertVenue` writes `importRunId` in the same insert as the venue. No other code writes
it, so a repeat, a resumed run and a later release leave it alone, and two runs of one release stay apart. A
provider reference or a release time cannot answer this: both move to the newest import that saw the venue. A row
without `importRunId` was created before this phase or by `places:storeCatalog`. Its origin is unknown, nothing is
guessed, and it cannot be hidden here.

**What may be hidden.** Only an unmerged `catalog` venue with a known import run. Everything else is left alone, with
one of these reasons, checked in this order:

| Reason                 | The venue                                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `missing`              | Does not exist, or the id is not a venue's                                                                                             |
| `merged`               | Was merged into another                                                                                                                |
| `live`                 | Is on Discover                                                                                                                         |
| `hidden_elsewhere`     | Is hidden, and not by an operation: a curated place taken down                                                                         |
| `hidden_by_operation`  | Is hidden by another operation                                                                                                         |
| `unknown_origin`       | Has no import run on record                                                                                                            |
| `apple_backed`         | Holds an Apple id or an Apple reference, even a retired one                                                                            |
| `editorial`            | Was picked, verified, given a source or matched by an editor, or has a locked or editor's fact                                         |
| `redirect_target`      | Stands for a venue that was merged into it                                                                                             |
| `other_source`         | Has a fact from any source but its import's provider, a Google reference, or was confirmed by an import of another provider            |
| `changed_since_import` | Had a fact changed after it was created. **Only when hiding a whole import**                                                           |
| `unverifiable`         | Has more references or facts than one check reads. A `hiddenBy` that does not fit its status gives this reason before `unknown_origin` |

- `changed_since_import` reads `updatedAt`, which `writePlace` now sets with every change of a fact. A later import
  that only confirms a venue does not set it, so a monthly refresh does not protect a bad import. One that
  corrects the venue does. An operator can still hide such a venue by its id, because that is a choice about one venue.
- `other_source` and `editorial` hold for both ways of hiding.

**What a hide and a restore write.** A hide sets `status: "hidden"` and `hiddenBy`. A restore sets
`status: "catalog"` and clears `hiddenBy`. Nothing else on the venue changes, and no reference, fact, review, detail or save
is touched. A restore changes a venue only while `hiddenBy` names the operation being restored, so it
never brings back a merged venue, one hidden for another reason, or one that a later operation hid. It never publishes.
What an editor or an import changed in between stays.

**Three kinds of hidden row.** `mergedInto` set: merged. `hiddenBy` set: hidden by an operation, and still a catalog
venue. Neither: a curated place taken off Discover. The code that took every hidden row for a curated one now
asks: `places:curate` refuses a row with `hiddenBy`, and `reconcileVerifiedPair` sends a pair that includes one to
review.

**One operation** (`placeVisibilityOperations`, `placeVisibility.ts`). The states are in
[State machines](state-machines.md).

1. `preview` reads the target in indexed pages and writes nothing. It answers with counts, up to 100 protected venues
   and a `confirmation`: a hash of the target, of every venue with its verdict and last change, and of the newest
   operation on the deployment.
2. `start` needs that confirmation and a reason, and stores the operation as `checking`. The same command
   with the same confirmation gives the same operation, so a lost answer never starts a second one. A used confirmation is refused for
   another target, and once another operation ran.
3. `advance` reads one page in one mutation. While `checking` it only repeats the preview. If the hash differs, the
   operation ends as `stale` and no venue changed. If it agrees, the operation is `running`.
4. While `running`, `advance` tests each venue again, changes it, records the outcome in `placeVisibilityChanges` and
   moves the cursor, all in one mutation. A venue that became protected is skipped with its reason, and one whose facts
   changed after they were checked is skipped as `changed_since_preview`. Preview again to take it.

- **What "changed" compares.** `places.updatedAt` works as the venue's revision: `writePlace` always sets it higher than it was, also for two
  changes in one millisecond or a write whose clock is behind. `checking` stores a row in
  `placeVisibilityChecks` for every eligible venue, with its `updatedAt` if it has one, and `running` changes a venue only while that row exists and the two are equal. So no clock time is compared,
  and a write that overlaps the start is seen.
- **An operation checked before #1325 was deployed** has no rows for venues without an `updatedAt`. It skips them as `changed_since_preview`, so they stay
  visible after a hide and hidden after a restore. Preview again to take them.
- **Paging cannot skip.** An import's venues are read by `by_import_run_id` and a restore's by the recorded changes. Neither
  key changes when a status does.
- **One operation at a time** on a deployment, across all targets. A second `preview` or `start` is refused until the first
  is finished or cancelled. Two operators driving one operation are safe: each call takes the next page.
- **A rollback needs an import that is over,** `completed` or `cancelled`, because both are final. A `running`, `paused`, `failed` or
  `finalizing` import is refused: it could go on and add venues behind the rollback. Cancel it, or finish it.
  A single venue can be hidden while its import is open: the import finds it by its id and leaves it hidden.
- **Cancel keeps what is done.** The venues already hidden stay hidden and can be restored through that operation.

**Later imports.** A hidden venue still answers to its ids and is still a candidate for the matcher, so nothing is created
twice. It gains references and no facts, and no import shows it again. After a restore its facts are as old as
the hide, and the next import of the same or a newer release refreshes them.

**Search and Discover.** `searchCatalog` reads `live` and `catalog` rows, and `inArea` reads `live` ones. So a hidden venue is in neither,
and a restored one is back in search in the same write. `searchCatalog` reads each search index once (`model/catalogSearch.ts`): `live` rows by
`search_folded_name`, `catalog` rows by `search_folded_name_by_city`, and rows without a `searchName` by `search_name`. Convex 1.48.0
joins the filters of two searches on one index in one query, here `live` and `catalog`, which no row matches. The cached answer is then never
refreshed, and a restored venue stayed out of an identical earlier search. While hidden, a venue does not count as a twin when search folds one venue's Apple and Overture rows
together. `reindexPage` removes hidden rows from the map index and never adds a
catalog one.

**Audits.** `placeImports:audit` blocks on a missing import run and on a venue whose `hiddenBy` does not agree with its status and its last
recorded change. `placeVisibility:audit` blocks on a second open operation, a broken target, wrong counts, and orphan or repeated
changes. It reports `lostHides`, a hide undone outside an operation, to look at.

**Cost.** Counted from the code and tested under Convex's transaction limits in `convex-test`, not measured on a real backend. A page is 25 venues, and
at most 100. Besides loading each venue, a hide makes up to five database calls to judge it: its
import run, its selection, a venue merged into it, its ids and its facts. The last two can each read up to 51 rows. A restore makes none of these. For an eligible venue, both a hide and a restore
write a check row while checking, then read it and write the venue and its outcome while running. A venue skipped while running costs one write, its outcome. An operation reads its target twice after the preview, so central Lisbon's 3,116
venues are 125 pages of checking and 125 of hiding. One call drives 50 pages, and the tool calls until the operation ends. The audits have the same ceiling as the
import audit, one action of 10 minutes.

**Limits to know.**

- It undoes visibility only. A fact that an import changed on an older venue stays changed.
- It cannot select by release. Look up the runs with `place-import.mjs status` and hide each one by its id.
- `changed_since_import` cannot tell who changed the fact, only that it changed.
- `changed_since_preview` sees every write through `writePlace`. A fact edited in the dashboard, a new provider id and a new source link do not
  move `updatedAt`, so it does not see them. A hide checks ids and links again itself. A restore does not, and a new preview would restore that venue too.
- Rows without a `searchName` share 160 places in one search, hidden rows included. Every insert sets `searchName`, so only rows from before
  the backfill can lack it.
- An operator who edits `status` in the dashboard goes around all of this. The audits find it.
- The reason is stored as typed. Do not put a person's name or details in it.

**Deploy and rollback.** Three tables, two optional fields and one index on `places`, which has four rows in production. Deploy
before the first production import: a venue imported by older code has no owner. After a revert, keep the tables, both fields
and the index declared once a row has them. Older code leaves hidden venues hidden, but does not set
`updatedAt` and does not know `hiddenBy`. So restore or finish every operation first. If an import ran while the code was reverted,
hide its venues by hand or not at all, because they have no owner either. Keep `model/catalogSearch.ts` and its call in
`searchCatalog` in a revert, or the stale search results come back.

### Phase 3B.4B as built

Phase 3B.4B lets an operator settle an identity review and merge one catalog venue into another. Everything is internal,
nothing schedules it, nothing chooses for the operator, and no venue is deleted. The commands are in
[the runbook](#settle-a-review-or-merge-two-venues).

**Which reviews can be settled.** An open `ambiguous_match`, `provider_conflict` or `incomplete_candidates` from an Overture or
Foursquare import, with a complete record: name, city, point, provider id and release. The operator says one of two things.

- **Existing:** the record is this catalog venue. The venue may be any one, also one the review did not suggest. `placeIds` holds
  at most five suggestions, so `inspect` adds the namesakes within 300 m, `namesakes` pages through every venue of that name, and
  `find` searches by part of a name.
- **New:** the record is a venue that the catalog lacks. It is created as `catalog` from the stored record, with its facts attributed to
  the provider at the record's own release, never at the time of the decision.

The review also stores the country, region and kind of the record, so settling finds the same city as the import did and warns
`different_kind` before a hotel joins a cafe. A review from before these fields has none of them, and gives no such warning, until its area is imported again with a newer release. The same release fills them only while the review
keeps its reason. When several towns of that name still fit, or the name has more than 50 entries in the record's country (or anywhere, when it has none), the preview warns
`several_cities`: a new venue would get the nearest one, or none when there are too many to compare. Import the area again, or check the town before confirming.
There is no warning when the catalog knows only one town of that name and it is the wrong one, so do not settle such an old review as new
before its area is imported again.

A new venue takes the kind of its record. Its street address, other names and exact type come with the next import of its area
from the same provider. Run that import before one from the other provider: otherwise a second record that agrees can still open a
`value_conflict` about the missing details, and the venue keeps waiting for them until an editor settles it. The preview
warns `suggested_elsewhere` when the import suggested a venue that is not a nearby namesake, for example because it holds the
record's second provider id. Look at `suggested` before answering that the record is new.

Everything else is refused, with a reason and what to do next:

| Reason                                                    | Why                                                                                                     |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `already_resolved`, `dismissed`                           | The review is closed                                                                                    |
| `unknown_city`, `value_conflict`                          | It asks about a city or one fact, not about a venue                                                     |
| `possible_duplicate`, `shared_id`                         | Several venues hold the id. Merge them                                                                  |
| `insufficient_record`                                     | The stored record is not complete                                                                       |
| `outdated`                                                | A newer completed import covered the point and did not confirm the record                               |
| `left_out_by_source` (new)                                | The newest release has the record, but the importer leaves it out, for example because it closed        |
| `older_than_venue`                                        | The venue already has facts from a newer release                                                        |
| `held_by_another_venue`, `id_already_held` (new)          | A venue holds the id. An id is never taken from a venue here                                            |
| `secondary_id` (new)                                      | The id only came along with another provider's record                                                   |
| `choose_id`                                               | The venue has another current id of this provider. The operator keeps it or replaces it                 |
| `too_many_references`                                     | The venue already holds 50 ids of this provider                                                         |
| `too_many_namesakes`, `too_far`, `broken_owner`           | It cannot be checked safely, is more than 50 km away, or rests on a broken merge                        |
| `apple_pending`                                           | A suggested, nearby or chosen venue holds anything from Apple. Both answers wait for the Apple decision |
| `live`, `merged`, `hidden_...`, `missing`, `unverifiable` | The chosen venue is not an open catalog venue                                                           |

A decision is one mutation. It writes the reference as `editor`, closes every open identity review of the same id and source, and
stores a row in `placeReviewDecisions`: who was considered, what was chosen, which ids were replaced and why. It changes no
fact of an existing venue. An unknown city on a new venue opens its own `unknown_city` review.

**What later imports do.** They find the id by its reference, so they do not ask again. With a kept id the record's own id is
`retired`: it leads to the venue and refreshes nothing. With a replaced or first id, the next import refreshes the venue. A
decision also covers the point it was made at, and a merge the points of the merged venues, so a record that is far from its chosen venue is not reported as moved until it moves
again. A second provider id on the record is ignored when it belongs to a venue the operator rejected, or when an operator retired it on another venue. A new record is then judged by its own id, name and point, unless it is within 300 m of that venue, of one merged into it, or of a point where the operator accepted that second id. Then it goes to review once, whatever its name. A venue with a point from Apple is never measured, so such a record always goes to review.

An open review now follows its record. When a newer release changes a record that has several open reviews, each of them takes the new
name, city and point together with the release. Before, only one did, and the others showed old values under the new release.
A review about a second provider id also stores the record it came from, in `placeMatchReviews.proposedRef`. Only that record updates, dates or closes it during an import. Another record with the same second id gets its own review, and one answer closes all of them from the same source. When 20 reviews of an id are open, another record only adds its venue to an open one with the same source and reason, and gets its own only if there is none. A second-id review from before this field stays open while any record sends its id, closes when a record resolves with that id, and cannot be settled until its area is imported again, with the same or a newer release.

**Which venues can be merged.** Two unmerged `catalog` venues that nothing hides, at most 50 km apart. The one that goes away is the loser and
the other the survivor. A venue is refused when it, or a venue merged into it, holds an Apple id, category, reference or fact, even
a retired one. A picked, verified or sourced venue is refused on both sides. A loser is also refused when an editor set or locked one of
its facts. When both venues have a current id of one provider, the operator names the one that stays. An id that a third
venue also claims is refused, or stays an open `possible_duplicate` when no reference was ever written for it.

**What a merge writes.** `start` does this in one mutation, so no reader or import sees half of it:

- `mergedInto` and `status: "hidden"` on the loser, and `mergedInto` on every venue already merged into it. One hop is always enough.
- The loser's references and mirrors move to the survivor as `active` or `retired`. An id that was already retired stays retired.
- What the loser's sources already proposed or expired (`placeFieldExpirations`) is carried to the survivor, so an old value cannot come back.
- A row in `placeMerges`, with each id as it was, the redirects, the reason and the confirmation.

Then `advance` works through pages, and stores its place after each one: every open review (100 a page), then the private links of the
loser and its redirects (50 a page). Until it ends, search and imports already see the finished venue. Only
reviews and private links still name the loser, and a link to a merged venue is followed once like any other.

| Review that names the loser                                                     | What happens                                                                                  |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `value_conflict`                                                                | Closed: it was about the loser's facts. One with a deadline is also recorded for the survivor |
| `possible_duplicate`                                                            | Closed when the two were the only holders of the id, also when it did not name the loser      |
| `ambiguous_match`, `provider_conflict`, `incomplete_candidates`, `unknown_city` | Stays open and names the survivor                                                             |

**What a merge leaves alone.** Every fact, lock, deadline, name and `importRunId` of both venues. The survivor does not take the loser's address,
kind, details or other name, so search no longer finds it by the loser's name. The matcher still does.

**Private links.** Only `placeId` changes on a `savePlaceLinks` row. The person's words, pin, correction and `matchedRef` stay. Links of an account that is
being deleted are not touched and only counted. `linksToCheck` counts links whose `matchedRef` does not lead to the survivor, for the later link sync. No output, log or
record names a person or a save. Until [link sync](../plans/save-venue-migration.md#phase-5b-as-built) is switched on, there are none to move.

**Confirmation.** A preview writes nothing and gives a `confirmation` only when nothing blocks. It is a hash of the choice and of the rows
that decide it: the chosen venues with their references and facts, the open reviews, and the venue rows of suggestions and namesakes, but not
the references of those last two. If any of them changed, the write is refused. The same command
with the same confirmation returns the first result, so a lost answer never decides or merges twice.

**One at a time.** Settling and merging wait for an open import of any provider, an open visibility operation and an unfinished merge. An import and
a visibility operation cannot start during a merge. Convex runs the checks and the writes in one transaction.

**With hiding and restoring.** A hidden venue is not merged or chosen: restore it first. A merged venue is never restored or hidden again. A
survivor counts as `redirect_target`, and a venue with an operator's decision as `editorial`, so a rollback of their import leaves both alone.
A venue made by a decision has no `importRunId`, so it cannot be hidden by an operation at all.

**A merge is permanent.** There is no cancel and no undo. What can be recovered: the loser and its facts are still there, and `placeMerges` says which
ids came from it. What cannot: which private links pointed to the loser. Splitting a wrong merge is not built. Until it is, a wrong
merge needs a developer, who must decide by hand where each id belongs.

**Audit.** `placeMerges:audit` blocks on a second open merge, a broken redirect, a merge that is not marked right, a private link left on a merged venue
and a decision without its venue or review. It reports ids that moved on and answers that were asked again, to look at.

**Limits to know.**

- A question can come back when a record brings a second provider id of a venue that was not considered the first time. Answering it again ends it.
- An import by code from before this phase moved a review's release forward also when the record had closed. `left_out_by_source` cannot see that. On a
  catalog imported by older code, import the area again before settling anything as new.
- Reviews that involve an Apple venue stay open until the Apple decision, also when the answer is obvious.
- Two venues that are both editorial cannot be merged.
- A merge with a venue of more than 50 references of one provider, 50 facts, 50 redirects or 200 history rows is refused, and so is one that would leave the survivor above those limits.
- The review sweep reads every open review once per merge: a hundred per step.
- `places:storeCatalog`, the older direct writer, waits for an open merge and never merges away a venue that others were merged into or whose id an operator settled. It sends that pair to review.
- The reason is stored as typed. Do not put a person's name or details in it.
- The rules were tested on `convex-test`. The first 14 steps of the local check also passed on an isolated real backend. Steps 15 and 16 have not run there.

**Deploy and rollback.** Two new tables and four optional fields on an existing one: `placeMatchReviews.proposedRef`, `countryCode`, `region` and `kind`, which every import fills on the reviews it opens or updates. After a revert, keep the fields and both tables declared once a row has them. Older code can change a review without changing these fields, so after deploying this code again, import those areas with a newer release before settling any review.
Finish every open merge first, because older code does not know it is open. References, redirects and closed reviews are
ordinary rows that older code already follows, with one exception: older code asks again about a retired id that an operator settled.

### Phase 3: ingestion, provider matching and enrichment

- **Goal:** fill the catalog from open data and official sources, with provenance, for a first set
  of cities.
- **Scope:** an Overture and Foursquare importer that runs as a scheduled chain of batches; the
  matcher (see "Identity"); `placeFieldSources` and its refresh and expiry crons; `placeDetails`
  from official sites and open data; the matcher's reviews in `placeMatchReviews`; AI drafts of
  details from public pages;
  the vocabulary lists in `model/placeVocab.ts`; `places.cityId` from each record's locality, region
  and point; the first Apple-point expiry run; a read-only coverage audit (below).
- **Non-goals:** publishing anything new to Discover (imports stay `catalog`), Google calls,
  linking saves, any client change.
- **Tables and indexes:** `placeFieldSources`, `placeDetails`.
- **Backend changes:** internal actions and mutations only; fetches through `safeFetch`; imports in
  batches of 100; a patch only when a value changed.
- **Client changes:** none.
- **Dependencies:** Phase 2; the legal answer on Apple §2.3 before the Apple-point match runs.
- **Testing:** source ranking and locks as a property test (no lower source ever replaces a higher
  one, and no locked group changes); importer idempotence (a second run writes nothing); matcher
  examples for branches, renames, moves and splits; expiry deletes exactly what expired.
- **Migration:** the first import per city, then the Apple-point pass under "Provider data".
- **Acceptance:** for each first city, the coverage audit finds a catalog match for at least 95% of
  the venues people saved there, no Apple point is older than 30 days, and the review queue is
  triaged.
- **Measuring coverage before any link exists:** links arrive only in Phase 5, so the 95% is
  measured by an internal, read-only audit in the style of the Phase 1 preview. It reads `savePlaces`
  in pages with each save and its removals, as the preview does, keeps the pins that belong to the
  audited city: a pin stores a point and an optional city name but no country (`placePinsValidator`),
  so the audit runs the whole lookup in [Cities](#cities) on each pin, with its city name and point,
  over every country: it reads `cityNames` by the folded name alone, as Phase 9's planner lookup
  does, so a same-named city across a border is a candidate too. The pin is kept only when the
  lookup resolves it to the audited `cityId`. Each pin therefore resolves to at most one city, and
  enters at most one audit's denominator, whether the other candidate is a nearby town or a city in
  the next country: the nearer centre wins and a tie stays unresolved. Pins within 50 km of the
  audited city's centre that resolve to another city, or to none (no city name, or a tie), are
  reported apart, so they never enter the denominator. Of the pins kept, it takes each distinct Apple id (`excluded` occurrences left out, using
  `saveOccurrences`), and asks whether a catalog row holds it as a ref, or would by the matcher's
  rules if the ref were written; it writes nothing and reports counts only. Denominator: distinct
  saved venues with an Apple id in the city. Numerator: those with exactly one catalog row. Venues
  with no Apple id are reported apart, since no id-only rule can link them. The audit compares Apple
  data with open data, so it runs only after the Apple §2.3 answer; until then the measure is the
  manual sample this design already used (20 Lisbon places, 17 found in Overture).
- **Rollback:** pause the crons; imported rows are `catalog` and show only in search, and
  [Phase 3B.4A](#phase-3b4a-as-built) hides the ones an import created.
- **PR boundaries:** 3A. provenance and refresh; 3B.1. normalization, vocabulary and preview; 3B.2. the
  matcher, city resolution, the importer and `placeDetails`; 3B.3. the Lisbon pilot; 3B.4A. hiding and restoring
  imported venues; 3B.4B. settling identity reviews and merging catalog venues; 3B.4C. a faster matcher; 3B.5. central
  Lisbon in production, if approved; 3C.1, 3C.2 and 3C.4.
  [official websites](../plans/place-enrichment-official.md), one venue or [one city](../plans/place-enrichment-batch.md) at a time; then AI drafts; 3D. the Apple-point pass.
- **User-visible impact:** search finds more places.

### Phase 4: internal dashboard and editorial curation

- **Goal:** editors can review, fix, merge, pick and describe places, and import lists in bulk.
- **Scope:** an internal web dashboard behind staff sign-in; the review queue; edit and lock; merge
  and split; Picks; `placeTexts` and `placeMedia` with upload and moderation; bulk import from a
  file or a Google Maps list, through the matcher.
- **Non-goals:** anything a member of the public sees; guides (Phase 10).
- **Tables and indexes:** `placeTexts`, `placeMedia`.
- **Backend changes:** staff-only functions, each checking a staff role server-side, listed in
  `PUBLIC_ON_PURPOSE` only if they cannot use the auth builders.
- **Client changes:** none in the apps; the dashboard is a new internal web app or a route in
  `apps/web` behind sign-in, which is a decision (see below).
- **Dependencies:** Phase 3.
- **Testing:** role checks on every staff function; merge moves every reference, and a split
  re-resolves every link derived from saves; a locked field survives an import.
- **Migration:** none.
- **Acceptance:** an editor can take a city from import to a reviewed set of Picks without a
  `convex run`.
- **Rollback:** the dashboard writes only through the same helpers as imports; revert the UI.
- **PR boundaries:** 1. staff role and review queue; 2. edit, lock, merge; 3. texts and media; 4. bulk import.
- **User-visible impact:** none until Phase 8 shows the results.

### Phase 5: ongoing saves linked through private links

- **Goal:** every new or changed save keeps `savePlaceLinks` in step, with no visible change.
- **Scope:** `savePlaceLinks` with the account-deletion drain in the same PR; reconcile from
  `model/savePlaces.ts` on every writer; links resolve through `placeProviderRefs`; controls default
  off. Detailed in the [save migration plan](../plans/save-venue-migration.md).
- **Non-goals:** history, any reader switch, any public function.
- **Tables and indexes:** `savePlaceLinks` with `by_item_and_key`, `by_user_and_saved_at`,
  `by_place_and_user` and `by_apple_id_and_resolution`; `placeProviderRefs.by_matched_at` for the
  sweep.
- **Backend changes:** the link writer, its queue of item ids, and a bounded sweep.
- **Client changes:** none.
- **Dependencies:** Phase 2, and the Phase 1 readiness steps.
- **Testing:** `accountDeletion.test.ts` covers the table before any writer is on; replay,
  out-of-order and concurrent-deletion tests; the mapping property tests; a matched link survives
  its ref being retired, and changes only for the three reasons under
  [A link outlives its provider id](#a-link-outlives-its-provider-id).
- **Migration:** none; only new changes are linked.
- **Acceptance:** with sync on in production, a daily audit of linked saves against the mapping shows
  zero differences for two weeks.
- **Rollback:** turn the control off; deletion cleanup stays on.
- **PR boundaries:** 1. table, drain and tests; 2. writer behind a control; 3. sweep and audit.
- **User-visible impact:** none.

### Phase 6: historical migration and rollback rehearsal

- **Goal:** every existing ready save has its links, verified twice.
- **Scope:** the resumable backfill, the reverse audit, the parity reports and a rehearsed rollback,
  as in the migration plan.
- **Non-goals:** switching readers, removing `items` fields.
- **Tables and indexes:** a checkpoint row for the job, nothing else.
- **Backend changes:** internal jobs only.
- **Client changes:** none.
- **Dependencies:** Phase 5 stable.
- **Testing:** a second run writes nothing; the reverse sweep finds no orphan.
- **Migration:** this phase is the migration.
- **Acceptance:** the migration plan's step 4 criteria.
- **Rollback:** pause the backfill and keep every link. Phase 5's writer and the backfill are one
  reconciler that rewrites a save's whole link set from its current state inside the save's own
  mutation, so a backfilled link equals the link Phase 5 would write and nothing tells them apart.
  Deleting by the checkpoint's range would also delete links that Phase 5 wrote for saves made or
  changed during the run, so it is never done. No reader uses links yet; once one does, switching
  it back to the embedded fields comes first. A wrong mapping is fixed by raising `mappingVersion`
  and running the reconciler again, which rewrites or deletes each save's stale links under that
  save's current state, never by range. See the migration plan's "Stop and roll back".
- **PR boundaries:** 1. backfill; 2. audits and parity report.
- **User-visible impact:** none.

### Phase 7: community statistics and ranking

- **Goal:** bucketed counts and city rankings from links and visits.
- **Scope:** `placeStatsQueue`, `placeStats`, the recount job, `placeVisitLinks` with its writer,
  deletion drain and backfill (see [Visits](#visits)), the scores,
  and "Saved by 5+" on a person's own pins. Supersedes step 1 of the social Map plan.
- **Non-goals:** profiles, any list of savers, local popularity.
- **Tables and indexes:** `placeStatsQueue`; `placeStats` with its three indexes;
  `placeVisitLinks` with `by_visit_and_key`, `by_user`, `by_place_and_user` and
  `by_apple_id_and_resolution`.
- **Backend changes:** the queue writes in the link writer and the deletion drain; a daily job.
- **Client changes:** the count on a person's own pins, in a store build.
- **Dependencies:** Phase 6, so counts cover history.
- **Testing:** recount equals a full recomputation for any sequence of saves, deletions and account
  deletions (a property test); no row below the minimum; marking a second branch keeps the first
  branch's link date, a shared list's new branch gets its own date, a backfilled or "visited
  before" link counts as a visitor but in no window until a mark changes that branch, a repeated
  `went` on a shared list dates nothing, and marking a dated branch again keeps its date.
- **Migration:** one full recount.
- **Acceptance:** counts match an offline recount on production.
- **Rollback:** stop the job. Before PR 3 ships, delete `placeStats`; nothing else reads it. After
  it ships, installed builds read the count, so the query that serves it first returns no count for
  every pin, and `placeStats` is deleted only after that deploy.
- **PR boundaries:** 1. queue and job; 2. visits link; 3. the client count.
- **User-visible impact:** "Saved by 5+" on popular pins.

### Phase 8: discovery map and rich place pages

- **Goal:** a map worth opening with no saves, and a full page for every public place.
- **Scope:** our own place page (details, texts, media, open-in-Google button); Picks and charts on
  the Map; the Mapbox map with open-data pins once Phase 3's coverage holds; the second row of chips.
- **Non-goals:** Google live details (a later, separate decision), reviews.
- **Tables and indexes:** none new.
- **Backend changes:** new public queries for the page and the charts; `inArea` gains Picks and
  type filters through the geospatial index's filter keys, as a new function so the old one stays.
- **Client changes:** a store build on iOS with the new features. Before the cutover, an Android
  maintenance build with no new features. It moves to the functions that allow a missing point, and
  loads and shows every copy the last pass can leave without one (saves, trips, plans, visits and
  shared lists), so a place with no open-data match stays in its lists and only its pin is gone.
- **Dependencies:** Phases 3 and 4; Phase 7 for Popular and Trending; the Google legal answer before
  any Google data shows.
- **Testing:** public returns tested for privacy (no link, save or user id); map reads bounded.
- **Migration:** the Apple-point cutover under "Provider data", before the Mapbox build ships.
- **Acceptance:** a new account with no saves sees Picks in its city; the map's reads stay within
  today's budget.
- **Rollback:** the old map and Apple's card stay in old builds; a remote switch hides the new tabs.
- **PR boundaries:** backend page and charts; iOS page; the Mapbox map on iOS; the Android
  compatibility change.
- **User-visible impact:** large: a full Discover experience.

### Phase 9: date and trip plans from the catalog

- **Goal:** Plan a date and Plan a trip work with zero saves, using the catalog.
- **Scope:** candidates from the catalog beside a person's saves, the four-step ranking under
  "Recommendations", hours and visit length in the day planner.
- **Non-goals:** changing an existing planner's `args` or `returns` in place: new arguments come
  through an expand step.
- **Tables and indexes:** none new; the city lookup reads `cityNames` by its folded name alone
  (`by_folded_and_country_code`, without a country).
- **Backend changes:** the planners read catalog candidates; the request parser checks `aiAllowed`.
  A planner needs a `cityId`, and today's planners take only a city name (`makeDatePlan` takes
  `city: v.string()`). So an expand step adds planners that also accept an optional `cityId`, and a
  public city search returns `cities` rows (name, region, country) for the app's picker. A bare name
  resolves only when it is unambiguous: one `cities` row for that spelling in any country, or one
  that the person's own saved pins in that city fall within 50 km of. Otherwise the planner answers
  with the candidate cities and the app asks which one; it never guesses. The existing planners,
  whose returns cannot carry that question, read catalog candidates only when the name resolves, and
  otherwise stay saves-only, as today.
- **Client changes:** a store build to show catalog places as such in a plan, and to ask "which
  Portland?" when a city name is ambiguous.
- **Dependencies:** Phases 3 and 4; Phase 7 improves ranking but is not required.
- **Testing:** planner output with zero saves; "Portland" with no saves asks rather than picks; privacy of a shared plan (no other person's data).
- **Migration:** none.
- **Acceptance:** a plan for a first city with zero saves has every stop open at its time.
- **Rollback:** a control returns the planners to saves only.
- **PR boundaries:** backend candidates; ranking; client.
- **User-visible impact:** plans for people who have not saved anything yet.

### Phase 10: public city guides and community discovery

- **Goal:** editorial guides on the web and in the app, then published tips and reviews.
- **Scope:** `guides` and `guidePlaces` with the dashboard's editor; public guide and place pages on
  the web; later `placeReviews` with moderation, and creator guides.
- **Non-goals:** turning saves or notes into reviews; follows (the social Map plan's step 3).
- **Tables and indexes:** `guides`, `guidePlaces`, `placeReviews`.
- **Backend changes:** public reads for published guides; review writes with moderation and rate
  limits; account deletion drains reviews, contributed media and creator guides by `authorId`
  (with their `guidePlaces`), as under [Account deletion](#account-deletion).
- **Client changes:** web pages in `apps/web`; app screens in store builds.
- **Dependencies:** Phases 4, 7 and 8; the Google directory answer for any page that shows Google
  data.
- **Testing:** unpublished guides never public; a deleted account's reviews, photos and creator
  guides disappear (`accountDeletion.test.ts`).
- **Migration:** none.
- **Acceptance:** guides for the first cities are live and indexed.
- **Rollback:** unpublish; reviews can be hidden by moderation status.
- **PR boundaries:** guides backend; web pages; app pages; reviews.
- **User-visible impact:** guides, and later tips from other people.

## Decisions needed

1. **The Apple-point deadline.** This design committed the first 30-day expiry run by 31 December 2026. It needs Phase 3's open-data match, which cannot be ready by then. Choose: move the date
   (and accept that Apple points are kept longer), or delete Apple points on catalog rows now and
   keep the saves' pins until the match exists. Either way, the last pass first needs the
   point-free contract change described under "Points that came from Apple", and old builds stop showing places
   with no open-data match.
2. **Google's directory clause** before Phase 8 shows Google data, and Apple §2.3 before Phase 3's
   match runs on Apple points (see "Needs legal confirmation").
3. **First cities** for Phases 3 and 4, and their `cities` rows.
4. **Where the dashboard lives**: a route in `apps/web` behind staff sign-in, or a separate internal
   app.
5. **`MIN_SAVERS`** (5 here, as in the social Map plan) and the account-age bar for counting.
6. **Whether to ever use OpenStreetMap data**, given ODbL share-alike.
7. **Whether published reviews carry a reaction** (loved, liked, not for me) or nothing; this design
   proposes no star ratings, because sparse ratings mislead more than they help.

## Requirements check

Each requirement under [Goal](#goal), and each behaviour that exists today, against what carries it
in this design:

| Requirement                                   | Carried by                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Discovery map, nearby suggestions             | `places.status`, the geospatial index (`inArea`), `by_city_id_and_type`                                            |
| Shelvr Picks, popular, trending, hidden gems  | `pickedAt` (`by_city_id_and_picked_at`), `placeStats` by `cityId`, the hidden-gem rule                             |
| A full page per place                         | `placeDetails`, `placeTexts`, `placeMedia`, bucketed `placeStats`, `guidePlaces` `by_place`                        |
| Links from saves                              | `savePlaceLinks`, kept across provider changes                                                                     |
| Plans with no saves                           | catalog candidates by `cityId` and type, `hours` and `visitMinutes`; the Phase 9 city picker for an ambiguous name |
| Editorial guides and public city pages        | `guides` and `guidePlaces` by `cityId`; `cities.slug` for the path                                                 |
| Dashboard and bulk import                     | `placeMatchReviews`, locks in `placeFieldSources`, `setProviderRef`, the matcher                                   |
| Published tips, reviews, creator guides       | `placeReviews`; `guides` with `authorId`                                                                           |
| Saves, corrections and removals work as today | `items` and `savePlaces` stay authoritative; links are private and copy the save's own name and pin                |
| Passport and "We went" work as today          | `placeVisits` unchanged; `placeVisitLinks` derived per branch                                                      |
| Shared lists, trips and date plans            | their copies unchanged until the point-free expand step at the Apple cutover                                       |
| Account deletion                              | an owner index on every table that names a person (see [Account deletion](#account-deletion))                      |
| AI permission                                 | no save content reaches the catalog; declined accounts count for nothing; request parsing checks `aiAllowed`       |
| Installed apps keep working                   | public returns stay closed; `appleId` and `overtureId` mirrors stay; `places.city` stays a string                  |

## The earlier objections

"The larger design, and why not now" in [places.md](places.md) rejected a shared catalog for eight
reasons. Each one is a constraint on this design:

| Objection                                       | Answer                                                                                                      |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 1. The catalog would hold personal data         | Rule 1. `places` takes only provider data and our curation.                                                 |
| 2. One city per person per place is wrong       | The city lives on each `savePlaceLinks` row, per save.                                                      |
| 3. One removal time loses today's removal rules | `placeRemovals` and its matching stay. The `places` link becomes one more way to match.                     |
| 4. Unmatched places have no safe identity       | An unmatched place has no `places` row, only a `savePlaceLinks` row without a link.                         |
| 5. The rollout has two sources of truth         | Readers move one at a time, each behind a parity check. The embedded fields stay until a separate decision. |
| 6. Every save writes a popular place's row      | Rule 3, and counts come from a scheduled job.                                                               |
| 7. The first model guess becomes everyone's     | The model's category and cuisine stay on `savePlaceLinks`. `places` takes the provider's category.          |
| 8. Late writes after the account deletion drain | Rule 7.                                                                                                     |

## Open questions

- **How "We went" matches** is now designed under [Visits](#visits): today's matching by name and
  point stays, and each branch gains a private link. What is still open is whether Passport should
  ever read the links, for example to join two marks of one venue made under different names.
- **Apple's daily quota.** Saves share 25,000 Server API and MapKit JS calls a day per team until the
  Mapbox map ships and Apple drops out.
- **Matching** an Overture place to its Google id, and what to do when the two disagree on the
  point or Google finds a different venue.
- **Which 60 types.** The Lisbon counts above are a first cut; a second city should confirm them.
- **Timezones.** The point gives the zone, but no lookup table is in the repository yet. Phase 3
  picks one, preferably as data rather than a dependency.
- **Corner.** The reference pages were not observed (see "Reference product"). Check the assumptions
  there before Phase 8's design.

## Runbooks

### Shared search rollout

Deploy the catalog backend before shipping the Swift search client in PR #911. Run
`places:backfillSearchName` with `{"cursor":null}` on the target deployment and wait for
`places_search_names_backfilled` with `done: true`. The job fills the folded search index
for existing places in batches and can be restarted. During the rollout, search also reads
the raw-name index for rows awaiting backfill. Discover remains limited to curated rows.

### Search catalog import

Download a bounded city area from the official Overture places release. Prepare a batch file and inspect it before any database write.

```sh
overturemaps download --bbox=-122.4105,37.7827,-122.4050,37.7880 -f geojson --type=place -r 2026-12-16.0 -o /tmp/shelvr-venues.geojson
node tools/prepare-catalog-import.mjs /tmp/shelvr-venues.geojson 'San Francisco' 2026-12-16.0 > /tmp/shelvr-catalog-batches.jsonl
```

Each line can be passed as JSON arguments to the internal `places:storeCatalog` mutation through `convex run` from `apps/backend`, using an explicitly selected deployment. The result is `{added, existing, conflicts}`. A record inside an area that a newer completed import covered counts in `stale` and changes nothing. A record whose ids belong to another venue no longer fails the batch: it changes nothing, opens a `placeMatchReviews` row, and counts in `conflicts`. Read the open reviews before importing the next area. The release is required, and it must be the one downloaded, because it dates every fact in the batch. A batch holds at most 100 places, and a place with an `appleId` counts twice. The importer accepts venues whose record says `open` in the named locality with a supported category and recognized license. It emits public venue facts and stable IDs only. Search-only imports are separate from the editor-picked Discover feed. Keep the [Overture Places attributions and license notices](https://docs.overturemaps.org/attribution/#places) with the dataset.

The `open` rule and the exact locality name leave very little. In central Lisbon, 99% of Overture's
records state no operating status and the city is spelled several ways, so this tool keeps 41 of 10,616.
[Import open data](#import-open-data) replaces it.

### Preview an open-data import

This reads a downloaded file and the selected deployment, and writes to neither. Node 22.18 or later is
needed, because the tool runs the backend's own normalization code.

1. Choose a release from the [Overture calendar](https://docs.overturemaps.org/release-calendar/) and
   download one bounded area outside the repository:

   ```sh
   overturemaps download --bbox=-9.155,38.706,-9.125,38.722 -f geojsonseq --type=place -r 2026-12-16.0 -o ~/shelvr-data/lisbon.geojsonl
   ```

2. Prepare it. The directory must not exist yet:

   ```sh
   node tools/place-import.mjs prepare overture 2026-12-16.0 ~/shelvr-data/lisbon.geojsonl ~/shelvr-data/lisbon-prepared --coverage=-9.155,38.706,-9.125,38.722
   ```

   It writes `batches.jsonl`, with at most 100 records and about 100 KB a line, and then `manifest.json`. A directory
   without a manifest is an interrupted run: delete it and start again. Read `rejected` and
   `unsupportedTypes` first. A type you expected to import belongs in `model/placeVocab.ts`. `kept` are the
   records to import. `skipped` are rows that were left out and are sent as an id alone. `unidentified`
   are rows without a usable id, or Overture rows without readable `sources`
   (`keptUnidentified` of these have accepted licences and are among the `kept`): with one of those the import still runs, and dismisses no review.

3. If the deployment ever ran a Phase 3A catalog import, finish the
   [Release time backfill](#release-time-backfill) there first. Without it, the preview counts those
   venues' facts as `fields.stale`.
4. Preview it. `convex run` uses the development deployment in `apps/backend/.env.local`, which must already have this code:

   ```sh
   node tools/place-import.mjs preview ~/shelvr-data/lisbon-prepared
   ```

   It prints one report of counts, with no venue names. It exits 1 when `status` is `incomplete`. If a
   batch failed, `failedBatch` names it, even when the batches before it already add up to the manifest.
   A batch fails when its line is not valid JSON, the query fails, the answer counts a different number of
   records, or the manifest lists fewer batches. When lines are missing there is no `failedBatch`, and
   `batchesRead` is lower than `dataset.batches`. Fix the cause and run the whole preview again.
   `complete` means every batch was read. It does not mean the import is ready.

5. Read the report. It is also stored as `preview.json` in the directory, and an import needs it.
   - `readiness.ready` says whether an import may start. `readiness.blocking` says why not: a record the
     backend calls invalid, or a `dataset.` problem. Those are exactly the problems `validate` finds,
     because the preview runs the same check first, and `start` and `resume` run it again. A missing
     count or an unread batch blocks too. `status` can be `complete` while `ready` is false.
   - `readiness.investigate` never blocks. Each of these records becomes a review or is skipped by
     itself, and the rest of the import goes on. Read the counts before you start all the same.
   - `venues.created`, `matched` and `existing` are new venues, venues found by the matcher or by a
     Foursquare id, and venues found by the record's own id. `venues.conflict` are ids that disagree.
     `venues.needsReview` is `matching.ambiguousMatches` plus `matching.incompleteCandidates`.
     `venues.outdated` is older than a release we already took. `venues.retiredRef` names a venue only
     by an id we retired. `closed`, `low_confidence` and `no_locality` may not create a venue.
   - `matching.unknownCities` are venues that would be stored without a `cityId`. Seed the city first
     if the number is large.
   - `changes.updated` and `unchanged` count the venues we hold. `fields` counts their field groups:
     `locked` is protected by an editor, `weakerSource` by a stronger source, and `conflict` opens a
     review.
   - Every section in `exact` equals what the import will count if nothing else writes in between.
     `cost` is an estimate: reads are measured on the preview, writes and inserted bytes are counted
     without indexes.

Batches are previewed in order, and each one sees what the earlier ones would have written. They are
separate queries, so another writer can still come between them. Preview again after any import. For a Foursquare file, pass `foursquare`, a release such as `2026-12-17`
and one JSON row a line with the [documented columns](https://docs.foursquare.com/data-products/docs/places-os-data-schema).

### Import open data

Everything here is internal and run by an operator. Nothing schedules it, and it publishes nothing:
every new venue is `catalog`, which shows in search and not on Discover. **No import has run on
production.** The Lisbon pilot says what has to be true first, in its
[rollout recommendation](../reports/lisbon-catalog-pilot.md#19-production-rollout-recommendation).

Before the first import on a deployment: run `places:backfillSearchName` with `{"cursor":null}` if a venue
has no search name, which the preview and `start` refuse, finish the
[Release time backfill](#release-time-backfill) if it ever ran a Phase 3A import, and seed the cities
of the area with `cityIdentity:seedCity`. A venue in a city we do not hold is still stored, without a
`cityId` and with an `unknown_city` review.

1. Download one area and prepare it with the box you downloaded. The box is what the import claims to
   have read completely, so never pass a larger one:

   ```sh
   node tools/place-import.mjs prepare overture 2026-12-16.0 ~/shelvr-data/lisbon.geojsonl ~/shelvr-data/lisbon-prepared --coverage=-9.155,38.706,-9.125,38.722
   ```

2. `validate` checks the files offline: the release, the coverage, the checksum, the counts, every
   record, and that no source row was unreadable. `inspect` prints the manifest and the last preview.

   ```sh
   node tools/place-import.mjs validate ~/shelvr-data/lisbon-prepared
   ```

3. Preview, and read the report as described above.

   ```sh
   node tools/place-import.mjs preview ~/shelvr-data/lisbon-prepared
   ```

4. Start. It refuses unless the last preview was ready, for this same data, on this same deployment.

   ```sh
   node tools/place-import.mjs start ~/shelvr-data/lisbon-prepared
   ```

   It prints the finished run. Its `counts` should equal the preview's.

5. Audit. Both parts must be `ready`. It reads the whole catalog in one Convex action, which may run for
   10 minutes. In the Lisbon pilot 9,584 venues took 77 seconds, so expect it to stop finishing at about
   75,000 venues.

   ```sh
   node tools/place-import.mjs audit
   ```

Preview once more: `cost.projectedWrites` should be close to zero. The second run can settle a record
that waited for a change later in the same file.

| Command                   | What it does                                                              |
| ------------------------- | ------------------------------------------------------------------------- |
| `status [run id]`         | The last ten runs, or one: state, checkpoint, counts and failure          |
| `pause <run id>`          | Stops after the batch in progress. The tool that was sending exits with 3 |
| `resume <directory> <id>` | Checks the data against the run's checksum and goes on from there         |
| `finish <run id>`         | Ends a `finalizing` run without the prepared directory                    |
| `cancel <run id>`         | Ends the run for good. Venues it already wrote stay, and no review closes |

`pause` and `cancel` are refused once a run is `finalizing`: all its data is in, and only old reviews are
being closed. `resume` it instead, or `finish` it if the prepared directory is gone.

Exit codes: 0 done, 1 failed, incomplete or still finalizing, 2 wrong usage, 3 paused or cancelled.

**Which deployment.** The one `apps/backend` is configured for. Production needs `--prod`, and `start`,
`resume`, `finish`, `pause` and `cancel` there also need `--confirm-production`. If the shell or the env file
already points at production, every command refuses until `--prod` is given. A deploy key wins over the
configured deployment, as it does in Convex, whether it is `CONVEX_DEPLOY_KEY` or
`CONVEX_DEPLOYMENT_TOKEN`. A preview counts only for the deployment it ran on. A self-hosted
deployment is refused.

**When something fails.**

- A batch that fails three times stops the run as `failed` with its number. The failed call wrote
  nothing, and earlier calls for the same batch stay, because the checkpoint counts them. Fix the cause and `resume`. If the batch was written and only its answer was lost, the tool
  goes on instead.
- If the tool stops while a run is `finalizing`, the run stays so. `status` shows the failure if the tool could
  still report it, but not if the tool or the machine died. In both cases `resume` or `finish` closes the rest. There is nothing to undo.
- If the tool or the machine dies, the run stays `running`. `resume` it: a batch that was already
  written is recognized and not written twice.
- If the data changed, `resume` refuses. Restore the prepared directory, or `cancel`, prepare a new one
  and start again. Venues are found by their ids, so nothing is created twice.
- A second import of the same provider is refused while one is open.

**Undo.** There is no command that removes an import, because later edits, saves and imports may rest on
its venues. An open run has to end first: `cancel` it, or `finish` one that is `finalizing`. Then [hide what it created](#hide-and-restore-imported-venues). The venues of one import are
those whose `importRunId` is that run.

### Hide and restore imported venues

Everything here is internal and run by an operator. It uses the deployment that `apps/backend` is configured for, and
prints it as `target`. Production needs `--prod`, and `hide`, `restore`, `resume` and `cancel` there also need
`--confirm-production`. The tool never adds either flag. [Phase 3B.4A](#phase-3b4a-as-built) explains the rules.

**Hide a whole import.** Find the run, and check that it is `completed` or `cancelled`:

```sh
node tools/place-import.mjs status
```

```sh
node tools/place-visibility.mjs preview hide run <import run id>
```

Read `venues`, `eligible` and `planned`, which counts each reason. `protected` lists the first 100 venues that stay. Then pass the
printed `confirmation`:

```sh
node tools/place-visibility.mjs hide run <import run id> --confirm=<confirmation> --reason="Wrong area imported"
```

**Hide chosen venues,** from 1 to 100 ids at a time:

```sh
node tools/place-visibility.mjs preview hide venues <venue id> <venue id>
```

```sh
node tools/place-visibility.mjs hide venues <venue id> <venue id> --confirm=<confirmation> --reason="Duplicate"
```

An id that does not exist gives no confirmation. Remove it and preview again.

**Restore** what one operation hid, or only some of it by adding venue ids:

```sh
node tools/place-visibility.mjs preview restore <operation id>
```

```sh
node tools/place-visibility.mjs restore <operation id> --confirm=<confirmation> --reason="Import was right"
```

**Look and recover:**

| Command                   | What it does                                                                                        |
| ------------------------- | --------------------------------------------------------------------------------------------------- |
| `status [operation id]`   | The last ten operations, or one: state, reason, counts, and how many of its venues were restored    |
| `run <import run id>`     | The last ten operations that hid that import                                                        |
| `restores <operation id>` | The last ten operations that restored that one                                                      |
| `results <operation id>`  | Each venue and its outcome, 100 at a time. `--outcome=live` for one reason, `--cursor` for the next |
| `venue <venue id>`        | Status, the import that created it, what hides it now, and its last 20 changes with their reasons   |
| `resume <operation id>`   | Goes on after the tool or the network stopped                                                       |
| `cancel <operation id>`   | Ends an open operation. What it already changed stays                                               |
| `audit`                   | The visibility, import and reference audits                                                         |

Exit codes: 0 done, 1 failed or nothing to confirm, 2 wrong usage, 3 stale, cancelled or still open.

**When something stops.**

- `status` says `checking` or `running` and `updatedAt` is old: the operation was interrupted. `resume` it, or `cancel` it. Nothing else can start
  until one of these is done. `cancel` during `checking` changed no venue.
- The state is `stale`: something changed after the preview, and no venue was touched. Preview again and read what differs.
- `eligible` is higher than `changed` after `completed`: venues became protected while it ran. `results` names them.
- A wrong hide: restore that operation.

After every hide or restore, run `audit`, and search the app for one venue that should be gone and one that should not.

### Settle a review or merge two venues

Everything here is internal and run by an operator, from the repository root. It uses the deployment that `apps/backend` is configured for, and
prints it as `target`. Production needs `--prod`, and `settle`, `merge` and `resume` there also need
`--confirm-production`. [Phase 3B.4B](#phase-3b4b-as-built) explains the rules. **A merge cannot be undone.**

**Settle a review.** List the open ones, 100 at a time. `--reason=ambiguous_match` shows one kind, and `--cursor=` the next page:

```sh
node tools/place-identity.mjs reviews
```

```sh
node tools/place-identity.mjs review <review id>
```

Read `blocks` first: each has a reason and what to do. Then compare `suggested` and `sameNameNearby` with the record, and its `kind` with theirs. When `mayBePartial` is true, look
further than the suggestions:

```sh
node tools/place-identity.mjs namesakes <review id>
```

```sh
node tools/place-identity.mjs find "part of a name"
```

If the record is a venue in the catalog, preview that. Add `--id=keep` or `--id=replace` when the preview asks with `choose_id`. `keep` is the safe answer when
both ids are still in the source:

```sh
node tools/place-identity.mjs preview existing <review id> <venue id> --id=keep
```

```sh
node tools/place-identity.mjs settle existing <review id> <venue id> --id=keep --confirm=<confirmation> --reason="Same cafe, listed twice"
```

If it is a different venue that the catalog lacks:

```sh
node tools/place-identity.mjs preview new <review id>
```

```sh
node tools/place-identity.mjs settle new <review id> --confirm=<confirmation> --reason="Second branch of the chain"
```

**Merge two venues.** The first venue goes away and the second stays:

```sh
node tools/place-identity.mjs preview merge <venue id> into <venue id>
```

Read `warnings`: `far_apart`, `different_kind` and `different_city` mean that this may not be one venue. For each row in `collisions`, choose the id that stays and preview
again with it. Then pass the same choice with the `confirmation`:

```sh
node tools/place-identity.mjs preview merge <venue id> into <venue id> --keep=overture:<id>
```

```sh
node tools/place-identity.mjs merge <venue id> into <venue id> --keep=overture:<id> --confirm=<confirmation> --reason="One castle, two languages"
```

**Look and recover:**

| Command             | What it does                                                  |
| ------------------- | ------------------------------------------------------------- |
| `status [merge id]` | The last ten merges, or one: state, ids, redirects and counts |
| `venue <venue id>`  | The merges and decisions of one venue, with their reasons     |
| `resume <merge id>` | Goes on after the tool or the network stopped                 |
| `audit`             | The identity, visibility, import and reference audits         |

Exit codes: 0 done, 1 failed, stopped, refused or nothing to confirm, 2 wrong usage. After a 1 from `merge` or `resume`, check `status`.

**When something stops.**

- `Preview again`: something that the preview checked has changed. Nothing was written. Read the new preview.
- `status` says `reviews` or `links`: the merge was interrupted. `resume` it. Imports, hides, decisions and other merges wait until it ends. It cannot be cancelled.
- The answer was lost: run the same command again with the same confirmation. It returns the first result.
- A wrong decision: `existing` cannot be taken back here. If a wrong `new` made a duplicate, merge it away.
- A wrong merge: stop, and do not import the area again. Note the merge id and ask a developer.

After every session, run `audit`, and search the app for one venue that should be gone and the one that replaced it.

### Check reviews and merges on a local backend

`tools/verify-place-identity.mjs` runs the workflow on synthetic venues against a real, empty, local Convex backend: duplicates, a crowded name,
four live Apple venues and 70 private links. It refuses any deployment that is not local before it writes anything, and one
that already holds rows. Set up a new checkout and backend as in [Check an import on a local backend](#check-an-import-on-a-local-backend), up to
and including `export CONVEX_AGENT_MODE=anonymous` in the second terminal. Do not reuse the backend of another check. Clear any deploy key first:

```sh
unset CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT_TOKEN CONVEX_DEPLOYMENT CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY
```

```sh
node ../../tools/verify-place-identity.mjs
```

Expected: sixteen numbered lines, then `The place identity workflow passed`, and exit code 0. It failed if it prints `FAILED:` or
stops before line 16. CI runs the same steps on `convex-test`, which has no concurrent transactions and no real search index.

### Check hide and restore on a local backend

`tools/verify-place-visibility.mjs` runs the workflow on synthetic venues against a real, empty, local Convex backend: 231 imported
venues, four live ones and one save. It refuses any deployment that is not local before it writes anything. Set up a new checkout and backend as in
[Check an import on a local backend](#check-an-import-on-a-local-backend), up to and including `export CONVEX_AGENT_MODE=anonymous` in the
second terminal. A backend that already ran the import check is not empty, so do not reuse it. Clear any deploy key first:

```sh
unset CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT_TOKEN CONVEX_DEPLOYMENT CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY
```

```sh
node ../../tools/verify-place-visibility.mjs
```

Expected: fifteen numbered lines, then `The place visibility workflow passed`, and exit code 0. It failed if it prints `FAILED:` or
stops before line 15. CI runs the same steps on `convex-test`, which has no concurrent transactions and no real search index.

### Check an import on a local backend

`tools/verify-place-import.mjs` runs the whole workflow on synthetic venues against a real, empty,
local Convex backend. It refuses any deployment that is not local, and one that already holds places.
The same steps run in CI on `convex-test`, which is not a real backend: it has no concurrent
transactions and no real search index. Use a separate checkout, so your own `.env.local` stays as it is:

```sh
git fetch origin
```

```sh
git worktree add ../shelvr-import-check <commit>
```

```sh
cd ../shelvr-import-check && pnpm install --frozen-lockfile
```

```sh
cd apps/backend && export CONVEX_AGENT_MODE=anonymous
```

```sh
pnpm exec convex init && pnpm exec convex env set GOOGLE_GENERATIVE_AI_API_KEY unused-on-this-backend
```

Start the backend in this terminal and leave it running. `convex dev --once` is not enough: the local
backend stops when that command exits, and the check then cannot read its tables.

```sh
pnpm exec convex dev
```

When it says that the functions are ready, open a second terminal in the same `apps/backend` directory of
the check's own checkout:

```sh
export CONVEX_AGENT_MODE=anonymous
```

```sh
node ../../tools/verify-place-import.mjs
```

`apps/backend/.env.local` must now name an `anonymous:` or `local:` deployment. The script needs no
account, no provider key and no network beyond the download of the local backend. Stop the first terminal
with Ctrl+C when the check has ended.

Expected: sixteen numbered lines, then `The place import workflow passed`, and exit code 0. The steps are:
an empty deployment; three cities and a dataset; a preview that writes nothing; an import with exactly
the previewed counts; two clean audits; the same dataset again; no row changed by it; an older release;
nothing newer changed; a second dataset interrupted after its first batch, with one lost answer, that
refuses other data and then resumes; the same result as the uninterrupted one; a file with an unreadable
row that is never ready; a rejected row whose review stays; a cleanup that stops halfway, refuses `cancel`
and then finishes; a venue of another country at the same point that goes to review; and every venue
`catalog`.

It failed if it prints `FAILED:`, exits with 1, or stops before line 16. The last numbered line is the
last step that passed. Remove the checkout and its backend before trying again:

```sh
cd ../../../shelvr && git worktree remove --force ../shelvr-import-check
```

### Provider reference backfill

Phase 2B's backfill gives every `appleId` and `overtureId` held by one surviving venue an active
ref, and every id held by more than one a `possible_duplicate` review. It reads and writes only
`places`, `placeProviderRefs` and `placeMatchReviews`: never a save, `savePlaces` or a user row. It
changes no name, point, status or visibility. It clears a mirror only on a merged row whose id
moved to its target, and before Phase 2B no writer merged rows.

Order: deploy the Phase 2B backend through the normal pipeline, then from `apps/backend`:

1. Dry run. It writes nothing and returns `{scanComplete, pages, counts}`:
   `pnpm exec convex run --prod placeRefs:dryRun '{}'`
2. Stop if `scanComplete` is false (its log line's `scanStopped` says why, and only `pages` means raise `maxPages`) or `brokenOwners` or `conflicts` is not
   zero: those need an editor, not a backfill. `invalidIds` counts mirrors that are empty, padded
   with spaces or over 200 characters; they never get a ref, and an editor corrects them. Otherwise `refsActive + refsRetired` is the number
   of refs the backfill will write and `reviewsNew` the number of reviews.
3. Audit before, to keep the starting numbers:
   `pnpm exec convex run --prod placeRefs:audit '{}'`. `readiness.ready` is false here, with
   `places.uniqueIdsWithoutRef` blocking.
4. Backfill, one page of 25 venues per scheduled mutation:
   `pnpm exec convex run --prod placeRefs:backfillPage '{"cursor":null}'`. Each page logs
   `place_refs_backfilled` with its counts, `done`, `paused` and, until done, `cursor`. To run a
   bounded number of pages, pass `"pages": 10`; the job pauses after that many, and the last log
   line's `cursor` resumes it: `'{"cursor":"<cursor>"}'`. A page is one transaction, so a crash or
   a cancelled job leaves no partial page, and a restart from any cursor, or from `null`, writes
   nothing that is already right.
5. Audit after: `pnpm exec convex run --prod placeRefs:audit '{}'`.
6. Run the dry run again: every write counter is zero.

**Success.** The final audit has `scanComplete: true` and `readiness.ready: true`: zero
`uniqueIdsWithoutRef`, mirror mismatches, orphan or duplicate ref rows, broken merges and shared ids
without a review: every id two venues share has an open review, and the venues keep their ids
and stay on Discover until an editor merges them. A `readiness.investigate` entry does not block, but needs a look.

**Stop and investigate** if a page fails twice, if `conflicts` or `brokenOwners` is not zero, or if
the audit after lists anything under `readiness.blocking`. The audit reports counts only; a
read-only query on the dashboard finds the rows.

**Rollback.** No reader outside the catalog uses refs yet, and the mirrors keep their values, so
stopping the job is enough. Do not revert the schema: once a row exists, both tables must stay
declared (see "A table field is a one-way door" in `AGENTS.md`). To back the code out, revert the
writers to the mirror-only versions and keep `placeProviderRefs` and `placeMatchReviews` in
`schema.ts`; delete their rows in the dashboard only if they must go, then drop the declarations. The old
`reconcileVerifiedPair` deletes the catalog row of a pair, so a mirror-only revert can leave refs
on a deleted place. Before rolling forward again, run the audit and delete every ref row it counts
in `refs.orphanRefs`: an import of such an id otherwise becomes a `provider_conflict` review, and
the audit stays not ready.

### Release time backfill

Run this once on each deployment that ran a Phase 3A catalog import, before its first preview or import
with a `release`. Until it runs, those venues are wrong in both directions: an older release can change them,
and their facts refuse a newer one. It reads `places`, and changes only times: `newestRelease` on
Overture references, `observedAt` on Overture rows of `placeFieldSources` and `placeFieldExpirations`,
and `proposedObservedAt` on open Overture proposals. Production held no Overture reference on
21 December 2026, so it should change nothing there.

1. Finish the [Provider reference backfill](#provider-reference-backfill) first. A venue whose Overture
   id has no reference has nowhere to store a release. If that backfill writes a reference later, run
   this one again.
2. In the dashboard, look for `overture` rows in `placeProviderRefs`, `placeFieldSources` and
   `placeFieldExpirations`. If there are any, take a snapshot export: the old times are overwritten, and
   nothing else keeps them.
3. From `apps/backend`, for the development deployment:
   `pnpm exec convex run placeProvenance:backfillReleases '{"cursor":null}'`. Add `--prod` after `run`
   only for production. Each page of 25
   venues logs `place_releases_backfilled` with the `references`, `facts` and `proposals` it changed,
   `done` and, until done, `cursor`. A page is one transaction, so a restart is safe.
4. The command returns after the first page and the rest run on their own. Wait for the log line with
   `done: true` before the next step, and before any preview or import with a `release`.
5. Run it again and wait for `done: true`. Every count is zero.
6. Import the newest release first. Inside the 60 days the backfill cannot tell which release Phase 3A
   read, so an older one sent first would replace its facts.

Do not run it after sending Overture facts by hand with a clock time: it cannot tell them from Phase 3A
rows, and would date them 60 days back. An import that ran in the first second after midnight UTC looks
like a release of that day. Its venues refuse any release dated before that stored time, even one from
the same day, and accept any from then on.
