# CLAUDE.md

This file provides guidance when working with code in this repository.

@AGENTS.md carries the "where things live" map for both apps. Check it before searching
for a module.

To review a change, follow `REVIEW.md` in full, including when a `/code-review` command is
running: its findings must meet `REVIEW.md`'s proof rule and use its tags and report format.

> Expo docs change quickly. Before writing native app code, read the versioned docs
> for the SDK pinned in `apps/native/package.json` (currently Expo SDK 58):
> https://docs.expo.dev/versions/v58.0.0/

## What this is

**Shelvr** is a "save-it-for-later" app. A user saves a link, image or note (most often a reel or
TikTok); a Convex action reads it and an LLM classifies it (title, tags, cities, places, spaces). Its places show under
their city on Home, and a city page has a map of them plus Plan a date / Plan a trip. The app
no longer shows **spaces**, but the backend keeps them for old builds and for the hidden space
behind each city's plans.

`apps/native` is the Expo app; its Convex backend is the `apps/backend` package, with the
functions in `apps/backend/convex` (the source of truth); `apps/web` is the marketing site only, with no auth or product UI, whose server routes
forward to Convex HTTP routes and store nothing. Business notes, marketing assets, metric
snapshots and store media live in the separate `shelvr-notes` repo; do not add them here.

## Commands

Use `pnpm`. `pnpm run check` from the repo root runs the full local gate, including the dependency
audit. GitHub CI runs `check:code`. The pre-push hook runs Git's whitespace and conflict-marker check
on the branch changes. Use focused local checks while iterating. `pnpm dev` does not start the
backend: run `pnpm --filter backend exec convex dev` in a second terminal, which also keeps
`convex/_generated/*` in sync. After changing copy in `locales/`, run `pnpm localization:generate`;
it writes every generated copy file, the Android `copy.xml` resources included.

Before UI work read [design system](docs/architecture/design-system.md); before visible copy
read [localization](docs/architecture/localization.md); before simulator QA read
[local QA](docs/architecture/local-qa.md).

## Backend rules that cross modules

- **Callers.** A public query or mutation is built with `authedQuery` / `authedMutation`
  (`model/auth.ts`) and reads `ctx.userId`. One that must answer a signed-out or deleting
  caller is listed with a reason in `PUBLIC_ON_PURPOSE` (`model/publicFunctions.ts`);
  `model/publicFunctions.test.ts` fails on anything else. Public actions have no builder: they
  derive the caller through the internal query or mutation they run.
- **Live owner.** `users.deleting` is a one-way marker set by `deleteCurrentUserAccount`.
  `liveOwner` (`model/auth.ts`) is the one definition of an account that may still own data;
  use it before acting for an account outside the builders.
- **AI permission.** Every path that sends a user's content to Gemini, SerpAPI or Treg checks
  `aiAllowed` / `isAllowed` (`aiConsent.ts`) first, and so do the current Apple Maps lookups
  (pins, Plan a date, Plan a trip). No preference record means allowed. With a legacy decline
  those calls are skipped; the save is still read (`readPage`) and settles from that reading.
  The old-build `trips.ts` calls Apple Maps without this check.
- **Settlement.** `completionPatch` and `failurePatch` in `model/settlement.ts` decide what a
  processing run writes to a save; `finalizeItem` and `failItem` are their adapters. Re-record
  `testdata/settlement/rows.json` only for an intended change, and review its diff.
- **External fetches** of a URL a user or a page supplied go through `model/safeFetch.ts`; host
  knowledge lives in the page readers under `model/readers/`, never in `ai.ts`. Calls to a fixed
  provider API (Expo, Apple, Google, FCM, APNs) use plain `fetch` with a timeout.
- **Logging** goes through `logEvent` (`model/log.ts`): one JSON line, scalar fields only.
- For any edit in `convex/`, prefer the `convex:convex-expert` subagent.

## What grep won't tell you

- **Old-build code looks dead but is a live contract.** `trips.ts`, `tripData.ts`, `plans.ts`,
  the space CRUD and suggestion functions in `spaces.ts`,
  `aiRecommendForSpace.ts` and the `recommendForSpace` wrapper in `ai.ts` have no caller in the
  current app. Installed builds and queued jobs still call them: do not
  delete or narrow them (see the contract rule under Working conventions).
