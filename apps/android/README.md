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
3. Accept the licences and install the packages this build uses:

   ```sh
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

## Emulator checks

`tools/emulator-checks.sh` drives a Debug build on a running emulator with `adb` against the dev
deployment. It first waits up to three minutes for the emulator to resolve the deployment's host
(`BACKEND_HOST`), and fails as `failure-dns` if it never does, so a runner without DNS is not
reported as a sign-in failure. CI points the emulator at public DNS servers. It then signs in anonymously, reads `users:getCurrentUser` through an authenticated
subscription, then checks that the same account still reads after process death, after the
network drops and comes back, and after process death once more, and saves a screenshot at each
step. A subscription opened after a trip to the background must come from the same process. At the
end it fails on a crash or "not responding" for the app in the logs, or on a StrictMode report of
main-thread disk access from app code. The one exception is the Convex client loading its native
library through JNA when the app starts.

```sh
./tools/emulator-checks.sh app/build/outputs/apk/debug/app-debug.apk
```

`OFFLINE_SECONDS` sets how long the network stays down (15 by default). CI
(`.github/workflows/android.yml`) runs the checks on every pull request that touches this folder or
`apps/ios/TestData`. With the `android-soak` label, or when run by hand, it stays offline for 65
minutes instead, past the access token's one-hour lifetime. Each run keeps its screenshots, UI dumps
and logs as the `emulator-checks` artifact, and every failure adds a screenshot and a UI dump named
after it.

## Release

`.github/workflows/android-release.yml` builds a signed Release bundle and uploads it to the Play
closed testing track (`alpha`, where EAS submits the Expo build). Dispatch it from `main` in the
Actions tab; from any other branch it stops before building. It refuses a commit without a passing
`main` CI run, or one that `main` has moved past, like `release.yml`.

Like `release.yml`, it deploys the selected commit's backend to Convex production before it
touches Play, so a tester never gets a build ahead of the functions it calls. The build job shares
the `deploy` concurrency group with Deploy and `release.yml`: Play invalidates any open edit when
the same service account opens another, so the two release paths must not reach Play at once.
`release.yml` holds the group until EAS finishes the Play submission (`eas build --wait` waits for
`--auto-submit`), unless that run is cancelled or times out mid-submission; then check
expo.dev (Submissions) before dispatching this one.

A run that joins the group can replace a Deploy still waiting in it. So the commit, input and
secret checks run first in their own job, outside the group, and the build job deploys the
backend before anything else that can fail. Once this build replaces Expo on Android, run
`release.yml` with `platform: ios` only.

Its inputs: the version name testers see, whether the release goes out as a draft you roll out in
Play Console (the default) or at once, and whether to replace the store listing text as well.

### Version code

Play installs an update only when its version code is higher than the installed build's, and
refuses an upload whose version code any earlier upload used, even one no track lists any more.
The release takes the highest of:

- one above the highest version code of any bundle or APK ever uploaded to the app, read from the
  Play API (`tools/play-version-codes.mjs`, which lists the app's bundles and APKs in a throwaway
  edit). This covers the Expo builds and this workflow's own earlier uploads, released, discarded
  or not.
- one above the last version code EAS assigned to an Expo build (`eas build:version:get`, with the
  `EXPO_TOKEN` secret), so an Expo build that never reached Play is not reused either.
- the `ANDROID_VERSION_CODE_FLOOR` variable, if set.
- one above the highest version code in any Play track release, which the Gradle Play Publisher
  plugin (`resolutionStrategy = AUTO`) checks again when it builds.

The floor reaches Gradle as `SHELVR_VERSION_CODE_FLOOR`. If Play or EAS cannot be read, the job
fails, and a check after the build fails if the bundle's version code is below the floor. Builds
without these settings (CI, local) keep the local `versionCode` and cannot be uploaded.

Going back to the Expo build after this one needs a higher version code again: set the EAS counter
above the Kotlin build's with `eas build:version:set` before building the rollback.

### Secrets

Repository or `production` environment secrets, unless marked as a variable. The workflow names
any that are missing and stops.

| Name                                    | What it is                                                                                                                                                                         |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ANDROID_UPLOAD_KEYSTORE_BASE64`        | The upload keystore EAS holds, base64-encoded. `eas credentials -p android`, profile `production`, then download the keystore. Encode it with `base64 -w0` (`base64 -i` on a Mac). |
| `ANDROID_UPLOAD_STORE_PASSWORD`         | The keystore password `eas credentials` shows                                                                                                                                      |
| `ANDROID_UPLOAD_KEY_ALIAS`              | The key alias `eas credentials` shows                                                                                                                                              |
| `ANDROID_UPLOAD_KEY_PASSWORD`           | The key password `eas credentials` shows                                                                                                                                           |
| `ANDROID_UPLOAD_CERT_SHA256` (variable) | The upload certificate's SHA-256 from Play Console, Test and release, App integrity, App signing. Not secret. The workflow refuses a bundle signed with any other key.             |
| `EXPO_TOKEN`                            | The Expo robot token `release.yml` already uses, to read the Expo build's version code from EAS.                                                                                   |
| `ANDROID_VERSION_CODE_FLOOR` (variable) | Optional. A version code the release must reach.                                                                                                                                   |
| `EAS_GOOGLE_SERVICE_ACCOUNT_KEY`        | Base64 of the Play API service account JSON. The same secret `release.yml` uses to submit the Expo build.                                                                          |
| `CONVEX_DEPLOY_KEY`                     | The production deploy key Deploy and `release.yml` use, to deploy the selected commit's backend first.                                                                             |
| `GOOGLE_MAPS_API_KEY`                   | The production Maps key the Release build puts in its manifest. The same secret `android.yml` passes to its Release build.                                                         |

A milestone whose Release build reads a production key (Maps, Firebase, RevenueCat, PostHog)
adds that secret here and to the workflow's build step and missing-secrets list.

Nothing here is committed. The workflow decodes the files into the runner's temp folder and
removes them when the job ends.

To build a signed bundle locally, point the build at the keystore. It is signed only when
`SHELVR_UPLOAD_KEYSTORE` is set:

```sh
SHELVR_UPLOAD_KEYSTORE=/path/to/upload.jks SHELVR_UPLOAD_STORE_PASSWORD=... \
SHELVR_UPLOAD_KEY_ALIAS=... SHELVR_UPLOAD_KEY_PASSWORD=... ./gradlew :app:bundleRelease
```

### Store metadata

`app/src/main/play` holds the English listing (`listings/en-US`) and the release notes sent with
every upload (`release-notes/en-US/default.txt`). The listing is uploaded only when the workflow's
listing input is on, so it never replaces the live text by accident. Before turning it on the
first time, compare it with Play: `./gradlew :app:bootstrapReleaseListing` with
`SHELVR_PLAY_CREDENTIALS` pointing at the Play key downloads the current listing into the same
folder. The upload replaces the whole English listing, so a promo video that is live but has no
`video-url.txt` here is removed; the bootstrap writes that file. Screenshots and graphics stay in Play Console and `shelvr-notes`.
