# Venue editor

The venue editor is how Shelvr's staff curate the [global catalog](place-catalog.md): find a venue, add a missing
one, correct and lock its facts, approve it for date and trip plans, and mark it as a Shelvr Pick (Phase 4A). It is a
page that runs only on the operator's own computer. Nothing on the public website or in the apps leads to it.

The [date and trip planners](../plans/places-planner-suggestions.md) read the approvals through `readEditorialCandidates`, once their controls are on.

## Open it

You need this repository and the same Convex access that `convex run` already uses. There is no staff account.

```sh
node tools/place-editor.mjs --edit
```

It prints the deployment it is set to and a link with a one-time key. Open the link. Stop the editor with Ctrl+C, which also ends the key.

| Command                                                          | What it can do                    |
| ---------------------------------------------------------------- | --------------------------------- |
| `node tools/place-editor.mjs`                                    | Look at the configured deployment |
| `node tools/place-editor.mjs --edit`                             | Edit it, unless it is production  |
| `node tools/place-editor.mjs --prod`                             | Look at production                |
| `node tools/place-editor.mjs --prod --edit --confirm-production` | Edit production                   |

The city must exist first. The command that seeds Lisbon is in the [Lisbon pilot report](../reports/lisbon-catalog-pilot.md). It
needs no import of open data. `convex run` seeds the configured deployment. To seed production, check the target first and add `--prod` after `convex run`.

## Curate a venue

1. Type the city and choose **Set city**.
2. Search for the venue. If it is missing, choose **Add a venue**, fill in the form and choose **Check**. The check writes nothing. It lists venues
   that may be the same one, and says what adding does.
