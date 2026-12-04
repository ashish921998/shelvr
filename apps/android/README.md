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

The app stops at launch if a Debug build points at production or a Release build points anywhere
else. Anonymous sign-in shows in Debug only.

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

## RevenueCat keys

Billing uses RevenueCat (`purchases-android` and `purchases-ui`) with the Convex `users._id` as the
app user ID. The public SDK keys are read at build time from environment variables or from a
gitignored `apps/android/revenuecat.properties`:

```properties
REVENUECAT_TEST_KEY=test_...
REVENUECAT_ANDROID_KEY=goog_...
```

Debug uses the Test Store key (`test_`, Development project, entitlement `shelvr_pro`); Release uses
the Play key (`goog_`, production project, entitlement `Shelvr Pro`). Without the right key the app
still runs, and the paywall shows its load-failed message.

## Build and test

```sh
cd apps/android
./gradlew :kit:test
./gradlew :app:assembleDebug
./gradlew :app:installDebug
```

The Gradle wrapper downloads Gradle 9.6.0 on first run. If Maven Central answers 429 (a shared
egress address can hit its rate limit), add a mirror for that run:
`-Pshelvr.mavenMirror=https://maven-central.storage-download.googleapis.com/maven2/`.

## Emulator checks

`tools/emulator-checks.sh` drives a Debug build on a running emulator with `adb` against the dev
deployment. It signs in anonymously, reads `users:getCurrentUser` through an authenticated
subscription, then checks that the same account still reads after process death and after the
network drops and comes back, and saves a screenshot at each step.

```sh
./tools/emulator-checks.sh app/build/outputs/apk/debug/app-debug.apk
```

With `SOAK_MINUTES=65` it also stays offline past the access token's one-hour lifetime before
reconnecting. CI (`.github/workflows/android.yml`) runs the short checks on every pull request
that touches this folder or `apps/ios/TestData`, and the soak when the pull request has the
`android-soak` label. The screenshots are the run's `emulator-checks` and `emulator-soak`
artifacts.
