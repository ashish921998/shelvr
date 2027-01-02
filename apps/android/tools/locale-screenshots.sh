#!/usr/bin/env bash
set -euo pipefail

APK=${1:?usage: locale-screenshots.sh <app-debug.apk> [output dir]}
OUT=${2:-build/locale-screenshots}
PKG=app.shelvr.save.preview
ACTIVITY=app.shelvr.save.MainActivity
mkdir -p "$OUT"

source "$(dirname "${BASH_SOURCE[0]}")/emulator-ui.sh"
require_disposable_emulator

check() {
  local locale=$1 want=$2 value="" center=""
  adb shell pm clear "$PKG" >/dev/null
  adb shell cmd locale set-app-locales "$PKG" --locales "$locale"
  launch
  for ((i = 0; i < 30; i += 2)); do
    center=$(find_node welcome_sign_in center)
    if [[ -n $center ]]; then
      adb shell input tap $center
      break
    fi
    sleep 2
  done
  for ((i = 0; i < 30; i += 2)); do
    value=$(text sign_in_apple)
    [[ $value == "$want" ]] && break
    sleep 2
  done
  adb exec-out screencap -p >"$OUT/sign-in-$locale.png"
  if [[ $value != "$want" ]]; then
    echo "FAIL: $locale shows '$value', expected '$want'"
    exit 1
  fi
  echo "ok: $locale shows '$value'"
}

adb install -r "$APK" >/dev/null
check fr "Continuer avec Apple"
check de "Mit Apple fortfahren"
check en "Continue with Apple"
adb shell cmd locale set-app-locales "$PKG" --locales ""
