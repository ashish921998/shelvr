#!/bin/sh
set -eu

usage() { echo 'Usage: release.sh <build-number> [upload|export]' >&2; exit 2; }
case "${1:-}" in '' | 0* | *[!0-9]*) usage ;; esac
build=$1
destination=${2:-upload}
case "$destination" in upload | export) ;; *) usage ;; esac

ios=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
out="$ios/build/release-$build"
rm -rf "$out"
mkdir -p "$out"

debug_token=$(sed -n 's/^POSTHOG_PROJECT_TOKEN=//p' "$ios/.env.local" 2>/dev/null | tail -n 1)
if [ -n "$debug_token" ] && [ "${POSTHOG_PROJECT_TOKEN:-}" = "$debug_token" ]; then
  echo 'POSTHOG_PROJECT_TOKEN is the Debug token from .env.local; export the production one' >&2
  exit 1
fi

"$ios/Config/prepare-billing.sh" Release
"$ios/Config/prepare-analytics.sh" Release

set --
if [ -n "${APP_STORE_CONNECT_KEY_ID:-}" ]; then
  set -- -authenticationKeyID "$APP_STORE_CONNECT_KEY_ID" \
    -authenticationKeyIssuerID "$APP_STORE_CONNECT_ISSUER_ID" \
    -authenticationKeyPath "$APP_STORE_CONNECT_KEY_PATH"
fi

xcodebuild -project "$ios/Shelvr.xcodeproj" -scheme Shelvr -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$out/Shelvr.xcarchive" \
  -allowProvisioningUpdates "$@" CURRENT_PROJECT_VERSION="$build" archive

cat >"$out/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$destination</string>
  <key>teamID</key><string>WJP847UZY2</string>
  <key>signingStyle</key><string>automatic</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>uploadSymbols</key><true/>
</dict>
</plist>
PLIST

xcodebuild -exportArchive -archivePath "$out/Shelvr.xcarchive" -exportPath "$out" \
  -exportOptionsPlist "$out/ExportOptions.plist" -allowProvisioningUpdates "$@"
