# Shelvr for iOS

Open `Shelvr.xcodeproj` in Xcode and run the Shelvr scheme on an iOS 18 or newer device. Debug installs Shelvr Preview and connects to the development Convex deployment.

## Development

Copy the template once:

```sh
cd apps/ios
cp .example.env .env.local
```

Then fill in `POSTHOG_PROJECT_TOKEN` in `.env.local` with the development PostHog project's token (`prepare-analytics.sh` stops without one) and prepare the development SDK settings from it or the current environment. The scripts write the gitignored `Config/Secrets.xcconfig`.

```sh
Config/prepare-billing.sh Debug
Config/prepare-analytics.sh Debug
swift test --package-path ShelvrKit --skip Live
```

The RevenueCat development build uses `EXPO_PUBLIC_REVENUECAT_TEST_KEY`. Analytics uses `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST`. A signed simulator build is needed to exercise persistent sign-in and extensions. The compile-only CI build targets arm64.

## Release builds

Release builds run on Xcode Cloud and upload to TestFlight. Release uses the existing App Store bundle, `app.shelvr.save`, with automatic signing for team `WJP847UZY2`. To ship a build, start the Release workflow on `main` in Xcode or App Store Connect (Xcode Cloud → Release → Start Build). Raise `MARKETING_VERSION` in `Config/Shared.xcconfig` first when the version changes.

Setting up the workflow for the first time has to happen in Xcode. Because the bundle identifier comes from `Config/*.xcconfig`, Apple asks for one extra step first: temporarily set the Shelvr target's bundle identifier to `app.shelvr.save` in Signing & Capabilities, then create the workflow. Then discard that project change (`git restore Shelvr.xcodeproj`) so Debug and Release take their identifiers from `Config/*.xcconfig` again; left in place, it gives Debug the production identifier and breaks local builds of its extensions. Xcode then can't list the workflow or its builds, so use App Store Connect (the app → Xcode Cloud) for both.

Before Xcode archives, `ci_scripts/ci_post_clone.sh` writes the gitignored `Config/Secrets.xcconfig` from the workflow's secret environment variables (`EXPO_PUBLIC_REVENUECAT_IOS_KEY`, `POSTHOG_PROJECT_TOKEN` and the optional `POSTHOG_HOST`), checks that `SENTRY_AUTH_TOKEN` is set, and sets `CURRENT_PROJECT_VERSION` to the Xcode Cloud build number. It fails the build when a value is missing or malformed, or when the build number is 73 or lower: 73 is the last build made on a Mac. It never prints the values. The workflow archives the Shelvr scheme for iOS with TestFlight and App Store deployment preparation, and its post-action sends the build to internal testers.

Both Debug and Release report crashes and errors to the `shelvr-ios` Sentry project, separated by environment (`SHELVR_SENTRY_DSN` in `Config/Shared.xcconfig`). The privacy policy and the App Store privacy label (Crash Data, Performance Data) disclose it; keep them in step with any change to what `Shelvr/CrashReporting.swift` sends. After each archive, `ci_scripts/ci_post_xcodebuild.sh` downloads Sentry CLI 4.9.0, checks its SHA-256, and uploads the archive's dSYMs to `shelvr-ios` with the workflow's secret `SENTRY_AUTH_TOKEN` (a Sentry organization auth token, which carries only the `org:ci` scope for uploads and releases; never a personal token), so crash stack traces show file and line. A failed upload fails the build. After a fallback build from a Mac, upload its dSYMs by hand: `sentry debug-files upload vinesight-6s/shelvr-ios <archive>/dSYMs`.

### Fallback: building on a Mac

If Xcode Cloud is unavailable, run this from `apps/ios` with a build number above the latest one in App Store Connect, Xcode Cloud builds included:

```sh
Config/release.sh 200
```

Export the production SDK settings first (`EXPO_PUBLIC_REVENUECAT_IOS_KEY`, `POSTHOG_PROJECT_TOKEN` and the optional `POSTHOG_HOST`): Xcode Cloud does not show its secrets again, so copy them from the RevenueCat and PostHog dashboards. Use the production PostHog project, never the Debug one in `.env.local`. The script stops when a value is missing or malformed. It archives every target with that build number and uploads the archive. It uses the Apple account signed in to Xcode, or an App Store Connect API key when `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID` and `APP_STORE_CONNECT_KEY_PATH` are set. Pass `export` as a second argument to write a signed `.ipa` to `build/release-<number>` without uploading it. After a fallback build, set Xcode Cloud's next build number above it (App Store Connect → Xcode Cloud → Settings → Build Number), or the next Xcode Cloud upload collides. The full migration plan and release gates are in [the Swift migration plan](../../docs/plans/swift-migration.md).

## Design system

Read [PRODUCT.md](PRODUCT.md) and [DESIGN.md](DESIGN.md) first. [DesignSystem](Shelvr/DesignSystem) contains shared measurements, controls, place artwork and the native catalog.

Open `DesignCatalog.swift` in Xcode for its preview. To exercise real interactions, add `-ShelvrDesign` under **Run → Arguments Passed On Launch** in the Debug scheme. Remove it for normal onboarding. An installed Debug app can also be launched on an already-running development simulator with:

```sh
xcrun simctl launch --terminate-running-process "$E2E_DEVICE" app.shelvr.save.preview -ShelvrDesign
```

Style shows live palette values, type, spacing and stamp artwork. Controls sets the goal and walking preference. Places sets the city. Plans uses those selections to render the real preview. The appearance and text menus affect only this catalog. The catalog does not start a backend session or submit a save.

To change the system, update the shared SwiftUI definition first, then its gallery example, the relevant checks and the Impeccable files. Compare a real screen with the catalog in light, dark and accessibility sizes. Keep legacy screen-specific styling until that screen has been checked. RevenueCat’s remote template and Android are separate consumers.
