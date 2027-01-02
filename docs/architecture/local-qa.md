# Local QA: running a checkout on a simulator

How to get a branch or worktree running on a simulator and into the state a
check needs. Device ids, installed builds and anything else that belongs to one
machine stay out of this file.

## Local simulator defaults

Machine-specific device choices live in the gitignored `apps/ios/.env.local`
(template: `apps/ios/.example.env`), beside the Debug SDK settings:

```dotenv
E2E_DEVICE=<development-simulator-udid>
E2E_QA_DEVICE=<stock-final-qa-simulator-udid>
```

An exported `E2E_DEVICE` wins over the file. Agents use the development device
for routine development, builds and testing, and pass the final-QA device
explicitly for final QA. Nothing expands `E2E_QA_DEVICE` automatically or
changes a device's service profile.

Agents use only the selected, already booted simulator. If it is unavailable,
report the skipped check. Never start, stop or substitute a device.

Keep the QA device stock. Use SimSlim only on the separate development device,
with its local `.argent/simslim-development.json` profile. Verify that profile
before relying on its slim state, and reapply it after recreating the device.
Do not run a global `simslim watch`, which could also slim the QA simulator.
A configured device that is missing must be resolved explicitly; do not
substitute the final-QA device. A new worktree needs its own copy of
`apps/ios/.env.local`; use the main checkout's local profile path for any
SimSlim verification from that worktree.

## Repeating local lint checks

For one file, run ESLint directly, for example
`pnpm --dir apps/backend exec eslint --max-warnings 0 convex/aiConsent.ts`.
For repeated package checks, use `pnpm --filter backend lint:local` or
`pnpm --filter web-app lint:local`. Each caches results by file content in this
checkout. Checking a single file leaves the package cache intact.
A cached file can depend on another file that changed. After changes
to dependencies, plugins or import resolution, run `pnpm --filter backend lint`
or `pnpm --filter web-app lint` to clear that package’s cache and run a fresh pass.
CI always uses the fresh pass.

## What a worktree needs

1. **Dependencies.** `pnpm install --frozen-lockfile --prefer-offline` from the
   worktree root.
2. **`apps/ios/.env.local`.** Gitignored, so a fresh worktree has none. Copy it
   from the main checkout.
3. **`apps/backend/.env.local`.** Also ignored by Git. The Convex CLI reads its
   deployment from this file, so copy it too before running `convex` there.

`npx convex dev --once`, run from `apps/backend`, pushes the checkout's `convex/` to the dev deployment.
That deployment is shared, so a branch with schema changes changes it for every
other checkout.

