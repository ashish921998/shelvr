# Push notification builds and updates

This is the build, credential and OTA reference. For what Shelvr sends, when it
sends it, and the budget every notification kind competes for, see
[contextual notifications](contextual-notifications.md).

Weekly shelf notifications use Expo Push Service, APNs on iOS, and FCM v1 on
Android. Permission, a registered device token, an enabled weekly shelf preference,
and unread eligible saves are all required for a digest. Token-service failures
remain errors; they must not be treated as denied permission.

Foreground retries stop for the structured token-ownership conflict, until a new
session starts or a token-rotation/explicit registration succeeds. Network and
temporary server failures remain retryable. Deploy the compatible Convex error-code
change before publishing this client update; older servers redact the plain error
and cannot tell the client that this rejection is permanent.

## Native configuration

- Every Android EAS build requires the `GOOGLE_SERVICES_JSON` file variable in
  its selected environment. Its Firebase clients must match the application id:
  `app.shelvr.save`, `app.shelvr.save.preview`, or `app.shelvr.save.dev`. A shared
  file can contain all three clients from the same Firebase project. The build
  validates that its matching client exists before compiling.
- Assign an FCM v1 service account for the matching Firebase project in EAS
  credentials for each Android application id. This is separate from the client
  `google-services.json` and from Google Play submission credentials.
- iOS uses the `expo-notifications` config plugin and an EAS APNs push key plus
  a provisioning profile with the push entitlement. It does not use the Android
  Firebase file. Provisional and ephemeral iOS notification authorization are
  valid for token registration.
- After changing native configuration, build and install a new binary. Android
  builds made without Firebase cannot gain working FCM registration through OTA.

## Direct sends

A device row can carry the phone's raw FCM or APNs token beside its Expo token
(`nativeToken` and `nativeKind`). Delivery sends such a row straight to FCM or
APNs once that kind's credentials are set on the Convex deployment, and sends
every other row through Expo. APNs needs `APNS_KEY_ID`, `APNS_TEAM_ID` and
`APNS_PRIVATE_KEY` (the `.p8` key); FCM needs `FCM_SERVICE_ACCOUNT`, the Firebase
service-account JSON as one string. A missing or malformed value keeps that kind
on Expo. Unsetting the variables returns every row to Expo with no app change.
A direct send that fails with an error response also goes through Expo in the
same pass. The rules are in the Android plan's Milestone 13.
The SwiftUI app sends its APNs token as lowercase hex with every
`registerDevice` call, as `apns-sandbox` when `ShelvrAPNsEnvironment` is
`development` (Debug) and as `apns` otherwise, the same flag its Expo exchange uses.

## Fingerprint-compatible OTA

Keep the `fingerprint` runtime policy. Do not restore an old `eas.json` or force
an old runtime to send code to a binary with different native configuration.

`GOOGLE_SERVICES_JSON` is a secret EAS file variable. EAS writes it under
`eas-environment-secrets/` on the worker, and a local machine cannot download
it. `apps/native/.fingerprintignore` leaves that file out of the fingerprint, so
`eas build` and `eas update` compute the same Android runtime on a local machine
and on a worker. Without it, the worker rejects every build started from a local
machine with "Runtime version calculated on local machine not equal to runtime
version calculated during build."

The Firebase file therefore does not change the fingerprint. A build made after
replacing it keeps the runtime of builds made before, so later OTAs reach both.
When the new file must not share updates with older binaries, commit a change
that the fingerprint does include, such as a native config change, in the same
release. The workflow below remains the default route for updates:

```sh
cd apps/native
npx eas-cli@24.6.0 workflow:run native-update.yml
```

Select the installed binary's build profile. The workflow maps it to:

| Build profile         | Channel       | Environment / app variant | Android architectures |
| --------------------- | ------------- | ------------------------- | --------------------- |
| internal-test         | internal-test | production                | production defaults   |
| preview               | preview       | preview                   | preview defaults      |
| development           | development   | development               | arm64-v8a             |
| development-simulator | development   | development               | x86_64                |

