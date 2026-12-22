# Agent instructions

## Start here

Read `CLAUDE.md` before changing code. It is the detailed source of truth for
the product model, architecture, commands, and conventions. Keep this file
short and use it as the routing layer rather than duplicating that reference.

For Swift changes and reviews, use the `write-swift` skill. Check `swift --version`
and the target’s isolation settings before applying its concurrency guidance.

Before editing `apps/backend/convex/**`, read
`apps/backend/convex/_generated/ai/guidelines.md` and use the Convex-specific
workflow described there.

## Repository map

- `apps/web` is the marketing site and its server-backed waitlist routes.
- `apps/backend` is the Convex backend package; `apps/backend/convex` is its source of truth.
- `apps/ios` is the SwiftUI iOS app. Logic lives in the `ShelvrKit` package, which
  `swift test` runs on the Mac; `Shelvr.xcodeproj` holds the views. Debug builds are
  `app.shelvr.save.preview` on the dev deployment.
- `apps/android` is the Kotlin Android app. Logic lives in the `kit` module, which
  `./gradlew :kit:test` runs; `app` holds the screens. `apps/android/README.md` covers
  building and releasing it.
- The Expo client that used to live in `apps/native` is retired and no longer supported.
  Functions the released Swift builds call stay (see the contract rule in `CLAUDE.md`).

### Where things live

Check here before searching. Paths that start with `convex/` are under `apps/backend`. Paths that start with `apps/`, `docs/`, `tools/` or
`.github/` are relative to the repository root.

- **Swift app:** one view file per screen in `apps/ios/Shelvr`, named after it
  (`LibraryView.swift`, `ExploreView.swift`, `OnboardingView.swift`, `PassportView.swift`,
  `TripPlannerFlow.swift`); their logic and models are in
  `apps/ios/ShelvrKit/Sources/ShelvrKit`. Design rules are `apps/ios/DESIGN.md`, with the
  tokens and controls in `apps/ios/Shelvr/DesignSystem`.
- **Kotlin app:** screens in `apps/android/app/src/main/kotlin/app/shelvr/save/<feature>`,
  their logic in `apps/android/kit/src/main/kotlin/app/shelvr/kit/<feature>`.
- **Pro:** the server side is `convex/subscriptions.ts`; `requireProEntitlement` gates
  each Pro function.
- **Plan a date:** backend `convex/datePlans.ts`, rules in `convex/model/dateRank.ts`.
- **Shared lists:** backend `convex/sharedLists.ts` and `convex/model/sharedLists.ts`.
- **Vote links:** backend `convex/planShares.ts` (`cityPlanVotes`, `recordPlanVote`) with
  rules in `convex/model/planVote.ts`; the web vote page
  `apps/web/src/app/(en)/p/[token]/page.tsx` with `apps/web/src/components/PlanVote.tsx`.
  The first-vote push is `sendPlanVote` in `convex/notificationDelivery.ts`.
- **Cities:** Shelvr's city identities are the `cities` and `cityNames` tables; the lookup is
  `convex/model/cityResolution.ts`, and `convex/cityIdentity.ts` seeds them by hand under the
  rules in `convex/model/citySeed.ts`. The design is in `docs/architecture/place-catalog.md`
  under Cities.
- **Map:** data from `convex/mapPlaces.ts`, filter rules in `convex/model/placeKinds.ts`.
  Discover pins come from the hand-filled `places` table (`convex/places.ts`, filled by
  `places:addByName` and `placesImport:importGoogleMapsList`). The plan is
  `docs/plans/social-map.md`; the long-term place model is
  `docs/architecture/place-catalog.md`, and its progress is `docs/plans/places-execution.md`.
  A place's provider ids are `placeProviderRefs`, written only through `setProviderRef`
  (`convex/model/providerRefs.ts`), apart from the one-time `placeProvenance:backfillReleases`; the
  backfill and audit are `convex/placeRefs.ts`.
  Open data (Overture, Foursquare) is normalized by `convex/model/openPlaces.ts` with the
  categories in `convex/model/placeVocab.ts`, and previewed by `tools/place-import.mjs`.
- **Support chat:** Profile and `/support` open `apps/ios/Shelvr/SupportChatView.swift`.
  `convex/support.ts` answers from `convex/model/supportGuide.ts`. Update the guide when
  navigation, labels, plan limits or available features change. Contact support opens
  the person's mail app without attaching the chat.
