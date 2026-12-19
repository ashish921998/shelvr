#!/bin/sh
set -eu

fail() { echo "error: $1" >&2; exit 1; }

build=${CI_BUILD_NUMBER:-}
case "$build" in '' | 0* | *[!0-9]*) fail 'CI_BUILD_NUMBER must be a whole number' ;; esac
[ "$build" -gt 73 ] || fail 'Set the next Xcode Cloud build number above 73, the last local release build'

key=${EXPO_PUBLIC_REVENUECAT_IOS_KEY:-}
case "$key" in appl_*[!A-Za-z0-9]* | appl_) fail 'EXPO_PUBLIC_REVENUECAT_IOS_KEY is not a RevenueCat Apple SDK key' ;; appl_*) ;; *) fail 'Set the secret EXPO_PUBLIC_REVENUECAT_IOS_KEY to the RevenueCat Apple SDK key' ;; esac

token=${POSTHOG_PROJECT_TOKEN:-}
case "$token" in '' | *[!A-Za-z0-9_]*) fail 'Set the secret POSTHOG_PROJECT_TOKEN to the PostHog project token' ;; esac

case "${SENTRY_AUTH_TOKEN:-}" in '' | *[[:space:]]*) fail 'Set the secret SENTRY_AUTH_TOKEN to a Sentry auth token' ;; esac

host=${POSTHOG_HOST:-https://us.i.posthog.com}
host=${host%/}
case "$host" in https://*) host=${host#https://} ;; *) fail 'POSTHOG_HOST must be an https origin' ;; esac
name=${host%%:*}
case "$name" in '' | *[!A-Za-z0-9.-]*) fail 'POSTHOG_HOST must be an origin with no path, query or credentials' ;; esac
if [ "$name" != "$host" ]; then
  port=${host#*:}
  case "$port" in '' | 0* | *[!0-9]* | ??????*) fail 'POSTHOG_HOST has an invalid port' ;; esac
  [ "$port" -le 65535 ] || fail 'POSTHOG_HOST has an invalid port'
fi

umask 077
{
  printf 'EXPO_PUBLIC_REVENUECAT_IOS_KEY = %s\n' "$key"
  printf 'RELEASE_POSTHOG_TOKEN = %s\n' "$token"
  printf 'RELEASE_POSTHOG_HOST = https:/$()/%s\n' "$host"
  printf 'CURRENT_PROJECT_VERSION = %s\n' "$build"
} >"$(dirname -- "$0")/../Config/Secrets.xcconfig"
echo "Wrote the Release secrets and build number $build"
