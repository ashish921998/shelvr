#!/usr/bin/env bash
set -euo pipefail

OUT=${1:-build/map-checks}
PKG=app.shelvr.save.preview
ACTIVITY=app.shelvr.save.MainActivity
mkdir -p "$OUT"

log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*" | tee -a "$OUT/map-checks.log"; }

node() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
  adb exec-out cat /sdcard/ui.xml 2>/dev/null | python3 -c '
import sys, xml.etree.ElementTree as ET
try:
    root = ET.fromstring(sys.stdin.read())
except ET.ParseError:
    sys.exit(0)
for n in root.iter("node"):
    if n.get("resource-id") in sys.argv[1:]:
        a, b = n.get("bounds").strip("[]").split("][")
        x1, y1 = map(int, a.split(",")); x2, y2 = map(int, b.split(","))
        print(n.get("resource-id"), (x1 + x2) // 2, (y1 + y2) // 2)
        break
' "$@"
}

shot() { adb exec-out screencap -p >"$OUT/$1.png"; log "screenshot $1.png"; }

wait_for() {
  local seconds=$1 found
  shift
  for ((i = 0; i < seconds; i += 2)); do
    found=$(node "$@")
    if [[ -n $found ]]; then
      echo "$found"
      return 0
    fi
    sleep 2
  done
  log "FAIL: none of $* after ${seconds}s"
  shot "failure-map"
  adb logcat -d >"$OUT/map-logcat.txt" || true
  adb logcat -d -b crash || true
  exit 1
}

tap() { adb shell input tap "$2" "$3"; }

close_sheet() {
  if [[ -n $(node map_place_sheet map_cluster_sheet) ]]; then
    log "a pin sheet opened; closing it"
    adb shell input keyevent KEYCODE_BACK
    sleep 2
  fi
}

app_crashes() { adb logcat -d -b crash | grep -F "$PKG" || true; }

log "1. open the map from the signed-in screen"
adb shell am start -W -n "$PKG/$ACTIVITY" >/dev/null
tap $(wait_for 90 open_map)
wait_for 30 map >/dev/null
log "map shown"

log "2. wait for the saved and Discover feeds"
state=$(wait_for 90 map_zoom_hint map_empty map_filters map_retry)
log "first state: ${state%% *}"
[[ ${state%% *} != map_retry ]] || { shot 10-map-failed; log "FAIL: a map feed failed"; exit 1; }
sleep 3
shot 10-map-opened

log "3. zoom in on the centre"
read -r _ cx cy < <(wait_for 10 map)
for _ in 1 2 3 4 5 6; do
  adb shell "input tap $cx $cy; input tap $cx $cy"
  sleep 1
done
sleep 4
close_sheet
shot 11-map-zoomed

log "4. a filter chip, when one shows"
chip=$(node map_kind_food map_kind_coffee map_kind_activities map_kind_drinks map_kind_dessert map_kind_shopping)
if [[ -n $chip ]]; then
  tap $chip
  sleep 3
  shot 12-map-filtered
  tap $chip
else
  log "no category chip in this area"
fi

log "5. back returns to the signed-in screen"
adb shell input keyevent KEYCODE_BACK
wait_for 30 open_map >/dev/null
crashes=$(app_crashes)
[[ -z $crashes ]] || { log "FAIL: the app crashed"; echo "$crashes"; exit 1; }
adb logcat -d >"$OUT/map-logcat.txt" || true
log "PASS"
