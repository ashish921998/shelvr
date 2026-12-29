#!/usr/bin/env bash
set -euo pipefail

APK=${1:?usage: library-checks.sh <app-debug.apk> [output dir]}
OUT=${2:-build/library-checks}
PKG=app.shelvr.save.preview
ACTIVITY=app.shelvr.save.MainActivity
mkdir -p "$OUT"

refuse() { echo "library-checks: $*" >&2; exit 2; }
[[ ${ANDROID_SERIAL:-} == emulator-* ]] ||
  refuse "set ANDROID_SERIAL to a disposable emulator (adb devices lists it as emulator-NNNN). The script installs over $PKG and clears its data, and the Expo preview build uses the same package."
export ANDROID_SERIAL
qemu=$(adb shell 'getprop ro.kernel.qemu; getprop ro.boot.qemu' 2>/dev/null | tr -d '\r' || true)
[[ $qemu == *1* ]] || refuse "$ANDROID_SERIAL is not a running emulator"
packages=$(adb shell pm list packages "$PKG" 2>&1) || refuse "could not list the packages on $ANDROID_SERIAL: $packages"
if grep -qx "package:$PKG" <<<"${packages//$'\r'/}" && [[ ${REPLACE_INSTALL:-} != 1 ]]; then
  refuse "$PKG is already installed on $ANDROID_SERIAL. Set REPLACE_INSTALL=1 to replace it and erase its data."
fi

log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*" | tee -a "$OUT/checks.log"; }

ui() {
  local dump=/sdcard/library-ui-$RANDOM$RANDOM.xml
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
            print(n.get("text", ""))
        break
' "$1" "$2"
}

text() { find_node "$1" text; }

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
    if n.get("resource-id") or n.get("text"):
        print(n.get("package"), repr(n.get("resource-id")), repr(n.get("text")))
' "$1" || true
  echo "--- crashes and app log"
  adb logcat -d -b crash || true
  adb logcat -d | grep -E 'AndroidRuntime|shelvr|Shelvr|convex' | tail -60 || true
}

shot() { adb exec-out screencap -p >"$OUT/$1.png"; log "screenshot $1.png"; }

wait_for() {
  local id=$1 want=${2:-} seconds=${3:-60} value
  for ((i = 0; i < seconds; i += 2)); do
    dismiss_system_dialog
    if [[ -z $want ]]; then value=$(find_node "$id" present); else value=$(text "$id"); fi
    if [[ -n $value && ( -z $want || $value == "$want" ) ]]; then
      return 0
    fi
    sleep 2
  done
  log "FAIL: $id is '${value:-absent}', expected '${want:-present}' after ${seconds}s"
  shot "failure-$id"
  ui >"$OUT/failure-$id.xml"
  adb logcat -d >"$OUT/logcat.txt" || true
  describe "$OUT/failure-$id.xml"
  exit 1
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
  [[ -n $center ]] || { log "FAIL: nothing to tap at $1"; exit 1; }
  adb shell input tap $center
}

kill_app() {
  local pid i
  pid=$(adb shell pidof "$PKG" | tr -d '\r')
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
  log "FAIL: process $pid survived am kill for 30s"
  shot failure-kill
  ui >"$OUT/failure-kill.xml"
  adb logcat -d >"$OUT/logcat.txt" || true
  describe "$OUT/failure-kill.xml"
  exit 1
}

launch() { adb shell am start -W -n "$PKG/$ACTIVITY" >/dev/null; }

back() {
  adb shell input keyevent KEYCODE_BACK
  sleep 2
}

has() { [[ -n $(find_node "$1" present) ]]; }

open_library() {
  has library_home && return 0
  wait_for tab_toggle "" 90
  tap tab_toggle
  wait_for library_home
}
scroll_to_save_row() {
  wait_for library_all_saves "" "$1"
  for ((i = 0; i < 40; i++)); do
    has save_row && break
    adb shell input swipe 540 1700 540 1000 300
    sleep 3
  done
  wait_for save_row "" 10
}

count() { ui | grep -o "resource-id=\"$1\"" | wc -l | tr -d " "; }
wait_for_search() {
  local want=$1 gone=$2 dump
  for ((i = 0; i < 30; i += 2)); do
    dump=$(ui)
    if [[ -n $dump ]] && grep -qF "$want" <<<"$dump" && ! grep -qF "$gone" <<<"$dump"; then
      log "search shows '$want' without '$gone'"
      return 0
    fi
    sleep 2
  done
  log "FAIL: search for '$want' did not filter out '$gone'"
  shot failure-search
  ui >"$OUT/failure-search.xml"
  exit 1
}

frames() {
  adb shell dumpsys gfxinfo "$PKG" reset >/dev/null
  for _ in 1 2 3 4 5 6; do
    adb shell input swipe 540 1900 540 700 250
    sleep 1
  done
  for _ in 1 2 3 4 5 6; do
    adb shell input swipe 540 700 540 1900 250
    sleep 1
  done
  adb shell dumpsys gfxinfo "$PKG" >"$OUT/gfxinfo-$1.txt"
  log "$1 frames: $(grep -E 'Total frames rendered|Janky frames:|50th percentile|90th percentile|99th percentile' "$OUT/gfxinfo-$1.txt" | grep -v legacy | tr -s ' ' | tr '\n' ';')"
}

source "$(dirname "${BASH_SOURCE[0]}")/emulator-dns.sh"
wait_for_dns

