# Shelvr for iOS

Open `Shelvr.xcodeproj` in Xcode and run the Shelvr scheme on an iOS 18 or newer device. Debug installs Shelvr Preview beside the Expo development app and connects to the development Convex deployment.

## Development

Prepare the development SDK settings from `apps/native/.env.local` or the current environment. The scripts write the gitignored `Config/Secrets.xcconfig`.

```sh
cd apps/ios
Config/prepare-billing.sh Debug
Config/prepare-analytics.sh Debug
swift test --package-path ShelvrKit --skip Live
```

The RevenueCat development build uses `EXPO_PUBLIC_REVENUECAT_TEST_KEY`. Analytics uses `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST`. A signed simulator build is needed to exercise persistent sign-in and extensions. The compile-only CI build targets arm64.

## Release builds

Release uses the existing App Store bundle, `app.shelvr.save`. To upload a build to TestFlight, run this from `apps/ios` with a build number newer than the latest one in App Store Connect:

```sh
Config/release.sh 72
```

The script reads the production SDK settings (`EXPO_PUBLIC_REVENUECAT_IOS_KEY`, `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST`) from the EAS production environment, so it needs `eas login` and `pnpm install` in the checkout. It archives every target with that build number and uploads the archive. Signing is automatic for team `WJP847UZY2`. It uses the Apple account signed in to Xcode, or an App Store Connect API key when `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID` and `APP_STORE_CONNECT_KEY_PATH` are set. Pass `export` as a second argument to write a signed `.ipa` to `build/release-<number>` without uploading it. The full migration plan and release gates are in [the Swift migration plan](../../docs/plans/swift-migration.md).