The workflow is manual and checks both backend URLs plus the Firebase file for
Android. It refuses the production profile: production updates ship from the
GitHub `release.yml` workflow in `ota` mode, which deploys the same commit's
Convex backend before it publishes. Release or distribute a build with the new fingerprint first. An OTA targets only binaries with a matching
runtime; publishing it does not upgrade an old binary's native configuration.

### What the fingerprint hashes

The runtime version is the hash `@expo/fingerprint` computes for the native
project, and the library's preset decides which sources count. Since
`@expo/fingerprint` 0.21 (Expo SDK 58) the default is `balanced`. Among other
sources, it skips the app's version fields (`version`, `ios.buildNumber`,
`android.versionCode`, `ios.version`, `android.version`) and the `eas.json` and
`.easignore` files. Through SDK 57 the version was hashed. A version bump alone
therefore does not move the fingerprint, and an OTA from the bumped tree still
reaches the previous build.

A `fingerprint.config.js` in `apps/native` that selects `preset: "strict"` or
sets its own `sourceSkips` would bring the version back into the hash, and
`EXPO_UPDATES_FINGERPRINT_OVERRIDE` would replace the hash at build time.
Nothing in this repo sets either. `apps/native/.fingerprintignore` is different:
it is set, and leaves files out of the hash (described above).

Some changes alter the native build without moving the fingerprint, so the
comparison below cannot see them. For each, decide by hand whether a store
build must ship before the next OTA:

- An `eas.json` field such as `ios.buildConfiguration` or
  `android.gradleCommand`. The preset skips the whole file.
- An `.easignore` edit that leaves a native file out of the build archive. The
  preset skips this file too.
- Adding, changing or removing a pnpm patch. `balanced` counts an autolinked
  native module and a `node_modules` config plugin by `name@version` alone, and
  the library reads patch files only from `apps/native/patches`, while ours live
  in `patches/` at the repo root. If JS depends on the patch, a binary built
  without it still accepts the OTA.

