---
name: verify-shelvr
description: Verify the SwiftUI app (apps/ios, Shelvr Preview) on an iOS simulator when building, launching, testing a flow or capturing UI evidence.
---

# Verify Shelvr

## Select an iOS simulator

Follow the [local simulator policy](../../../docs/architecture/local-qa.md#local-simulator-defaults).
In a new worktree, first copy `apps/ios/.env.local` from the main checkout
([What a worktree needs](../../../docs/architecture/local-qa.md#what-a-worktree-needs)).
Use this order:

1. Use the simulator the user explicitly requested.
2. For final QA, select `E2E_QA_DEVICE` explicitly.
3. For routine development and agent testing, use an `E2E_DEVICE` already
   exported in the environment, otherwise the file's `E2E_DEVICE`. An exported
   value wins.

List devices through Argent before building or launching. Use only the selected,
already booted simulator. Never create, clone, boot, restart, shut down or swap
a device. Leave other sessions alone and keep the final-QA simulator stock.

If the selection is unset, missing or not booted, report the skipped check and
stop simulator verification immediately. Do not build for, install on or launch
a simulator. Continue only work that does not require a device.

Check for another session's Argent claim (`claim: 'another session'` in
`list-devices`) and for a build or test using `pgrep -fl "<UDID>"`.
`inUse: true` alone does not mean busy. If busy, wait up to five minutes,
using `holder.endsInSeconds` to time the next Argent check. If still busy,
report the skipped check and stop simulator verification. Once the device
is free, set `simulator_udid` to its UDID and use it for the entire check.

## Local build capacity

Check for active builds and tests with `pgrep -fl 'xcodebuild|swift-build|swift-test|xctest'`
and check for a debugger using the same products. On a shared Mac, wait for a heavy
build to finish before starting another. Leave the other session running. Reuse
the checkout's DerivedData or SwiftPM `.build` across compatible retries. Run
package tests with `swift test --jobs 3 --package-path ShelvrKit --skip Live`
from `apps/ios` when needed. Run them separately from the app build.

## SwiftUI app (`apps/ios`)

1. Confirm the selected UDID is still booted and free. Stop the device check if
   its state changes. Avoid commands that can start an idle simulator.
2. Prepare the Debug settings as described in the
   [iOS README](../../../apps/ios/README.md#development). From `apps/ios`, build
   and install as below. Set no build folder: Xcode already keeps one for each
   worktree, and a new one means a cold build. Always name the simulator, also to
   check only that the app compiles, because a generic simulator build adds Intel
   and fails. The Debug preparation reads RevenueCat and PostHog settings from
   `apps/ios/.env.local` or the exported variables. The build still succeeds
   without them, so when the flow you verify needs billing or analytics, stop
   unless that preparation script exits successfully:

   ```sh
   xcodebuild -jobs 3 -project Shelvr.xcodeproj -scheme Shelvr -configuration Debug \
     -destination "platform=iOS Simulator,id=$simulator_udid" build &&
   app=$(xcodebuild -project Shelvr.xcodeproj -scheme Shelvr -configuration Debug \
     -destination "platform=iOS Simulator,id=$simulator_udid" -showBuildSettings -json |
     jq -er '.[] | select(.target == "Shelvr").buildSettings.CODESIGNING_FOLDER_PATH') &&
   xcrun simctl install "$simulator_udid" "$app"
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
   `lifetime` for it), so the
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

Leave simulators running. Stop only processes you started, by pid.
