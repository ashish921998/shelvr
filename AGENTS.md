# Agent instructions

## Start here

Read `CLAUDE.md` before changing code. It is the detailed source of truth for
the product model, architecture, commands, and conventions. Keep this file
short and use it as the routing layer rather than duplicating that reference.

For Swift changes and reviews, use the `write-swift` skill. Check `swift --version`
and the target’s isolation settings before applying its concurrency guidance.

Before editing native app code, consult the Expo SDK 58 documentation linked in
`CLAUDE.md`. Before editing `apps/backend/convex/**`, read
`apps/backend/convex/_generated/ai/guidelines.md` and use the Convex-specific
workflow described there.

## Repository map

- `apps/native` is the Expo Router client.
- `apps/web` is the marketing site and its server-backed waitlist routes.
- `apps/backend` is the Convex backend package; `apps/backend/convex` is its source of truth.
- `apps/ios` is the SwiftUI app that replaces the Expo client on iOS, one milestone at a time
  (`docs/plans/swift-migration.md`). The Expo client stays as the Android app. Logic lives in the `ShelvrKit` package, which
  `swift test` runs on the Mac; `Shelvr.xcodeproj` holds the views. Debug builds are
  `app.shelvr.save.preview` on the dev deployment.

### Where things live

Check here before searching. Paths that start with `src/` are under `apps/native`
and paths that start with `convex/` are under `apps/backend`. Paths that start with `apps/`, `docs/`, `tools/` or
`.github/` are relative to the repository root.

- **No `hooks/` or `features/` directory.** Hooks and feature logic sit flat in
  `src/lib` as kebab-case files. Standalone hooks are named `use-*.ts`; a hook
  that belongs to one feature is exported from that feature's module
  (`useTrialReminder` in `trial-reminder.ts`, `useHomeFeed` in `home-feed.tsx`),
  so search for the hook name, not the filename. Subfolders exist only for
  `src/lib/share` and `src/lib/splash`.
- **Design tokens:** `src/unistyles.ts`. Motion: `src/lib/motion.ts`. Haptics:
  `src/lib/haptics.ts`. Shared
  primitives: `src/components/ui` (`themed-text.tsx`, `button.tsx`). See `docs/architecture/design-system.md`.
- **Paywall and entitlement:** `src/lib/entitlement.ts` owns `useEntitlement`,
  `openPaywall`, `openPaywallOutcome` and `restorePurchases`. An action that
  needs Pro asks `useProGate` in `src/lib/pro-gate.ts`, which checks access,
  handles the server's `pro_required`, opens the paywall and reports a resume.
  Around it: `trial-reminder.ts`, `paywall-funnel.ts`,
  `paywall-telemetry.ts` and `revenuecat-*.ts`.
  The server side is `convex/subscriptions.ts`.
- **Home:** the Library tab, `src/lib/home-feed.tsx` (`HomeFeedProvider`,
  `useHomeFeed`); its rows and sections are in `src/components/home`
  (`home-places.tsx`, Recents in `recent-saves.tsx`); failed and placeless saves
  are in `review-saves.tsx` and `unplaced-toast.tsx`. The Plans, Cities and All
  saves rows are `library-rows.tsx`; the Cities screen is
  `src/app/(app)/cities.tsx` (`cities.tsx`) and the All saves screen is
  `src/app/(app)/saves.tsx` (`all-saves.tsx`), and saves are grouped by day in
  `src/lib/save-list.ts`. The tab bar is `src/components/tab-bar.tsx`: Library
  or Map, the + that opens the Add spots sheet (`src/app/(app)/add-spots.tsx`,
  `src/components/add-spots`, whose How to share and Save with Siri tiles open
  `src/app/(app)/how-to-share.tsx` and `src/app/(app)/save-with-siri.tsx`; the Siri phrases in
  `src/lib/siri-phrases.ts` must match `apps/native/app-intents/ShelvrShortcuts.swift`, which
  `siri-phrases.test.ts` checks), and Plan a date, which picks a city through
  `src/lib/plan-picker.tsx`. The city page is `src/app/(app)/city/[name].tsx`, with its
  map in `src/components/city` and Plan a date / Plan a trip in `src/lib/city-plan.ts`.
  Plan a date is the `src/app/(app)/date-plan.tsx` route, with its screens in
  `src/components/date-plan`, state in `src/lib/date-plan.ts` and backend in
  `convex/datePlans.ts` (rules in `convex/model/dateRank.ts`).
  Retired routes redirect to Home through `src/lib/home-href.ts`.
