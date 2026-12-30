#!/bin/sh
set -eu

[ -n "${CLAUDE_ENV_FILE:-}" ] || exit 0
for sdk in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}"; do
  if [ -n "$sdk" ] && [ -d "$sdk/platforms" ]; then
    exit 0
  fi
done

for sdk in /opt/homebrew/share/android-commandlinetools /usr/local/share/android-commandlinetools; do
  if [ -d "$sdk/platforms" ]; then
    printf 'export ANDROID_HOME="%s" ANDROID_SDK_ROOT="%s"\n' "$sdk" "$sdk" >>"$CLAUDE_ENV_FILE"
    exit 0
  fi
done
