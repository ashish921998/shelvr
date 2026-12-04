# Local QA: running a checkout on a simulator

How to get a branch or worktree running on a simulator and into the state a
check needs. Device ids, installed builds and anything else that belongs to one
machine stay out of this file.

Each "seen" date is when the behaviour was last observed. Re-check an old one
before relying on it.

## Local simulator defaults

Machine-specific device choices live in the gitignored
`tools/e2e/.env.local`:

```dotenv
E2E_DEVICE=<development-simulator-udid>
E2E_QA_DEVICE=<stock-final-qa-simulator-udid>
```

The shared E2E launch module loads this file before capturing settings for
the runner or workers. It follows the runner's CI semantics: unset, empty,
`0` and `false` mean local mode (ignoring case and surrounding whitespace).
Explicit environment values win, including `E2E_DEVICE` and
`E2E_METRO_PORT`. Agents use the development device for
routine development, builds and testing; pass its id explicitly with
`expo run:ios --device <udid>`. For final QA, pass the stock device explicitly:
`E2E_DEVICE=<E2E_QA_DEVICE value> pnpm exec e2e run ...` from `tools/e2e`.
The runner does not automatically expand `E2E_QA_DEVICE` or change a device's
service profile.

Keep the QA device stock. Use SimSlim only on the separate development device,
with its local `.argent/simslim-development.json` profile. Verify that profile
before relying on its slim state, and reapply it after recreating the device.
Do not run a global `simslim watch`, which could also slim the QA simulator.
When no local file exists, device selection follows the runner's normal
behavior. A configured device that is missing must be resolved explicitly;
do not substitute the final-QA device. A new worktree needs its own copy of
`tools/e2e/.env.local`; use the main checkout's local profile path for any
SimSlim verification from that worktree.

## A worktree needs four things

1. **Dependencies.** `pnpm install --frozen-lockfile --prefer-offline` from the
   worktree root.
2. **`apps/native/.env.local`.** It is gitignored, so a fresh worktree has none.
   Copy it from the main checkout.
3. **`apps/backend/.env.local`.** Also ignored by Git. The Convex CLI reads its
   deployment from this file, so copy it too before running `convex` there. A main checkout that predates
   the move has the `CONVEX_DEPLOYMENT` line in `apps/native/.env.local`: copy
   that line into a new `apps/backend/.env.local`.
4. **Its own Metro port.** 8081 and its neighbours usually belong to another
   checkout or session. From `apps/native`:

   ```bash
   npx expo start --port 8091 --dev-client < /dev/null
   ```

   Do not set `CI=1`. It turns off file watching, so Metro keeps serving the
   code it started with (seen 2026-09-16).

`npx convex dev --once`, run from `apps/backend`, pushes the checkout's `convex/` to the dev deployment.
That deployment is shared, so a branch with schema changes changes it for every
other checkout.

## Pointing the dev client at your Metro

Terminate the app, then open the dev client link for your port:

```bash
xcrun simctl openurl <udid> 'exp+shelvr://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8091'
```

- **Confirm the bundle is yours before trusting the screen.** The debugger
  status must report your worktree as its project root. A Release build embeds
  its JavaScript and never contacts Metro, yet it still shows a normal Home
  screen (seen 2026-09-19). If the status shows no app connected, install a
  Debug build.
- **Never load a second server into a running app.** Tapping another server row
  in the launcher after one has started loading leaves Unistyles unconfigured:
  every `StyleSheet.create` throws and every route reports a missing default
  export. Terminate and relaunch (seen 2026-09-16).
- The launcher may resolve the host to the LAN address instead of the
  `127.0.0.1` you passed. That is expected.

## Building the dev client