- **Copy:** `locales/en.json` at the repository root is the source catalog
  for every app and the backend, with the locale list in
  `locales/localization.config.json`. `pnpm localization:generate` (a root script)
  validates the catalogs and writes `convex/model/notificationTranslations.json` and
  the Android app's `apps/android/app/src/main/res/values*/copy.xml`; do not edit
  those files by hand. `tools/localization.test.mjs` checks the catalogs.
- **Analytics:** server capture is `convex/analytics.ts`; the Swift app's client is
  `apps/ios/Shelvr/Analytics.swift`.
- **Marketing site buttons and samples:** the App Store buttons in the site
  header, on the landing page and on the reel place finder's results are
  `apps/web/src/components/MapCta.tsx`. The homepage's phone deck shows the app screens listed in
  `apps/web/src/lib/appScreens.ts`, and the deck's motion is
  `apps/web/src/lib/phoneDeck.ts`. The date planner page's sample evening is
  drawn from `apps/web/src/lib/sampleCity.ts`, and the finder's sketch from
  `apps/web/src/lib/placeSketch.ts`. Their click-through
  queries are in `docs/analytics/growth-funnel.md`. Their emoji test is
  assigned before paint by the inline script from
  `apps/web/src/lib/ctaVariant.ts` in `apps/web/src/app/site-document.tsx`, and sent
  as `cta_variant` on every web event (`apps/web/src/lib/analytics.ts`).
- **Link reading:** `convex/model/pageRead.ts` (`readPage`, host dispatcher),
  shared extraction and recipe helpers in `convex/model/pageReadCore.ts`, and
  per-host readers in `convex/model/readers/` (Google Maps lists split by city in
  `convex/model/placeList.ts`), on top of
  `convex/model/safeFetch.ts` and `convex/model/externalUrl.ts`.
  `convex/ai.ts` only orchestrates the model call.
- **Domain language:** `GLOSSARY.md` at the repo root defines the terms to use in
  copy and docs (save, reading, classification, settlement). Tables and
  functions keep `items` and `finalizeItem`.
- **Finished-save rules:** `convex/model/settlement.ts` (`completionPatch`)
  decides what a processing run writes to a save; `finalizeItem` in
  `convex/items.ts` is its adapter. `convex/finalizeItem.grid.test.ts` pins the
  rules with the recorded rows in `convex/testdata/settlement/rows.json`.
  `failurePatch` in the same module is the rule for a failed run;
  `convex/failItem.test.ts` tests it through `failItem` and the stale cron.
  Re-record only for a change you intend, with the command in the test header,
  and review the row diff.
- **State machines:** `docs/architecture/state-machines.md` lists every status
  field and flag machine, which are explicit, and the patterns their bugs
  follow. Read it before adding a status value, flag, retry or lease.
- **Invariants:** `docs/architecture/invariants.md` lists the rules the code relies on
  without stating them, what checks each one, and the open ones ranked by harm.
- **Large files:** `convex/items.ts`, `convex/ai.ts`
  and `convex/model/pageReadCore.ts`. The recommendation action
  lives in `convex/aiRecommendForSpace.ts`.
  Search for the export name first and read that range, not the whole file.
- **Dev fixtures:** `convex/devFixtures.ts` seeds items, spaces and a Pro
  subscription for the anonymous dev user.
- **Tests:** co-located `*.test.ts(x)` in the backend and web app, with shared Convex
  setup in `convex/test.setup.ts`; Swift tests in `apps/ios/ShelvrKit/Tests`; Kotlin
  tests in `apps/android/kit/src/test`.
- **Design handoffs, marketing assets and store media** are not in this repo.
  They live in the separate `shelvr-notes` repo.
- **Running on a simulator:** `docs/architecture/local-qa.md` covers worktree
  setup, sign-in, fixtures, and forcing onboarding or the paywall.
  For local development and agent testing, use the `E2E_DEVICE` in the
  gitignored `apps/ios/.env.local` when present, including when passing
  `--device` to a build. Final QA uses its `E2E_QA_DEVICE` explicitly;
  keep that simulator stock and never apply SimSlim to it. An explicit user
  device request takes precedence. If the configured development device is
  missing, report it rather than falling back to the final-QA device.
  New worktrees copy that local file from the main checkout before choosing
  a development device.
