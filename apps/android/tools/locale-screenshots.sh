#!/usr/bin/env bash
set -euo pipefail

APK=${1:?usage: locale-screenshots.sh <app-debug.apk> [output dir]}
OUT=${2:-build/locale-screenshots}
PKG=app.shelvr.save.preview
ACTIVITY=app.shelvr.save.MainActivity
mkdir -p "$OUT"

refuse() { echo "locale-screenshots: $*" >&2; exit 2; }
[[ ${ANDROID_SERIAL:-} == emulator-* ]] ||
  refuse "set ANDROID_SERIAL to a disposable emulator (adb devices lists it as emulator-NNNN). The script installs over $PKG and clears its data, and the Expo preview build uses the same package."
export ANDROID_SERIAL
qemu=$(adb shell 'getprop ro.kernel.qemu; getprop ro.boot.qemu' 2>/dev/null | tr -d '\r' || true)
[[ $qemu == *1* ]] || refuse "$ANDROID_SERIAL is not a running emulator"
packages=$(adb shell pm list packages "$PKG" 2>&1) || refuse "could not list the packages on $ANDROID_SERIAL: $packages"
if grep -qx "package:$PKG" <<<"${packages//$'\r'/}" && [[ ${REPLACE_INSTALL:-} != 1 ]]; then
  refuse "$PKG is already installed on $ANDROID_SERIAL. Set REPLACE_INSTALL=1 to replace it and erase its data."
fi

node_text() {
  local dump=/sdcard/locale-ui-$RANDOM$RANDOM.xml field=${2:-text}
  { adb shell uiautomator dump "$dump" >/dev/null 2>&1 && adb exec-out cat "$dump" 2>/dev/null || true; adb shell rm -f "$dump" >/dev/null 2>&1 || true; } | python3 -c '
import sys, xml.etree.ElementTree as ET
try:
    root = ET.fromstring(sys.stdin.read())
except ET.ParseError:
    sys.exit(0)
for n in root.iter("node"):
    if n.get("resource-id") == sys.argv[1]:
        if sys.argv[2] == "center":
            a, b = n.get("bounds").strip("[]").split("][")
            x1, y1 = map(int, a.split(",")); x2, y2 = map(int, b.split(","))
            print((x1 + x2) // 2, (y1 + y2) // 2)
            break
        texts = [c.get("text") for c in n.iter("node") if c.get("text")]
        print(texts[0] if texts else "")
        break
' "$1" "$field"
}

check() {
  local locale=$1 want=$2 value="" center=""
  adb shell pm clear "$PKG" >/dev/null
  adb shell cmd locale set-app-locales "$PKG" --locales "$locale"
  adb shell am start -W -n "$PKG/$ACTIVITY" >/dev/null
  for ((i = 0; i < 30; i += 2)); do
    center=$(node_text welcome_sign_in center)
    if [[ -n $center ]]; then
      adb shell input tap $center
      break
    fi
    sleep 2
  done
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
