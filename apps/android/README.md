# Shelvr for Android

The Android app. It replaced the retired Expo client and ports the Swift app in `apps/ios`.

- `kit` is plain Kotlin on the JVM, with no Android dependency: `AppEnvironment`, the Convex Auth
  session (`auth/`), the OAuth callback flow, `Backend`, which owns the signed-in state, and the
  map rules (`map/`: Discover boxes, filters, pin emoji, visits, hours, pin density).
  `./gradlew :kit:test` runs it without an emulator. Its tests can read the shared fixtures in
  `apps/ios/TestData` and the ShelvrKit map fixtures.
- `app` is Jetpack Compose and Material 3, plus the Android adapters: the Keystore store, the
  Custom Tab and the Convex client (`dev.convex:android-convexmobile`).

| Build   | Package                   | Convex deployment       | OAuth callback                   |
| ------- | ------------------------- | ----------------------- | -------------------------------- |
| Debug   | `app.shelvr.save.preview` | `amicable-antelope-639` | `shelvr-preview://auth/callback` |
| Release | `app.shelvr.save`         | `amiable-setter-120`    | `shelvr://auth/callback`         |

Debug has the same package and scheme as the retired Expo preview build, and Release the same as
the Expo production build, so the two never install side by side on one phone. One replaces the other only when both are signed with the same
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

## RevenueCat keys

Billing uses RevenueCat (`purchases-android` and `purchases-ui`) with the Convex `users._id` as the
app user ID. The public SDK keys are read at build time from Gradle properties, environment
variables or a gitignored `apps/android/revenuecat.properties`:

```properties
REVENUECAT_TEST_KEY=test_...
REVENUECAT_ANDROID_KEY=goog_...
```

Debug uses the Test Store key (`test_`, the same key as `EXPO_PUBLIC_REVENUECAT_TEST_KEY` in
`apps/ios/.example.env`, entitlement `shelvr_pro`); Release uses the Play key (`goog_`,
production project, entitlement `Shelvr Pro`). The Android workflow passes the
`REVENUECAT_ANDROID_KEY` secret to the Release build only; Debug CI builds carry no Test Store key,
so the emulator checks never configure RevenueCat. Without the right key the app still runs, and the
paywall shows its load-failed message.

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

Signed in, the app is a Calendar, Map and Library tab under a bottom bar (Calendar, Map or Library, +,
Go out),
with screens pushed on top through Navigation 3 (`app/.../shell`). Every way in goes through one
parser, `AppLink` in `kit/links`, ported from `ShelvrKit`: App Links on `tryshelvr.app` and
`shelvr-web.vercel.app` (`/auth/callback`, `/l/`), the `shelvr` and `shelvr-preview` schemes, push
payloads (`PushNotificationOpen`) and the retired routes, which open the Library. `ShellState`
decides what a link does to the tabs and the back stack. Screens outside the tabs and
billing are branches in `shell/Destinations.kt`; a link that reaches it and matches no branch shows its route.

A tapped push opens its route only when its `registrationId` is the signed-in session's, so a late
push for another account, or one sent to the Expo app's registration before an upgrade, opens the
app where it was.