- **Proving a change on the simulator:** `.agents/skills/verify-shelvr`
  builds the SwiftUI app, installs it and drives it through Argent.
- **Proving account deletion:** `.agents/skills/account-deletion` runs
  `convex/accountDeletion.test.ts` and says how to read a failure. Use it before
  changing the deletion drain in `convex/users.ts`, a table with a user key, an
  owner check, or a function that writes rows for a user.
- **Proving photo saves keep their image:** `.agents/skills/image-import-storage`
  model-checks the image import and upload receiver in TLA+
  (`tools/formal/image-import`). Use it before changing those functions, the
  storage cleanup crons, or any code that deletes a `_storage` blob.
- **Proving save processing settles once:** `tools/formal/save-processing`
  model-checks one save's runs, Retry, the stale sweep,
  `finalizeItem` and `failItem` in TLA+ (one `item_processed` event per run, no
  finalize or fail from a superseded run, every processing save settles). Run
  `tools/formal/run-tlc.sh tools/formal/save-processing/SaveProcessing.tla`
  before changing who owns a run or when those functions send telemetry.
- **Pull requests:** fill in `.github/pull_request_template.md`.
- **Reviewing a pull request:** follow `REVIEW.md`. It is the whole
  procedure, so any agent can review without a review bot.
- **Measuring a reviewer:** `tools/review-eval` holds past PRs that shipped a
  bug, plus clean ones, to score catch rate and false alarms.

## Naming conventions

ESLint enforces file and identifier naming (`eslint-plugin-check-file` and
`@typescript-eslint/naming-convention`; generated Convex files are exempt).

- `apps/backend/convex/**` modules and their co-located tests are
  lowerCamelCase.
- `apps/web/src/components/**` are PascalCase, `src/lib` modules are
  lowerCamelCase, and `src/app` keeps the fixed Next.js route filenames.
- Variables, functions, and parameters are camelCase, constants may be
  UPPER_CASE, and types, classes, interfaces, and enums are PascalCase.
  Leading underscores are allowed.

## Complexity limits

ESLint fails on functions over cyclomatic complexity 30, 50 statements,
block depth 4, or 4 nested callbacks. Extract helpers, hooks, or
subcomponents instead of disabling the rules. `max-lines-per-function` is
intentionally unset: long JSX render trees and long tests are common here and
carry less risk than branchy logic. Both apps lint with
`eslint . --max-warnings 0`, so a warning fails the gate the same as an
error; fix it or justify a targeted disable comment.

## Execution loop

Inspect the relevant files and preserve existing user changes. Make the smallest complete change
that matches nearby patterns. Add or update behavior-focused tests for changed entry points and
regressions; run the narrowest relevant local check and leave the full code gate to GitHub CI.
Report the files changed, checks run, warnings, and anything intentionally skipped.

`pnpm run check` is `check:code` (lint, typecheck, codegen drift,
tooling tests, coverage thresholds, Knip, Syncpack) followed by the dependency
audit (`pnpm run audit`, blocks on high/critical). GitHub CI runs `check:code`.
The pre-push hook checks branch diffs with Git. Use `pnpm run check` when
you need the whole gate locally, and run one full gate at a time. The app-level
`check` scripts cover lint, typecheck and tests. GitHub CI
audits a pull request only when it changes a `package.json`, the lockfile or
`pnpm-workspace.yaml`, and `audit.yml` runs it daily, where a failed run is the
alert for a new advisory. Knip's
Convex entries are the top-level `convex/*.ts` modules and their co-located
tests; every other file under `convex/` is a project file whose exports are
reported as unused unless another module imports them. The Convex CLI registers
every file under `convex/` though, so a `query` / `mutation` / `action` /
`internal*` function stays live through the router with no importer at all.
Keep registered functions in top-level modules, and confirm a reported export
against `_generated/api.d.ts` before removing it. Advisories
with no compatible fix yet are baselined in `pnpm.auditConfig.ignoreGhsas` in
the root `package.json`; re-evaluate that list when bumping dependencies.
Use `pnpm run coverage` when iterating on test changes. Tests are co-located
under `apps/backend/convex/**` and `apps/web/src/**`.
Convex tests use `newConvexTest()` from `convex/test.setup.ts`; web tests use
Vitest with Node by default and jsdom when browser APIs are needed.

