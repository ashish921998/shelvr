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
`apps/native/app.config.js`), and Release the same as the Expo production build, so the two never
install side by side on one phone. One replaces the other only when both are signed with the same
certificate; otherwise Android refuses the install until the other is uninstalled.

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
3. Put the tools on your `PATH` (`ANDROID_HOME` defaults to `~/Android/Sdk` when unset), accept the
   licences and install the packages this build uses:

   ```sh
   export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
   export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"
   yes | sdkmanager --licenses
   sdkmanager "platform-tools" "platforms;android-37.1" "build-tools;37.0.0"
   ```

4. Point Gradle at the SDK, with `ANDROID_HOME` or a gitignored `local.properties` holding
   `sdk.dir=/path/to/sdk`.

## Debug signing and the Maps key

Debug builds are signed with a shared keystore so the Maps key, which is restricted to its
SHA-1, works on every machine. Ask Ashish for `android-debug.keystore` (store and key password
`android`, alias `androiddebugkey`) and copy it to `~/.config/shelvr/android-debug.keystore`.
Put the debug Maps key in `~/.gradle/gradle.properties`:

```properties
GOOGLE_MAPS_API_KEY_DEBUG=...
```

`SHELVR_DEBUG_KEYSTORE` (a Gradle property or environment variable) points at another
keystore. Without either, the build uses the default debug keystore and an empty Maps key.
Never commit a keystore.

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
network drops and comes back, and after process death once more. After the network comes back,
the screen's subscription number must be higher than before the outage, so a result left over from
the old subscription cannot pass. It then opens every link shape, a push and the bottom bar's
actions, and saves a screenshot at each step. A subscription opened after a trip to the background
must come from the same process. At the end it fails on a crash or "not responding" for the app in
the logs, or on a StrictMode report of main-thread disk access from app code. The one exception is
the Convex client loading its native library through JNA when the app starts.

The checks install over `app.shelvr.save.preview` and clear its data, and the Expo preview build
uses the same package. So the script runs only against the emulator named in `ANDROID_SERIAL`, and
refuses when that device is not an emulator or already has the package installed. Set
`REPLACE_INSTALL=1` to replace an install you don't need, such as one left by an earlier run.

```sh
ANDROID_SERIAL=emulator-5554 ./tools/emulator-checks.sh app/build/outputs/apk/debug/app-debug.apk
```

`OFFLINE_SECONDS` sets how long the network stays down (15 by default). CI
(`.github/workflows/android.yml`) runs the checks on every pull request that touches this folder or
`apps/ios/TestData`. With the `android-soak` label, or when run by hand, it stays offline for 65
minutes instead, past the access token's one-hour lifetime. Each run keeps its screenshots, UI dumps
and logs as the `emulator-checks` artifact, and every failure adds a screenshot and a UI dump named
after it.