- **Shared lists:** route `src/app/(app)/shared-list/[id].tsx`, the form
  `new-shared-list.tsx`, `add-list-place.tsx`, the root Join screen
  `src/app/list-invite/[token].tsx`; rows and cards in `src/components/shared-list`,
  with the "Priya added 3 places" line in `list-activity.tsx`; hooks and helpers in
  `src/lib/shared-lists.ts`, the pin drop for new places in `src/lib/fresh-pins.ts`,
  the join coordinator in `src/lib/invite-join.ts` with its SecureStore slot
  `pending-invite.ts`, gating in `list-gate.ts`; backend `convex/sharedLists.ts` and
  `convex/model/sharedLists.ts`.
- **Vote links:** the city page's votes row and ask sheet in `src/components/city`
  (`plan-votes-row.tsx`, `ask-votes-sheet.tsx`) with their logic in `src/lib/plan-votes.ts`;
  backend `convex/planShares.ts` (`cityPlanVotes`, `recordPlanVote`) with rules in
  `convex/model/planVote.ts`; the web vote page `apps/web/src/app/(en)/p/[token]/page.tsx` with
  `apps/web/src/components/PlanVote.tsx`. The first-vote push is `sendPlanVote` in
  `convex/notificationDelivery.ts`, with its rules in `convex/model/planVote.ts`.
