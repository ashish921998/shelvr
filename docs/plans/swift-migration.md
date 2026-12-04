# Swift migration plan

Goal: replace the Expo client in `apps/native` on iOS with a native SwiftUI app in `apps/ios`;
the Expo client stays as the Android app. The
Convex backend in `apps/backend/convex` stays as it is. The new app ships as an update to the
same App Store app, so every installed user keeps their account, saves and subscription.

Each milestone below is one pull request. It lands on `main` only when its checks pass. The
Expo app keeps shipping on iOS until the Swift app passes final QA, and stays as the Android app
until the Kotlin app replaces it ([Android migration plan](android-migration.md)), so `apps/native`
is not deleted yet.

## Fixed decisions

- **Same identity.** Bundle id `app.shelvr.save`, team `WJP847UZY2`, app group
  `group.app.shelvr.save`, URL scheme `shelvr`. Apple native sign-in checks the token
  audience against the bundle id, and RevenueCat, push and universal links key on it too.
- **Two build variants.** Debug is `app.shelvr.save.preview` with the `shelvr-preview`
  scheme, on the dev deployment (`amicable-antelope-639`), so it installs beside the Expo dev
  client (`app.shelvr.save.dev`) instead of replacing it. Release is `app.shelvr.save` on
  production (`amiable-setter-120`). `AppEnvironment` refuses a Debug build that points at
  production and a Release build that points anywhere else, so a dev session never writes
  production data.
- **One OAuth callback path.** Google sign-in returns to `<scheme>://auth/callback` in both
  variants. Both deployments already allow it, so the path tested in Debug is the one
  production uses.