```sh
adb shell "am start -a android.intent.action.VIEW -p app.shelvr.save.preview -d 'https://tryshelvr.app/l/tok123'"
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
the old subscription cannot pass. While the network is down, and when the app starts without one, the
"You're offline" strip must show, and it must go once the network is back. It then opens every link shape, checks that a push without this session's registration opens nothing, and opens the bottom bar's
actions, and saves a screenshot at each step. It then makes the stored session unreadable, which shows the
Offline screen, and checks that Try again and the network returning each reconnect the same account and that
Sign out stays signed out. A subscription opened after a trip to the background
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
(`.github/workflows/android.yml`) runs the emulator for Android runtime, build, emulator script and shared asset changes.
Shared test data and unit tests still run the kit and build checks. If the comparison commit
is unavailable, CI runs the emulators as a precaution. With the `android-soak` label, or when run by hand, it stays offline for 65
minutes instead, past the access token's one-hour lifetime.

CI builds the Release and benchmark variants alongside the Debug checks. Three emulators
share the resulting Debug APK. Each uploads its screenshots, UI dumps and logs separately.

- `emulator-checks-session` covers sessions, languages and sharing.
- `emulator-checks-library` keeps Library, Map and social checks on the same signed-in device.
- `emulator-checks-account` runs onboarding, Profile, Settings and the delete dialog on a fresh install.
  The `android-screens` label repeats this suite in dark mode.

Running `map-checks.sh` locally still includes the account checks by default.

## Benchmark

`benchmark/` holds Macrobenchmark tests for the app's speed. Their numbers are a baseline that
shows when a change makes the app slower.

- `StartupBenchmark.coldStartToMap`: 10 cold starts. It reports time to the first frame and
  time until the map has drawn (`StartupTimingMetric`; the map calls `reportFullyDrawn` once
  its projection is ready).
- `LibraryScrollBenchmark.scrollLibrary`: opens the Library from the Map, then makes three swipes
  down and three up, 5 times. It reports frame timing (`FrameTimingMetric`). The dev fixtures
  hold only a few saves, so the feed is short.

The tests run against the `benchmark` build type. It is the Release build (R8, not debuggable,
profileable) on the dev deployment, signed with the debug key under the `.preview` package. On
the first run they sign in anonymously and load the dev fixtures, as the emulator checks do.
The dev fixtures load only for an anonymous account. If the `.preview` app is signed in with
Google or Apple and its Library is empty, sign out first, or setup fails after a minute.

On a phone with USB debugging on:

```sh
./gradlew :benchmark:connectedBenchmarkAndroidTest
```

This installs the benchmark build over `app.shelvr.save.preview`. Results are in
`benchmark/build/outputs/connected_android_test_additional_output`, with one JSON file per run.
Compare runs on the same phone only.

In CI, the `android-benchmark` label, or a run started by hand, runs the tests on the emulator and
keeps the JSON as the `android-benchmark` artifact. That emulator draws in software, so its
numbers only show that the tests run.

## Copy and analytics

- **Copy.** `app/src/main/res/values*/copy.xml` is written from `locales/*.json` by
  `pnpm localization:generate` at the repository root, with the rest of the generated copy; do not
  edit it by hand. A catalog key becomes a resource name with `.` replaced by `_` (`account.apple`
  is `R.string.account_apple`), and a key with plural forms becomes `<plurals>`. Messages keep
  their named values (`%{city}`): read them with `copy(R.string.x, "city" to name)` or
  `copy(R.plurals.x, count)` from `app.shelvr.save.platform`, which fill `%{count}` and
  `%{formattedCount}` too. `pnpm run check` fails when the committed files no longer match the
  catalogs, and so does `:kit:test`, which renders them again with `StringResources` in `kit`, so
  that renderer and the generator must agree. A hand-written string must not reuse a catalog name.
  `tools/locale-screenshots.sh` checks the sign-in screen in French, German and English on the
  emulator.
- **Analytics.** PostHog starts when the build has `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST` in
  its environment, and sends the event names the Swift app uses. A tapped push
  records `notification_opened`, with its kind and ID only, once the shell confirms it was sent to
  this session. The check keeps those properties through process death, and the open is sent only
  while PostHog is identified as the account the check matched.

## Push notifications

The backend sends pushes through the Expo push service, so the Kotlin app registers an
`ExponentPushToken`. It also sends the raw FCM token, which the backend uses for direct delivery
once FCM credentials are set. `kit/push` is a port of
`apps/ios/ShelvrKit/Sources/ShelvrKit/PushRegistration.swift`:

- `ExpoPushRequest` exchanges the FCM token at `exp.host` for an Expo token, with the EAS project
  ID, the package name and the installation ID. The installation ID is the one the Expo build
  wrote (`expo_notifications_installation_uuid.txt` in `noBackupFilesDir`), so an in-place update
  keeps the same Expo token.
- `PushTokenStore` keeps this phone's registrations. A registration ID is derived from the
  session (`sub` of the access token) and an install secret, so a new sign-in gets a new one.
  Registering a token retires every older record; signing out or switching accounts calls
  `notifications:unregisterInstallation` for each stale record, which needs no session. A sign-out
  also hands `PushTokenWorker` the departing session's registration ID, worked out from its token,
  plus any IDs stored at that moment, so a registration still in flight is covered. Each ID gets
  its own job, and a later sign-out keeps one already pending. A job retries with network until
  the server confirms, so an offline sign-out is revoked even if Android ends the process before
  the app is opened again, and a later account's registration is never touched. The call needs
  the Expo token from the stored record: while the store cannot be decrypted the job keeps
  retrying, and if it never can again, the registration stays enabled on the server. If neither
  the install secret nor the store can be read at sign-out, no job is scheduled; the signed-out
  pass retires the records once the app runs again.
  A token another account owns stops retries for that session.
- Every `notifications:registerDevice` call also sends the raw FCM token as `nativeToken`, with
  `nativeKind` `fcm`. When the deployment has FCM credentials the backend sends to it directly, as
  a data message in Expo's envelope (`PushChannelTest` reads its fixture); otherwise it uses Expo.
- Expo sends a push with a title as an FCM notification message. While the app is in the
  background or not running, Android shows it on the push's channel with `ic_notification`, as
  iOS shows an alert, and the app's check below does not run; revoking the registration is what
  stops new ones after a sign-out. One Firebase already queued for a phone that was offline can
  still show, as on iOS. While the app is in the foreground, Android hands the push to
  `ShelvrMessagingService`, which reads the title and text from the notification part (falling
  back to Expo's `title` and `message` data fields) and draws it itself.
- `PushDeliveryState` silences pushes for a token until the server has confirmed it for the
  current session. `ShelvrMessagingService` shows a push it receives only when
  `PushRegistrar.permitsPresentation` allows it: in a cold process
  that means the stored session, read the way session restore reads it (nothing while a sign-out
  is pending or its marker cannot be read), confirmed the current FCM token. A push must also
  name that session's registration in its `registrationId` data field, so one Firebase delivers
  late, after another account took over the token, does not show while the app is open. A push
  without the field does not show either, so the backend has to send it before this build shows
  any push in the foreground.
- The channel IDs are the Expo build's (`weekly-shelf`, `save-reminders`, `plan-votes`,
  `trial-reminder` and Expo's fallback). `PushChannelTest` fails if the backend sends to a
  channel the app does not create.

### What a push build needs

None of this is in the repository. Without it the app builds and runs with push turned off.

1. **The Firebase client file.** Use the `google-services.json` the Expo Android build uses (the
   `GOOGLE_SERVICES_JSON` file variable in EAS). It must have a client for
   `app.shelvr.save.preview` (Debug) and `app.shelvr.save` (Release); the Gradle build reads the
   one that matches the package. Put it at `apps/android/app/google-services.json` (gitignored),
   or point the `GOOGLE_SERVICES_JSON` environment variable (or Gradle property) at it. The Android
   workflow sets neither, so CI builds have push turned off.
   Nothing from it is committed; its values end up in `BuildConfig`.
2. **Expo's FCM credentials for the Debug package.** In EAS credentials for the project
   (`c6c97aa7-6676-47a1-8ffc-9a1339c2bc19`), assign the FCM v1 service account of that Firebase
   project to the Android application ID `app.shelvr.save.preview`. Without it Expo issues a
   token but cannot deliver to it.
3. **Notification permission** on Android 13 and later. The Debug build asks once after sign-in.

### Send a push from the dev deployment

Sign in on the `.preview` build and allow notifications. The account needs:

- save reminders on: `SAVE_REMINDERS_ENABLED` is `"true"` on the deployment, and its
  `notificationPreferences` row has `nextReminderAt` in the last two hours (set it in the
  dashboard);
- a ready save that a reminder can name: a titled web article (not a social post), saved
  between 1 and 90 days ago and never opened, or a save naming a place, saved over three days ago
  and not opened in the last week;
- no push in the last 20 hours, fewer than four in the last week, no reminder yet for that save, no
  trip that starts in the next two days, and not three ignored reminders in a row in the last week.

Run the command from the Convex package (`apps/backend`) against
the dev deployment the Debug build talks to: `apps/backend/.env.local` must name
`amicable-antelope-639` (`pnpm exec convex dev --configure` selects it). Use the user ID the
Debug placeholder shows and the current time in milliseconds. A later time leaves the reminder
pending until the clock reaches it, and an earlier one than `nextReminderAt` sends nothing:

```sh
pnpm exec convex run notifications:prepareSaveReminder "{\"userId\":\"<user id>\",\"now\":$(date +%s000)}"
```

Each call moves `nextReminderAt` to the next reminder hour. To send again, reset it and delete the
`saveReminders` row the last call made.

The reminder goes out on the `save-reminders` channel. `notificationDevices` shows the registered
row with `platform: "android"` and the `registrationId` the app sent; a failed delivery shows on
the `saveReminders` row. To tell a credentials problem from an app problem, send to the same
`ExponentPushToken` with Expo's push tool (expo.dev/notifications), with
`{"registrationId": "<the row's registrationId>"}` as the data: with the app in the foreground it
drops a push without it (in the background Android shows the push without asking the app).
Expo reports a missing FCM credential there.

## Saving

`kit/saving` ports the share inbox from `ShelvrKit` (`ShareInbox`, `ShareInboxProcessor`,
`PastedLink`, `SharedWebLink`). `ShareActivity` takes `ACTION_SEND` and `ACTION_SEND_MULTIPLE`
text shares within the bounds the Expo build used (20 items, 256 KiB of text), writes each item
with its `share:<uuid>` operation to `no_backup/share-inbox`, and opens the app, which saves the
queue once an account is signed in. While the account that received it stays signed in, an item
stays queued until the server answers, so a retry reuses its operation and saves once. Signing
out or switching accounts drops that account's unsaved shares. `ShareActivity` also takes `image/*`
shares (up to 20 images): it copies each readable `content://` image into the share batch before it
opens the app, and the inbox saves it through the photo import path, behind the same Pro gate as
Save a photo. The
Library tab has the Save a link sheet and the account's recent saves.

`tools/share-checks.sh` runs after the session checks in CI: a cold share before sign-in, a
warm and a cold share, a multi-item share with one refused item, a retry after a dropped
response (the Debug-only `no_backup/drop-next-save-response` flag makes the next link save throw
after the server commits), a pasted link, and a PNG shared from MediaStore: the share must
resolve to `ShareActivity` through its intent filter and save for the dev anonymous account,
which has Pro. Like `emulator-checks.sh`, it refuses a real
device or an existing install unless `REPLACE_INSTALL=1`. Its screenshots are in the
`emulator-checks-session` artifact under `share/`.

## Library

The Library tab is Library Home (`library/LibraryHomeScreen.kt`): search, All saves, Cities, saves
without a place and Recents, with the Save a link button and recent saves above them. Its screens
open through the shell like any other link, using the Expo app's routes: `/saves`
(`/saves?filter=unplaced` for saves without a place), `/cities`, `/item/<id>` and
`/edit-save-places?itemId=<id>`. A push or deep link to `/item/<id>` opens the save itself. The
city photos are the files the Swift app bundles (`apps/ios/Shelvr/CityPictures`), packaged as
assets, and images load through Coil.

`tools/library-checks.sh` walks the Library on a fresh emulator in CI: it
signs in anonymously, opens the Library tab, loads the dev fixtures (`devFixtures:resetCurrentUser`)
when the Library is empty, then screenshots Home, search, All saves, an item, Edit places (where it
removes a place, saves, and checks the save has one place fewer), Cities and saves without a place,
and records `dumpsys gfxinfo` while scrolling All saves. Like the other scripts, it refuses a real
device or an existing install unless `REPLACE_INSTALL=1`. CI keeps its output under `library/` in
the `emulator-checks-library` artifact.

## Map

The Map tab is the first tab (`map/MapScreen.kt`). It shows your saved places and the Discover
places, grouped into clusters where pins crowd, and loads Discover by area from `places:inArea` as
the camera moves. Category chips and the Went filter narrow the pins. The title is the city in
view, which opens the city page; when you have saved places in other cities it opens a menu with
that city and Show all cities. A pin opens the place card, with Open in Maps and, for a saved
place, View save. The city in view is the one Go out plans for. The search button opens a field
that matches your places and the place catalog (`places:searchCatalog`, 250 ms after typing stops);
a result opens its card and moves the camera there. The query, search mode and open card survive
rotation and process death.

`tools/map-checks.sh` runs after `library-checks.sh` on the same emulator and reuses its signed-in,
fixture-loaded account, so it neither installs nor clears data. It refuses a real device, or a
device where the package is not installed. It switches to the Map tab and screenshots the opening
city, a place card, all cities with clusters, a zoomed-in area, a category filter and a search for
`houndstooth`, which must list the saved Houndstooth Coffee and open its card, then checks that the Map tab survives process
death. CI keeps its output under `map/` in the `emulator-checks-library`
artifact.

## Release

`.github/workflows/android-release.yml` builds a signed Release bundle and uploads it to the Play
closed testing track (`alpha`). Dispatch it from `main` in the
Actions tab; from any other branch it stops before building. It refuses a commit without a passing
`main` CI run, or one that `main` has moved past.

It deploys the selected commit's backend to Convex production before it
touches Play, so a tester never gets a build ahead of the functions it calls. The build job shares
the `deploy` concurrency group with Deploy, so a Play upload and a backend deploy never interleave.

Every workflow in the group sets `queue: max`, so a run that joins it waits its turn and never
cancels a Deploy still waiting there. The commit, input and secret checks run first in their own
job, outside the group, so a run that fails them never holds it. A release that fails does not
hold back the backend: the tip's own Deploy still runs. If that Deploy fails, dispatch Deploy from
`main` in the Actions tab, which deploys the current tip.

Its inputs: the version name testers see, whether the release goes out as a draft you roll out in
Play Console (the default) or at once, and whether to replace the store listing text as well.

### Version code

Play installs an update only when its version code is higher than the installed build's, and
refuses an upload whose version code any earlier upload used, even one no track lists any more.
The release takes the highest of:

- one above the highest version code of any bundle or APK ever uploaded to the app, read from the
  Play API (`tools/play-version-codes.mjs`, which lists the app's bundles and APKs in a throwaway
  edit). This covers the retired Expo builds and this workflow's own earlier uploads, released, discarded
  or not.
- the `ANDROID_VERSION_CODE_FLOOR` variable, if set.
- one above the highest version code in any Play track release, which the Gradle Play Publisher
  plugin (`resolutionStrategy = AUTO`) checks again when it builds.

The floor reaches Gradle as `SHELVR_VERSION_CODE_FLOOR`. If Play cannot be read, the job
fails, and a check after the build fails if the bundle's version code is below the floor. Builds
without these settings (CI, local) keep the local `versionCode` and cannot be uploaded.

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
| `ANDROID_VERSION_CODE_FLOOR` (variable) | Optional. A version code the release must reach.                                                                                                                                   |
| `EAS_GOOGLE_SERVICE_ACCOUNT_KEY`        | Base64 of the Play API service account JSON. The name dates from the retired Expo release.                                                                                         |
| `CONVEX_DEPLOY_KEY`                     | The production deploy key Deploy uses, to deploy the selected commit's backend first.                                                                                              |
| `GOOGLE_MAPS_API_KEY`                   | The production Maps key the Release build puts in its manifest. The same secret `android.yml` passes to its Release build.                                                         |
| `REVENUECAT_ANDROID_KEY`                | The production RevenueCat public SDK key. The same secret `android.yml` passes to its Release build. Without it the paywall cannot load.                                           |
| `GOOGLE_SERVICES_JSON`                  | The Expo Android build's `google-services.json` (the EAS file variable), as JSON or base64. It needs the `app.shelvr.save` client. Without it push is off.                         |
| `POSTHOG_PROJECT_TOKEN`                 | The PostHog project token EAS production uses.                                                                                                                                     |
| `POSTHOG_HOST` (variable)               | The PostHog host EAS production uses. Not secret.                                                                                                                                  |

A change whose Release build reads a new production key (Maps, Firebase, RevenueCat, PostHog)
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
folder. The bootstrap replaces that folder, so run it in a separate worktree or commit your edits
first, then compare with `git diff` and `git status`: only `git status` lists new files such as
`video-url.txt`. The upload replaces the whole English listing, so a promo video that is live but
has no `video-url.txt` here is removed; the bootstrap writes that file.
The workflow reads the selected commit, not your checkout, so merge any listing files you keep
(`video-url.txt` included) into `main` before dispatching with the listing input on. Screenshots and graphics stay in Play Console and `shelvr-notes`.
