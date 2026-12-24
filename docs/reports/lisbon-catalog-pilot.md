# Lisbon catalog pilot (Phase 3B.3)

The first real dataset through Shelvr's place importer: Overture Maps places for central Lisbon, imported
into an isolated local Convex backend on 23 December 2026. Nothing was written to production or to the
shared development deployment. All code ran at `e02c95a31ea18cfa4b00a206a3d1f1a6c2a56d8c`, unchanged.

How to read the numbers:

- **Measured** means it happened on that local backend. **Projected** means it was calculated from measured
  numbers, and is labelled so.
- **Central** is the box `-9.155,38.706,-9.125,38.722`. **Wider box** is
  `-9.2298,38.6913,-9.0863,38.7968`, a rectangle around the municipality. It also holds parts of Odivelas,
  Amadora, Loures and Oeiras, and we did not test it against the municipal boundary. Neither is "all of Lisbon".
- Judgements about whether a category or a duplicate is right were made by one AI reviewer from the
  source's name, address, phone and website. Nobody visited or called a venue.

## 1. Executive summary

**Verdict: the importer works, but do not import into production yet. First we need a tested way to hide
imported venues and to settle reviews, because neither exists. The data is not ready to recommend places from.** The import did exactly what its preview said, twice, and survived every
interruption. What it produces is a map of venues with a name, a point, an address and a category. It has
no opening hours, price, photos, atmosphere or measure of quality.