The runtime version uses the fingerprint policy (`app.json`), so a dev client
only loads bundles whose native fingerprint matches (see
[What the fingerprint hashes](push-notifications.md#what-the-fingerprint-hashes)).
Rebuild with `npx expo run:ios` after a native dependency or config plugin
changes.

- **Set a UTF-8 locale.** In a shell without one, `pod install` dies with
  `Unicode Normalization not appropriate for ASCII-8BIT`. Prefix the command
  with `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8` (seen 2026-09-25).
- **Do not pipe `expo run:ios` through `tail`.** The pipeline's exit code hides
  the failure. Redirect to a log file and read that.
- **A stale `ios/` breaks the build.** `apps/native/ios` is gitignored and
  reused between builds. After a font or asset swap, run
  `npx expo prebuild -p ios --clean --no-install` first (seen 2026-09-25).
- `--port` and `--no-bundler` are mutually exclusive on `expo run:ios`. Start
  Metro separately and pass only `--no-bundler`.

## Signing in and seeding data

- **Sign-in:** the anonymous "Continue without account" button. It shows only on
  the development variant with `EXPO_PUBLIC_AUTH_ENABLE_ANONYMOUS=true`
  (`src/lib/anonymous-auth.ts`; any other value hides it), and the dev
  deployment must set `AUTH_ENABLE_ANONYMOUS=true`.
- **Fixtures:** `devFixtures.resetCurrentUser` seeds items, spaces and a Pro
  subscription. Home cards carry `fixture-item-*` test ids.
- **Fixture vote link:** the reset also makes an Austin vote link with two
  votes, Sam's and a guest's. Its owner has no first name until one is set:
  `npx convex run users:setMyName '{"name":"Ashish"}' --identity '{"subject":"<userId>|cli","issuer":"cli","tokenIdentifier":"cli"}'`.
- **Vote pages:** vote links need `WAITLIST_SHARED_SECRET` on the backend,
  `apps/web/.env.local` with `CONVEX_SITE_URL` and the same secret, and
  `EXPO_PUBLIC_WEB_URL` (the local web server) for the share text.
- **First-vote push:** needs `PLAN_VOTE_PUSH_ENABLED=true` on the backend. The
  fixture link already has a sent notice, so only a link made during QA
  pushes. A simulator cannot receive the real push; simulate the banner with
  `xcrun simctl push booted app.shelvr.save.dev <payload.json>`, putting the
  data (`url`, `kind`, `notificationId`) under `body`, where expo-notifications
  on iOS reads it.
- **Fixture shared list:** the reset also makes "Date night spots" with a
  partner, Priya, whose three places are new to the account. It leaves any real
  shared list the account is on, the way Leave list does, so Home after a reset
  shows only the fixture list.
- **A place arriving live:** with the list open,
  `npx convex run devFixtures:simulateSharedListActivity '{"listId":"<id>"}'`
  adds Priya's next place: Veracruz All Natural, then Zilker Park, then
  Torchy's Tacos, then `null`. `npx convex data sharedLists` gives the id. Open
  the list with `shelvr-dev://shared-list/<id>`, because Home cards are not in
  the accessibility tree.
- **Saved flows:** `apps/native/.argent/flows`.

## Getting into a specific state

- **Match the served paywall.** Before auditing paywall copy or layout, check
  that the development RevenueCat project's current offering matches the
  production current offering. Development's older `default` offering shows
  the V1 paywall, so QA against it gives misleading results. Test-store prices
  stay separate from Apple's.

- **First-run onboarding.** On a build with `EXPO_PUBLIC_AUTH_ENABLE_ANONYMOUS`
  set to `true`, relaunch the development build with the
  `-E2EFreshInstall YES` argument (`src/lib/e2e-fresh-install.ts`). It clears
  the auth token, the onboarded flag and pending onboarding progress, so the
  launch is signed out at "Get started" and the next dev sign-in is a new
  anonymous user. No reinstall needed.
- **The paywall.** A development anonymous user never sees it:
  `getEntitlement` in `convex/subscriptions.ts` returns `lifetime` for them. To
  see the real sheet, either sign in with a real account, or launch the
  development build with the `-E2EHidePro YES` argument
  (`src/lib/e2e-hide-pro.ts`), which makes the client show that user as not
  Pro, as the paywall flow in `tools/e2e/tests/paywall.e2e.ts` does. The
  server still treats them as Pro. The app then opens on the plan gate
  instead of the Map, and its See plans button opens the paywall.
- **Reduced motion.**
  `xcrun simctl spawn <udid> defaults write com.apple.Accessibility ReduceMotionEnabled -bool true`,
  then relaunch the app. Set it back to `false` when done.

## Reading the screen

- While a Reanimated `entering` animation runs, the accessibility tree shows
  the node twice. Wait for the screen to settle before calling a duplicate a
  defect.
- The floating dev-tools button can cover another control, and the tree carries
  no z-order, so a tap aimed at that control can open the dev menu. Dismiss the
  dev button first.

## Tests and the router tree

Never put a `*.test.tsx` under `src/app`. Expo Router bundles everything in
that tree, so a test there pulls Vite into the app bundle and the dev client
red-boxes. `pnpm check` does not catch it, because Vitest runs the file fine.
Put screen tests in `src/lib` and import the route through the `@/app/...`
alias.

## Android

- **Local emulator.** `adb reverse tcp:<port> tcp:<port>`, then open the dev
  client link with
  `adb shell am start -a android.intent.action.VIEW -d '<dev client url>' app.shelvr.save.dev`.
- **Share intents.**
  `adb shell am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT '<url>' -p app.shelvr.save.dev`.
  The dev client cannot test a cold-launch share: from a stopped app the
  launcher's server picker swallows the intent. Only a warm share works. To
  replay one, send the same intent with `-f 0x00100000`.
- **A true cold-start share needs a release build** (seen 2026-09-23):
  - `APP_VARIANT=preview npx expo prebuild -p android --no-install --clean`
    produces `app.shelvr.save.preview`, which installs beside the dev client.
    Restore afterwards with a plain prebuild.
  - Add `debuggable true` to the release block of the generated
    `android/app/build.gradle`, or RevenueCat rejects the test key and closes
    the app.
  - The preview variant never shows the anonymous sign-in button, so sign in
    with a real account.
  - Build with
    `./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a -x lintVitalAnalyzeRelease "-Dorg.gradle.jvmargs=-Xmx4096m -XX:MaxMetaspaceSize=1536m"`.
    The default metaspace is too small. If CMake reports missing Skia
    binaries, run `npx install-skia` first.
- **EAS remote simulator.** Remote Android emulators are x86_64. The
  `development` profile builds arm64 only, so its APK installs and then crashes
  on launch; use the `development-simulator` profile in `eas.json`. A remote
  session cannot reach local Metro, so start Metro with `--tunnel` and open the
  dev client link with the tunnel URL. Stop the session when done.
