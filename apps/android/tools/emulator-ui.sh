#!/usr/bin/env bash

log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*" | tee -a "$OUT/checks.log"; }

check_name=$(basename "${BASH_SOURCE[1]:-$0}" .sh)
refuse() { echo "$check_name: $*" >&2; exit 2; }

require_emulator() {
  local qemu
  [[ ${ANDROID_SERIAL:-} == emulator-* ]] || refuse "$1"
  export ANDROID_SERIAL
  qemu=$(adb shell 'getprop ro.kernel.qemu; getprop ro.boot.qemu' 2>/dev/null | tr -d '\r' || true)
  [[ $qemu == *1* ]] || refuse "$ANDROID_SERIAL is not a running emulator"
}

app_installed() {
  local packages
  packages=$(adb shell pm list packages "$PKG" 2>&1) || refuse "could not list the packages on $ANDROID_SERIAL: $packages"
  grep -qx "package:$PKG" <<<"${packages//$'\r'/}"
}

require_disposable_emulator() {
  require_emulator "set ANDROID_SERIAL to a disposable emulator (adb devices lists it as emulator-NNNN). The script installs over $PKG and clears its data, and the Expo preview build uses the same package."
  if app_installed && [[ ${REPLACE_INSTALL:-} != 1 ]]; then
    refuse "$PKG is already installed on $ANDROID_SERIAL. Set REPLACE_INSTALL=1 to replace it and erase its data."
  fi
}

launch() { adb shell am start -W -n "$PKG/$ACTIVITY" >/dev/null; }

text() { find_node "$1" text; }

ui() {
  local dump=/sdcard/shelvr-ui-$RANDOM$RANDOM.xml
  adb shell uiautomator dump "$dump" >/dev/null 2>&1 && adb exec-out cat "$dump" 2>/dev/null || true
  adb shell rm -f "$dump" >/dev/null 2>&1 || true
}

find_node() {
  ui | python3 -c '
import sys, xml.etree.ElementTree as ET
want, field = sys.argv[1], sys.argv[2]
try:
    root = ET.fromstring(sys.stdin.read())
except ET.ParseError:
    sys.exit(0)
for n in root.iter("node"):
    if n.get("resource-id") == want:
        if field == "present":
            print("present")
        elif field == "center":
            a, b = n.get("bounds").strip("[]").split("][")
            x1, y1 = map(int, a.split(",")); x2, y2 = map(int, b.split(","))
            print((x1 + x2) // 2, (y1 + y2) // 2)
        elif field == "own_text":
            print(n.get("text", ""))
        elif field == "selected":
            if any(c.get("checked") == "true" or c.get("selected") == "true" for c in n.iter("node")):
                print("selected")
        else:
            print(next((d.get("text") for d in n.iter("node") if d.get("text")), ""))
        break
' "$1" "$2"
}

describe() {
  echo "--- resumed activity"
  adb shell dumpsys activity activities | grep -m 3 -E 'ResumedActivity|mFocusedApp' || true
  echo "--- nodes on screen"
  python3 -c '
import sys, xml.etree.ElementTree as ET
try:
    root = ET.parse(sys.argv[1]).getroot()
except Exception as error:
    sys.exit(f"no UI dump: {error}")
for n in root.iter("node"):
    if n.get("resource-id") or n.get("text") or n.get("content-desc"):
        print(n.get("package"), repr(n.get("resource-id")), repr(n.get("text")), repr(n.get("content-desc")))
' "$1" || true
  echo "--- crashes and app log"
  adb logcat -d -b crash || true
  adb logcat -d | grep -E 'AndroidRuntime|shelvr|Shelvr|convex|maps' | tail -60 || true
}

system_dialog() {
  ui | python3 -c '
import sys, xml.etree.ElementTree as ET
try:
    root = ET.fromstring(sys.stdin.read())
except ET.ParseError:
    sys.exit(0)
found = {}
for n in root.iter("node"):
    rid = n.get("resource-id", "")
    if rid == "android:id/alertTitle":
        found.setdefault("title", n.get("text", ""))
    elif rid in ("android:id/aerr_close", "android:id/aerr_wait"):
        a, b = n.get("bounds").strip("[]").split("][")
        x1, y1 = map(int, a.split(",")); x2, y2 = map(int, b.split(","))
        found.setdefault(rid, "%d %d" % ((x1 + x2) // 2, (y1 + y2) // 2))
if "android:id/aerr_wait" in found:
    print(found.get("android:id/aerr_close", ""), found["android:id/aerr_wait"], found.get("title", ""), sep="|")
'
}
