---
name: verify-shelvr
description: Verify the SwiftUI app (apps/ios, Shelvr Preview) on an iOS simulator when building, launching, testing a flow or capturing UI evidence.
---

# Verify Shelvr

## Select an iOS simulator

Follow the [local simulator policy](../../../docs/architecture/local-qa.md#local-simulator-defaults).
In a new worktree, first copy `apps/ios/.env.local` from the main checkout
([What a worktree needs](../../../docs/architecture/local-qa.md#what-a-worktree-needs)).
If you need a development fallback and neither an exported `E2E_QA_DEVICE` nor
the file names the final-QA simulator, ask the user which one it is first. Then
use this order:

1. Use the simulator the user explicitly requested.
2. For final QA, select `E2E_QA_DEVICE` explicitly.
3. For routine development and agent testing, use an `E2E_DEVICE` already
   exported in the environment, otherwise the file's `E2E_DEVICE`. An exported
   value wins.

List devices through Argent before building or launching. If an explicit target
or the final-QA simulator is unavailable, report it and resolve the target before
proceeding. If the development default is unset, missing, or busy, report that
and name an available development simulator. Keep the final-QA simulator stock
and exclude it from development fallbacks. Use one simulator at a time and leave
devices in use by other sessions alone. Set `simulator_udid` to the chosen
simulator's UDID and use it for the entire check.

## SwiftUI app (`apps/ios`)

1. Boot the selected simulator through Argent if it is shut down.
2. Prepare the Debug settings as described in the
   [iOS README](../../../apps/ios/README.md#development). From `apps/ios`, set
   `swift_derived_data` to a worktree-specific build directory, then build and
   install. The Debug preparation reads RevenueCat and PostHog settings from
   `apps/ios/.env.local` or the exported variables. The build still succeeds
   without them, so when the flow you verify needs billing or analytics, stop
   unless that preparation script exits successfully:

   ```sh
   xcodebuild -project Shelvr.xcodeproj -scheme Shelvr -configuration Debug \
     -destination "platform=iOS Simulator,id=$simulator_udid" \
     -derivedDataPath "$swift_derived_data" build &&
   xcrun simctl install "$simulator_udid" \
     "$swift_derived_data/Build/Products/Debug-iphonesimulator/Shelvr.app"
   ```

3. If the build or the install failed, stop and report it. Launching then would
   open whatever build is already installed, and the evidence would come from
   the wrong revision.
4. Launch Shelvr Preview (`app.shelvr.save.preview`) through Argent. If Argent
   cannot initialize its launch helper, run
   `xcrun simctl launch "$simulator_udid" app.shelvr.save.preview`, then
   use Argent to inspect and drive the app. Use Debug anonymous sign-in on the
   development backend if the flow needs an account. A clean install opens
   onboarding: tap **Already have an account? Sign in**, then **Continue without
   account**, which only Debug builds show. It signs in only when the dev
   deployment sets `AUTH_ENABLE_ANONYMOUS=true`. That anonymous user is always
   Pro (`getEntitlement` in `apps/backend/convex/subscriptions.ts` returns
   `lifetime` for it) and the SwiftUI app has no `-E2EHidePro` switch, so the
   plan gate and its paywall never show. Verify those with an onboarded account
   that has no subscription and no free-save allowance (`freeSaves:getFreeSaves`
   returns `null`), then open the paywall from the gate's See plans.
   Confirm the starting screen and any required data, perform the user action,
   then verify the expected result in the app. Save a screenshot or recording
   of that result. For brief states, such as a loading skeleton, start recording
   before the action or hold the state in a local Debug build. Compare captures
   using the same app variant, screen and data state. Report build and UI results
   separately. A pull request that changes `apps/ios/Shelvr/` follows the
   evidence rule below.

Do not run a Dynamic Type, large-font or other accessibility-settings pass during a
simulator check, even though the `apps/ios/DESIGN.md` checklist lists larger text,
unless the user asks or the change is about text size or accessibility. The
DESIGN.md layout rules still apply when writing the code.

## Evidence

Never leave screenshots or videos in the repository. A pull request
that touches UI files (`tools/verify-pr-evidence.mjs`) needs a screenshot or
recording embedded under Verification → Evidence in its description: upload it
there, then delete the local copy.
Without a browser to upload with, commit the images under `.pr-evidence/` on the
branch, link each as `https://raw.githubusercontent.com/<owner>/<repo>/<sha>/<path>`
at that commit, and delete them in the next commit; the check fails a ready pull
request that still adds them, and the SHA links keep working after the merge. When
nothing on screen changed, say why under Evidence and add the `no-ui-change`
label; the label alone fails the check.

A proof goes through the user's path: the tab bar, the labelled fields and
buttons, never a Convex function called directly. It captures the action and
the state after it.

## Cleanup

A simulator you booted, shut down with `xcrun simctl shutdown <udid>` when
done; one that was already booted stays. Stop processes by the pid you started,
never by name.