## Observability

- Convex backend: `logEvent(level, event, fields)` from `convex/model/log.ts`
  emits one JSON line per event into the Convex log stream. Fields are scalars
  only (categories, codes, ids, counts), never messages, URLs, or user content.
- Web: server code uses `serverLog` from `apps/web/src/lib/serverLog.ts`; client
  render failures report via `captureWebException` from `app/(en)/error.tsx` and
  `app/global-error.tsx`.
- `GET /health` on the Convex site URL answers 200/503 for uptime monitors.
- ESLint `no-console` blocks ad-hoc logging outside those logger modules and
  tests.

## Deployment

- `main` requires pull requests and passing `check` and `convex api contract`
  checks (a branch need not be up to date with `main`), including for admins; no approving review is required. The production
  environment permits only `main` and has no human approval gate.
- `deploy.yml` runs after CI completes on `main` and deploys Convex
  production, nothing else. No approval gate: CI, each acting job's freshness
  check, and the pull request's public-contract check hold the line. One-time
  setup is the `CONVEX_DEPLOY_KEY` repo secret.
- `android-release.yml` is dispatched manually for a Play upload. It requires
  successful main push CI for the selected commit, deploys that commit's backend
  before the client and shares Deploy's concurrency group.
- The iOS app ships through Xcode Cloud (`apps/ios/ci_scripts`), with
  `apps/ios/Config/release.sh` as the fallback; `apps/ios/README.md` covers both.
- Web deploys via the Vercel Git integration on `main`; no workflow needed.
- Backend-first ordering: deploy compatible Convex changes before the client
  that needs them. Breaking changes go out as expand/contract, so an installed
  client must never reach a missing function or a stricter validator.

## Non-negotiable boundaries

- Derive the authenticated user from Convex context. Never accept a client-supplied
  `userId` in a public Convex function.
- Use indexes or search indexes for growing Convex tables. Keep every Convex
  function's `args` and `returns` validators accurate.
- Gate Pro features with `requireProEntitlement`, and link and note saves with `claimSave`.
- AI passes may change only `suggested` memberships, except that the classifier
  inserts new matches as `saved` into a space the user set to auto-file.
  User-owned `saved` and `dismissed` decisions stay intact.
- Keep secrets and user content out of source, logs, tests, and reports.
- Do not reintroduce the retired notes-app domain (`notes` table, OpenAI summary
  action, `/notes` routes).
- Do not edit generated Convex files unless the Convex workflow explicitly
  requires regeneration.

## Rules and what enforces them

The rules here and in `CLAUDE.md`, and what fails when one is broken. When you
are corrected for a rule already listed, fix the mistake and move the rule up
in the same change: remove the way to get it wrong, then types, then a lint or
CI check whose message names the fix, then a test. Docs come last. A row that
fails "nowhere" is a repeat waiting to happen. Drop a row once its mistake
cannot happen.

