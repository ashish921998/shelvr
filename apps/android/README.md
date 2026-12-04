# Shelvr for Android

The Kotlin app that replaces the Expo client on Android, one milestone at a time
([Android migration plan](../../docs/plans/android-migration.md)). It ports the Swift app in
`apps/ios`, not the Expo code.

- `kit` is plain Kotlin on the JVM, with no Android dependency: `AppEnvironment`, the Convex Auth
  session (`auth/`), the OAuth callback flow and `Backend`, which owns the signed-in state.
  `./gradlew :kit:test` runs it without an emulator. Its tests can read the shared fixtures in
  `apps/ios/TestData`.
- `app` is Jetpack Compose and Material 3, plus the Android adapters: the Keystore store, the
  Custom Tab and the Convex client (`dev.convex:android-convexmobile`).

| Build   | Package                   | Convex deployment       | OAuth callback                   |
| ------- | ------------------------- | ----------------------- | -------------------------------- |
| Debug   | `app.shelvr.save.preview` | `amicable-antelope-639` | `shelvr-preview://auth/callback` |
| Release | `app.shelvr.save`         | `amiable-setter-120`    | `shelvr://auth/callback`         |

Debug has the same package and scheme as the Expo preview build (`APP_VARIANT=preview` in
`apps/native/app.config.js`), and Release the same as the Expo production build, so on one phone
each replaces the other instead of installing beside it.

The app stops at launch if a Debug build points at production or a Release build points anywhere
else. Anonymous sign-in shows in Debug only.

## Copy, notifications and analytics

- **Copy.** `app/src/main/res/values*/copy.xml` is written from `apps/native/src/locales/*.json`
  by `./gradlew :kit:generateStringResources`; do not edit it by hand. A catalog key becomes a
  resource name with `.` replaced by `_` (`account.apple` is `R.string.account_apple`), and a key
  with plural forms becomes `<plurals>`. Messages keep their named values (`%{city}`): read them
  with `copy(R.string.x, "city" to name)` or `copy(R.plurals.x, count)` from
  `app.shelvr.save.platform`, which fill `%{count}` and `%{formattedCount}` too. `:kit:test` fails
  when the committed files no longer match the catalogs.
- **Notifications.** Pushes keep the channel IDs the Expo build created (`weekly-shelf`,
  `save-reminders`, `plan-votes`, `trial-reminder`, and Expo's fallback channel).
  `ExpoPushMessage.from(remoteMessage.data)` reads what the Expo push service sends and
  `Notifications.show` posts it; a tap hands the payload's normalized route to the shell, which
  opens that screen, and records `notification_opened`. In Debug builds,
  `adb shell am broadcast -n app.shelvr.save.preview/app.shelvr.save.platform.DebugPushReceiver`
  with the same extras posts one, as `tools/emulator-checks.sh` does. `PushEnrollment` keeps one registration per signed-in session: a rotated
  token is registered before the old one is retired, and another account's registration is retired
  before the new account registers.
- **Analytics.** PostHog starts only when the build has `POSTHOG_PROJECT_TOKEN` and
  `POSTHOG_HOST` in its environment. Event names are the ones in
  `apps/native/src/lib/analytics.ts`, which `:kit:test` checks.

## Set up

You need JDK 21 and the Android SDK.

1. Install a JDK 21, for example `sudo apt-get install openjdk-21-jdk` or Temurin 21 on a Mac.
2. Install the SDK command-line tools from
   [developer.android.com/studio#command-line-tools-only](https://developer.android.com/studio#command-line-tools-only)
   (or Android Studio, which brings them), unzipped so that `sdkmanager` sits at
   `$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager`. The SDK downloads come from
   `dl.google.com`, which a restricted network has to allow.
3. Accept the licences and install the packages this build uses:

   ```sh
   yes | sdkmanager --licenses
   sdkmanager "platform-tools" "platforms;android-37.1" "build-tools;37.0.0"
   ```

4. Point Gradle at the SDK, with `ANDROID_HOME` or a gitignored `local.properties` holding
   `sdk.dir=/path/to/sdk`.

## Build and test

```sh
cd apps/android
./gradlew :kit:check
./gradlew :app:assembleDebug
./gradlew :app:installDebug
```

`:kit:check` runs the tests and Animal Sniffer, which fails on any call into a Java API that
Android 8 (API 26, the app's `minSdk`) does not have. The kit compiles against JDK 21 and its tests
run there, so neither would catch one.

The Gradle wrapper downloads Gradle 9.6.0 on first run. If Maven Central answers 429 (a shared
egress address can hit its rate limit), add a mirror for that run:
`-Pshelvr.mavenMirror=https://maven-central.storage-download.googleapis.com/maven2/`.

## Navigation and links

Signed in, the app is a Map tab and a Library tab under a bottom bar (Map or Library, +, Go out),
with screens pushed on top through Navigation 3 (`app/.../shell`). Every way in goes through one
parser, `AppLink` in `kit/links`, ported from `ShelvrKit`: App Links on `tryshelvr.app` and
`shelvr-web.vercel.app` (`/auth/callback`, `/l/`), the `shelvr` and `shelvr-preview` schemes, push
payloads (`PushNotificationOpen`) and the retired routes, which open the Library. `ShellState`
decides what a link does to the tabs and the back stack. A screen that has no Kotlin view yet
shows its route; a milestone adds its screen as a branch in `shell/Destinations.kt`.

```sh
adb shell "am start -a android.intent.action.VIEW -p app.shelvr.save.preview -d 'https://tryshelvr.app/l/tok123'"
adb shell "am start -n app.shelvr.save.preview/app.shelvr.save.MainActivity --es url '/trip-plan/abc'"
```

A Debug build cannot verify the App Links (`assetlinks.json` lists the Release package only), so
pass `-p` to open them on it.

## Emulator checks

`tools/emulator-checks.sh` drives a Debug build on a running emulator with `adb` against the dev
deployment. It first waits up to three minutes for the emulator to resolve the deployment's host
(`BACKEND_HOST`), and fails as `failure-dns` if it never does, so a runner without DNS is not
reported as a sign-in failure. CI points the emulator at public DNS servers. It then signs in anonymously, reads `users:getCurrentUser` through an authenticated
subscription, then checks that the same account still reads after process death, after the
network drops and comes back, and after process death once more. It then opens every link shape,
a push and the bottom bar's actions, and saves a screenshot at each step. A subscription opened
after a trip to the background must come from the same process. At the end it fails on a crash or
"not responding" for the app in the logs, or on a StrictMode report of main-thread disk access in
the session or its store.

```sh
./tools/emulator-checks.sh app/build/outputs/apk/debug/app-debug.apk
```

`OFFLINE_SECONDS` sets how long the network stays down (15 by default). CI
(`.github/workflows/android.yml`) runs the checks on every pull request that touches this folder or
`apps/ios/TestData`. With the `android-soak` label, or when run by hand, it stays offline for 65
minutes instead, past the access token's one-hour lifetime. Each run keeps its screenshots, UI dumps
and logs as the `emulator-checks` artifact, and every failure adds a screenshot and a UI dump named
after it.
