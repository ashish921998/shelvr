#!/usr/bin/env bash
set -euo pipefail

OUT=${1:-build/map-checks}
PKG=app.shelvr.save.preview
ACTIVITY=app.shelvr.save.MainActivity
MARKERS=("Jo's Coffee" "Houndstooth Coffee" "Lucy's" "Marlowe's")
SEARCHED="Houndstooth Coffee"
mkdir -p "$OUT"

refuse() { echo "map-checks: $*" >&2; exit 2; }
[[ ${ANDROID_SERIAL:-} == emulator-* ]] ||
  refuse "set ANDROID_SERIAL to the emulator library-checks.sh ran on (adb devices lists it as emulator-NNNN)."
export ANDROID_SERIAL
qemu=$(adb shell 'getprop ro.kernel.qemu; getprop ro.boot.qemu' 2>/dev/null | tr -d '\r' || true)
[[ $qemu == *1* ]] || refuse "$ANDROID_SERIAL is not a running emulator"
packages=$(adb shell pm list packages "$PKG" 2>&1) || refuse "could not list the packages on $ANDROID_SERIAL: $packages"
grep -qx "package:$PKG" <<<"${packages//$'\r'/}" ||
  refuse "$PKG is not installed on $ANDROID_SERIAL. Run library-checks.sh first: this script reuses its signed-in account and dev fixtures."

log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*" | tee -a "$OUT/checks.log"; }

ui() {
  local dump=/sdcard/map-ui-$RANDOM$RANDOM.xml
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
        else:
            print(n.get("text") or next((d.get("text") for d in n.iter("node") if d.get("text")), ""))
        break
' "$1" "$2"
}

first_of() {
  ui | python3 -c '
import sys, xml.etree.ElementTree as ET
try:
    root = ET.fromstring(sys.stdin.read())
except ET.ParseError:
    sys.exit(0)
ids = {n.get("resource-id") for n in root.iter("node")}
print(next((want for want in sys.argv[1:] if want in ids), ""))
' "$@"
}

