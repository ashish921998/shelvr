#!/usr/bin/env bash
set -euo pipefail

APK=${1:?usage: locale-screenshots.sh <app-debug.apk> [output dir]}
OUT=${2:-build/locale-screenshots}
PKG=app.shelvr.save.preview
ACTIVITY=app.shelvr.save.MainActivity
mkdir -p "$OUT"

node_text() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
  { adb exec-out cat /sdcard/ui.xml 2>/dev/null || true; } | python3 -c '
import sys, xml.etree.ElementTree as ET
try:
    root = ET.fromstring(sys.stdin.read())
except ET.ParseError:
    sys.exit(0)
for n in root.iter("node"):
    if n.get("resource-id") == sys.argv[1]:
        texts = [c.get("text") for c in n.iter("node") if c.get("text")]
        print(texts[0] if texts else "")
        break
' "$1"
}

check() {
  local locale=$1 want=$2 value=""
  adb shell pm clear "$PKG" >/dev/null
  adb shell cmd locale set-app-locales "$PKG" --locales "$locale"
  adb shell am start -W -n "$PKG/$ACTIVITY" >/dev/null
  for ((i = 0; i < 30; i += 2)); do
    value=$(node_text sign_in_apple)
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