| Question                                     | Answer                                                                                                                                                                                                                                          |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How many useful venues?                      | 3,116 from 10,616 source rows in central Lisbon. 9,584 from 53,157 in the wider box                                                                                                                                                             |
| Are they classified correctly?               | In a sample of 180: 161 right (89%), 10 doubtful (6%), 9 wrong (5%). Worst: landmarks, parks, activities                                                                                                                                        |
| Are there duplicates or ambiguous matches?   | Yes, few that we can prove. 28 records went to a person instead of in; 17 of those are duplicates. Among the imported, the clearest cases are landmarks stored again under other names and languages, one of them 8 times                       |
| What do we know about each venue?            | Name, point, category and country: 100%. City 99.5%, address 98%, postcode 97.5%. Cuisine 15.5%, open or closed 0.9%. Hours, price, features, photos: 0%                                                                                        |
| How many support discovery, dates and trips? | As pins and category lists: all 3,116. As recommendations: none without more data                                                                                                                                                               |
| What did it cost?                            | 266 seconds, 164,475 documents read, 18,875 written, 38 MB of local database                                                                                                                                                                    |
| Is it safe to repeat, stop and refresh?      | Yes. A repeat changed no catalog row. Kill, pause, cancel, changed data and an older real release all behaved                                                                                                                                   |
| What is missing?                             | Hours, price, quality, photos and features; well-known places the source types oddly or rates low; anything Foursquare alone knows                                                                                                              |
| Ready for a controlled production rollout?   | Not yet. The importer is. Central Lisbon as `catalog` rows, which show in search but not on Discover, can follow once the conditions in [section 19](#19-production-rollout-recommendation) are met. Not for Discover, date or trip suggestions |

Not measured: the share of people's saved venues that the catalog holds. The design's target is 95%. Measuring
it needs production saves, which this phase may not read.

## 2. Dataset release, provider and coverage

| Item               | Central, current        | Central, previous | Wider box, current |
| ------------------ | ----------------------- | ----------------- | ------------------ |
| Provider and theme | Overture Maps, `places` | same              | same               |
| Release            | `2026-12-16.0`          | `2026-11-18.0`    | `2026-12-16.0`     |
| Downloaded         | 23 December 2026        | 23 December 2026  | 23 December 2026   |
| Format             | GeoJSON text sequence   | same              | same               |
| Rows               | 10,616                  | 9,237             | 53,157             |
| Size               | 12,511,178 bytes        | 11,608,000 bytes  | 63,554,590 bytes   |

SHA-256 of each raw file:

- Central, current: `6e272b273a1fe735649e051453d69552fd83f69e351fa653d4f5138a97d71207`
- Central, previous: `6b6eba0efe4f5784e93f299d662bce0e179284bb669bd2fd1c00dd5a8e22485c`
- Wider box, current: `05888ae5e7792a8e28b253c8c452fe1862f794a8d487928865972583ccb0058e`

Checksum of each prepared dataset, from its `manifest.json`:

- Central, current: `cdb23e7e8ecfb6e29066120d74c6247f7202a12f9d136a7dc4c063b419e9ab35`
- Central, previous: `4efdc1696d0f70ab83af5a1e7e21be9ebd7848406880713e042a0964f10e550b`
- Wider box, current: `0358ab91a465fa8be873be518642d8d46c0587ceeb434b8195fd42156e504f26`

Both releases are real. They were the only two that Overture still offered on that day.

| Source of the row | Licence             | Central rows | Share | Wider box |
| ----------------- | ------------------- | -----------: | ----: | --------: |
| Meta              | CDLA-Permissive-2.0 |        8,378 | 78.9% |    43,520 |
| Foursquare        | Apache-2.0          |        1,791 | 16.9% |     6,325 |
| Microsoft         | CDLA-Permissive-2.0 |          287 |  2.7% |     2,123 |
| Uberall           | CDLA-Permissive-2.0 |           71 |  0.7% |       422 |
| AllThePlaces      | CC0-1.0             |           66 |  0.6% |       510 |
| PinMeTo           | CDLA-Permissive-2.0 |           13 |  0.1% |       208 |
| DAC, OpenTravel   | CDLA-Permissive-2.0 |           10 |  0.1% |        49 |

No row was unlicensed. Copies of Overture's attribution, schema and release pages are kept beside the
data, outside this repository.

One city was seeded: Lisbon, Wikidata `Q597`, region `PT-11`, 38.708042, -9.139016, with 15 names in other
languages, all read from Wikidata. No neighbouring city was seeded. Their names appear in the central box
only on mislabelled rows, and seeding them would have attached those venues to the wrong city.

## 3. Download and preparation methodology

1. Download with Overture's official `overturemaps` client, from its public bucket.
2. `place-import.mjs prepare` normalizes, drops what we may not or cannot use, and writes checksummed batches.
3. `validate` checks the files offline.

| `prepare` result           | Central, December | Central, November | Wider box |
| -------------------------- | ----------------: | ----------------: | --------: |
| Rows read                  |            10,616 |             9,237 |    53,157 |
| Kept                       |             6,046 |             5,140 |    19,329 |
| Unsupported category       |             4,225 |             3,820 |    32,191 |
| No category                |               343 |               275 |     1,637 |
| Outside the box            |                 2 |                 2 |         0 |
| Duplicate ids              |                 0 |                 0 |         0 |
| Unreadable or no usable id |                 0 |                 0 |         0 |
| Batches                    |               107 |                93 |       532 |

The December numbers match the earlier offline analysis. Its 6,048 is the 6,046 kept here plus the 2 rows just
outside the box. Central `prepare` took 0.7 seconds and `validate` 0.3. A copy with one changed word was refused.

Each deployment was a separate `anonymous:` local Convex backend in its own worktree, with a random secret,
no account and no provider key. The importer printed `anonymous:anonymous-agent` as its target on every
run. The official 16-step synthetic check ran first on an empty backend: 16 of 16, exit code 0, 184 seconds.

This ran in a Linux cloud container, not on the Mac named in the brief, because that Mac's folder was not offered
to the session. The local backend was Convex's own published build, version `precompiled-2026-12-21-26984c6`.

## 4. Classification coverage

Central box. "Eligible" passed every rule for creating a venue. "Imported" is counted in the database.

| Category               | Source rows | Low confidence |  Eligible |  Imported | To review | Imported, of source rows |
| ---------------------- | ----------: | -------------: | --------: | --------: | --------: | -----------------------: |
| Restaurants            |       2,207 |            928 |     1,279 |     1,269 |        10 |                    57.5% |
| Shopping               |         987 |            558 |       425 |       419 |         6 |                    42.5% |
| Accommodation          |         863 |            407 |       456 |       452 |         4 |                    52.4% |
| Bars, all kinds        |         664 |            316 |       348 |       345 |         3 |                    52.0% |
| – pubs                 |          47 |             13 |        34 |        34 |         0 |                    72.3% |
| – cocktail bars        |         101 |             39 |        62 |        61 |         1 |                    60.4% |
| – wine bars            |          87 |             36 |        51 |        51 |         0 |                    58.6% |
| Cafes                  |         356 |            177 |       179 |       176 |         3 |                    49.4% |
| Landmarks and historic |         337 |            180 |       157 |       156 |         1 |                    46.3% |
| Other activities       |         195 |            109 |        86 |        85 |         1 |                    43.6% |
| Galleries              |         126 |             69 |        57 |        57 |         0 |                    45.2% |
| Dessert shops          |         105 |             67 |        38 |        38 |         0 |                    36.2% |
| Bakeries               |          85 |             29 |        56 |        56 |         0 |                    65.9% |
| Museums                |          68 |             27 |        41 |        41 |         0 |                    60.3% |
| Parks                  |          24 |              8 |        16 |        16 |         0 |                    66.7% |
| Markets                |          16 |             13 |         3 |         3 |         0 |                    18.8% |
| Beaches                |          11 |             10 |         1 |         1 |         0 |                     9.1% |
| General attractions    |           4 |              2 |         2 |         2 |         0 |                    50.0% |
| Viewpoints             |           0 |              0 |         0 |         0 |         0 |                        – |
| **All supported**      |   **6,048** |      **2,900** | **3,144** | **3,116** |    **28** |                **51.5%** |

Source rows include the 2 outside the box. The remaining 2 eligible-looking rows had no locality and 1 was permanently closed.

Overture's vocabulary has no viewpoint type, so Lisbon's miradouros arrive as parks, plazas or monuments, if at
all. About 10 imported venues have a viewpoint in their name. The one "beach" is
wrong: it is Foz do Lizandro, which is not in Lisbon.

**What was left out, of the 10,616 rows**

| Reason                             |  Rows | At confidence 0.8 or more | Meaning                                                    |
| ---------------------------------- | ----: | ------------------------: | ---------------------------------------------------------- |
| Low confidence, supported category | 2,899 |                         0 | See below: 1,158 are Foursquare rows with a placeholder    |
| Excluded on purpose                |   211 |                        48 | Never imported. 202 are holiday-rental homes               |
| Services and businesses            | 1,489 |                       269 | Legitimate exclusion: offices, agencies, repairs           |
| Other shopping                     |   357 |                       157 | Mostly legitimate. 134 are grocery shops                   |
| Community and government           |   339 |                       118 | Legitimate exclusion                                       |
| Lifestyle services                 |   332 |                       133 | Legitimate exclusion: salons, barbers, gyms                |
| Travel services                    |   306 |                       152 | Legitimate exclusion: agencies, luggage storage, transport |
| Education and health               |   379 |                       132 | Legitimate exclusion                                       |
| Broad parent category only         |   219 |                        75 | **Relevant, unclear.** Typed only `shopping` and the like  |
| Spa and wellness                   |   133 |                        58 | **Partly relevant.** Many are beauty salons                |
| Other retail                       |   113 |                        42 | **Partly relevant**                                        |
| Tours and boats                    |   100 |                        19 | **Relevant, no type in our vocabulary**                    |
| Food and drink shops               |    70 |                        30 | **Relevant, no type:** wine, cheese and tinned-fish shops  |
| Venues and culture                 |    68 |                        31 | **Relevant, no type:** auditorium, library, fountain, lift |
| Sport, nature and other culture    |   109 |                        47 | **Partly relevant**                                        |
| No category at all                 |   343 |                        39 | Cannot be classified                                       |
| Outside the box                    |     2 |                         1 | Correct                                                    |
| Permanently closed                 |     1 |                         – | Correct                                                    |
| No locality                        |     2 |                         – | Correct                                                    |

The unsupported groups add up to the 4,225 of section 3.

The six largest unsupported types are `professional_service` 207, `holiday_rental_home` 202,
`social_or_community_service` 174, `shopping` alone 141, `grocery_store` 134 and `spa` 127.

**Foursquare rows never get in.** All 1,791 Foursquare rows in December, all 547 in November and all 6,325
in the wider box have a confidence of exactly 0.77. That is a placeholder, not a score, and our threshold is 0.8. It
blocks 1,158 supported venues in the central box, of which about 1,067 have no counterpart by name or phone nearby: 393
restaurants, 193 shops, 143 places to stay, 120 bars and 81 cafes among them. Overture says confidence
is not calibrated between providers. We did not lower the threshold: section 18 asks for that decision.

**Accuracy.** 180 imported venues, an equal-sized sample per category, so the rates are not a catalog-wide estimate.

| Result         | Venues | Where                                                       |
| -------------- | -----: | ----------------------------------------------------------- |
| Clearly right  |    161 |                                                             |
| Doubtful       |     10 |                                                             |
| Wrong category |      9 | Landmarks 3, activities 2, parks 2, desserts 1, galleries 1 |

Some points are wrong too. Five venues sit on one city-centre point, 38.7167, -9.13333, and Torre
de la Regaleira, which is in Sintra, has a point in Lisbon.

**Known places.** Of 49 well-known places inside the box, picked by hand:

- **40 are in the catalog,** one of them only in English: Cervejaria Trindade is "Trindade Brewery".
- **1 is there but wrong:** Rossio square is only "Plaza Del Rossio", about 770 m from the square.
- **8 are missing:** Café Nicola, Elevador de Santa Justa, Elevador da Glória, Miradouro de Santa Luzia, Verride, Conserveira
  de Lisboa, Embaixada and Coliseu dos Recreios. Causes: low confidence, not in the source at all, or a type we do not import, such as transport,
  `shopping` or `auditorium`.

Three of the four live venues in production were found. Verride was not.

**Wider box, by category**

| Category            | Source rows |  Eligible |  Imported | Imported, of source rows |
| ------------------- | ----------: | --------: | --------: | -----------------------: |
| Restaurants         |       7,352 |     4,078 |     4,058 |                    55.2% |
| Shopping            |       3,699 |     1,608 |     1,591 |                    43.0% |
| Accommodation       |       1,807 |       961 |       953 |                    52.7% |
| Cafes               |       1,641 |       752 |       745 |                    45.4% |
| Bars, all kinds     |       1,235 |       606 |       601 |                    48.7% |
| Landmarks           |       1,067 |       495 |       491 |                    46.0% |
| Other activities    |         742 |       282 |       280 |                    37.7% |
| Bakeries            |         545 |       324 |       323 |                    59.3% |
| Dessert shops       |         341 |       120 |       120 |                    35.2% |
| Galleries           |         320 |       156 |       156 |                    48.8% |
| Parks               |         236 |       119 |       116 |                    49.2% |
| Museums             |         193 |       107 |       107 |                    55.4% |
| Beaches             |          53 |        12 |        12 |                    22.6% |
| Markets             |          51 |        12 |        12 |                    23.5% |
| General attractions |          47 |        19 |        19 |                    40.4% |
| **All supported**   |  **19,329** | **9,651** | **9,584** |                **49.6%** |

Not imported: 9,666 low confidence, 38 ambiguous, 29 provider conflicts, 9 with no locality and 3 closed. Another 32,191
rows had an unsupported category and 1,637 had none. 8,310 of the imported venues were placed in Lisbon. The other 1,274
have no city: about 1,200 are in Amadora, Odivelas, Loures, Oeiras and other towns we did not seed, and 73 say Lisboa but carry
a wrong region. The 3,116 venues inside the central box are exactly the ones the central import created.

## 5. Field completeness

Two populations: 3,144 eligible source rows, and the 3,116 venues in the database.

| Field                     | In the source | May we keep it?                     | Schema supports it     | Importer fills it | In the catalog | Needs enrichment    |
| ------------------------- | ------------: | ----------------------------------- | ---------------------- | ----------------- | -------------: | ------------------- |
| **Identity**              |               |                                     |                        |                   |                |                     |
| Name                      |          100% | Yes                                 | `name`                 | Yes               |           100% | No                  |
| Other names               |         <0.1% | Yes                                 | `aliases`              | Yes               |          1 row | Yes, for languages  |
| Provider id               |          100% | Yes                                 | `overtureId`, refs     | Yes               |           100% | No                  |
| Brand                     |          9.1% | Yes                                 | `brandKey`             | Yes               |           9.0% | No                  |
| **Location**              |               |                                     |                        |                   |                |                     |
| Point                     |          100% | Yes                                 | `lat`, `lng`           | Yes               |           100% | Some are wrong      |
| Address                   |         98.0% | Yes                                 | `address`              | Yes               |          98.0% | No                  |
| Postcode                  |         97.5% | Yes                                 | `postalCode`           | Yes               |          97.5% | No                  |
| City identity             |          text | Yes                                 | `cityId`               | Yes, by matching  |          99.5% | No                  |
| Region                    |          1.8% | Yes                                 | `region`               | Yes               |           1.7% | Comes with the city |
| Neighbourhood             |            0% | Boundaries are ODbL, not used       | `neighborhood`         | No                |             0% | **Yes**             |
| Time zone                 |            0% | –                                   | On the city            | Through the city  |          99.5% | No                  |
| **Classification**        |               |                                     |                        |                   |                |                     |
| Category and type         |          100% | Yes                                 | `kind`, `type`         | Yes               |           100% | Viewpoints          |
| Cuisine                   |         15.5% | Yes                                 | `cuisine`              | Yes, from type    |          15.5% | **Yes**             |
| **Practical**             |               |                                     |                        |                   |                |                     |
| Open or closed            |          0.9% | Yes                                 | `operatingStatus`      | Yes               |           0.9% | **Yes**             |
| Opening hours             |            0% | –                                   | `placeDetails.hours`   | No                |             0% | **Yes**             |
| Website                   |         59.5% | **Undecided**                       | `placeDetails` contact | Dropped           |             0% | Decision            |
| Phone                     |         92.4% | **Undecided**, some may be personal | `placeDetails` contact | Dropped           |             0% | Decision            |
| Email                     |         57.6% | **Undecided**, often personal       | No                     | Dropped           |             0% | Decision            |
| Social links              |         96.2% | **Undecided**                       | Instagram and TikTok   | Dropped           |             0% | Decision            |
| Price level               |            0% | –                                   | `priceLevel`           | No                |             0% | **Yes**             |
| Booking, reservations     |            0% | –                                   | `placeDetails`         | No                |             0% | **Yes**             |
| Accessibility, diet       |            0% | –                                   | `placeDetails`         | No                |             0% | **Yes**             |
| **Experience**            |               |                                     |                        |                   |                |                     |
| Features, such as rooftop |            0% | –                                   | `features`             | No                |             0% | **Yes**             |
| Photos                    |            0% | –                                   | Planned, not built     | No                |             0% | **Yes**             |
| Description               |            0% | –                                   | Planned, not built     | No                |             0% | **Yes**             |
| Vibe, occasion, noise     |            0% | –                                   | Planned, not built     | No                |             0% | **Yes**             |
| Rating or popularity      |            0% | –                                   | Planned, not built     | No                |             0% | **Yes**             |

Of the social links, 3,019 of 3,024 are Facebook pages. Only 7 eligible venues have an Instagram link, so Overture
will not help much with matching reels.

By kind: food 1,269, stay 452, shopping 422, activities 358, drinks 345, coffee 176, dessert 94.

## 6. Preview versus execution results

| Counter                              | Preview | Import | Equal |
| ------------------------------------ | ------: | -----: | ----- |
| Records                              |  10,616 | 10,616 | Yes   |
| Skipped, sent by id only             |   4,570 |  4,570 | Yes   |
| Venues created                       |   3,116 |  3,116 | Yes   |
| Provider conflicts                   |      12 |     12 | Yes   |
| Ambiguous                            |      16 |     16 | Yes   |
| Low confidence                       |   2,899 |  2,899 | Yes   |
| No locality                          |       2 |      2 | Yes   |
| Closed                               |       1 |      1 | Yes   |
| Cities we do not know                |      16 |     16 | Yes   |
| References added                     |   3,116 |  3,116 | Yes   |
| Reviews opened                       |      44 |     44 | Yes   |
| Invalid, outdated, duplicate records |       0 |      0 | Yes   |

The same comparison was equal in the repeat import, the older release, the December refresh and the run without
text searches. So was the wider box: 9,584 created, 1,341 reviews. `cost.projectedWrites` said 21,884 and Convex counted 18,875
documents written, so that estimate is about 16% high.

## 7. Database integrity

| Check after the central import                | Result                                          |
| --------------------------------------------- | ----------------------------------------------- |
| `placeImports:audit`                          | Ready. Nothing blocking, nothing to investigate |
| `placeRefs:audit`                             | Ready. Nothing blocking, nothing to investigate |
| Venues / active references                    | 3,116 / 3,116                                   |
| Field facts                                   | 12,492: 4 a venue and 28 operating states       |
| Venues without a reference, or two for one id | 0                                               |
| Venues that are `live`, or picked             | 0                                               |
| `placeDetails`, users, saves, save links      | 0                                               |
| Database file                                 | 3.06 MB before, 41.08 MB after                  |

The audits were also ready after a killed import, during an interrupted cleanup, after the older release and after
the refresh. They were ready for the wider box too: 9,584 venues, 38,459 facts, nothing `live` or picked.

## 8. Duplicate analysis

A separate read-only script compared all 3,116 imported venues with each other, using signals the importer does
not use: similar names, phones and websites from the source file.

**The importer's own rule held:** no two venues with the same folded name are within 300 m of each other.

| Suspected                                       | Pairs | Judged | Duplicate | Different or branch | Cannot tell |
| ----------------------------------------------- | ----: | -----: | --------: | ------------------: | ----------: |
| Similar name within 300 m, shared phone or site |     9 |      9 |         5 |                   2 |           2 |
| Similar name within 50 m, nothing shared        |    88 |     40 |         6 |                  30 |           4 |
| Different name within 100 m, shared phone       |   124 |     30 |         1 |                  25 |           4 |

- **Confirmed: 12 duplicate pairs** in the 79 pairs judged.
- **Projected: about 22 pairs** among these 221 suspects, so under 1% of the catalog. This counts only what these signals can see.
- **Mostly not seen by those signals:** the same place under other names. Castelo de São Jorge is stored 8 times, in
  Portuguese, Spanish, English, French and Chinese, and four of those points are more than 400 m from the castle. São Pedro de Alcântara is
  stored 5 times, once in Japanese. The cathedral and the Arco da Rua Augusta are there twice. The most famous
  places are the ones most often duplicated.
- 508 more pairs have loosely similar names 50 to 300 m apart. Reading them showed mostly shared words, not shared venues.
- 51 names are used by 121 venues further apart. These look like real branches. A Padaria Portuguesa has 7.

The exact-name rule is safe but does not see spelling or language. We did not loosen it. The right fix is a
person's review or alternative names, not a looser automatic match.

## 9. Conflict review analysis

44 reviews were opened: 28 about identity and 16 about the city.

| Reason              | Reviews | Duplicate | Real branch | Cannot tell |
| ------------------- | ------: | --------: | ----------: | ----------: |
| `provider_conflict` |      12 |        12 |           0 |           0 |
| `ambiguous_match`   |      16 |         5 |           9 |           2 |

- The 12 conflicts look like one venue with two Overture ids. Leaving them out was right.
- 9 real branches were held back, such as Starbucks, Bershka and Flying Tiger. A second branch within 300 m always
  needs a person.
- 11 of the 16 `unknown_city` reviews say Lisboa but carry region `PT-18`, which is Viseu. The
  source is wrong and the importer was right to doubt it. The other 5 have a neighbouring town or a street
  as the city. These venues are stored without a city.

No screen exists to settle a review. At 1.4 reviews per 100 new venues, one person could handle central
Lisbon by hand once a function to settle reviews exists. A country cannot be handled that way.

## 10. Idempotency results

The same December dataset was imported a second time into the same database.

| Check                              | Result                                        |
| ---------------------------------- | --------------------------------------------- |
| Preview                            | 0 projected writes, 3,116 existing, 0 created |
| Import                             | Exit code 0, counts equal to that preview     |
| Venues, references, facts, reviews | Identical, including ids and timestamps       |
| Documents written                  | 107: the run's own checkpoint, once per batch |
| Reviews open                       | 44, the same ones                             |
| Time                               | 208.6 seconds                                 |

## 11. Interruption and recovery results

Real December data on a separate database, unless noted. The process was killed with `SIGKILL`.

| Test                                                | Result                                                                                                                                           |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Kill after 35 of 107 batches                        | Run stays `running` at batch 35 with 1,085 venues. Both audits ready                                                                             |
| `resume` with one word changed in the data          | Refused: the dataset does not match its checksum                                                                                                 |
| `resume` with the November release                  | Refused: the import started from a different dataset                                                                                             |
| `start` again with the same data                    | Continued the same run to the end: 3,116 venues                                                                                                  |
| Compared with the uninterrupted import              | Identical: venues, references, facts, reviews                                                                                                    |
| `cancel` after 6 batches of a repeat import         | Tool exits with 3. Catalog unchanged, no review closed. Resuming it is refused                                                                   |
| `pause` after 11 batches of a repeat import         | Tool exits with 3. `resume` completed it. Catalog unchanged                                                                                      |
| Kill during cleanup, then the audits                | Run stays `finalizing`. Both audits ready, one open run counted                                                                                  |
| `cancel`, `pause` or another dataset in that state  | All refused                                                                                                                                      |
| Kill after the first page of old reviews was closed | 2 closed so far. `start` with the same data continued it and closed exactly the 11 whose record had left the source, of 515 open. None were lost |

The cleanup tests used a real strip of the central box in both releases, on a backend with no city
seeded. That opens a review for nearly every venue, which is what makes the cleanup longer than one page.

## 12. Release freshness verification

Every release here is real. No synthetic or relabelled release was used.

**An older release after a newer one.** November was imported over the finished December catalog.

| Check                                 | Result                                                   |
| ------------------------------------- | -------------------------------------------------------- |
| Usable November records               | 5,140. All 5,140 were refused as `outdated`              |
| Venues, references, facts and reviews | Identical before and after, including ids and timestamps |
| Reviews closed                        | 0                                                        |
| Preview equals import; audits         | Yes; ready                                               |

**A normal monthly refresh.** On another database November was imported first, 2,823 venues, then December.

| Result of the December refresh                     | Venues |
| -------------------------------------------------- | -----: |
| Known by id and kept their Shelvr id               |  2,757 |
| – of these, at least one fact changed              |    385 |
| Created                                            |    418 |
| Sent to review: ambiguous 22, provider conflict 13 |     35 |
| Total afterwards                                   |  3,241 |
| Lost                                               |      0 |

A refreshed catalog is not the same as a fresh one, which has 3,116 venues:

- **148 venues exist only in the refreshed one.** 53 have left the source, 67 are now rated below 0.8, 10
  have a December category we do not import, and 18 went to review in the fresh import. Nothing removes or marks these. That is the
  documented rule, and over a year it will add up.
- **23 venues exist only in the fresh one.** In the refresh they went to review, because the venue they resemble was already there.
- Of the 3,093 in both, 3,063 hold the same facts, aliases aside. The other 30 mostly keep a value that December left out. Two
  keep November's wrong region `PT-18`. Two moved more than 300 m and wait for a person, as designed.
- A repeat preview after the refresh projected 16 writes and 2 new venues, not zero. Both records had been held
  back by a venue that was renamed later in the same file. The runbook describes this.

**An editor's choice survives.** On a strip of the central box, two venues that December renames were first given
another name by an editor. After the real December refresh both still had the editor's name and were counted as `locked`.
A third venue without a lock took the new name.

**What changed between the two real releases, central box**

| Change                                    |                         Records |
| ----------------------------------------- | ------------------------------: |
| In both                                   |                           8,716 |
| Gone in December                          |              521, 5.6% of 9,237 |
| New in December                           | 1,900, 1,373 of them Foursquare |
| Same source record under a new id         |                              15 |
| Name changed                              |                             190 |
| Category changed                          |                             259 |
| Moved more than 50 m / 300 m              |                         108 / 9 |
| Confidence rose above 0.8 / fell below it |                        470 / 96 |

## 13. Performance measurements

A 4-core Linux container, SQLite storage, one import at a time. A hosted deployment has different hardware and a
network in between, so its times will differ. The counts of reads and writes should not.

| Central box                         |  Import | Repeat import | Preview |
| ----------------------------------- | ------: | ------------: | ------: |
| Total time                          | 266.3 s |       208.6 s | 169.5 s |
| Calls                               |     107 |           107 |     107 |
| Failed or retried                   |       0 |             0 |       0 |
| Time inside Convex, total           | 114.4 s |        54.4 s |       – |
| Time inside Convex, median          |  1.05 s |        0.50 s |  0.24 s |
| Time inside Convex, 95th percentile |  1.74 s |             – |       – |
| Slowest call                        |  2.48 s |             – |       – |
| Time per call seen by the tool      |  2.45 s |        1.91 s |  1.58 s |
| Documents read                      | 164,475 |        97,916 |  12,028 |
| Bytes read                          | 67.5 MB |       35.7 MB |  2.3 MB |
| Documents written                   |  18,875 |           107 |       0 |
| Bytes written                       | 12.9 MB |             – |       0 |
| Index rows written                  | 119,133 |             – |       0 |
| Most documents read in one call     |   3,468 |             – |       – |
| Tool memory                         |  106 MB |             – |  106 MB |

- **Starting `convex run` costs 1.4 to 2.0 seconds a call,** more than half of the import and most of the preview.
- **A batch gets slower as the catalog fills, then levels off:** 0.52 s for the first 18 batches and 1.39 s for the last 17. Reads per batch rose from 568 to about 1,800, and stop there because each lookup is capped.
- The largest call read 3,468 documents of the 32,000 allowed. No batch had to be split.
- Closing reviews took 0.02 seconds in the central import, because there were none to close.

**The text searches cost more than they give.** For every new venue the matcher runs two text searches beside its
exact-name index. We imported the same data into a new database with those two searches switched off, in a
throwaway copy of the code:

| Central import           | With text searches | Without | Change |
| ------------------------ | -----------------: | ------: | -----: |
| Documents read           |            164,475 |  46,951 |   -71% |
| Bytes read               |            67.5 MB | 16.7 MB |   -75% |
| Time inside Convex       |            114.4 s |  75.5 s |   -34% |
| Slowest call             |             2.48 s |  1.13 s |   -55% |
| Total time               |            266.3 s | 285.9 s |    +7% |
| Catalog, reviews, counts |                    |         |   Same |

Without them, a batch no longer gets slower as the catalog fills: 0.60 s for the first 18 and 0.67 s for the
last 17. The total did not improve, because starting `convex run` happened to take longer in the second run. The
code agrees with the result: the matcher keeps only rows whose folded name is exactly equal, and the exact-name indexes already
return those. One effect was not exercised: which venues a review lists when more than 100 share a name.
We recommend removing the searches in a small change of its own, with that case covered. They are not a fault, so this phase
left them.

**Wider box**, 532 batches. The import was stopped once by a time limit in our own setup, after 35 batches, and
resumed. Its time is the sum of both parts.

| Wider box                           |                           Import |
| ----------------------------------- | -------------------------------: |
| Total time                          |            about 1,855 s, 31 min |
| Failed or retried calls             |                                0 |
| Time inside Convex, total           |                            787 s |
| Time inside Convex, median and 95th |                  1.34 s / 2.75 s |
| Slowest call                        |                           4.11 s |
| Time per call seen by the tool      |                           3.27 s |
| Documents read / written            |                 734,607 / 59,500 |
| Bytes read / written                |                 305 MB / 40.7 MB |
| Index rows written                  |                          374,449 |
| Most documents read in one call     |                            4,029 |
| Database file                       |                           123 MB |
| Tool memory                         |                           126 MB |
| Both audits together                | 138 s: imports 58, references 77 |

**The text searches get worse here.** Up to about 7,400 venues they read nothing from the stored text index, most likely because it
was still held in memory. After that they read 2.1 GB of it in 156 batches, up to 38 MB in one call, on top of the
documents counted above. The central import was too small to show this. So the searches should go before any import
larger than the central box.

## 14. Scalability projections

**Projected, not measured.** Each figure multiplies what the wider box cost for one imported venue: 5.5 source rows,
77 documents read, 6.2 written, 39 index rows and 12.5 KB of database. Calls hold about 100 rows and take about 3.5 seconds.
The repeat import is the exception: it uses the central box's ratio of repeat to first import, 0.78.

| Projected                      | 10,000 venues | 100,000 venues | 1,000,000 venues |
| ------------------------------ | ------------: | -------------: | ---------------: |
| Source rows                    |        55,000 |        550,000 |        5,500,000 |
| Calls, each a transaction      |           555 |          5,550 |           55,500 |
| Import time                    |        32 min |      5.4 hours |         54 hours |
| Repeat import time             |        25 min |      4.2 hours |         42 hours |
| Documents read                 |         0.8 M |          7.7 M |             77 M |
| Documents written              |        62,000 |          0.6 M |            6.2 M |
| Index rows written             |         0.4 M |          3.9 M |             39 M |
| Database file with indexes     |        125 MB |         1.3 GB |          12.5 GB |
| – the documents alone, as JSON |         20 MB |         0.2 GB |             2 GB |
| Identity reviews               |            70 |            700 |            7,000 |
| Reference audit                |          80 s |         13 min |        2.2 hours |

How far to trust it:

- **10,000 is nearly measured.** The wider box was 9,584. The other two columns assume a flat cost per venue.
- **They are probably too low while the text searches stay,** because the text index they read grows with the catalog.
  Without the searches the central import read 15 documents a venue, not 53.
- **The audits stop working first.** One Convex action may run for 10 minutes. The reference audit takes 8 ms a venue, so it
  would run out at about 75,000 venues, and the import audit at about 100,000.
- **The command line tool is fine for a city and wrong for a country.** Starting `convex run` was about 2.0 of the 3.5 seconds a
  call took in the wider box. One long-lived client would cut the time by more than half.
- **Preview memory is not the limit at this size.** The tool stayed under 130 MB.
- **Transaction limits are far away.** The largest call read 4,029 of 32,000 documents.
- **Reviews are the human limit.** 700 cannot be handled without a screen. Unknown cities come on top: 1,274 here, almost all
  because the neighbouring towns were not seeded.

## 15. Recommendation readiness

| Use                         | Ready? | Why                                                                                        |
| --------------------------- | ------ | ------------------------------------------------------------------------------------------ |
| Global venue search         | Partly | Names work. Languages do not: "Castelo de São Jorge" and "San Jorge Castle" are two venues |
| City map and category lists | Yes    | Point, category and city on 99.5%                                                          |
| Discovery                   | No     | Nothing says which of 1,269 restaurants is worth going to, and there is no photo           |
| Restaurant recommendations  | No     | No quality, price or hours. Cuisine on 15.5%, and 385 say only "restaurant"                |
| Activity recommendations    | No     | 358 venues, no visit length, price or hours. This is also the least accurate group         |
| Date planning               | No     | No hours, price, atmosphere or booking                                                     |
| Day itineraries             | Partly | Distances and a mix of kinds work. A plan could send someone to a closed door              |
| Multi-day trips             | Partly | The same, and 452 places to stay with no price or class                                    |

**Four example requests, answered only from the imported data**

| Request                                                    | What the catalog offers                                                  | What is missing                           |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------- |
| A quiet sushi date under €60                               | 21 sushi and 21 Japanese restaurants                                     | Quiet, price, hours, booking              |
| A first-date itinerary near Rossio                         | 1,057 venues within 500 m of Rossio, in every kind                       | Which suit a first date, hours            |
| A relaxed Sunday with coffee, museums and dinner           | 176 cafes, 41 museums, 1,269 restaurants, with distances                 | Sunday hours above all, quality           |
| Three days for a couple who like local food and viewpoints | 342 Portuguese restaurants, about 10 viewpoints known only by their name | A viewpoint type, "local", quality, hours |

Each could be answered with a list on a map. None could be answered with a recommendation we can stand
behind. For 3,088 of the 3,116 venues we do not even know whether they still operate.

## 16. Missing data and enrichment requirements

In the order that would help most:

1. **Hours and operating state.** Every plan needs them. They are not in open data. The likely sources are official
   websites, once we may store website links, and editors.
2. **A sign of quality.** People's own saves, counted privately, and editors' picks. Not a bought rating.
3. **Price level.** Needed by any request with a budget.
4. **Features and occasion:** quiet, rooftop, outdoor, good for a date. Drafted from official pages, and reviewed.
5. **Photos with rights.**
6. **Other-language names and landmarks.** Wikidata is CC0 and covers the landmarks that are duplicated or missing
   here. It would also give us the viewpoints.
7. **Neighbourhoods.** From a source that is not share-alike, or drawn by hand for a few cities.

Editors do not need to enrich 3,116 venues. A few hundred, chosen by what people save, would cover most plans.

## 17. Bugs discovered and fixed

**No importer fault was confirmed, so no code changed and there is no new regression test.** These looked like
faults and were checked against the code and the data:

| What we saw                                                    | What it was                                                                              |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Facts differed between the killed and the uninterrupted import | Our comparison: the summary text holds the city's row id, which differs in each database |
| Two venues kept November facts after the December refresh      | They moved more than 300 m, which the design sends to a person                           |
| Two venues kept a wrong region that December dropped           | The documented rule that a fact a release leaves out stays. Their city was set correctly |
| A repeat after the refresh would create 2 venues               | Documented: a record can wait for a venue renamed later in the same file                 |
| `projectedWrites` was 16% above the real count                 | It is documented as an estimate                                                          |

Weaknesses that are not faults, left as they are: the redundant text searches, audits that will outgrow
one action, exact-name matching that does not see
other languages, the fixed threshold that shuts out Foursquare, and no handling of venues that left the source.

Documentation was corrected: the Phase 3B.2 status, and the open questions this pilot answered.

## 18. Outstanding provider decisions

1. **Foursquare rows inside Overture.** Keep them out, or accept 0.77 as "unknown" with an extra rule, such as a
   website or phone, or a match with a second source. Up to 1,158 more venues in the central box. We suggest sampling 100
   by hand first.
2. **Contact fields.** Website first: it is on 59.5% of venues, is seldom personal and leads to hours and booking.
   Phone, email and social links can stay out.
3. **Attribution.** Both apps already link to Overture on the map. Decide whether search and place pages need it, and
   where the Apache notice goes if Foursquare rows come in.
4. **Vocabulary.** Whether to add a viewpoint type, food and drink shops, concert halls, tours, and lifts and trams as
   landmarks.
5. **A venue that closed or left the source.** Today it stays, and a `live` venue is never changed by an import. Overture
   dropped 5.6% of rows in one month, so this needs a policy before regular refreshes.
6. **Apple points.** Unchanged. Nothing here matches or expires them.
7. **Text searches in the matcher.** Remove them before any import larger than the central box. See section 13.

## 19. Production rollout recommendation

**Not yet. Then the central box only, as `catalog` rows.** Imported venues show in search at once, so people see
them even though nothing is published to Discover. The import itself is safe. What is missing is a way back.

Conditions, before any production import:

1. **A tested internal function that hides imported venues,** by release or by id. The design's
   [Undo](../architecture/place-catalog.md#import-open-data) says to hide what should not show, but no function hides a plain
   `catalog` venue today. A snapshot is not a substitute: restoring one would also remove what people saved since.
2. **A tested internal function that settles an identity review and merges two catalog venues.** Neither exists. Without it, 28 reviews and the
   repeated landmarks stay as they are.
3. Decisions 1 and 3 of section 18. If the Foursquare rows stay out, that part needs no code.
4. The four live venues checked by hand. From the code, we expect:

   | Live venue                     | In this data as             | Expected result                                                                   |
   | ------------------------------ | --------------------------- | --------------------------------------------------------------------------------- |
   | Hotel Mundial                  | The same name               | A review. An Apple point is never matched to open data                            |
   | Quiosque das Portas do Sol     | The same name               | A review, for the same reason                                                     |
   | Memmo Alfama                   | "Memmo Alfama Hotel Lisboa" | **A second venue.** Search would show the hotel twice until the new one is hidden |
   | Verride Palácio Santa Catarina | Not in it                   | Nothing                                                                           |

Hide the second Memmo Alfama, and leave the two reviews open. Do not merge or match any of them yet: joining an Apple venue to open data
waits for the Apple §2.3 answer in the design. `places:storeCatalog` can do that merge once the answer allows it.

Then:

- Take a snapshot export, to inspect and for a disaster only.
- Use the central box, the newest release and one operator. First take an empty local backend that runs the code
  deployed to production, seed Lisbon with the same names, preview, keep a copy of `preview.json`, and import. A newer
  release has other rows, so this local run is the baseline, not the counts in this report.
- Seed Lisbon and preview on production. Stop if the preview is not `ready`, or if its `counts` differ from the kept local
  preview in a way the four live venues do not explain. After the import, stop if its counts differ from the production
  preview. Leave `cost` out of both comparisons: it is an estimate, and an import does not report it.
  On the December data, a simulated preview with stand-ins for the four venues gave 2 fewer created venues and
  references, and 2 more ambiguous matches (also counted in `needsReview`) and opened reviews. Nothing else in `counts` changed.
- Run both audits and one repeat preview, which should project no writes. Search the app for ten
  known places that the local import holds. All ten should appear.
- Hide the second Memmo Alfama and the repeated landmarks, then settle the reviews that name no Apple venue.

**No-go for now:** more cities or a country; publishing imported venues to Discover; any date or trip suggestion built on
this data. Those need a review screen, hours and a sign of quality.

## 20. Exact reproduction commands

Each block is one command. They use a separate worktree, so your own `.env.local` stays as it is. An
`overture` release is kept for about 60 days, so keep the raw file.

Get a clean checkout of the commit:

```sh
git fetch origin && git worktree add ../shelvr-import-check e02c95a31ea18cfa4b00a206a3d1f1a6c2a56d8c
```

```sh
cd ../shelvr-import-check && pnpm install --frozen-lockfile
```

A deploy key or deployment name in the shell wins over the local settings, and `convex run` would then write to that
deployment. **Clear them in every terminal you use here, before any other command:**

```sh
unset CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT_TOKEN CONVEX_DEPLOYMENT CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY
```

Create the local backend, from the root of the checkout:

```sh
export CONVEX_AGENT_MODE=anonymous
```

```sh
pnpm --filter backend exec convex init
```

Print the target that the tools will really use, by the importer's own rules. **Go on only if it starts with
`anonymous:` or `local:`.** Do this in every checkout and every terminal, before the first write there:

```sh
node --input-type=module -e 'import { chooseTarget } from "./tools/place-import-run.mjs"; console.log(chooseTarget({}))'
```

Set a placeholder where the code only checks that a key exists:

```sh
pnpm --filter backend exec convex env set GOOGLE_GENERATIVE_AI_API_KEY unused-on-this-backend
```

Leave this running in its own terminal:

```sh
pnpm --filter backend exec convex dev
```

In a second terminal, clear the same variables, go to the root of the checkout, set the mode and print the target
again:

```sh
export CONVEX_AGENT_MODE=anonymous
```

```sh
node --input-type=module -e 'import { chooseTarget } from "./tools/place-import-run.mjs"; console.log(chooseTarget({}))'
```

Run the synthetic check on the empty backend. Use another checkout for the pilot itself, because the check
leaves venues behind:

```sh
node tools/verify-place-import.mjs
```

Download the central box and record its checksum:

```sh
mkdir -p ~/shelvr-data/lisbon && overturemaps download --bbox=-9.155,38.706,-9.125,38.722 -f geojsonseq --type=place -r 2026-12-16.0 -o ~/shelvr-data/lisbon/central-2026-12-16.0.geojsonl
```

```sh
shasum -a 256 ~/shelvr-data/lisbon/central-2026-12-16.0.geojsonl
```

If the client's catalog lookup answers 429, add `--no-stac`: it reads the same public files.

Prepare and validate:

```sh
node tools/place-import.mjs prepare overture 2026-12-16.0 ~/shelvr-data/lisbon/central-2026-12-16.0.geojsonl ~/shelvr-data/lisbon/prepared --coverage=-9.155,38.706,-9.125,38.722
```

```sh
node tools/place-import.mjs validate ~/shelvr-data/lisbon/prepared
```

The older release needs its own file, its own directory and its own release name:

```sh
overturemaps download --bbox=-9.155,38.706,-9.125,38.722 -f geojsonseq --type=place -r 2026-11-18.0 -o ~/shelvr-data/lisbon/central-2026-11-18.0.geojsonl
```

```sh
node tools/place-import.mjs prepare overture 2026-11-18.0 ~/shelvr-data/lisbon/central-2026-11-18.0.geojsonl ~/shelvr-data/lisbon/prepared-2026-11-18.0 --coverage=-9.155,38.706,-9.125,38.722
```

The wider box needs its own file, directory and coverage:

```sh
overturemaps download --bbox=-9.2298,38.6913,-9.0863,38.7968 -f geojsonseq --type=place -r 2026-12-16.0 -o ~/shelvr-data/lisbon/wider-2026-12-16.0.geojsonl
```

```sh
node tools/place-import.mjs prepare overture 2026-12-16.0 ~/shelvr-data/lisbon/wider-2026-12-16.0.geojsonl ~/shelvr-data/lisbon/prepared-wider --coverage=-9.2298,38.6913,-9.0863,38.7968
```

Each run below names the checkout and the directory it needs. `start` reads the `preview.json` in the directory it is given,
so always preview the same directory, on the same backend, just before it.

Where a run says **a new checkout**, it needs an empty backend, so not the one that ran the synthetic check. Repeat the steps
above in it: a new worktree path, the install, the cleared variables, `convex init`, the target check, the placeholder key, a
running `convex dev` and then the Lisbon seed below. Stop the other local backend first.

**The central import.** In a new checkout, seed Lisbon with the 15 names the pilot used, in 15 languages,
from Wikidata `Q597`. With fewer names, more records go to review as an unknown city:

```sh
pnpm --filter backend exec convex run cityIdentity:seedCity '{"name":"Lisbon","countryCode":"PT","regionCode":"PT-11","lat":38.708042,"lng":-9.139016,"timezone":"Europe/Lisbon","slug":"lisbon","wikidataId":"Q597","names":[{"name":"Lisboa","locale":"pt"},{"name":"Lissabon","locale":"de"},{"name":"Lisbonne","locale":"fr"},{"name":"Lisbona","locale":"it"},{"name":"Lizbona","locale":"pl"},{"name":"Λισαβόνα","locale":"el"},{"name":"Лиссабон","locale":"ru"},{"name":"Лісабон","locale":"uk"},{"name":"リスボン","locale":"ja"},{"name":"리스본","locale":"ko"},{"name":"里斯本","locale":"zh"},{"name":"لشبونة","locale":"ar"},{"name":"Lisabon","locale":"cs"},{"name":"Lisszabon","locale":"hu"},{"name":"Lizbon","locale":"tr"}]}'
```

Preview, import and audit:

```sh
node tools/place-import.mjs preview ~/shelvr-data/lisbon/prepared
```

```sh
node tools/place-import.mjs start ~/shelvr-data/lisbon/prepared
```

```sh
node tools/place-import.mjs audit
```

For the idempotency check, take a snapshot, repeat those three, and take another. Use `before.zip` for the first one:

```sh
pnpm --filter backend exec convex export --path ~/shelvr-data/lisbon/after.zip
```

These eight tables should be identical, ids and timestamps included: `places`, `placeProviderRefs`, `placeFieldSources`,
`placeFieldExpirations`, `placeMatchReviews`, `placeDetails`, `cities` and `cityNames`. `placeImportRuns` always gains one
row, the repeat's own run.

**November over December.** In that same checkout, after the central import. Every usable record should be refused as
`outdated`:

```sh
node tools/place-import.mjs preview ~/shelvr-data/lisbon/prepared-2026-11-18.0
```

```sh
node tools/place-import.mjs start ~/shelvr-data/lisbon/prepared-2026-11-18.0
```

**The monthly refresh.** In a new checkout, run the two November commands first, then `preview` and `start` with
`prepared`.

**Recovery.** In a new checkout, preview `prepared`, start it, and kill the tool partway. Then find the run and continue it:

```sh
node tools/place-import.mjs status
```

```sh
node tools/place-import.mjs resume ~/shelvr-data/lisbon/prepared "<run id>"
```

**The wider box.** In a new checkout:

```sh
node tools/place-import.mjs preview ~/shelvr-data/lisbon/prepared-wider
```

```sh
node tools/place-import.mjs start ~/shelvr-data/lisbon/prepared-wider
```

This run took about 31 minutes. If it stops partway, take the run id from `status` and continue it:

```sh
node tools/place-import.mjs resume ~/shelvr-data/lisbon/prepared-wider "<run id>"
```

Per-call times, reads and writes come from the backend's own function log, which is what `convex logs` reads. The
raw files, prepared batches, exports and measuring scripts are kept outside the repository.
