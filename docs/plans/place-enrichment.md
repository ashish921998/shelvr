# Place enrichment

How facts and drafts about a public venue get from a page to an editor. It follows the
[places design](../architecture/place-catalog.md#enrichment-and-provenance), which wins if they disagree.

Phase 3C.1 is only the first step: pure functions that check and tidy an observation somebody already has.
They read no page, call no model, and read or write no table. Nothing in the app calls them, and **no
venue has been enriched**.

## Facts and drafts are two different things

|              | Fact                                                  | Draft                                                                     |
| ------------ | ----------------------------------------------------- | ------------------------------------------------------------------------- |
| Function     | `normalizeVenueFacts` in `model/venueFacts.ts`        | `normalizeVenueDrafts` in `model/venueDrafts.ts`                          |
| Source       | `official` only                                       | `ai_draft` only                                                           |
| Holds        | Hours, price, visit length, diet, access, booking …   | Vibes, occasions, groups, dayparts, and a summary or description          |
| Shape        | Field groups and values that provenance already takes | Its own type, always `review: "unreviewed"`, with no field for a value    |
| Can be shown | After provenance accepts it                           | Never. An editor accepts it first, and the editor's write is what is kept |

Both return a proposal, or `null`, and a list of rejections. Each rejection has a field path and a reason
code, and never repeats the value. A path can contain an unknown key from the input, so do not log paths.

**A proposal is not permission to write.** It says the values are well formed. Whether they may replace
what is stored is still decided by `decide` in `model/fieldProvenance.ts`, at the time of the write: ranks,
locks, freshness, expired observations, equal-rank conflicts and partial groups. The new code repeats none
of those rules and sets no refresh time, deadline or confidence of its own.

Values are checked by the validators in `model/placeDetailsFields.ts`, the ones storage uses.

## What is refused or left for later

One bad fact is refused alone. A bad source, link, time or extra key refuses the whole observation.

**Missing is not no.** A field that is absent, or `"unknown"`, is never proposed. `false`, and a cost of
zero, are known facts and are kept. `null` would clear a value, which only an editor may do.

**Hours.** Times are minutes after midnight on the day the venue opens, as stored: 22:00 to 02:00 is 1320
to 1560, and a full day is 0 to 1440. The hours are accepted whole or not at all, because half of them
would be read as all of them.

| Case                                                               | What happens and why                                                                                                    |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| A day nobody read                                                  | Refused. A stored week reads a missing day as closed, so it cannot say "unknown"                                        |
| A closed day                                                       | Accepted, and left out of the stored week, as in the design's examples                                                  |
| No open day in the week                                            | Refused. That is more likely a venue that closed for now, which is `operatingStatus`                                    |
| Closing before opening, such as 1320 to 120                        | Refused. It could be a night or a mistake. The collector must say 1560                                                  |
| Overlapping or repeated ranges, also across midnight               | Refused, including Sunday into Monday and a holiday beside a usual day                                                  |
| Holiday with no year, or "hours may vary"                          | Refused with all the hours. Keeping the usual hours would claim the venue is open as usual                              |
| Holidays without a full week                                       | Refused, because the stored week would be empty                                                                         |
| Hours in another zone, a bare offset, or no venue zone             | Refused, never converted. The caller passes the venue's zone. A page that names no zone is read in the venue's own zone |
| Seasons, "last entry", "kitchen closes", public holidays as a rule | No place to store them. The collector must leave the hours unknown when they matter                                     |

**Other facts.** Website, phone and social handles wait for the
[contact decision](../reports/lisbon-catalog-pilot.md#18-outstanding-provider-decisions). Identity, address,
type, operating status and features are not enrichment facts here. A currency is checked for its form, three
capital letters as storage does, not against the ISO list. A price of zero is free; a price in words is refused.

**Drafts.** The words are the ones the design names, in `RECOMMENDATION_WORDS`. Noise, dress code, seasons, features and cuisine
are not drafted yet. A summary holds 160 characters and a description 1,200, one text for each app language.
A text with a digit, a currency sign, a link, or a phrase from the list `FACTUAL_CLAIMS` is refused. The list
holds common phrases about hours, price, diet, access, booking and availability in the apps' languages. It is
not complete, and no native speaker has checked it.

## What these checks cannot know

- That an `official` page really belongs to the venue, or that the page says what the observation claims.
  A link is checked for its form only. `safeFetch` refuses private addresses when a page is read.
- That a draft is true, written in the language it names, or free of every factual claim. The claim check is a list of
  patterns: it refuses some harmless prose and can miss a claim in other words. The editor is the real check.
- That two names of one zone are the same, on a runtime that does not treat them so. The hours are then refused.
- That a reading time is honest. The collector must use its own clock, because a time in the future would
  block later readings.
- That `reservations`, `walkIns`, `priceLevel` and `costPerPerson` agree with each other.

## Next steps

### 3C.2: collect from official sites

- An internal action reads a venue's own page through `safeFetch` and turns structured data on it, such as
  schema.org hours, into an observation. It ships switched off.
- It needs a recorded rule for which page is the venue's own, and the contact decision above.
- It reads the venue again inside the mutation, calls `placeProvenance:propose`, and stores nothing the
  normalizer refused.
- Accessibility and seating are stored as whole values. A reading with one flag replaces an older one with
  two, so decide first whether to merge them.
- `hoursTimezone` has no column. Hours are read in the zone of the venue or its city, so a change of zone
  needs the hours read again.

### 3C.4: official sites by city

Built before 3C.3, which does not need it. See [city batches](place-enrichment-batch.md).

### 3C.3: generate and store drafts

- A model reads the same public pages, never a person's saves. It costs money, so it ships switched off.
- `placeTexts` does not exist. A `text:<locale>` provenance row keeps 180 characters, too few for a description.
- `draft` is one flat list of at most 20 words. The lists share no word, so a word still names its list, and a
  test keeps it so. `sourceKind` and a second source page have no column.
- Vibes and the official facts for diet, access and seating share the group `attributes`. Once a venue has an official
  fact there, provenance refuses a weaker `ai_draft`. Drafts need a home of their own, or a group of their own.

### Phase 4: an editor approves

- An editor sees the draft, its page and its confidence, and accepts, changes or drops it.
- Accepting writes as `editor`, which locks the group. A draft never becomes public by itself.
- `placeDetails` has no fields for vibes, occasions, groups or dayparts yet.

## Tests

From the root of the repository:

```sh
pnpm --filter backend exec vitest run convex/model/venue
```

They use invented venues. The property tests feed the functions valid and arbitrary input and check that they never throw,
never change their input, give the same answer twice, and propose only what storage accepts. Proposals are also run
through `decide`, and once through `placeProvenance:propose` on `convex-test`.