- **iOS 18 minimum for Swift.** The [shared Xcode configuration](../../apps/ios/Config/Shared.xcconfig)
  sets the deployment target. The public Expo release, 1.0.13, supports iOS 16.4 and later.
  Devices on iOS 16.4 through 17 stay on the compatible Expo version, and their backend
  contract remains in use during the rollout.
  [App Store listing](https://apps.apple.com/us/app/shelvr-date-trip-planner/id6798143550)
- **No backend changes.** The Swift app calls the same public functions with the same
  argument shapes. A backend change, if one is ever needed, follows the expand and contract
  rule in `CLAUDE.md` and carries the `Convex-Api: changed` trailer.
- **Logic lives in `ShelvrKit`.** `apps/ios/ShelvrKit` is a Swift package with everything that
  can run without a screen: configuration, the Convex Auth session, URL routing, the ports
  of `convex/model` rules. `swift test` runs it on the Mac in seconds, with no simulator and
  no Metro. The Xcode project holds only views and Apple-framework glue.
- **Official SDKs.** `convex-swift` (ConvexMobile 0.8.2) for live queries,
  RevenueCat `purchases-ios` with RevenueCatUI, the PostHog iOS SDK, MapKit for maps.

## Milestones

| #   | Pull request           | What it delivers                                                                                                                                                                                                   | Proof                                                                                                                                          |
| --- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Foundation             | Xcode project, `ShelvrKit`, Convex client, Convex Auth session (Apple, Google, anonymous in Debug), sign-in screen, signed-in placeholder                                                                          | `swift test` (unit tests, a live test and a 65-minute token expiry soak on the dev deployment); simulator screenshots of sign-in and signed-in |
| 2   | Upgrade continuity     | Dropped. With few users, existing users sign in and onboard again after the update, as with the session, and Siri gets new capture credentials. Milestone 11 reads the Expo push installation id                   | None                                                                                                                                           |
| 3   | App shell and links    | Map and Library tabs, the tab bar (+, Go out), one URL parser for every link shape old builds, pushes and Siri use (retired routes open Home)                                                                      | Table test ported from `home-href.test.ts` and `+native-intent` cases                                                                          |
| 4   | Saving                 | Paste a link, native share extension, photo saves (Pro), App Intents and Siri                                                                                                                                      | Share a reel from Safari on the simulator; the save settles with a place                                                                       |
| 5   | Library                | Home feed (paged `items:listItemsPage`), Recents, Cities, All saves, item detail, edit places, review and unplaced saves                                                                                           | Screenshots against the Expo build with the same dev fixtures                                                                                  |
| 6   | Map                    | MapKit map with pins and clusters, Discover places by area (`places:inArea`, same power-of-two boxes), filters, place card, a redesigned opening camera                                                            | Golden boxes from the TypeScript zoom helpers; simulator walk-through                                                                          |
| 7   | Paywall and plans      | RevenueCat with `appUserID` = Convex `users._id`, the dashboard paywall with its custom variables, the Pro gate (`pro_required`), free saves, plan gate, Customer Center, trial reminders, cancel survey           | Sandbox purchase on the dev RevenueCat project; `subscriptions:getEntitlement` flips                                                           |
| 8   | Onboarding and account | Onboarding steps, Profile, Settings, sign-out (revokes capture tokens), account deletion                                                                                                                           | Fresh install walk-through; `accountDeletion.test.ts` is unchanged                                                                             |
| 9   | City page and plans    | City page and map, Plan a date, Plan a trip, vote links and the Ask sheet                                                                                                                                          | Golden vectors for the ported vote, date and stamp rules                                                                                       |
| 10  | Social and Passport    | Shared lists and invites, Trips tab, Passport, city stamps, passport cards                                                                                                                                         | Two simulator accounts join one list                                                                                                           |
| 11  | Platform               | Push through the Expo push service (APNs token exchanged for an `ExponentPushToken`, `notifications:registerDevice`), notification routing, the nine locales from `en.json`, PostHog events with the current names | Push to the dev build; locale snapshot in French and German                                                                                    |
| 12  | Release                | Signed TestFlight build and store metadata                                                                                                                                                                         | TestFlight install over the current App Store build                                                                                            |

The map follow-ups after milestone 6 are done: explicit camera commands, with a pan checked on
the simulator (#905); partial Discover coverage (#904); and one parity fixture,
`ShelvrKitTests/Fixtures/map-parity.json`, for the emoji tables, nearby reach and search,
read by both `MapParityTests.swift` and `apps/native/src/lib/swift-map.test.ts`.

## Gates that wait for Ashish

- **App Store submission** of the Swift build.
- **Retiring the Expo client on iOS.** Done: `release.yml` builds and publishes Android only,
  and `production.ios` in `apps/native/released-builds.json` is `null`. The Expo client stays as the Android app, so
  `apps/native/src`, the Expo config, the OTA workflows and the fingerprint tools stay. Once the
  Swift app is live, only the iOS release path for the Expo build stops. A feature that ships
  in Swift is ported to the Kotlin app, not to Expo, which gets fixes only on Android. In the same change, drop the `ios` and `all`
  build options from `release.yml`, narrow its OTA verify and publish to `--platform android`,
  and retire the `production.ios` entry in
  `apps/native/released-builds.json`. Otherwise the first native change that also moves the iOS
  fingerprint blocks every production OTA, Android's included, because no iOS Expo store build
  will come to clear it. Expo installs on iOS 16.4 through 17 then keep whatever bundle they last
  received.

The Swift CI workflow runs the package tests and arm64 simulator build on changes to
`apps/ios`, the shared locale JSON files, or the workflow itself.

Release builds of the Swift app run on Xcode Cloud, not on a Mac: the Release workflow
archives `main`, signs it with Apple-managed automatic signing and sends it to TestFlight.
`apps/ios/ci_scripts/ci_post_clone.sh` fills the production SDK settings from the workflow's
secrets. `apps/ios/Config/release.sh` stays as the fallback. Steps are in
[the iOS README](../../apps/ios/README.md#release-builds).

## Risks and how each milestone handles them

- **Signed-out users after the update.** Accepted. The Swift app does not import the Expo
  build's Convex Auth session, so every user signs in once after the update. With few users,
  importing would not justify its cost: a second session store, a handoff state, and a stale
  Expo token that can replace a newer Swift session. Production builds offer only Apple and
  Google sign-in, so signing in again returns the same account. The Expo refresh token stays
  unused in the Keychain (service `app:no-auth`).
- **Push stops or doubles.** The backend sends only through Expo until milestone 13 of the [Android
  plan](android-migration.md) moves both native apps to FCM and APNs. Until then the Swift app must
  register an `ExponentPushToken`, reuse the Expo installation id so the token does not change, and
  keep revoking old tokens on sign-out. A new installation id gives a second token for the same
  phone, and every push arrives twice. Milestone 11 reads the id the Expo build stored before
  registering: a Keychain generic password with service = bundle id and account =
  `EXDeviceInstallationUUIDKey` (expo-notifications 58.1.5).
- **Duplicate saves.** Retries must reuse the same `operationId` (`share:<uuid>`,
  `link:<uuid>`, `image:<uuid>`, `siri:<uuid>`).
- **Client copies of server rules drift.** Pin dedup, kinds and emoji, visited matching and vote
  tallies run on the client today. Each port gets golden vectors generated from the TypeScript
  functions, so a server change that the Swift copy misses fails a test.
- **The Expo app keeps changing.** Features that land in `apps/native` after this plan need a
  port. Each milestone starts by diffing its area against the commit this plan was written on.
- **Lost device state.** MMKV state (last map camera, splash day, the persisted query cache) is
  not carried over. The first launch opens the map on a fitted view. This is accepted.

## Not ported

Old-build backend functions with no current caller stay on the backend and get no Swift
screen: `trips.ts`, `tripData.ts`, `plans.ts`, `places:forMap`, `aiConsent:*`,
`notifications:getDigest`, `demo:createDemoItem` and the space CRUD. Android branches (kept in the Expo app), the
`expo-updates` settings row, and the retired exit offer are dropped.