To build, install and drive the SwiftUI app, follow
`.agents/skills/verify-shelvr`. The Kotlin app's emulator checks are in
[`apps/android/README.md`](../../apps/android/README.md#emulator-checks).

## Signing in and seeding data

- **Sign-in:** the anonymous "Continue without an account" button, which only
  Debug builds of the SwiftUI app show. The dev deployment must set
  `AUTH_ENABLE_ANONYMOUS=true`. `.agents/skills/verify-shelvr` says how to reach
  it from a clean install.
- **Fixtures:** `devFixtures.resetCurrentUser` seeds items, spaces and a Pro
  subscription.
- **Fixture vote link:** the reset also makes an Austin vote link with two
  votes, Sam's and a guest's. Its owner has no first name until one is set:
  `npx convex run users:setMyName '{"name":"Ashish"}' --identity '{"subject":"<userId>|cli","issuer":"cli","tokenIdentifier":"cli"}'`.
- **Vote pages:** vote links need `WAITLIST_SHARED_SECRET` on the backend and
  `apps/web/.env.local` with `CONVEX_SITE_URL` and the same secret. A Debug
  build of the SwiftUI app puts the local web server in the share text when
  launched with `SHELVR_WEB_URL` in its environment.
- **First-vote push:** needs `PLAN_VOTE_PUSH_ENABLED=true` on the backend. The
  fixture link already has a sent notice, so only a link made during QA
  pushes. To simulate the banner, replace `<udid>` with the selected, already
  booted simulator's ID and run
  `xcrun simctl push "<udid>" app.shelvr.save.preview payload.json`. Put the
  data (`url`, `kind`, `notificationId`) under `body`, where
  `PushNotificationOpen` (`apps/ios/ShelvrKit`) reads it.
- **Fixture shared list:** the reset also makes "Date night spots" with a
  partner, Priya, whose three places are new to the account. It leaves any real
  shared list the account is on, the way Leave list does, so Home after a reset
  shows only the fixture list.
- **A place arriving live:** with the list open,
  `npx convex run devFixtures:simulateSharedListActivity '{"listId":"<id>"}'`
  adds Priya's next place: Veracruz All Natural, then Zilker Park, then
  Torchy's Tacos, then `null`. `npx convex data sharedLists` gives the id. Open
  the list with `shelvr-preview://shared-list/<id>`.

## Getting into a specific state

- **Match the served paywall.** Before auditing paywall copy or layout, check
  that the development RevenueCat project's current offering matches the
  production current offering. Development's older `default` offering shows
  the V1 paywall, so QA against it gives misleading results. Test-store prices
  stay separate from Apple's.

- **First-run onboarding and the paywall.** A clean install opens onboarding.
  The anonymous development user is always Pro (`getEntitlement` in
  `convex/subscriptions.ts` returns `lifetime` for it), so it never sees the
  plan gate or the paywall. `.agents/skills/verify-shelvr` says which account
  to use instead.
- **Reduced motion.**
  `xcrun simctl spawn <udid> defaults write com.apple.Accessibility ReduceMotionEnabled -bool true`,
  then relaunch the app. Set it back to `false` when done.

## End-to-end journeys

`pnpm e2e:ios` from the repository root proves the app's critical journeys with
no manual steps. It starts a local Convex backend in `apps/ios/build/e2e/backend`
(fake model, anonymous sign-in, generated auth keys), builds the Debug app as its own app,
`app.shelvr.save.e2e`, with `SHELVR_CONVEX_URL` pointing at it, and runs the `ShelvrUITests` target on the
`E2E_DEVICE` simulator from `apps/ios/.env.local` (an exported `E2E_DEVICE` wins;
`E2E_QA_DEVICE` is refused). It never touches the shared dev deployment, refuses
a backend URL that is not 127.0.0.1, and exits 0 only if every test passes.

- One journey: `pnpm e2e:ios SaveLinkJourney`. The journeys are
  `SaveLinkJourney`, `SignInJourney`, `PlanDateJourney`, `PaywallJourney`,
  `ShareListJourney` and `DeleteAccountJourney`.
- Keep the backend up for driving the simulator by hand: `node tools/e2e-ios.mjs --serve`.
- Local runs, including `--serve`, require an already booted development simulator.
  The runner checks the selected device and competing builds before backend setup
  and again before launching tests. Keep the device running throughout the run.
  Only GitHub Actions CI can request a boot from the runner. Setting `CI=true`
  alone does not enable it.
- One run at a time per checkout: a second run exits while `apps/ios/build/e2e/run.lock`
  names a live run or a backend a killed run left behind, so it cannot delete files under
  a running backend.
- Under `apps/ios/build/e2e/`, the backend writes `convex.log` and a test run
  writes `xcodebuild.log` as output arrives. A test run also produces a
  `result-*.xcresult` bundle. With `--serve`, only the backend runs. Any Xcode
  log or result bundle there belongs to an earlier test run.
- Builds reuse `apps/ios/build/e2e/derived`. With CI disabled, Xcode runs up to
  three build operations at once. CI keeps the runner default.
- After a local test run, `tools/share-ios-packages.mjs` replaces this build's unpacked
  package files with APFS clones of identical files from another Shelvr build. Each
  checkout keeps its own folder, and a failure here never changes the test result. To
  share every idle build, including those made from Xcode, run
  `node tools/share-ios-packages.mjs`. It skips folders in use.
- CI creates its own simulator and turns off the services listed in
  `tools/journey-simulator-services-off.plist`, such as push, Siri, widgets, health and
  messaging. A journey that comes to need one must remove it from that file.
- To see the main screens without a Mac, start the iOS journeys workflow by hand for a
  branch: `gh workflow run e2e-ios.yml --ref <branch>`. The run uploads an
  `ios-screenshots` artifact, kept for a week. The repository is public, so anyone signed
  in to GitHub can download it: call `capture` only on screens with test data. Other runs
  take no screenshots. For a local run, set `TEST_RUNNER_JOURNEY_SCREENSHOTS` to the
  absolute path of an existing folder. Only the normal sign-in case captures the
  onboarding, Home and Profile screens. It waits for the starter reel on Home
  before capturing the map. The stalled-offer case leaves those images intact.
- Each test starts clean with Debug-only launch arguments (`DebugLaunch.swift`):
  `-ShelvrE2EReset` clears the Keychain tokens and app defaults, including the RevenueCat test
  identity. Reset launches use the app defaults for RevenueCat so the previous
  journey cannot supply a signed-in identity. `-ShelvrE2ESkipOnboarding`
  marks onboarding done (`SignInJourney` leaves it on), `-ShelvrE2ESignIn` skips the
  launch film and signs in anonymously without the sign-in screen (`SignInJourney` and
  `DeleteAccountJourney` still sign in by hand), `-ShelvrE2ESeed` runs
  `devFixtures:resetCurrentUser` after sign-in, and `-ShelvrE2EFree` seeds and then
  takes Pro away through `devFixtures:lapseProForE2e`, which the backend refuses
  unless it is the local e2e backend. The app stops at launch when it gets any of
  these arguments as another bundle or against a backend that is not 127.0.0.1, so
  running the journeys straight from Xcode never resets the Preview app or the shared
  dev deployment.
- `SignInJourney` opens the onboarding offer and dismisses it before signing in
  against local Convex. The Debug-only `-ShelvrE2ELocalWelcomeOffer` flag replaces
  the contents of that sheet with a local Close button. It grants no entitlement.
  To check the real pre-sign-in offer with the development RevenueCat project, run
  `TEST_RUNNER_SHELVR_LIVE_WELCOME_OFFER=1 pnpm e2e:ios SignInJourney`.
- `pnpm e2e:ios SignInJourney/testStalledWelcomeOfferContinuesToSignIn`
  runs the timeout case alone. The Debug-only `-ShelvrE2EStalledWelcomeOffer`
  delays billing setup while the normal 10-second loading deadline runs.
  The test checks the spinner, automatic transition to sign-in and arrival at
  Home and Profile. The live-offer setting does not change this case.
- The paywall journey stops at the Test Store purchase sheet. A completed purchase
  needs RevenueCat's server credentials, which the local backend does not have, and
  the paywall's steps and copy come from the RevenueCat dashboard, so it needs
  internet and matches buttons by label only.
- A new journey is one file in `apps/ios/ShelvrUITests`, using `Launch.signedIn`,
  `app.tap` and `app.expect` from `Support/`, or `Launch.app` when it tests the
  signed-out start. The simulator sometimes cancels a
  touch before the app sees a tap. So `app.tap` takes an `until` element that the
  tap should bring up, or take away with `exists: false`, and taps once more if that
  has not happened in time and the control is still usable. The `until` element must
  not exist before the tap, or must exist when you pass `exists: false`. Otherwise a
  lost tap goes unnoticed.