adb install -r -t "$APK" >/dev/null
adb shell pm clear "$PKG" >/dev/null
adb logcat -c || true

log "1. sign in anonymously and open the Library"
launch
wait_for welcome_sign_in "" 90
tap welcome_sign_in
wait_for sign_in_anonymous
tap sign_in_anonymous
open_library
shot 10-library-loading

for ((i = 0; i < 90; i += 2)); do
  if has save_row || has library_empty; then break; fi
  sleep 2
done
if ! has save_row; then
  log "2. empty Library: load the dev fixtures"
  wait_for reset_fixtures "" 60
  shot 11-library-empty
  tap reset_fixtures
fi
scroll_to_save_row 120
sleep 2
shot 12-library-home
for ((i = 0; i < 4; i++)); do adb shell input swipe 540 900 540 1800 200; done
wait_for library_search "" 10

log "3. search"
tap library_search
adb shell input text ramen
adb shell input keyevent KEYCODE_ENTER
wait_for_search "Weeknight Miso Ramen" "Houston eats"
sleep 2
shot 13-search
tap library_search_clear
wait_for library_all_saves

log "3b. city chips: filter results, browse a city, and no results in that city"
tap library_search
adb shell input text tower
adb shell input keyevent KEYCODE_ENTER
wait_for city_chip "" 30
tap city_chip
wait_for city_chip_selected "" 10
wait_for save_row "" 30
sleep 2
shot 13b-search-in-city
tap library_search_clear
wait_for city_chip_selected "" 10
wait_for city_chips_loaded "" 30
wait_for save_row "" 30
sleep 2
shot 13c-city-browse
tap library_search
adb shell input text ramen
adb shell input keyevent KEYCODE_ENTER
wait_for search_none "" 30
sleep 1
shot 13d-no-results-in-city
tap city_chip_selected
wait_for save_row "" 30
tap library_search_clear
wait_for library_all_saves

log "4. All saves, grouped by day, and scroll frame timing"
tap library_all_saves
wait_for library_saves "" 30
wait_for save_row "" 60
sleep 2
shot 14-all-saves
frames all-saves

log "5. item detail"
tap save_row
wait_for item_title "" 60
sleep 3
shot 15-item-detail
title=$(text item_title)
[[ -n $title ]] || { log "FAIL: the opened save shows no title"; exit 1; }
has item_meta || { log "FAIL: the opened save shows no city, place count and date line"; shot failure-item-meta; exit 1; }
for _ in 1 2 3 4 5; do
  has item_map && break
  adb shell input swipe 40 1500 40 700 300
  sleep 1
done
has item_map || { log "FAIL: a save with mapped places shows no map"; shot failure-item-map; exit 1; }
sleep 2
shot 15b-item-places-map
has item_plan || { log "FAIL: a save with a city and places shows no Plan a date or trip button"; exit 1; }
for _ in 1 2 3 4 5; do
  adb shell input swipe 40 700 40 1500 300
  sleep 1
done
adb shell "am start -W -a android.intent.action.VIEW -p $PKG -d 'https://tryshelvr.app/auth/callback?code=stale'" >/dev/null
sleep 3
wait_for item_title "$title" 10
log "a stray OAuth callback leaves '$title' open"
kill_app
launch
wait_for item_title "$title" 90
log "after process death the shell reopens '$title'"
log "6. edit places: remove one and save"
wait_for edit_places "" 30
tap edit_places
wait_for place_editor "" 30
sleep 3
shot 16-edit-places
before=$(count edit_place_row)
[[ $before -ge 2 ]] || { log "FAIL: expected at least 2 places to edit, found $before"; exit 1; }
tap remove_place
sleep 1
tap save_places
wait_for item_title "" 30
sleep 3
shot 16b-after-place-edit
tap edit_places
wait_for place_editor "" 30
sleep 3
after=$(count edit_place_row)
[[ $after -eq $((before - 1)) ]] || { log "FAIL: $before places before the edit, $after after"; shot failure-place-edit; exit 1; }
log "place edit saved: $before places, now $after"
back
back
back

log "7. Cities carousel on the Library"
for ((i = 0; i < 6; i++)); do
  has carousel_city && break
  adb shell input swipe 540 1500 540 800 300
  sleep 1
done
has carousel_city || { log "FAIL: the Cities carousel never showed"; shot failure-cities-carousel; exit 1; }
sleep 3
shot 17a-cities-carousel
tap carousel_city
wait_for city_title "" 60
sleep 2
shot 17b-carousel-city
back
wait_for carousel_city "" 30
for ((i = 0; i < 6; i++)); do
  adb shell input swipe 540 800 540 1500 300
done
sleep 1

log "7b. Cities"
wait_for library_cities
tap library_cities
wait_for city_card "" 60
sleep 4
shot 17-cities
log "a city page shows the city's cover photo"
tap city_card
wait_for city_page "" 60
wait_for city_cover "" 30
sleep 4
shot 17b-city-page
back
wait_for city_card "" 30
back

log "8. saves without a place"
wait_for library_review
tap library_review
wait_for library_review_list "" 30
sleep 3
shot 18-review
back

log "9. Library survives process death"
kill_app
launch
for ((i = 0; i < 90; i += 2)); do
  if has save_row || has tab_toggle; then break; fi
  sleep 2
done
wait_for library_home "" 30
log "the Library tab was restored"
scroll_to_save_row 90
shot 19-after-process-death

adb logcat -d >"$OUT/logcat.txt" || true
log "PASS"