- **Map tab:** route `src/app/(app)/(tabs)/(map)/index.tsx`, map, search and filter chips in
  `src/components/map` (`map-header.tsx` is the city title, search field and Cancel, with
  `map-round-button.tsx` behind the search, profile and locate buttons; `map-empty.tsx` is the
  no-places card; the title's city comes from `src/lib/use-map-city.ts`), filter rules in `src/lib/map-filters.ts` and
  `convex/model/placeKinds.ts`, each pin's emoji in `src/lib/map-pin-emoji.ts`, data from
  `convex/mapPlaces.ts`. Discover pins come from the hand-filled `places` table
  (`convex/places.ts`, filled by `places:addByName` and `placesImport:importGoogleMapsList`) and
  join the person's own pins in `src/lib/map-discover.ts`. The plan is `docs/plans/social-map.md`;
  the long-term place model is `docs/architecture/place-catalog.md`.
- **Support chat:** iOS `apps/ios/Shelvr/SupportChatView.swift`, opened from Profile and by
  `/support` links; backend `convex/support.ts` (chat, handoff, the `/support/email` inbound
  webhook), the Gemini answer in `convex/supportBot.ts` from the guide in
  `convex/model/supportGuide.ts`, helpers in `convex/model/supportChat.ts`. Handoff emails go
  through `convex/feedback.ts`; team replies push through `sendSupportReply` in
  `convex/notificationDelivery.ts`.
- **Item detail:** route `src/app/(app)/item/[id].tsx`, body
  `src/components/item-detail.tsx`.
- **Saving:** share flow in `src/lib/share` and `src/app/(app)/share.tsx`;
  the Add sheet (`src/app/(app)/add.tsx`), opened from Add spots' Paste a link,
  takes a pasted link only.
- **Onboarding:** screen `src/app/(app)/onboarding.tsx`, steps in
  `src/components/onboarding`, state in `src/lib/onboarding.tsx`,
  `onboarding-steps.ts`, `onboarding-progress.ts` (where the person is in the
  flow: steps, answers, skip and back rules, step analytics) and
  `pending-onboarding.ts` (the handoff finished onboarding leaves).
- **Copy:** `src/locales/en.json` is the source catalog; `t()` and
  `useAppLocale()` come from `src/lib/i18n.ts`. `src/locales/catalogs.ts`,
  `src/locales/message-types.ts` and
  `convex/model/notificationTranslations.json` are written by
  `pnpm localization:generate` (a root script). Do not edit them by hand.
- **Analytics:** `src/lib/analytics.ts` holds the typed client event map
  (`AnalyticsEventProperties`); server capture is `convex/analytics.ts`. Read
  those rather than grepping call sites.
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
- **Large files:** `convex/items.ts` (about 2,600 lines), `convex/ai.ts` (about 1,650)
  and `convex/model/pageReadCore.ts` (about 500). The recommendation action
  lives in `convex/aiRecommendForSpace.ts`.
  Search for the export name first and read that range, not the whole file.
- **Dev fixtures:** `convex/devFixtures.ts` seeds items, spaces and a Pro
  subscription for the anonymous dev user.
- **Tests:** co-located `*.test.ts(x)`; shared setup in `src/test.setup.ts` and
  `convex/test.setup.ts`. Never put a test file under `src/app`: Expo Router
  bundles that tree.
- **Design handoffs, marketing assets and store media** are not in this repo.
  They live in the separate `shelvr-notes` repo.
- **Running on a simulator:** `docs/architecture/local-qa.md` covers worktree
  setup, the dev client link, sign-in, fixtures, and forcing onboarding or the
  paywall.
  For local development and agent testing, use the `E2E_DEVICE` in the
  gitignored `tools/e2e/.env.local` when present, including when passing
  `--device` to an Expo build. Final QA uses its `E2E_QA_DEVICE` explicitly;
  keep that simulator stock and never apply SimSlim to it. An explicit user
  device request takes precedence. If the configured development device is
  missing, report it rather than falling back to the final-QA device.
  New worktrees copy that local file from the main checkout before choosing
  a development device.
- **Proving a change on the simulator:** `.agents/skills/verify-shelvr`
  drives the `tools/e2e` suite and maps the core features it covers to their tests.
- **Proving account deletion:** `.agents/skills/account-deletion` runs
  `convex/accountDeletion.test.ts` and says how to read a failure. Use it before
  changing the deletion drain in `convex/users.ts`, a table with a user key, an
  owner check, or a function that writes rows for a user.
- **Proving photo saves keep their image:** `.agents/skills/image-import-storage`
  model-checks the image import and upload receiver in TLA+
  (`tools/formal/image-import`). Use it before changing those functions, the
  storage cleanup crons, or any code that deletes a `_storage` blob.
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
- `apps/native/src/**` files are kebab-case.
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
error; fix it or justify a targeted disable comment. The native app does not
use `expo lint`, which silently skips the `convex/` backend.

## Execution loop

1. Inspect the relevant files and preserve existing user changes.
2. Make the smallest complete change that matches nearby patterns.
3. Add or update behavior-focused tests for changed entry points and regressions.
4. Run the narrowest relevant local check and use GitHub CI for the full code gate.
5. Report the files changed, checks run, warnings, and anything intentionally skipped.

`pnpm run check` is `check:code` (lint, typecheck, codegen drift,
tooling tests, coverage thresholds, Knip, Syncpack) followed by the dependency
audit (`pnpm run audit`, blocks on high/critical). GitHub CI runs `check:code`.
The pre-push hook checks branch diffs with Git. Use `pnpm run check` when
you need the whole gate locally, and run one full gate at a time. The app-level
`check` scripts cover lint, typecheck and tests. A script change in
`apps/native/package.json` moves the native fingerprint. GitHub CI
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
under `apps/backend/convex/**`, `apps/native/src/**`, and `apps/web/src/**`.
Convex tests use `newConvexTest()` from `convex/test.setup.ts`; web tests use
Vitest with Node by default and jsdom when browser APIs are needed.

## Observability

- Native app: report handled failures with `analytics.captureError(event, error)`
  (stable snake_case event, sanitized message). Crashes are covered by the root
  `ErrorBoundary` in `src/app/_layout.tsx` plus PostHog exception autocapture,
  which the PostHog project setting must also enable server-side.
- Convex backend: `logEvent(level, event, fields)` from `convex/model/log.ts`
  emits one JSON line per event into the Convex log stream. Fields are scalars
  only (categories, codes, ids, counts), never messages, URLs, or user content.
- Web: server code uses `serverLog` from `apps/web/src/lib/serverLog.ts`; client
  render failures report via `captureWebException` from `app/error.tsx` and
  `app/global-error.tsx`.
- `GET /health` on the Convex site URL answers 200/503 for uptime monitors.
- ESLint `no-console` blocks ad-hoc logging outside those logger modules and
  tests; `console.warn` stays allowed in native `src/`.

## Deployment

- `main` requires pull requests and up-to-date `check` and `convex api contract`
  checks, including for admins; no approving review is required. The production
  environment permits only `main` and has no human approval gate.
- `deploy.yml` runs after CI completes on `main` and deploys Convex
  production, nothing else. No approval gate: CI, each acting job's freshness
  check, and the pull request's public-contract check hold the line. One-time
  setup is the `CONVEX_DEPLOY_KEY` repo secret. Client updates ship only from
  `release.yml`, which deploys the same commit's backend first.
- `release.yml` is dispatched manually for Android EAS store builds
  (`--auto-submit` requires the Play key secret) or Android production-channel
  OTA. The Expo app no longer ships on iOS.
  Both manual workflows require successful main push CI for the selected
  commit. Release deploys that commit's backend before the client and shares
  Deploy's concurrency group; it also requires `CONVEX_DEPLOY_KEY`.
  Non-main dispatches fail explicitly.
- OTA uses EAS production's plaintext/sensitive variables, never Secret
  values. Both workflows validate readable production Convex URLs and both
  RevenueCat public SDK keys before publishing. Set them with `eas env:set`
  (`--name`, `--value`, `--environment production`, `--visibility sensitive`).
  The verifier also requires readable `GOOGLE_MAPS_API_KEY`,
  `POSTHOG_PROJECT_TOKEN`, and `POSTHOG_HOST` to keep fingerprint inputs
  consistent. Validation and publication both pin `APP_VARIANT=production`.
- OTA updates reach installs only by matching native fingerprint. The rule, the
  `Native-Fingerprint: changed` trailer and the check commands are under Working
  conventions in `CLAUDE.md`.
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

| Rule                                                                                                         | Enforced by                                                                                                      | Fails in                             |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| File and identifier naming                                                                                   | ESLint `check-file`, `naming-convention`                                                                         | `lint`                               |
| Complexity limits, zero lint warnings                                                                        | ESLint `complexity`, `max-*`, `--max-warnings 0`                                                                 | `lint`                               |
| No `console.*` in app code outside the loggers                                                               | ESLint `no-console` (native `src/` allows `warn`)                                                                | `lint`                               |
| GitHub runs the full `check:code` gate                                                                       | CI `Gate` step                                                                                                   | CI `check`                           |
| Local E2E settings precede launch values; overrides and CI semantics hold                                    | `tools/e2e-config.test.mjs` imports config and launch settings in isolated processes                             | `check:code`                         |
| Pre-push checks branch diffs with Git and skips deletes and tags                                             | `tools/pre-push.test.mjs` pushes through the real hook                                                           | `check:code`                         |
| Convex modules the app imports pull in no server-only package (zod, ai, linkedom)                            | `src/lib/client-bundle-imports.test.ts` walks their imports                                                      | `check:code`                         |
| `_generated/api.d.ts` lists every Convex module                                                              | `tools/verify-convex-codegen.mjs`                                                                                | `check:code`                         |
| Copy lives in `en.json`; generated catalogs untouched                                                        | `localization-source.test.ts`, `localization-catalogs.test.ts`                                                   | `check:code`                         |
| French app copy says vous; German says Inhalte, not Saves                                                    | `src/lib/localization-register.test.ts` (exceptions keyed by message, with a reason)                             | `check:code`                         |
| No dead code; one version per dependency                                                                     | Knip, Syncpack                                                                                                   | `check:code`                         |
| `tools/*.test.mjs` that run git use `createRepo()`                                                           | `tools/temp-repo.test.mjs`                                                                                       | `check:code`                         |
| App Review notes quote only text in `en.json`, the App Intents or the paywall list                           | `tools/onboarding-sync.test.mjs` (bold is read only under Onboarding)                                            | `check:code`                         |
| Notes and e2e helpers are walked when the onboarding flow version moves                                      | The same test checks their numbers in `tools/onboarding-walks.json`, not the walk                                | `check:code`, number only            |
| The paste-ready App Review notes fit App Store Connect's 4,000 characters                                    | `tools/onboarding-sync.test.mjs` counts the block after the intro, newlines included                             | `check:code`                         |
| e2e helpers use the app's current labels                                                                     | `e2e ios` workflow, on the `run-e2e` label, not required                                                         | nowhere blocking                     |
| Public Convex `args` and `returns` stay compatible                                                           | `tools/verify-convex-api.mjs` from the fork point; one trailer acknowledges the whole range                      | CI `convex api contract`             |
| No new code comments: run `/pstack:no-comments`. A comment on a rule we cannot change takes `Comments: kept` | `tools/verify-comments.mjs` fails a file whose comment count rises from the fork point                           | CI `convex api contract`             |
| OTA reaches only builds with the same native fingerprint                                                     | `tools/verify-ota-compatibility.mjs` blocks the publish; `tools/verify-native-fingerprint.mjs` only warns on PRs | OTA `before_update`; CI warns        |
| A PR shows how it was verified; UI shows a screenshot                                                        | `tools/verify-pr-evidence.mjs`                                                                                   | CI `PR evidence`                     |
| A PR records a REVIEW.md review                                                                              | `tools/verify-pr-evidence.mjs` (the `### Review` section)                                                        | CI `PR evidence`                     |
| PR screenshots never stay in the repository; they are linked by commit SHA                                   | `tools/verify-pr-evidence.mjs` (`isCommittedEvidence` on the files a PR adds)                                    | CI `PR evidence`                     |
| No high or critical advisories                                                                               | `pnpm run audit`                                                                                                 | `check`, CI on dependency PRs, daily |
| Public queries and mutations use the auth builders or are in `PUBLIC_ON_PURPOSE`                             | ESLint on raw `query`/`mutation`; `convex/model/publicFunctions.test.ts`; public actions stay review-only        | `lint`, `check:code`                 |
| A built function refuses a signed-out and a deleting caller before its handler                               | The same test calls each one with a ctx stub and fails if a builder calls the handler first                      | `check:code`                         |
| A `PUBLIC_ON_PURPOSE` reason matches its handler                                                             | Review against `REVIEW.md`; CODEOWNERS only labels the file                                                      | nowhere                              |
| No client `userId`; `liveOwner` before acting for an account                                                 | Review against `REVIEW.md`                                                                                       | nowhere                              |
| `requireProEntitlement`; `aiAllowed` before content leaves                                                   | Review against `REVIEW.md`                                                                                       | nowhere                              |
| AI passes touch only `suggested` memberships                                                                 | Review against `REVIEW.md`                                                                                       | nowhere                              |
| No database `.filter((q) => ...)` in `convex/` outside tests                                                 | ESLint `no-restricted-syntax` (name an index instead)                                                            | `lint`                               |
| `logEvent` scalars; `safeFetch`                                                                              | Review against `REVIEW.md`                                                                                       | nowhere                              |
| Convex test harnesses come from `newConvexTest()`                                                            | ESLint `no-restricted-imports` on `convexTest` outside `convex/test.setup.ts`                                    | `lint`                               |
| Convex tests drain scheduled work with `vi.runOnlyPendingTimers`, not `vi.runAllTimers`                      | ESLint `no-restricted-syntax` on `finishAllScheduledFunctions(vi.runAllTimers)`                                  | `lint`                               |
| No test file under `src/app`                                                                                 | ESLint `no-restricted-syntax` on `src/app/**/*.{test,spec}.*`                                                    | `lint`                               |
| Haptics go through `@/lib/haptics`                                                                           | ESLint `no-restricted-imports` on `expo-haptics` outside the helper and its test                                 | `lint`                               |
| `captureError`                                                                                               | Review against `REVIEW.md`                                                                                       | nowhere                              |
