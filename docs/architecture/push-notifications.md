# Push notification credentials and delivery

This is the credential and delivery reference. For what Shelvr sends, when it
sends it, and the budget every notification kind competes for, see
[contextual notifications](contextual-notifications.md).

Weekly shelf notifications use Expo Push Service, APNs on iOS, and FCM v1 on
Android. They go to the Kotlin app and to installed Expo builds, never to the
SwiftUI app (`showsWeeklyShelf` in `convex/model/weeklyShelf.ts`). Permission, a registered device token, an enabled weekly shelf preference,
and unread eligible saves are all required for a digest. Token-service failures
remain errors; they must not be treated as denied permission.

Foreground retries stop for the structured token-ownership conflict, until a new
session starts or a token-rotation/explicit registration succeeds. Network and
temporary server failures remain retryable.

## How the apps register

Both apps exchange the phone's raw token for an Expo push token at
`exp.host/--/api/v2/push/getExpoPushToken`, then call
`notifications:registerDevice` with the Expo token and the raw token beside it:

- The SwiftUI app (`PushRegistration.swift` in `apps/ios/ShelvrKit`) exchanges
  its APNs token. Provisional and ephemeral authorization are valid for token
  registration.
- The Kotlin app (`kit/push` in `apps/android`) exchanges its FCM token.
  [`apps/android/README.md`](../../apps/android/README.md#push-notifications)
  covers its registration, channels and foreground display.

## Credentials

- **Android.** The Kotlin app reads its Firebase clients from a
  `google-services.json`: `app.shelvr.save` for Release and
  `app.shelvr.save.preview` for Debug, from the same Firebase project. The
  Gradle build takes the file from the `GOOGLE_SERVICES_JSON` environment
  variable or Gradle property, else `apps/android/app/google-services.json`.
  Without it the app builds with push turned off. The Google Play workflow
  (`.github/workflows/android-release.yml`) checks that the file has an
  `app.shelvr.save` client before it builds.
- **Expo's FCM credentials.** Sends routed through Expo need the FCM v1 service
  account of that Firebase project assigned to each Android application id in
  the Expo project's EAS credentials. This is separate from the client
  `google-services.json` and from Google Play submission credentials. Without
  it Expo issues a token but cannot deliver to it.
- **iOS.** The SwiftUI app's `aps-environment` entitlement comes from
  `SHELVR_APNS_ENVIRONMENT`: `development` in `Debug.xcconfig`, `production` in
  `Release.xcconfig`. It does not use the Android Firebase file. Sends routed
  through Expo use the APNs push key in the Expo project's credentials.

## Direct sends

A device row can carry the phone's raw FCM or APNs token beside its Expo token
(`nativeToken` and `nativeKind`). Delivery sends such a row straight to FCM or
APNs once that kind's credentials are set on the Convex deployment, and sends
every other row through Expo. APNs needs `APNS_KEY_ID`, `APNS_TEAM_ID` and
`APNS_PRIVATE_KEY` (the `.p8` key); FCM needs `FCM_SERVICE_ACCOUNT`, the Firebase
service-account JSON as one string. A missing or malformed value keeps that kind
on Expo. Unsetting the variables returns every row to Expo with no app change.
A direct send that fails with an error response or a network error, or whose
provider token cannot be minted, also goes through Expo in the same pass.

- `notifications:registerDevice` takes both raw-token fields or neither. `fcm` goes only with
  `android`, and the `apns` kinds only with `ios`. A call without them clears them.
- The APNs collapse id and the Android tag are the `notificationId`. The FCM message is
  data-only, in Expo's envelope. `apps/backend/convex/testdata/push/` pins both payloads.
- A direct success has no receipt. FCM `UNREGISTERED` and APNs `410` disable the device,
  unless it registered a different raw token, or none, after the send began.
- A timeout keeps the recipient pending for the next attempt, with no Expo send, because the push
  may have been accepted. A retry can therefore deliver twice; the second replaces the first while
  it is still shown.
- The APNs provider token is reused for up to 50 minutes, and the FCM access token until five
  minutes before it expires. Both sit in the internal `pushProviderTokens` table and are never
  returned, logged or passed to a scheduled job.

Both apps still register through Expo, and Expo is the fallback for a direct send. To remove it,
set the direct credentials in production first. Rows that already carry a raw token keep their key.
Only a new install registers by its raw token, and that change must move pending recipients to the
new row and disable the old one in the same mutation.

Stopping Expo sends ends push for every Expo build still installed, including phones on iOS 16.4 to
17 that cannot run the Swift app, so get Ashish's approval first. Then stop new Expo sends, let each
send already started record its ticket, and wait up to 24 hours until no ticket waits on a receipt.
Only then disable the rows with no raw token and delete the code.

The SwiftUI app sends its APNs token as lowercase hex with every
`registerDevice` call, as `apns-sandbox` when `ShelvrAPNsEnvironment` is
`development` (Debug) and as `apns` otherwise, the same flag its Expo exchange uses.
The Kotlin app sends its FCM token with `nativeKind` `fcm`.

## Device verification before release

On a physical iPhone and an Android device with Google Play services:

1. Install the new build, sign in, and accept notification permission. Confirm
   token registration succeeds. On Android the account needs Weekly shelf on,
   which the Kotlin app's switch sets.
2. Send a test notification to that test device through Expo, check its receipt,
   and verify receipt in foreground, background, and with the app closed.
   For the iPhone, put `url` and the device row's `registrationId` in `data`:
   without the id, the open app shows nothing.
3. Tap a notification and confirm it opens the right screen: a weekly digest on
   Android, and on the iPhone, which gets no digests, a save reminder or
   plan-vote push (each needs `SAVE_REMINDERS_ENABLED` or
   `PLAN_VOTE_PUSH_ENABLED` set to `"true"` on the deployment).
4. Deny permission, then enable it in the system Settings. Returning to Shelvr
   must retry registration without restarting the app.
5. Launch offline, reconnect, and foreground the app. Registration must recover.
6. Sign out and confirm the previous account no longer receives notifications on
   that device. Repeat for a second account.

Passing unit tests or Expo accepting a push ticket does not prove device delivery;
check both the provider receipt and the notification on the device.
