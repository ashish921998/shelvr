---
name: verify-shelvr
description: Verify Shelvr on an iOS simulator. Use for SwiftUI (apps/ios, Shelvr Preview) or Expo (apps/native, tools/e2e) when building, launching, testing a flow, capturing UI evidence, or running a bug bash.
---

# Verify Shelvr

## Select an iOS simulator

Follow the [local simulator policy](../../../docs/architecture/local-qa.md#local-simulator-defaults)
for both apps. In a new worktree, first copy `tools/e2e/.env.local` and
`apps/native/.env.local` from the main checkout
([What a worktree needs](../../../docs/architecture/local-qa.md#what-a-worktree-needs)).
If you need a development fallback and neither an exported `E2E_QA_DEVICE` nor
the file names the final-QA simulator, ask the user which one it is first. Then
use this order:

1. Use the simulator the user explicitly requested.
2. For final QA, select `E2E_QA_DEVICE` explicitly.
3. For routine development and agent testing, use an `E2E_DEVICE` already
   exported in the environment, otherwise the file's `E2E_DEVICE`. An exported
   value wins, as it does in `tools/e2e/e2e.config.ts`.

List devices through Argent before building or launching. If an explicit target
or the final-QA simulator is unavailable, report it and resolve the target before
proceeding. If the development default is unset, missing, or busy, report that
and name an available development simulator. Keep the final-QA simulator stock
and exclude it from development fallbacks. Use one simulator at a time and leave
devices in use by other sessions alone. Set `simulator_udid` to the chosen
simulator's UDID and use it for the entire check.

## SwiftUI app (`apps/ios`)

1. Boot the selected simulator through Argent if it is shut down.
2. Prepare the Debug settings as described in the
   [iOS README](../../../apps/ios/README.md#development). From `apps/ios`, set
   `swift_derived_data` to a worktree-specific build directory, then build and
   install. The Debug preparation reads RevenueCat and PostHog settings from
   `apps/native/.env.local` or the exported variables. The build still succeeds
   without them, so when the flow you verify needs billing or analytics, stop
   unless that preparation script exits successfully:

   ```sh
   xcodebuild -project Shelvr.xcodeproj -scheme Shelvr -configuration Debug \
     -destination "platform=iOS Simulator,id=$simulator_udid" \
     -derivedDataPath "$swift_derived_data" build &&
   xcrun simctl install "$simulator_udid" \
     "$swift_derived_data/Build/Products/Debug-iphonesimulator/Shelvr.app"
   ```

3. If the build or the install failed, stop and report it. Launching then would
   open whatever build is already installed, and the evidence would come from
   the wrong revision.
4. Launch Shelvr Preview (`app.shelvr.save.preview`) through Argent. If Argent
   cannot initialize its launch helper, run
   `xcrun simctl launch "$simulator_udid" app.shelvr.save.preview`, then
   use Argent to inspect and drive the app. Use Debug anonymous sign-in on the
   development backend if the flow needs an account. A clean install opens
   onboarding: tap **Already have an account? Sign in**, then **Continue without
   account**, which only Debug builds show. It signs in only when the dev
   deployment sets `AUTH_ENABLE_ANONYMOUS=true`. That anonymous user is always
   Pro (`getEntitlement` in `apps/backend/convex/subscriptions.ts` returns
   `lifetime` for it) and the SwiftUI app has no `-E2EHidePro` switch, so the
   plan gate and its paywall never show. Verify those with an onboarded account
   that has no subscription and no free-save allowance (`freeSaves:getFreeSaves`
   returns `null`), then open the paywall from the gate's See plans.
   Confirm the starting screen and any required data, perform the user action,
   then verify the expected result in the app. Save a screenshot or recording
   of that result. For brief states, such as a loading skeleton, start recording
   before the action or hold the state in a local Debug build. Compare captures
   using the same app variant, screen and data state. Report build and UI results
   separately. A pull request that changes `apps/ios/Shelvr/` follows the
   evidence rule in the Expo [Evidence](#evidence) section.

## Expo app (`apps/native`)

Read the e2e guide first (`pnpm exec e2e guide` from `tools/e2e`, topics with
`pnpm exec e2e guide <topic>`). This skill only says what is true of Shelvr.
The config is `tools/e2e/e2e.config.ts` (one target, `ios`; tests
`tools/e2e/tests/**/*.e2e.ts`). Run every command below from `tools/e2e`.
Getting a worktree onto a simulator at all (dependencies, `.env.local`, the
dev client, building it) is in
[docs/architecture/local-qa.md](../../../docs/architecture/local-qa.md); read
it rather than guessing.

### Launch

The target's `app.command` starts its own Metro
(`expo start --dev-client --port 8091` in `apps/native`), waits for
`http://localhost:8091/status`, and stops it after the run. Its log goes to
`.e2e/metro.log`. The app is the installed development build
`app.shelvr.save.dev`, opened with `--initialUrl` pointing at that Metro, so
nothing is started by hand. Before a run:

- **Device.** Pass `E2E_DEVICE="$simulator_udid"` to each local runner command
  that uses the simulator, or set it in the MCP server environment for a live
  session. Leave Metro servers started by other sessions alone.
- **Port.** 8091 by default; `E2E_METRO_PORT` moves it. A Metro already on the
  port makes the run fail to start its own.
- **Env.** `apps/native/.env.local` and `apps/backend/.env.local` copied from the main checkout (a checkout
  made before the backend moved has no `apps/backend/.env.local`: create it there with the
  `CONVEX_DEPLOYMENT` line from `apps/native/.env.local`), pointing at
  the dev Convex deployment, with `EXPO_PUBLIC_AUTH_ENABLE_ANONYMOUS=true`.
  The dev deployment must set `AUTH_ENABLE_ANONYMOUS=true`.
  `GOOGLE_GENERATIVE_AI_API_KEY` (an AI Studio key, never committed) is needed
  by `save-link`, which saves a real page. A run with no
  key uses a local backend that sets `E2E_FAKE_AI=local-v1`, and the fake in
  `convex/model/fakeAi.ts` serves a fixture page
  (`https://fixtures.e2e.invalid/...`) for `save-link-fixture`, which skips
  itself unless the runner has `E2E_FAKE_AI=local-v1`. The fake refuses every
  deployment but a local one.
  To run those two by hand, start a throwaway local backend from `apps/backend`.
  Its setup writes deployment env vars, so make sure they land on the local
  backend and never on the shared dev deployment:
  1. Move `apps/backend/.env.local` and `apps/native/.env.local` aside (for
     example to `.env.local.bak`), and `unset CONVEX_DEPLOYMENT CONVEX_DEPLOY_KEY`
     in the shell. The CLI reads a configured deployment before anything else.
  2. `CONVEX_AGENT_MODE=anonymous npx convex dev --once --typecheck disable --codegen disable`
     creates the local deployment and writes a new `apps/backend/.env.local`,
     then stops at the push.
  3. Check that new file: its `CONVEX_URL` must be `http://127.0.0.1:...`. If
     it is anything else, stop and restore the backups.
  4. Set its env with `npx convex env set`: `GOOGLE_GENERATIVE_AI_API_KEY ci-no-model`
     (that exact placeholder; a real key turns the fake off), `AUTH_ENABLE_ANONYMOUS true`,
     `E2E_FAKE_AI local-v1`, and the `JWT_PRIVATE_KEY` and `JWKS` that
     `node generateKeys.mjs` prints.
  5. Run `DATABASE_UDF_USER_TIMEOUT_SECONDS=10 npx convex dev --typecheck disable --codegen disable`
     and wait for "Convex functions ready".
  6. Write a new `apps/native/.env.local` with `EXPO_PUBLIC_CONVEX_URL` and
     `EXPO_PUBLIC_CONVEX_SITE_URL` from `apps/backend/.env.local`, and
     `EXPO_PUBLIC_AUTH_ENABLE_ANONYMOUS=true`.
  7. Run the tests with `E2E_FAKE_AI=local-v1 E2E_FIXTURE_RESET=backend`.
  8. Stop the backend and move both backed-up `.env.local` files back.
- **Data.** Every test's `beforeEach` (`startOnSeededHome` in
  `tests/seeded-home.ts`) signs in as the anonymous dev user and taps Settings >
  "Reset flow fixtures": a set of saves that group into cities
  (a Lisbon card is one), and Pro. That wipes the
  dev user's data, so never point it at an account you care about. A run against a local fake-model backend
  sets `E2E_FIXTURE_RESET=backend`, which resets through
  `npx convex run devFixtures:resetAnonymousUsersForE2e` instead; that mutation
  refuses any backend but the local fake-model one, so leave it unset
  against the dev deployment.
  `tests/onboarding.e2e.ts` does not start on the seeded Home: it launches
  with `-E2EFreshInstall YES` and starts from "Get started".

### Doctor

```bash
pnpm exec e2e list
E2E_DEVICE="$simulator_udid" pnpm exec e2e run tests/home-cities.e2e.ts
```

`list` loads the config and lists the tests without starting the app. The test
starts Metro, signs in, resets fixtures, opens Cities from Home's Cities row,
and verifies the Lisbon card.

`list` failing is the config or a dependency (`pnpm install` from the
worktree root). `run` failing in the `beforeEach` before Profile appears is the
bundle or the simulator: read `.e2e/metro.log` and check that the app is a
Debug dev client (local-qa.md, "Confirm the bundle is yours"). No
`dev-login-button` means the build is not the development variant or
`EXPO_PUBLIC_AUTH_ENABLE_ANONYMOUS` is not `true` in `.env.local`
(`src/lib/anonymous-auth.ts`). A button that shows but never signs in is
`AUTH_ENABLE_ANONYMOUS` missing on the dev deployment. The home-cities test needs no model. Run Doctor first whenever anything
looks off.

Taps that can be lost (the tab bar's `Add` and the Map's `Profile`) go
through `tapUntilVisible` in `tests/seeded-home.ts`: it taps again only when
the result has not appeared after a wait an accepted tap never needs. Each tap
is its own step in `.e2e/report.json`, so count them there: more than one tap
on one of those controls in a test means a tap was lost. A flow that still
fails is a failure to explain, not a flake to rerun away.

### Drive

Scripted, the normal lane: each core feature has a test under `tests/`
(see [features/](features/README.md)). Write new ones the same way:
`startOnSeededHome()` at the top, `openAddSheet` for the link field (Add, then Paste a link),
plain `screen` locators, and `agent.waitFor` with `vision: "only"` only where
the model writes the label (a link's title). Stable handles in this
app: test ids `add-article-input`, `dev-login-button`, `reset-flow-fixtures`;
the city cards on Cities, which `openCities` opens from Home's `Cities` row
(buttons named `<City>` without pins, or `<City>, N places` once mapped; do not
require the comma); the Map's `Profile` button; and the tab bar's `Library`,
`Add` and `Go out` buttons. The app opens on the Map, and `openHome` taps
`Library`; on Home the same tab bar button reads `Map`.

Live, over MCP: no `e2e mcp` server is registered in this repo. Add one for
your client with `--config tools/e2e/e2e.config.ts` (topic `mcp`), then
`open_session`, `observe`, and `locate` before writing a locator. The catalog
gets `open_app`, `swipe`, and `alert` from `mobileTools`; there are no
credentials or secrets, sign-in is the dev button. A live session starts the
same Metro on 8091, so never run one beside a test run.

### Evidence

Every run writes `.e2e/report.json`; a failed test gets its trace under
`.e2e/artifacts/`; `--trace on` adds one for passing tests, `--video on` records
an MP4 per attempt (topic `running`). The next run clears `.e2e/artifacts/`,
Doctor included, so a proof that must outlive it runs with
`--output .e2e/proof/<name>`. All of `.e2e/` is gitignored
(`tools/e2e/.gitignore`). Never leave screenshots or videos in the repository. A pull request
that touches UI files (`tools/verify-pr-evidence.mjs`) needs a screenshot or
recording embedded under Verification → Evidence in its description: upload it
there, quote the run's summary lines beside it, then delete the local copy.
Without a browser to upload with, commit the images under `.pr-evidence/` on the
branch, link each as `https://raw.githubusercontent.com/<owner>/<repo>/<sha>/<path>`
at that commit, and delete them in the next commit; the check fails a ready pull
request that still adds them, and the SHA links keep working after the merge. When
nothing on screen changed, say why under Evidence and add the `no-ui-change`
label; the label alone fails the check.

A proof goes through the user's path: the tab bar's Add, the city cards, the labelled
fields and buttons, never a Convex function called directly. It captures the
action and the state after it. Side effects live in the dev Convex deployment
(`items`, `spaces`, `spaceItems`), and the flows read them back through the app:
a saved link shows under its city or under Without a place. Nothing
is mocked; link reads and titles go through the real backend and model.

### Bug bash

Not set up yet; this skill was generated without one, so the bug bash is
unproven. The charters are in [features/](features/README.md), one block per
feature, in the `slug|target|agent|charter` format topic `bug-bash` reads. To
run one, write an untracked `tools/e2e/e2e.bugbash.config.ts` that spreads
`e2e.config.ts`, adds `tests/bugbash/**` to the glob and the personas, and says
in its `context` that the seeded fixtures, the anonymous dev user, and the
development build are not bugs. Output goes to `.e2e/bugbash/`, already
ignored. Only one explorer at a time: there is one simulator and one Metro
port. A finding is a bug once `tests/bugbash/<slug>.e2e.ts` fails with
`ASSERTION_FAILED` on the assertion that encodes it.

### Cleanup

The runner stops the Metro it started; `close_session` stops the one a
session started. A simulator you booted, shut down with
`xcrun simctl shutdown <udid>` when done; one that was already booted stays.
Stop processes by the pid you started, never by name. The dev user's data is
reset by the next run, so there is nothing to undo there. Keep `.e2e/proof/`
and `.e2e/report.json` until the result is reported, then delete the
screenshots and videos under `.e2e/`.

### Helpers

None. The e2e CLI is the helper.
