# Official website enrichment (Phase 3C.2)

An operator reads the official website of **one** catalog venue, sees which facts it states, and then, as a
separate step, writes them. [City batches](place-enrichment-batch.md) run the same two steps for many venues. It follows the [places design](../architecture/place-catalog.md#enrichment-and-provenance)
and uses the checks of [Phase 3C.1](place-enrichment.md), which win if this page disagrees.

It ships switched off. A venue can use it only after an editor confirms its official website in the
[venue editor](../architecture/place-editor.md), as [agreed with Phase 4A](#what-phase-4a-must-write). There is no schedule, no crawl, no AI, no new table and no public
function. It reads and writes nothing about a person.

## How it works

| Step    | Function                      | What it does                                                                                  |
| ------- | ----------------------------- | --------------------------------------------------------------------------------------------- |
| Preview | `placeEnrichmentPage:preview` | Checks the venue, reads the page once, and shows each group's current and proposed values     |
| Apply   | `placeEnrichmentPage:apply`   | Reads the page again and calls `placeEnrichment:write` with what it found                     |
| Write   | `placeEnrichment:write`       | Checks everything again in one transaction, then writes through `proposeGroups` as `official` |

A preview returns a `confirmation` when there is something to write. It is a time and a digest of the venue, the approved
address, its approval, the timezone, the stored values, their sources and the proposed values. The write computes it again.
Any difference refuses the write with `changed_since_preview`. A finished write changes the sources, so a confirmation works once.
If the venue, its website, its approval or its timezone changes while the page is being read, the preview or the write stops with `changed_during_read`.

Apply takes only the venue and the confirmation: it reads the page itself and uses the server's clock. The internal
functions `placeEnrichment:plan` and `placeEnrichment:write` do take facts from their caller, so somebody with deploy access who calls them directly
is trusted as much as with `placeProvenance:propose`. A preview is good for 30
minutes, and a reading must reach the write within 5.

## Which website is read

All of these must hold, in the preview and again in the write:

- The venue exists, is not merged or hidden, and is not closed or temporarily closed.
- No open `value_conflict` is about its identity, point, address, operating status or contact.
- `placeDetails.website` is set, and the `contact` row in `placeFieldSources` has `source: "editor"`, `locked: true`, no
  `expiresAt`, and a `sourceUrl` **exactly equal** to the website.
- The address is `https`, has no port or credentials, and is not on a social, link-list, map or booking site.

### What Phase 4A must write

The lock alone does not prove approval. It covers the whole `contact` group, so an editor who corrects only a phone number also locks a
website that somebody else supplied. The schema has no field for "this address was checked". Until it has one, this
is the agreement:

> When an editor has checked that an address is the venue's own official website, the write to the `contact` group passes
> `website: <address>` and `sourceUrl: <the same address>`. Any other editor write to `contact` passes another
> `sourceUrl`, or none.

A write without `sourceUrl` keeps the old one. So a new website without a new approval no longer matches, and is refused.
4A must not fill `sourceUrl` with the website by default, because that would be read as approval. The editor should enter the final address,
the one the browser shows after any redirect.

## How the page is read

One `GET` through `safeFetch`, which refuses private addresses. The limits are 10 seconds, 1 MB and HTML only. A page that is too large is refused, not cut,
because half a page could hold half a schedule. Previews and applies together read one site 6 times a minute on average after a burst of 3, and all sites 30 times a minute on
average after a burst of 10. A read over that is refused as `throttled` before the site is contacted, with the time to wait. **No redirect is followed**, not even on the same site, so no other address is ever contacted.

Only `application/ld+json` blocks in the schema.org vocabulary are read. One broken block, one with a repeated key, or one item described in two different places, refuses the page, because it could describe
another branch. Text, microdata and RDFa are ignored.

### Is it the right venue?

The page must describe exactly one venue. Two venues, two addresses or points on one venue, a department, a sub-organization, or anything with hours or an address that is not
at this venue refuses the page. Then:

- its name or alternate name equals the venue's name or an alias, ignoring case, accents and punctuation;
- its `url`, if it has one, is on the approved site;
- its point is within 50 m, or its street with a number matches along with its postal code or town;
- nothing contradicts that: a point more than 300 m away, another postal code or another country.

A page that gives no usable place is refused as `unplaced_venue`, because a chain can show the same page for every branch.

### What is read

| Fact                      | Read from                                                                                    | Not read                                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Hours                     | `openingHoursSpecification`, or `openingHours` such as `Mo-Fr 12:00-15:00`                   | A week with an unlisted day, seasons, public holidays as a rule, equal times, offsets, named hours such as a kitchen's |
| Dated exceptions          | `specialOpeningHoursSpecification` with both dates, 14 days at most. Past dates are left out | Exceptions without a full week                                                                                         |
| Cost per person           | An offer whose `unitText` is "person" or "per person", with a currency                       | `priceRange`, prices of an item, prices with an end date                                                               |
| Visit length              | `timeRequired`, or a "Visit duration" property in minutes or hours                           | Words, or a property with any other condition                                                                          |
| Reservations              | `acceptsReservations`                                                                        | "Required" and "recommended", which schema.org cannot say                                                              |
| Booking link              | `acceptsReservations` when it is an address, or a `ReserveAction`                            | An address with a placeholder                                                                                          |
| Menu link                 | `hasMenu` or `menu`                                                                          | Two different menus, `http`                                                                                            |
| Diets                     | `suitableForDiet` on the venue, or an amenity such as "Vegan options"                        | A diet stated for one dish. "No" cannot be stored                                                                      |
| Seating, access, walk-ins | `amenityFeature` with a listed English name and a yes or no                                  | A feature with no value, with dates, hours or any other condition, or in another language                              |

What is present but not readable is listed in `unreadable`. What is absent is not mentioned, and is never stored as "no" or zero. A day is
closed only when the page lists it with no times. Hours are read in the venue's timezone, or its city's when the venue has none. With neither,
the hours are refused and the other facts are kept.

## What a write never does

- Change a locked group, or one with an open conflict.
- Lose a known value. If the page leaves out anything the group already holds, such as one accessibility flag, a diet, a coming exception or
  another field of the group, the whole group is refused as `refuse_partial_group`. One source row dates the whole group, so a partial
  reading would also date values nobody saw.
- Change a venue's name, place, contact, status or price level, publish it, or schedule anything.
- Set `refreshAt` or `expiresAt`.

When the page's schema.org type names another kind of venue than the stored one, the preview returns it as `category`. It is only for an editor to look at, and nothing
writes it. It is left out once an editor has locked the venue's type.

When a page repeats the stored values, the group is `confirm`: only its source, address and date change.

Logs hold the outcome, the venue id of a write and a count. They hold no address, page content or rejection path. The operator's own terminal shows the values.

## Use it

`PLACE_ENRICHMENT_MODE` on the deployment is the switch. `preview` allows reading. `write` allows both. Anything else, or nothing, is off. Only queries and mutations
read it, because a Node action can keep the value it started with.

```sh
node tools/place-enrichment.mjs preview <venue id>
```

```sh
node tools/place-enrichment.mjs apply <venue id> --confirm=<confirmation>
```

Read every proposed value beside the website before applying. Production needs `--prod --confirm-production` for both, because a preview also contacts the site.

## Check it

These need no network, account or key:

```sh
pnpm --filter backend exec vitest run convex/placeEnrichment convex/model/officialFacts
```

```sh
node --test tools/place-enrichment.test.mjs
```

### On a real local backend

`tools/verify-place-enrichment.mjs` runs ten steps on an invented venue against a real, empty, anonymous local backend. It refuses any other deployment. The one address it
asks for ends in `.invalid`, which never exists, so no site is contacted. CI runs the same steps on `convex-test`. Use a new checkout:

```sh
git fetch origin && git worktree add ../shelvr-enrichment-check <commit>
```

```sh
cd ../shelvr-enrichment-check && pnpm install --frozen-lockfile && cd apps/backend
```

```sh
unset CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT_TOKEN CONVEX_DEPLOYMENT CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY
```

```sh
export CONVEX_AGENT_MODE=anonymous
```

```sh
pnpm exec convex init && pnpm exec convex env set GOOGLE_GENERATIVE_AI_API_KEY unused-on-this-backend
```

Leave this running. It also regenerates `_generated`, so `git status` must stay clean:

```sh
pnpm exec convex dev
```

In a second terminal, in the same `apps/backend`:

```sh
export CONVEX_AGENT_MODE=anonymous && node ../../tools/verify-place-enrichment.mjs
```

Expected: ten numbered lines, then `The place enrichment workflow passed`, and exit code 0. Stop the first terminal, then remove the checkout with
`git worktree remove --force ../shelvr-enrichment-check` from the main one.

## Defaults to approve before turning it on

1. **Website only.** Phone, email and social handles stay out.
2. **`sourceUrl` equal to the website is the approval**, until a field of its own exists.
3. **No redirects, and `https` only.** Stricter than a browser, so the editor must store the final address.
4. **One honest request.** It names Shelvr in its user agent. It does not read `robots.txt`. Decide whether it should.
5. **`priceRange` is not read.** "€€" has no fixed scale. Reading it would fill `priceLevel` for many venues with the venue's own idea of it.
6. **00:00 to 00:00 is refused.** Google's guide uses it for closed, and some sites use it for open all day.
7. **An unlisted day is unknown.** Many sites leave out the day they close, so many weeks will be refused.
8. **English amenity names only.** Portuguese names need a native check first.
9. **All or nothing for a group.** An editor settles a page that dropped a fact.

For Lisbon, start in `preview` on a handful of venues with approved websites, and compare each with its site before moving to `write`.

## Known limits

- An open identity review that names the venue in `placeIds` is not seen, because no index leads from a venue to it. Phase 3B.4B owns those reviews.
- Many sites have no structured data, or load it with a script. They return `no_data`.
- A venue type that is not in the list in `model/officialVenue.ts` returns `no_venue`.
- A closing time before the opening time is the next day, as schema.org says. A typo such as 11:00 to 10:00 reads as 23 hours, so read the preview.
- A write fails while any venue merge is open. Finish the merge with `tools/place-identity.mjs` first.
- The facts are what the site says. A site can be out of date.

## Roll back

Unset `PLACE_ENRICHMENT_MODE`: both commands then refuse, and a write that has not committed is refused too. Reverting the code is safe at any
time, because there is no new table, index or stored field. Facts already written stay as `official`, and an editor can change or clear
them through `placeProvenance:propose`.
