# Android migration plan

Goal: replace the Expo client in `apps/native` on Android with a native Kotlin app in
`apps/android`, the way `apps/ios` replaces it on iOS ([Swift migration plan](swift-migration.md)).
The Convex backend in `apps/backend/convex` stays as it is. The new app ships as an update to the
same Play Store app.

Why: app feel and polish. The Expo build works; it does not feel like an Android app. The
Kotlin app is done when it beats the Expo build on the same phone and fixtures, measured, not
eyeballed:

- Cold start to the first map frame, and Library scroll frame timing, from a Macrobenchmark run
  against both builds.
- Platform behavior the Expo build lacks or fakes: predictive back, edge-to-edge, Material 3
  motion between screens, the system share sheet and photo picker.

Each milestone below is one pull request. It lands on `main` only when its checks pass. Android
has no production users yet (Google declined production access on 2026-10-10; builds go to the
closed testing track), so upgrade continuity costs less here than it did on iOS.

## Fixed decisions

- **Expo Android gets fixes only, from now.** A feature that ships in Swift is ported to Kotlin,
  not to Expo. Closed-track testers keep the current Expo feature set until the Kotlin build
  replaces it. The Expo release path, `src/locales` and backend compatibility stay until the
  rollback window below closes.
- **Same identity.** Package `app.shelvr.save`, the App Link filters the Expo build declares
  today (`tryshelvr.app` `/auth/callback` and `/l/`), and the notification channel IDs the Expo
  build created. Play rejects an update signed with a different upload key, so release builds
  sign with the upload key EAS holds today.
- **Two build variants.** Debug is `app.shelvr.save.preview` on the dev deployment
  (`amicable-antelope-639`), so it installs beside the Expo dev client (`app.shelvr.save.dev`).
  Release is `app.shelvr.save` on production (`amiable-setter-120`). The app refuses a Debug
  build that points at production and a Release build that points anywhere else.
- **Sign-in uses the custom-scheme callback.** Android signs in with Apple and Google through
  Convex Auth's web OAuth in a Custom Tab, as the Expo build does (`src/lib/oauth-sign-in.ts`).
  Release returns to `shelvr://auth/callback`, Debug to `shelvr-preview://auth/callback`; both
  are already on the allowlists in `convex/auth.ts`, so the backend needs no change. The
  HTTPS callback is iOS-only.
- **The session is Shelvr's, not the SDK's.** `ConvexClientWithAuth` only takes a token. As in
  `ShelvrKit` (`Auth/`, `Backend.swift`), the app calls `auth:signIn` itself, keeps the OAuth
  verifier for the code exchange, and owns token storage (Keystore), refresh and sign-out.
- **Logic lives in a JVM module.** `apps/android/kit` is a plain Kotlin module with everything
  that runs without a screen: configuration, the session, URL routing, the ports of
  `convex/model` rules. `./gradlew :kit:test` runs it on the Mac with no emulator. The `app`
  module holds only Compose views and Android adapters (browser, Keystore, Convex AAR).
- **Shared test data.** `kit` loads the JSON in `apps/ios/TestData` as test resources, and
  Android CI runs when those files or the TypeScript tests that write them change. Today that
  covers five rule sets (city rules, library retry, passport badges and story, shared-list place
  identity). A milestone that ports a rule with no fixture adds one, written by the TypeScript
  test, before the port.
- **Official SDKs.** Kotlin with Jetpack Compose and Material 3, the Convex Android client
  (`dev.convex:android-convexmobile`), RevenueCat `purchases-android` with `purchases-ui`, the
  PostHog Android SDK, Google Maps for Compose with the `GOOGLE_MAPS_API_KEY` the Expo build
  already uses.
- **No backend changes.** The Kotlin app calls the same public functions with the same argument
  shapes. A backend change, if one is ever needed, follows the expand and contract rule in
  `CLAUDE.md` and carries the `Convex-Api: changed` trailer. Milestone 13 is the one planned:
  pushes still go through Expo's push service until then, so the Kotlin app (like the Swift app)
  trades its native token for an `ExponentPushToken`.

## Milestones

Port each area from the Swift app and its `ShelvrKit` tests, not from the Expo code: do not
start a Kotlin milestone for an area the Swift app has not finished.

