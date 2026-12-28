# Official website enrichment by city (Phase 3C.4)

An operator works through one city: list the catalog venues whose facts are missing or old, read their confirmed official websites, review the values,
and write the venues they name. Approved venues come first, and opening hours are the default.

It drives [Phase 3C.2](place-enrichment-official.md) one venue at a time, so every rule there holds here: which site may be read, how the page is matched to the
branch, the 30-minute confirmation, locks, conflicts and partial groups. If the pages disagree, that one wins.

It ships switched off, behind the same `PLACE_ENRICHMENT_MODE`. There is no new setting, table, schedule, cron, AI, paid service or public function, and it reads and
writes nothing about a person.

## Use it

Each run lives in one file on the operator's computer. Keep it outside the repository, or in the ignored `tmp/` folder. It holds venue names, public websites and what the pages said.

| Step       | What it does                                                                               | Contacts sites | Writes to the catalog |
| ---------- | ------------------------------------------------------------------------------------------ | -------------- | --------------------- |
| 1. Plan    | Lists venues that need facts, and what staff must do first                                 | no             | no                    |
| 2. Preview | Reads the next venues' websites                                                            | yes            | no                    |
| 3. Review  | Shows current and proposed values, the reason for each outcome, and the staff list         | no             | no                    |
| 4. Apply   | Reads the named venues' pages again and writes them if everything still matches the review | yes            | yes                   |

Steps 1 to 3 are the dry run. They need the mode `preview`. Step 4 needs `write`.

```sh
node tools/place-enrichment-batch.mjs cities Lisbon
```

```sh
node tools/place-enrichment-batch.mjs plan tmp/lisbon.json --city=<city id>
```

```sh
node tools/place-enrichment-batch.mjs preview tmp/lisbon.json
```

```sh
node tools/place-enrichment-batch.mjs review tmp/lisbon.json
```

```sh
node tools/place-enrichment-batch.mjs apply tmp/lisbon.json <venue id> <venue id> --confirm=<confirmation>
```

Read every proposed value beside the website before applying, and name only the venues you checked. Then preview the next ones. Production needs `--prod`, and preview and apply
there also need `--confirm-production`. A run file works only with the deployment it was made for.

| Option         | Default | Limit | Meaning                                                                   |
| -------------- | ------- | ----- | ------------------------------------------------------------------------- |
| `--facts`      | `hours` | -     | `all` also looks for missing or old booking, price and attributes         |
| `--stale-days` | 90      | 730   | Facts read longer ago than this are old                                   |
| `--scan`       | 200     | 1,000 | Venues looked at by one plan. Run plan again without `--city` to continue |
| `--limit`      | 10      | 20    | Websites read by one preview. An apply also takes at most 20 venues       |

`--facts` only chooses which venues are read. A review shows, and an apply writes, every group the page states.

## Which venues, and in what order

A venue is listed when a group is `missing`, `undated` (a value without a source) or `stale` (older than the limit, or past its own refresh or expiry time). Hidden, merged and closed venues are
only counted. The order is: approved for this city, missing hours, old hours, then the oldest.

The plan reads the approved list first and then the whole city, so its `city` counts include approved venues again. Each venue is listed once.

**No site is contacted for a venue without an editor's confirmation.** Such venues go to `staff`:

| List             | What staff does                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------- |
| `confirmWebsite` | Check and confirm the official website in the [venue editor](../architecture/place-editor.md) |
| `settleConflict` | Settle the open conflict                                                                      |
| `recheckLocked`  | Look again at an old value that an editor locked. Nothing automatic changes it                |
| `checkCategory`  | Look at a venue whose page names another kind of place, such as a museum stored as food       |
| `otherProblems`  | See `why`. Often the page has no structured data, or describes several branches               |

Each list prints 50 venues at most, approved ones first. `totals` counts all of them, and the run file holds them.

A category is only ever listed. No step writes a kind, a name, a status, an approval or a Pick.

After confirming a website, read that venue with `preview <run file> <venue id>`. The same command reads any venue of the run again.

## Stops, retries and repeats