marker_center() {
  ui | python3 -c '
import sys, xml.etree.ElementTree as ET
try:
    root = ET.fromstring(sys.stdin.read())
except ET.ParseError:
    sys.exit(0)
for n in root.iter("node"):
    desc = n.get("content-desc") or ""
    if any(desc.startswith(name) for name in sys.argv[1:]):
        a, b = n.get("bounds").strip("[]").split("][")
        x1, y1 = map(int, a.split(",")); x2, y2 = map(int, b.split(","))
        if x2 > x1 and y2 > y1:
            print(desc, (x1 + x2) // 2, (y1 + y2) // 2, sep="\t")
            break
' "${MARKERS[@]}"
}

text() { find_node "$1" text; }

named_center() {
  ui | python3 -c '
import sys, xml.etree.ElementTree as ET
want, name = sys.argv[1], sys.argv[2]
try:
    root = ET.fromstring(sys.stdin.read())
except ET.ParseError:
    sys.exit(0)
for n in root.iter("node"):
    if (not want or n.get("resource-id") == want) and any((t := d.get("text") or "") == name or t.startswith(name + ", ") for d in n.iter("node")):
        a, b = n.get("bounds").strip("[]").split("][")
        x1, y1 = map(int, a.split(",")); x2, y2 = map(int, b.split(","))
        print((x1 + x2) // 2, (y1 + y2) // 2)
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

shot() { adb exec-out screencap -p >"$OUT/$1.png"; log "screenshot $1.png"; }

fail() {
  {
    log "FAIL: $2"
    shot "failure-$1"
    ui >"$OUT/failure-$1.xml"
    adb logcat -d >"$OUT/logcat.txt" || true
    describe "$OUT/failure-$1.xml"
  } >&2
  exit 1
}

wait_for() {
  local id=$1 want=${2:-} seconds=${3:-60} value i
  for ((i = 0; i < seconds; i += 2)); do
    dismiss_system_dialog
    if [[ -z $want ]]; then value=$(find_node "$id" present); else value=$(text "$id"); fi
    if [[ -n $value && ( -z $want || $value == "$want" ) ]]; then
      return 0
    fi
    sleep 2
  done
  fail "$id" "$id is '${value:-absent}', expected '${want:-present}' after ${seconds}s"
}

wait_any() {
  local seconds=$1 found i
  shift
  for ((i = 0; i < seconds; i += 2)); do
    dismiss_system_dialog >&2
    found=$(first_of "$@")
    if [[ -n $found ]]; then
      echo "$found"
      return 0
    fi
    sleep 2
  done
  fail "$1" "none of $* after ${seconds}s"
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

dismiss_system_dialog() {
  local close wait title
  IFS='|' read -r close wait title < <(system_dialog) || return 0
  [[ -n $wait ]] || return 0
  if [[ -n $title && $title != *Shelvr* && -n $close ]]; then
    log "closing a system dialog: $title"
    adb shell input tap $close
  else
    log "waiting on a system dialog: ${title:-untitled}"
    adb shell input tap $wait
  fi
}

tap() {
  local center
  center=$(find_node "$1" center)
  [[ -n $center ]] || fail "$1" "nothing to tap at $1"
  adb shell input tap $center
}

has() { [[ -n $(find_node "$1" present) ]]; }

kill_app() {
  local pid i
  pid=$(adb shell pidof "$PKG" | tr -d '\r' || true)
  [[ -n $pid ]] || fail kill "the app is not running before the process-death check"
  for ((i = 0; i < 30; i += 3)); do
    dismiss_system_dialog
    adb shell input keyevent KEYCODE_HOME
    sleep 2
    adb shell am kill "$PKG"
    sleep 1
    if [[ -z $(adb shell pidof "$PKG" | tr -d '\r' || true) ]]; then
      log "process $pid killed"
      return 0
    fi
  done
  fail kill "process $pid survived am kill for 30s"
}

launch() { adb shell am start -W -n "$PKG/$ACTIVITY" >/dev/null; }

type_into() {
  local id=$1 want=$2 current= cleared=0 round
  for ((round = 0; round < 30; round++)); do
    current=$(text "$id")
    [[ $current == "$want" ]] && return 0
    if [[ -n $current && $want == "$current"* ]]; then
      cleared=0
    elif ((cleared)); then
      current=
    else
      log "$id holds '$current', clearing it"
      adb shell input keyevent KEYCODE_MOVE_END $(printf 'KEYCODE_DEL %.0s' $(seq $((${#current} + 1))))
      cleared=1
      continue
    fi
    adb shell input text "'${want:${#current}:8}'"
    cleared=0
    sleep 2
  done
  fail "$id" "$id never held '$want', last '$current'"
}

close_sheet() {
  local sheet i
  sheet=$(first_of map_place_sheet map_cluster_sheet)
  [[ -n $sheet ]] || return 0
  log "closing $sheet with Back"
  adb shell input keyevent KEYCODE_BACK
  for ((i = 0; i < 10; i += 2)); do
    sleep 2
    if [[ -z $(first_of map_place_sheet map_cluster_sheet) ]]; then return 0; fi
  done
  fail "$sheet" "Back left $sheet open"
}

signed_in() {
  local state
  state=$(wait_any 90 tab_toggle sign_in_anonymous)
  [[ $state != sign_in_anonymous ]] || fail signed-out "the app is signed out: run library-checks.sh first"
}

adb logcat -c || true
adb logcat -b crash -c || true

log "1. open the Map tab"
launch
signed_in
if has library_tab; then
  log "switching from the Library tab to the Map"
  tap tab_toggle
fi
wait_for map_tab "" 30
wait_for map "" 30

log "2. wait for the saved and Discover feeds"
state=$(wait_any 90 map_retry map_empty map_filters map_zoom_hint)
log "first state: $state"
[[ $state != map_retry ]] || fail map-retry "a map feed failed"
[[ $state != map_empty ]] || fail map-empty "the map is empty: the dev fixtures are missing"
wait_for map_city "" 60
city=$(text map_city)
case $city in
  Austin | Houston | Lisbon) log "the map opened on $city" ;;
  *) fail map-city "the map opened on '$city', expected Austin, Houston or Lisbon" ;;
esac
sleep 3
shot 10-map-opened

log "3. a saved place's card"
marker=$(marker_center)
if [[ -n $marker ]]; then
  IFS=$'\t' read -r name mx my <<<"$marker"
  log "tapping the $name marker"
  adb shell input tap "$mx" "$my"
  sheet=
  for ((i = 0; i < 15; i += 3)); do
    sleep 3
    sheet=$(first_of map_place_sheet map_cluster_sheet)
    if [[ -n $sheet ]]; then break; fi
  done
  if [[ -z $sheet ]]; then
    log "the $name marker opened no card; skipping the card"
    shot 11-marker-no-card
  elif [[ $sheet == map_place_sheet ]]; then
    wait_for map_open_in_maps "" 10
    if has map_open_save; then log "the card offers View save"; else log "the card has no View save"; fi
    shot 11-place-sheet
  else
    log "the marker opened a cluster list"
    shot 11-cluster-sheet
  fi
  close_sheet
  wait_for map_tab "" 10
  [[ -z $sheet ]] || log "Back closed the card and left the Map tab"
else
  log "no place marker in the UI dump; skipping the card"
fi

log "4. the city menu and Show all cities"
tap map_city
wait_for map_show_all_cities "" 15
wait_for map_open_city "" 5
shot 12-map-city-menu
tap map_show_all_cities
wait_for map_wordmark "" 30
sleep 4
if has map_zoom_hint; then log "Discover asks to zoom in at this size"; else log "no zoom hint at this size"; fi
shot 13-map-all-cities

log "5. zoom in on the centre"
read -r cx cy < <(find_node map center) || true
[[ -n ${cy:-} ]] || fail map "the map has no bounds"
for _ in 1 2 3 4 5 6; do
  adb shell "input tap $cx $cy; input tap $cx $cy"
  sleep 1
done
sleep 4
close_sheet
[[ -z $(first_of map_retry) ]] || fail map-retry "a map feed failed after zooming in"
shot 14-map-zoomed

log "6. a category chip, when one shows"
chip=$(first_of map_kind_coffee map_kind_food map_kind_drinks map_kind_dessert map_kind_activities map_kind_shopping map_kind_date_night map_kind_stay)
if [[ -n $chip ]]; then
  log "filtering by $chip"
  tap "$chip"
  sleep 3
  shot 15-map-filtered
  tap "$chip"
  sleep 2
else
  log "no category chip in this area"
fi

log "7. search the map"
tap map_search_open
wait_for map_search_field "" 15
type_into map_search_field houndstooth
result=
for ((i = 0; i < 30; i += 2)); do
  result=$(named_center map_search_result "$SEARCHED")
  [[ -n $result ]] && break
  sleep 2
done
[[ -n $result ]] || fail map-search "no $SEARCHED result for 'houndstooth' after 30s"
if has map_search_attribution; then log "the results credit Overture Maps"; fi
sleep 2
shot 16-map-search
log "opening the $SEARCHED result"
result=$(named_center map_search_result "$SEARCHED")
[[ -n $result ]] || fail map-search "the $SEARCHED result left the list before the tap"
adb shell input tap $result
wait_for map_place_sheet "" 15
[[ -n $(named_center map_place_sheet "$SEARCHED") ]] || fail map-search-card "the place card is not $SEARCHED"
has map_open_save || fail map-search-card "the $SEARCHED card is not the saved place"
sleep 2
shot 17-map-search-place
close_sheet
tap map_search_cancel
title=$(wait_any 30 map_city map_wordmark)
log "Cancel closed the search, showing $title"

log "8. the Map tab survives process death"
kill_app
launch
signed_in
wait_for map_tab "" 30
title=$(wait_any 60 map_city map_wordmark)
log "the Map tab was restored, showing $title"
shot 18-after-process-death

adb logcat -d >"$OUT/logcat.txt" || true
crashes=$(adb logcat -d -b crash | grep -F "$PKG" || true)
[[ -z $crashes ]] || { log "FAIL: the app crashed"; echo "$crashes"; exit 1; }
log "PASS"

bash "$(dirname "$0")/social-checks.sh" "$(dirname "$OUT")/social"
if [[ ${2:-} != --separate-account ]]; then
  bash "$(dirname "$0")/account-checks.sh" "$(dirname "$OUT")/account"
fi