| #   | Pull request           | What it delivers                                                                                                                                                                                           | Proof                                                                                                                                                                                                                   |
| --- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Foundation             | Gradle project, `kit`, Convex client, the session (Apple and Google in a Custom Tab, anonymous in Debug), sign-in screen, signed-in placeholder, Android CI, the Macrobenchmark baseline of the Expo build | `:kit:test`; an emulator test reads an authenticated subscription after process death, after token expiry while offline, and after a reconnect (convex-mobile issue 28); callback cold start, cancel and stale callback |
| 2   | Push spike             | An `ExponentPushToken` from the FCM token, EAS project ID and installation ID, registered with `notifications:registerDevice` from the Debug build                                                         | A push from the dev deployment reaches the `.preview` build. Done before any screen work, because it needs a Firebase client for `.preview` and Expo-side FCM credentials                                               |
| 3   | App shell and links    | Map and Library tabs, the bottom bar (+, Go out), predictive back, one URL parser for every link shape (App Links, pushes, retired routes open Home)                                                       | Table test from the same cases as `home-href.test.ts`, `+native-intent` and `AppLink`; `adb` opens each link shape on the emulator                                                                                      |
| 4   | Saving                 | Paste a link, `ACTION_SEND` and `ACTION_SEND_MULTIPLE` share target with the bounds in `plugins/with-android-share-new-intent.js`; a share before sign-in waits and resumes after it                       | Share from Chrome, cold and warm; a multi-item share where one item fails; a retry after the server committed but the client lost the response saves once (same `operationId`)                                          |
| 5   | Library                | Home feed (paged `items:listItemsPage`), Recents, Cities, All saves, item detail, edit places, review and unplaced saves                                                                                   | Screenshots against the Expo build with the same dev fixtures; scroll frame timing beats the baseline                                                                                                                   |
| 6   | Map                    | Google Maps with pins and clusters, Discover places by area (`places:inArea`, same power-of-two boxes), filters, place card                                                                                | A new zoom-box fixture written by the TypeScript helpers; emulator walk-through; cold start beats the baseline                                                                                                          |
| 7   | Paywall and Pro        | RevenueCat with `appUserID` = Convex `users._id`, the dashboard paywall, the Pro gate (`pro_required`), photo saves, free saves, plan gate, trial reminders, cancel survey                                 | RevenueCat Test Store on Debug, and a Play Billing purchase and restore on a closed-track build; `subscriptions:getEntitlement` flips in both                                                                           |
| 8   | Onboarding and account | Onboarding steps, Profile, Settings, sign-out (revokes capture tokens and the push token), account deletion                                                                                                | Fresh install walk-through; `accountDeletion.test.ts` is unchanged                                                                                                                                                      |
| 9   | City page and plans    | City page and map, Plan a date, Plan a trip, vote links and the Ask sheet                                                                                                                                  | The vote, date and stamp fixtures                                                                                                                                                                                       |
| 10  | Social and Passport    | Shared lists and invites, Trips tab, Passport, city stamps, passport cards                                                                                                                                 | Two emulator accounts join one list                                                                                                                                                                                     |
| 11  | Platform               | Notification routing on the existing channel IDs, token rotation, the locales from `en.json`, PostHog events with the current names                                                                        | Push after an in-place update over the Expo build, after token rotation and after switching accounts (the old account gets nothing); locale snapshot in French and German                                               |
| 12  | Release                | Signed AAB, Play upload to the closed testing track from CI, store metadata                                                                                                                                | Closed-track install over the current Expo build; the Macrobenchmark comparison against the Milestone 1 baseline                                                                                                        |
| 13  | Direct push            | The backend sends to FCM and APNs itself, and both native apps stop calling Expo. Steps and rules in [Milestone 13](#milestone-13-direct-push) below                                                       | A push from the dev deployment reaches `.preview` with no Expo request, on Android and on both APNs environments, with the same payload as today; each case in the section below                                        |

### Milestone 13: Direct push

An exception to the Swift-first rule above: both native apps move in this milestone.

Expand:

- `notifications:registerDevice` also takes a raw token and its kind: `fcm`, `apns` or
  `apns-sandbox`. The new `notificationDevices` field is optional and stays declared. A row
  without it is an Expo token until the contract step.
- Registering a raw token disables, in the same mutation, the enabled Expo row of the same
  installation. The app names its `ExponentPushToken`. Both native apps reuse the Expo
  installation id (milestone 2 here; the Keychain id in the Swift plan), so it is the token
  the Expo build registered. The app reads it from its own registration store. If that
  read fails, it asks Expo's token endpoint again for the same id, which returns the same
  token. If both fail, the app keeps its Expo registration and tries the switch at the next
  launch. An Expo row stored without a hash, when the Expo build could not read its secret, is
  found by that token.
- The backend disables the named row when the caller owns it or its `installSecretHash`
  matches the caller's, the rule `registerDevice` uses today. A row owned by another account
  with no matching hash refuses the registration with today's
  `notification_token_owned_by_another_account` error. A known token is not proof of the
  installation, so the switch takes over no row that today's rule would refuse. No
  notification can be claimed while both rows are enabled, so a phone never gets a push twice.
- The backend sends raw tokens to FCM and APNs itself, with the bundle id as the APNs topic.
  Each message carries what the Expo message carries today: the title and body, the `data`
  fields (`url`, `kind`, `notificationId`, and the `registrationId` that #987 adds and the
  Kotlin app requires), the sound and the Android `channelId`. The APNs collapse id and the
  Android notification tag are the `notificationId`.
- Every FCM and APNs error maps to the states delivery already has: `UNREGISTERED` and `410`
  disable the device; rate limits, `5xx` and timeouts stay pending and retry; any other
  rejection fails that recipient. A timed-out send may already have been accepted, so a retry
  can deliver twice. The second arrival replaces the first while it is still shown: iOS merges
  pushes that share a collapse id, and the Kotlin app posts each push under its tag. If the
  person has already opened or dismissed the first, the second shows again; the plan accepts
  that rare repeat rather than keep a list of shown ids on the phone.
- A notification already claimed keeps reaching a phone that switches. A recipient not yet
  sent moves to the raw token registered for the same installation, and one already sent
  through Expo keeps polling its receipt though its row is disabled.
- The Kotlin and Swift apps register the raw token and stop calling Expo.

Proof:

- A push from the dev deployment reaches `.preview` with no Expo request, on Android and on
  both APNs environments, and a tap opens the same screen and sends the same analytics event as
  a push through Expo.
- An updated phone gets each push once, including a notification claimed during the switch,
  one mid-retry and one awaiting an Expo receipt, and when its Expo row has no
  `installSecretHash`, and when its registration store is empty. A retry after a timeout,
  while the first is still shown, leaves one notification, not two.
- A raw-token registration over another account's enabled, hashless Expo row is refused and
  disables nothing, as the Expo registration is today.
- A test per FCM and APNs error class checks the recipient's state and the device's.

Contract: remove the Expo path once the gate below opens.

## Gates that wait for Ashish

- **Play Console facts, before milestone 1.** The track the Expo build is really on (EAS
  submits to `alpha`; `released-builds.json` still says internal testing), the highest version
  code used (EAS increments it remotely), and the upload and app-signing certificates. The
  app-signing certificate goes into `assetlinks.json` and the Maps key restriction for the
  Kotlin build.
- **The upload key.** Export the Android upload keystore from EAS credentials into the release
  workflow's secrets before milestone 12.
- **Play submission** of the Kotlin build.
- **Direct push credentials, before milestone 13.** A Firebase service account that can send
  for the Firebase project, and an APNs key, set as Convex environment variables on the dev and
  production deployments.
- **Retiring the Expo client.** Not before the rollback window closes (below). Once both native
  apps are live, nothing ships from `apps/native/src`. That change deletes the Expo client, the
  OTA workflows, the fingerprint tools and `released-builds.json`, and keeps
  `apps/backend/convex`.
- **Removing the Expo push path.** Milestone 13's contract step ends push for every Expo
  build still installed, including iOS 16.4 to 17 phones, which cannot run the Swift app
  (Swift plan). Such a phone gets no push from then on, even if it opens the app again later.
  That is Ashish's call, made only after the Expo client is retired. The count of enabled Expo
  rows with a recent `lastSeenAt` informs it but is a floor: the Expo build registers at sign-in
  and on a retry, not on every foreground, so an app kept in memory can be in use with an old
  `lastSeenAt`. The step runs in order. First, delivery stops claiming Expo rows; a recipient
  not yet sent becomes `device_unavailable`. Next, it waits for every Expo send already started
  to record its ticket. Then it waits until no ticket waits on a receipt (up to 24 hours after
  the last send). Last, it disables the remaining Expo rows, since rows are never deleted
  outside account deletion, and removes the code.

## Risks

- **Rollback needs a higher version code.** Play installs only a higher version code, so going
  back to Expo after the Kotlin build means a new Expo build numbered above it. Keep the Expo
  release path buildable, and build that rollback AAB before the cutover, until the Kotlin build
  has run on the closed track for two weeks without a blocking bug.
- **Push to the wrong account.** A token left registered after sign-out or an account switch
  delivers the previous account's notifications. Sign-out revokes the token before clearing the
  session, and milestone 11 tests the switch. Testers who reinstall are not proof: test the
  in-place update.
- **The Convex Android client.** Version 0.8.0 has a reported reconnect failure where the SDK
  says authenticated while queries run unauthenticated (convex-mobile issue 28). Milestone 1
  pins a version that passes the reconnect test, or works around it before any screen depends
  on it.
- **Signed-out testers after the update.** Accepted, as on iOS. Testers sign in once.
- **Client copies of server rules drift.** Covered only where a fixture exists. Prefer reading a
  result from Convex over porting a rule.
- **Google's closed-test requirement.** Production access depends on engaged testers on the
  closed track. The Expo build stays on that track until the Kotlin build replaces it there, so
  the test period is not interrupted.

## Not ported

Siri and App Intents, Spotlight and the Recent Saves widget are iOS features. Passport web URLs
stay web-only, as in the Expo build: its App Link filters claim only `/auth/callback` and `/l/`.
Old-build backend functions with no current caller stay on the backend and get no Kotlin screen,
as listed in the Swift plan.