- **The run file is saved after every venue**, so a stopped command continues where it was. Run the same command again.
- **One venue's problem does not stop the others.** A site that is down, slow or returns an error is tried again by the next previews, three times in all. A page that cannot be
  used is not tried again unless you name the venue.
- **A call that breaks stops the command**, because the cause is usually the deployment or an open merge. It is never repeated by itself, since each repeat would contact the site.
- **An apply is safe to repeat.** A venue this run wrote is not sent again. The server writes once for one confirmation.
- **A lost answer stays visible.** If an apply gave no answer, the review lists the venue under `possiblyWritten`, with the values that were sent, at once and after a restart. A later error, such as a site
  that is down, is shown beside it as `problem` and never replaces it.
- **Each unanswered apply and each of its groups is kept until that group is settled**, also one that only renews a date (`confirm`). A preview must show the group, with one of these: the sent values
  stored; for a renewal, a stored date later than its preview, because equal values prove nothing; or any state read after the 30 minutes in which its apply could still finish, by the server's clock. An answered apply of the same group settles it
  too. A preview that leaves a group out says nothing about it, so it stays listed for the life of the run file. If the page no longer states it, look at the venue in the venue editor.
- A new run does not know about a lost answer. It looks at what the catalog holds, and lists only what is still missing or old.
- **Anything that changed after the review is not written.** The venue is reported as `stale_preview` or `changed_since_preview` and waits for a new preview and review.
- The review's confirmation covers every preview in the run file, so a new preview needs a new review.
- With the mode off, every step that calls the deployment stops at once and the run file keeps its place.
- **Speed.** The tool waits 2 seconds between venues. The server also limits reads for everyone, [as described there](place-enrichment-official.md#how-the-page-is-read). The tool waits as long as it is told, five tries at most, and then stops.

Exit codes: 0 done, 1 failed, 2 wrong usage, 3 stopped or something is left to do.

## Check it

These need no network, account or key:

```sh
pnpm --filter backend exec vitest run convex/placeEnrichment convex/model/venueCategory
```

```sh
node --test tools/place-enrichment-batch.test.mjs
```

`tools/verify-place-enrichment-batch.mjs` walks five invented venues through a real, empty, anonymous local backend. It refuses any other deployment. It gives the backend invented page
facts, and the one site it asks for ends in `.invalid`, which never exists. CI runs the same steps on `convex-test`. Prepare a new checkout as in
[Phase 3C.2](place-enrichment-official.md#on-a-real-local-backend), then run this in the second terminal instead:

```sh
export CONVEX_AGENT_MODE=anonymous && node ../../tools/verify-place-enrichment-batch.mjs
```

Expected: ten numbered lines, then `The place enrichment batch workflow passed`, and exit code 0. Use a new backend for each check, because both need an empty one.

## Defaults to approve before turning it on

1. **90 days** before hours are old.
2. **10 sites a preview**, 20 at most, so a person can review them within the 30 minutes that a preview lasts.
3. **The read limits**: 6 a minute for one site after a burst of 3, and 30 a minute for all after a burst of 10.
4. **Hours only** decides who is read, unless `--facts=all` is passed.

The defaults of [Phase 3C.2](place-enrichment-official.md#defaults-to-approve-before-turning-it-on) are still open too, `robots.txt` among them.

## Known limits

- A site that states no hours is read again by every new run, because nothing in the catalog remembers the attempt. Continue one run file instead of starting new ones.
- Confirmed venues have no index, so a plan looks at every venue of the city. In a large imported city most of them need a website first. The approved ones are found at once.
- A venue approved or added after the plan passed its place in the city is found by the next run.
- A plan's cursor can stop working after a deploy that changes the query. Start a new run then. Nothing is lost except the place in the list.
- Two commands on one run file at the same time can overwrite each other's notes. The catalog stays right, because a confirmation works once.
- The category check knows only common schema.org types, and stays silent when kinds overlap, such as a café stored as food.

## Roll back

Unset `PLACE_ENRICHMENT_MODE`, or stop running the tool. Reverting the code is safe at any time: no table, index or stored field is new.