3. **An added venue is in everyone's search at once.** It is not on Discover, and no plan uses it.
4. Correct each section and choose **Save and lock**. Saving a right value without changing it also locks it. Every save names the page you
   checked. Google Maps, Apple Maps, Mapbox and OpenStreetMap are refused, for the reasons in
   [Provider data](place-catalog.md#provider-data).
5. To let saves link to the venue, enter its **Apple Place ID**, here or when you add it. First check that the ID names this venue, at this branch. The
   name and the map point need a source other than Apple first. An ID that another venue holds is refused, and nothing changes.
6. Choose the planning words and then **Approve for plans**. **Used in plans** shows exactly what the reader returns.

## What each decision means

| Decision           | Where it is stored                             | What it changes                                                         |
| ------------------ | ---------------------------------------------- | ----------------------------------------------------------------------- |
| A fact             | The venue, through `proposeGroups` as `editor` | The venue everywhere. Locks the whole section                           |
| Approved for plans | `placeSelections.approved`                     | Puts the venue in `readEditorialCandidates`. Protects it, as below      |
| Shelvr Pick        | `placeSelections.pickedAt`                     | Sets `isPick` on an approved venue. Protects the venue, approved or not |
| Planning words     | `placeSelections`                              | The words the reader returns                                            |

- `places.pickedAt` is never written, because the import audit flags it on a catalog row.
- Approval and Pick are separate. A Pick that is not approved is not in plans.
- **To be approved**, a venue needs: a stored city within 50 km, a valid point, a kind, one vibe or occasion, one group and one time of day. It must not be
  merged, hidden or closed. An unknown status is allowed. A venue from Apple needs its name and point entered again from another source. A second venue with the
  same name at the same spot as an approved one is refused. A city holds at most 300 approvals.
- **The reader checks again** each time. A venue that is hidden, merged or closed, or that moved to another city, leaves plans at once. One that is shown again
  or reopened returns. One that moved city needs a new approval there. Moved back, it is approved again, because the approval was given for that city.
- **An approval or a Pick protects the venue**, as other editorial choices do. Hiding imported venues or undoing their import leaves it alone, and no merge or import can merge it into another venue. Another venue can still be merged into it.
- An official website is `placeDetails.website` with a locked `contact` source from `editor`. The page asks the editor to confirm that the
  venue runs the site. [City batches](../plans/place-enrichment-batch.md) read only such sites, and list the venues that still need this.
- Locking a section locks all of it. After a visit length is saved, an automated reader can no longer fill seating, access or diet, which share the
  `attributes` group.

## Safety

- Every function in `placeEditor.ts` is internal, so no app or website can call it. Convex checks the operator's own access on each call.
- The local server answers only on `127.0.0.1`. Every call needs the key from the link, this page's own origin and host, and a small JSON body. It can call only
  the editor's own functions, and it refuses every write without `--edit`.
- The Convex key stays in the terminal process. The page never receives it.
- Each write carries a digest of the venue as it was loaded. If anything changed since, nothing is saved.
- A new venue needs the confirmation of exactly the check that was shown. The same request sent twice adds one venue.
- A hidden venue is never shown again, an id never moves and nothing is merged here.
- Logs hold the action and its outcome, and no venue.

## Check it on a local backend

`tools/verify-place-editor.mjs` starts the editor against a real, empty, local Convex backend and walks one invented Lisbon venue through it. It refuses any other
deployment and needs no account or key. CI runs the same steps on `convex-test`, which has no concurrent transactions and no real search index.

Use a separate checkout, so your own `.env.local` stays as it is, and a new backend. One that ran another check is not empty. In the first terminal:

```sh
git fetch origin && git worktree add ../shelvr-editor-check <commit>
cd ../shelvr-editor-check && pnpm install --frozen-lockfile
cd apps/backend && export CONVEX_AGENT_MODE=anonymous
unset CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT_TOKEN CONVEX_DEPLOYMENT CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY
pnpm exec convex init && pnpm exec convex env set GOOGLE_GENERATIVE_AI_API_KEY unused-on-this-backend
pnpm exec convex dev
```

Leave it running. When it says that the functions are ready, open a second terminal in the same `apps/backend` directory:

```sh
export CONVEX_AGENT_MODE=anonymous
unset CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT_TOKEN CONVEX_DEPLOYMENT CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY
git status --short convex/_generated
node ../../tools/verify-place-editor.mjs
```

`git status` must print nothing: Convex's own generator agrees with the committed files. The check must print eleven numbered lines, then
`The place editor workflow passed`, and exit with 0. It failed if it prints `FAILED:` or stops before line 11.

Then try the page on the same backend, and stop both terminals with Ctrl+C:

```sh
node ../../tools/place-editor.mjs --edit
```

Remove the checkout and its backend before trying again:

```sh
cd ../../.. && git -C shelvr-editor-check worktree remove --force "$PWD/shelvr-editor-check"
```

## Limits

- Search finds a venue by its name, not by its other names.
- A duplicate under a different name, with no word in common, is not found. The check also compares at most 50 similar names in
  the city, so it can miss one in a city with more.
- An approval that no longer counts, such as one on a hidden venue, still uses one of the city's 300 until it is removed.
- An Apple Place ID cannot be changed or removed here, and a venue that has one cannot be taken down here, merged away or undone with its import. `tools/place-visibility.mjs` refuses to hide it too, so check the ID before saving it.
- A venue added by hand can be taken down while it has no provider id. It cannot be brought back here, and its name stays taken at that spot.
- An imported venue without an Apple Place ID is hidden with `tools/place-visibility.mjs`, not here.
- An approved venue or a Pick cannot be merged into another one. Merge the other one into it, or remove the approval and the Pick first.
- There is no record of who made a change.

## Roll back

Stop opening the tool. Nothing else calls it, so nothing changes by itself. To take a venue out of plans, remove its approval. After a revert, keep `placeSelections`
and its indexes declared while it has rows. Keep `placeVisibilityChecks.updatedAt` optional too, because rows can now lack it. Venues added by hand stay in search: take down unwanted ones before the revert. Older code does not
protect approved venues or Picks. Until this code is back, do not hide venues or undo an import, merge venues, or import catalog records that carry an Apple id.
