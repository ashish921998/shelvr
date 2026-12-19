#!/bin/sh
set -eu

[ "${CI_XCODEBUILD_ACTION:-}" = archive ] || exit 0
[ "${CI_XCODEBUILD_EXIT_CODE:-1}" = 0 ] || exit 0

fail() { echo "error: $1" >&2; exit 1; }

dsyms=${CI_ARCHIVE_PATH:-}/dSYMs
[ -d "$dsyms" ] || fail "No dSYMs folder in the archive at $dsyms"

bin=$(mktemp -d)
curl -fsS https://cli.sentry.dev/install |
  SENTRY_VERSION=4.9.0 SENTRY_INSTALL_DIR="$bin" SENTRY_CLI_NO_TELEMETRY=1 \
  bash -s -- --no-modify-path --no-completions --no-agent-skills >/dev/null

SENTRY_CLI_NO_TELEMETRY=1 "$bin/sentry" debug-files upload vinesight-6s/shelvr-ios "$dsyms" --type dsym --wait
echo "Uploaded the dSYMs to Sentry"
