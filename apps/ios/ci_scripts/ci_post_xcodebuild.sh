#!/bin/sh
set -eu

[ "${CI_XCODEBUILD_ACTION:-}" = archive ] || exit 0
[ "${CI_XCODEBUILD_EXIT_CODE:-1}" = 0 ] || exit 0

fail() { echo "error: $1" >&2; exit 1; }

dsyms=${CI_ARCHIVE_PATH:-}/dSYMs
[ -d "$dsyms" ] || fail "No dSYMs folder in the archive at $dsyms"

case "$(uname -m)" in
  arm64) arch=arm64 sum=41dc490a0a3334d8d65c3da723f0810938b860d0ea71b5b50232e48ca9c01248 ;;
  x86_64) arch=x64 sum=b95c6201b161b5080410448af68829a032e752217997262f5c99f610d15220fb ;;
  *) fail "No Sentry CLI for $(uname -m)" ;;
esac
cli=$(mktemp -d)/sentry
curl -fsSL -o "$cli" "https://github.com/getsentry/toolkit/releases/download/cli@4.9.0/sentry-darwin-$arch" ||
  fail 'Could not download the Sentry CLI'
echo "$sum  $cli" | shasum -a 256 -c - >/dev/null || fail 'The Sentry CLI download does not match its checksum'
chmod +x "$cli"

SENTRY_CLI_NO_TELEMETRY=1 "$cli" debug-files upload vinesight-6s/shelvr-ios "$dsyms" --type dsym --wait
echo "Uploaded the dSYMs to Sentry"