Expo's
[`SourceSkips` reference](https://docs.expo.dev/versions/v58.0.0/sdk/fingerprint/)
lists the skipped sources and notes the `eas.json` and `.easignore` cases.

Do not predict what moves the fingerprint; run the comparison.
`pnpm run verify:fingerprint origin/main HEAD` prints `unchanged` or `CHANGED`
for each platform, and every source that moved. It checks the production
variant unless `APP_VARIANT` is set, as CI does, and its header line names the
variant. A change that moves only the development or preview hash reads
`unchanged` there, so put `APP_VARIANT=preview` or `APP_VARIANT=development` in
front of the command for those builds. Read the verdict, not the hashes: the
comparison runs without the EAS production variables that the app config reads,
so its hashes can differ from the ones in `apps/native/released-builds.json`.

After an Expo upgrade, check the list of skipped version fields above once. On a
scratch branch, commit a change that only bumps `version` in
`apps/native/app.json`, then run `pnpm run verify:fingerprint HEAD~1 HEAD`.
Expect `unchanged` on both platforms and exit code 0. It takes about half a
minute, because it installs the dependencies of both refs. A `CHANGED` on either
platform means that list is out of date.

### Two layers guard OTA compatibility

**On a pull request, an early warning.** CI computes the fingerprint of the
branch and of its base in one environment (`tools/verify-native-fingerprint.mjs
--warn-only`) and lists each source that moved. It never fails the check. A
native change is a legitimate thing to merge, and merging it harms nobody. A
commit in the range carrying the `Native-Fingerprint: changed` trailer
acknowledges the move and quiets the warning. Treat the warning as a release
note: the next update needs a store build first. The same comparison runs
locally with `pnpm run verify:fingerprint origin/main HEAD`.

**At publish time, the enforcing gate.** The `before_update` hook in
`native-update.yml` runs `tools/verify-ota-compatibility.mjs --profile <profile>
--platform <platform>`, which compares the fingerprint the publish is about to
be stamped with against `apps/native/released-builds.json`, the registry of
builds users actually have. Anything but a match blocks the publish: a moved
fingerprint, a profile or platform with no recorded release, or a fingerprint
the toolchain could not compute. It runs inside the publishing job so the
environment it fingerprints in is the one the update is stamped with, which a
separate job would have to be kept identical to by hand.

A blocked publish is not a problem to work around. When the fingerprints
differ, **nothing published from this tree reaches the recorded binary**. Its
runtime version is fixed at build time and an OTA only reaches installs whose
runtime version matches exactly. The usual answer is a new store build, and
people on the recorded binary stay where they are until they take it. A
mismatch has one other cause worth ruling out first. A store build may already
have shipped and nobody recorded it, so check the registry before building
again. Reaching people still on the recorded build without a store build is
possible, but only by publishing from a tree that fingerprints to it, which the
limits below cover.

The gate only runs inside `native-update.yml` and the `ota` mode of
`release.yml`, so those are the only sanctioned ways to publish, and production
goes through `release.yml` alone. An `eas update` from a laptop bypasses the check
entirely and can strand an update on a runtime version nobody has.

Two limits of the check are worth knowing. The registry holds one build per
profile and platform, and the gate compares against that build alone. An older
binary is not unreachable in itself. Publishing from a tree that fingerprints
to its runtime version does reach it, which is how a fix gets to people who
have not taken the store update yet. The gate blocks that publish today,
because the tree's hash will not match the newer recorded build. To ship it,
point the entry at the older build for that publish and put it back
afterwards, or give the profile a list of builds if this stops being rare. And
the pull-request warning checks the production variant only (see
[What the fingerprint hashes](#what-the-fingerprint-hashes)), so a move in
another variant surfaces at that profile's publish gate.

### Recording a release

`apps/native/released-builds.json` holds one entry per build profile and
platform, or `null` when no release has been recorded. It starts null for every
profile but `production`, because the newest successful EAS build is not
evidence that anyone has it installed. The gate blocks until a maintainer
records a real release, which is the intended behaviour.

After a build reaches users, read the fingerprint it runs and record it:

```sh
cd apps/native
npx eas-cli@24.6.0 fingerprint:compare --build-id <build-id> \
  --environment <environment> --json
```

`<environment>` is the profile's environment from the table above. The output
is `{fingerprint1, fingerprint2}`, where `fingerprint1.hash` is the build's and
`fingerprint2.hash` is the local project's. Take `fingerprint1.hash`. The
command **exits 0 even when the two differ**, so read the hashes rather than
the exit code.

Recording `fingerprint2.hash` by mistake, or pasting the hash the gate just
printed, makes the gate compare the tree against itself and pass forever. It is
also the shortest route past a blocked publish, so treat a change to this file
as a release decision and review it as one. Nothing verifies that the recorded
hash belongs to the recorded `buildId`.

Set `buildId`, `fingerprint`, and a `release` string naming the version, build
number, store, and release date, so a later blocked publish says which binary
it is blocked by. `internal-test` extends `production` with the same
environment and `APP_VARIANT`, so its hash usually equals production's for the
same commit. Record its own build id anyway, or `buildId` and `release` stop
meaning anything.

## Device verification before release

On a physical iPhone and an Android device with Google Play services:

1. Install the new build, sign in, and enable Weekly shelf. Accept permission.
   Confirm the preference saves and token registration succeeds.
2. Send a test notification to that test device through Expo, check its receipt,
   and verify receipt in foreground, background, and with the app closed.
3. Tap a weekly digest notification and confirm it opens the intended digest.
4. Deny permission, then enable it through the app's Settings shortcut. Returning
   to Shelvr must retry registration without restarting the app. The weekly
   reminder prompt stays available; tap Remind me again to finish enabling it.
5. Launch offline, reconnect, and foreground the app. Registration must recover.
6. Sign out and confirm the previous account no longer receives notifications on
   that device. Repeat for a second account.

Passing unit tests or Expo accepting a push ticket does not prove device delivery;
check both the provider receipt and the notification on the device.