| Rule                                                                                                         | Enforced by                                                                                               | Fails in                             |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| File and identifier naming                                                                                   | ESLint `check-file`, `naming-convention`                                                                  | `lint`                               |
| Complexity limits, zero lint warnings                                                                        | ESLint `complexity`, `max-*`, `--max-warnings 0`                                                          | `lint`                               |
| No `console.*` in app code outside the loggers                                                               | ESLint `no-console`                                                                                       | `lint`                               |
| GitHub runs the full `check:code` gate                                                                       | CI `Gate` step                                                                                            | CI `check`                           |
| Every workflow job sets `timeout-minutes`                                                                    | `tools/security-workflows.test.mjs`                                                                       | `check:code`                         |
| A push to `main` runs in its own concurrency group; only PR runs cancel                                      | `tools/security-workflows.test.mjs`                                                                       | `check:code`                         |
| Pre-push checks branch diffs with Git and skips deletes and tags                                             | `tools/pre-push.test.mjs` pushes through the real hook                                                    | `check:code`                         |
| `_generated/api.d.ts` lists every Convex module                                                              | `tools/verify-convex-codegen.mjs`                                                                         | `check:code`                         |
| Copy lives in `en.json`; generated catalogs untouched                                                        | `tools/localization.test.mjs` runs the generator's `--check`; ShelvrKit `CopyTests`                       | `check:code`, `swift test`           |
| Android `copy.xml` matches the catalogs                                                                      | `tools/localization.test.mjs` runs the generator's `--check`; Android `StringResourcesTest`               | `check:code`, Android CI `:kit:test` |
| French app copy says vous; German says Inhalte, not Saves                                                    | `tools/localization.test.mjs` (exceptions keyed by message, with a reason)                                | `check:code`                         |
| No dead code; one version per dependency                                                                     | Knip, Syncpack                                                                                            | `check:code`                         |
| `tools/*.test.mjs` that run git use `createRepo()`                                                           | `tools/temp-repo.test.mjs`                                                                                | `check:code`                         |
| App Review notes quote only text in `en.json`, the App Intents or the paywall list                           | `tools/onboarding-sync.test.mjs` (bold is read only under Onboarding)                                     | `check:code`                         |
| App Review notes are walked when the onboarding flow version moves                                           | The same test checks their numbers in `tools/onboarding-walks.json`, not the walk                         | `check:code`, number only            |
| The paste-ready App Review notes fit App Store Connect's 4,000 characters                                    | `tools/onboarding-sync.test.mjs` counts the block after the intro, newlines included                      | `check:code`                         |
| Public Convex `args` and `returns` stay compatible                                                           | `tools/verify-convex-api.mjs` from the fork point; one trailer acknowledges the whole range               | CI `convex api contract`             |
| No new code comments: run `/pstack:no-comments`. A comment on a rule we cannot change takes `Comments: kept` | `tools/verify-comments.mjs` fails a file whose comment count rises from the fork point                    | CI `convex api contract`             |
| A PR shows how it was verified; UI shows a screenshot                                                        | `tools/verify-pr-evidence.mjs`                                                                            | CI `PR evidence`                     |
| A PR records a REVIEW.md review                                                                              | `tools/verify-pr-evidence.mjs` (the `### Review` section)                                                 | CI `PR evidence`                     |
| PR screenshots never stay in the repository; they are linked by commit SHA                                   | `tools/verify-pr-evidence.mjs` (`isCommittedEvidence` on the files a PR adds)                             | CI `PR evidence`                     |
| No high or critical advisories                                                                               | `pnpm run audit`                                                                                          | `check`, CI on dependency PRs, daily |
| Public queries and mutations use the auth builders or are in `PUBLIC_ON_PURPOSE`                             | ESLint on raw `query`/`mutation`; `convex/model/publicFunctions.test.ts`; public actions stay review-only | `lint`, `check:code`                 |
| A built function refuses a signed-out and a deleting caller before its handler                               | The same test calls each one with a ctx stub and fails if a builder calls the handler first               | `check:code`                         |
| A `PUBLIC_ON_PURPOSE` reason matches its handler                                                             | Review against `REVIEW.md`; CODEOWNERS only labels the file                                               | nowhere                              |
| No client `userId`; `liveOwner` before acting for an account                                                 | Review against `REVIEW.md`                                                                                | nowhere                              |
| An account-linked PostHog event goes through `deliverAccountEvent`; only `ai.ts` sends unchecked             | `convex/analytics.property.test.ts` (each sender against a deleting or gone owner, and a source scan)     | `check:code`                         |
| `requireProEntitlement`; `aiAllowed` before content leaves                                                   | Review against `REVIEW.md`                                                                                | nowhere                              |
| AI passes touch only `suggested` memberships                                                                 | Review against `REVIEW.md`                                                                                | nowhere                              |
| No database `.filter((q) => ...)` in `convex/` outside tests                                                 | ESLint `no-restricted-syntax` (name an index instead)                                                     | `lint`                               |
| `logEvent` scalars; `safeFetch`                                                                              | Review against `REVIEW.md`                                                                                | nowhere                              |
| Convex test harnesses come from `newConvexTest()`                                                            | ESLint `no-restricted-imports` on `convexTest` outside `convex/test.setup.ts`                             | `lint`                               |
| Convex tests drain scheduled work with `vi.runOnlyPendingTimers`, not `vi.runAllTimers`                      | ESLint `no-restricted-syntax` on `finishAllScheduledFunctions(vi.runAllTimers)`                           | `lint`                               |