- **Declared because rows carry them.** Keep these in the schema through any rollback:
  `users.deleting`, `users.emailKey`, `items.placeLocations`, `spaceItems.savedAt`, `tripPlans.listId`, `planVotes.name` and
  `planVotes.last`, `sharedListPlaces.went`, the `placeVisits` `stampPlaces` (and their `listPlaceId` and `alsoListPlaceIds`), `backfilled` and `listPlaceId` fields
  (with `itemId` optional, since a stamp from a shared list has no save), and the
  `placeRemovals`, `tripEveReminders`, `planVoteNotices` and `savePlaces` tables.
- **Run-by-hand backfills** after deploying the change that needs them, from `apps/backend`:
  `pnpm exec convex run --prod <fn> '{"cursor":null}'` with `items:backfillPlaceSearch`
  (finish it before releasing the search UI, and run it again after any change to `buildSearchText`),
  `placePins:backfillPage`, `savePlaces:backfillPage` (copies every ready save's city, place, title, link, site, author and type fields into `savePlaces`; run it once after the deploy that adds `savePlaces`, and finish it before releasing the change that reads that table; run it again after the deploy that adds the title fields, and finish it before releasing the apps that call `items:listCitySaves`), `spaces:backfillMembershipSavedAt` (gives every space membership its save's time, which space pages and planners sort by; run it once after the deploy that adds `spaceItems.savedAt`), `cityPhotos:backfillPage` (looks up a photo for every city already saved, spaced 1.5 s apart; run it once after the deploy that adds `cityPhotos`), `emailKeys:backfillPage` (writes the lowercase `emailKey` that `creatorAccess:grantCreatorPro` looks accounts up by; run it once after the deploy that adds the field, before the first grant), `placeVisits:backfillCountries` (old "We went" marks get a city
  and country; run it before the Passport client ships) or `places:reindexPage` (puts every Discover place
  in the geospatial index; run it once after the deploy that adds the index, and release the client that reads
  by area only after its last `places_reindexed` log line shows `done: true`; run it again after a dashboard
  edit to a place's status or point). Each schedules its remaining pages and is safe to restart.
- **Privacy rules the code enforces on purpose:** a shared list's place search sends Apple only
  the city name, never a member's pin; a plan from a shared list needs every contributor's AI
  permission, former members included; `sharedListPlaces` copies no save title or text, and
  its `itemId` goes only to the person who added it; an Apple refresh token is never returned,
  logged or passed as a scheduled job argument (`detachedAppleTokens` holds it instead); public
  item reads strip `places` and `placeLocations`; a vote page shows a saved link's cover image
  but never a photo save; a voter's first name goes only to the link's owner, never to the vote
  page.
- **An AI check cannot recall a request.** `aiAllowed` runs before a request goes out; a decline
  that lands mid-run is handled at settlement, which ignores the classification.
- **Rows outlive saves.** Deleting a save keeps its `tripStops` and `sharedListPlaces` rows.
- **Google Maps lists** are read through Google's undocumented list endpoint
  (`model/readers/googleMaps.ts`). A format change fails quietly to a plain page read.
- **Retired screens' links** open Home through `src/lib/home-href.ts` and
  `src/app/+native-intent.ts`, so an old link or notification never lands on a missing screen.
  A bare `/` link opens the Map tab, where the app starts.

## Environment variables

The variables are listed in code, not here:

- Native app: `apps/native/.example.env`, plus `apps/native/app.config.js` and the profiles in
  `apps/native/eas.json`, which set `APP_VARIANT` (and `ANDROID_BUILD_ARCHS` on the
  development profiles)
- Swift app: `apps/ios/.example.env` (Debug SDK settings and the local simulator ids)
- Web app: `apps/web/.env.example`
- Convex deployment: the `env` block in `apps/backend/convex/convex.config.ts`, where the schema
  requires only `GOOGLE_GENERATIVE_AI_API_KEY`. Convex Auth's `JWT_PRIVATE_KEY`, `JWKS`,
  `AUTH_GOOGLE_*` and `AUTH_APPLE_*` are not declared there; `README.md` → Convex Auth sets
  them up

The Convex CLI reads and writes `apps/backend/.env.local` (`CONVEX_DEPLOYMENT` and the deployment URLs). For the Expo app, copy `apps/native/.example.env` to `apps/native/.env.local`; for the Swift app, copy `apps/ios/.example.env` to `apps/ios/.env.local`. To see what a variable does,
read the code that reads it. Feature switches such as `FREE_SAVES_ENABLED`, `SAVE_REMINDERS_ENABLED`,
`PLAN_VOTE_PUSH_ENABLED` and `VIDEO_TRANSCRIPTS_ENABLED` stay off until set to `"true"`, so a deploy
never turns one on.
`E2E_FAKE_AI` swaps Gemini for `model/fakeAi.ts` only on the local e2e backend, and is refused
anywhere else.

## Working conventions

`AGENTS.md` lists the one-line boundaries (no client `userId`, indexes, accurate validators,
`requireProEntitlement` and `claimSave`, logging, `newConvexTest()`); its table says what
enforces most of them, and `REVIEW.md` covers the review-only ones. These rules need more
than a line:

- **Public Convex functions are contracts.** The backend deploys on its own, OTA updates
  land one launch later and store builds lag for weeks, so an installed app keeps calling
  old shapes. Never change a public function's `args` or `returns` in the release that
  moves the client: expand (add a function or accept both shapes), deploy, move the
  client, then contract once the production channel shows no old bundle calling it.
  `tools/verify-convex-api.mjs` fails a pull request that changes or removes a public
  function's `args`, `returns`, `export` or kind (`query`, `mutation`, `action`).
  Add a `Convex-Api: changed` trailer, on a commit in the pull request (the check reads
  only commits after the merge base), only for a change an installed app survives: the
  expand step, or the contract step once no old bundle calls the old shape. The trailer
  passes the check either way. It cannot tell widening from narrowing, so an added field
  needs the trailer too.
- **AI passes write only `suggested` memberships** in `spaceItems`. Two exceptions: in a
  space with `autoFile` on (only while `dynamic` is on) the classifier inserts new matches
  as `saved`, for saves made after auto-file was turned on, never changing an existing
  row; and `steerItemForSpace` may update `intents` on `saved` memberships without
  changing their status. `saved` and `dismissed` belong to the user, and no AI pass
  overwrites them.
- **A table field is a one-way door once a row stores it.** Convex validates every row
  against the schema on deploy and rejects an undeclared field, so reverting the commit
  that added a field some row now carries fails the deploy. To back one out, stop writing it, keep it declared `v.optional(...)`,
  and drop the declaration once no row has it.
- **A moved native fingerprint strands OTA updates.** A change to a native module, a
  config plugin, `app.json` or `app.config.js` may move it, and the diff does not show
  it. Run `pnpm run verify:fingerprint origin/main HEAD` instead of guessing, and
  acknowledge an intended move with a `Native-Fingerprint: changed` trailer.
  `tools/verify-ota-compatibility.mjs` blocks a publish whose fingerprint does not match
  `apps/native/released-builds.json`: for production it runs as the `Verify the update can
reach the released build` step in `.github/workflows/release.yml`, for other profiles as
  the `before_update` hook in `apps/native/.eas/workflows/native-update.yml`. The fix is a store build, then recording
  the release. The pull-request check covers only the production
  variant and cannot see `eas.json` build fields, `.easignore` edits or pnpm patches.
  Details: [push notification builds and updates](docs/architecture/push-notifications.md#what-the-fingerprint-hashes).
- **Every pull request shows how it was verified** in the template's Verification section
  (Renovate and Dependabot aside): what ran and its result, evidence a reviewer can open,
  and what was not verified. A pull request that touches UI files (`UI_PATTERNS` in
  `tools/verify-pr-evidence.mjs`) embeds a screenshot or recording. If nothing on screen
  changed, say why under Evidence and add the `no-ui-change` label when opening the pull
  request (`gh pr create --label no-ui-change`), or to an open one with
  `gh pr edit --add-label no-ui-change`. The `PR evidence` check fails a ready pull
  request otherwise. Screenshots never land on `main`: an agent that cannot drag them into
  the description commits them under `.pr-evidence/`, links each by that commit's SHA
  (`https://raw.githubusercontent.com/<owner>/<repo>/<sha>/<path>`), and deletes them in a
  later commit. GitHub keeps every pull request's commits, so the links outlive the merge.
  The same check fails a ready pull request whose diff still adds a `pr-evidence` file, or
  an image or video under `docs/`, `.github/`, `tools/` (fixtures aside) or the root.
- **A task that may outlive a compaction keeps a `NOTES.md`** at the root of its checkout:
  the goal, decisions and why, dead ends, and the next step. Update it as you go and
  re-read it after compacting. It is gitignored, so each worktree has its own; never copy
  it between worktrees or move its contents to `main`.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`apps/backend/convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install` from `apps/backend`.

<!-- convex-ai-end -->
