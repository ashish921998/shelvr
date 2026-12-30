#!/usr/bin/env bash
set -Eeuo pipefail

APK=${1:?usage: emulator-checks.sh <app-debug.apk> [output dir]}
OUT=${2:-build/emulator-checks}
OFFLINE_SECONDS=${OFFLINE_SECONDS:-15}
PKG=app.shelvr.save.preview
APP_LABEL="Shelvr Preview"
ACTIVITY=app.shelvr.save.MainActivity
SIGNED_IN="Signed in as this account"
mkdir -p "$OUT"

refuse() { echo "emulator-checks: $*" >&2; exit 2; }
[[ ${ANDROID_SERIAL:-} == emulator-* ]] ||
  refuse "set ANDROID_SERIAL to a disposable emulator (adb devices lists it as emulator-NNNN). The checks install over $PKG and clear its data, and the Expo preview build uses the same package."
export ANDROID_SERIAL
qemu=$(adb shell 'getprop ro.kernel.qemu; getprop ro.boot.qemu' 2>/dev/null | tr -d '\r' || true)
[[ $qemu == *1* ]] || refuse "$ANDROID_SERIAL is not a running emulator"
packages=$(adb shell pm list packages "$PKG" 2>&1) || refuse "could not list the packages on $ANDROID_SERIAL: $packages"
if grep -qx "package:$PKG" <<<"${packages//$'\r'/}" && [[ ${REPLACE_INSTALL:-} != 1 ]]; then
  refuse "$PKG is already installed on $ANDROID_SERIAL. Set REPLACE_INSTALL=1 to replace it and erase its data."
fi

log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*" | tee -a "$OUT/checks.log"; }

ui() {
  adb shell rm -f /sdcard/ui.xml >/dev/null 2>&1 || true
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb exec-out cat /sdcard/ui.xml 2>/dev/null || true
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

shown() {
  local state
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    state=$(ui | python3 -c '
import sys, xml.etree.ElementTree as ET
try:
    nodes = list(ET.fromstring(sys.stdin.read()).iter("node"))
except ET.ParseError:
    sys.exit(0)
if nodes:
    print("present" if any(n.get("resource-id") == sys.argv[1] for n in nodes) else "absent")
' "$1")
    [[ -n $state ]] && break
    sleep 1
  done
  [[ -n $state ]] || fail "no readable UI dump while looking for $1" failure-ui-dump
  [[ $state == present ]]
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
    if n.get("resource-id") or n.get("text"):
        print(n.get("package"), repr(n.get("resource-id")), repr(n.get("text")))
' "$1" || true
  echo "--- crashes and app log"
  adb logcat -d -b crash || true
  adb logcat -d | grep -E 'AndroidRuntime|shelvr|Shelvr|convex' | tail -60 || true
}

shot() { adb exec-out screencap -p >"$OUT/$1.png" || true; log "screenshot $1.png"; }

fail() {
  trap - ERR
  local name=${2:-failure}
  log "FAIL: $1"
  shot "$name"
  ui >"$OUT/$name.xml"
  adb logcat -d >"$OUT/logcat.txt" || true
  describe "$OUT/$name.xml"
  exit 1
}

trap 'fail "line $LINENO exited $?: $BASH_COMMAND" failure-error' ERR

pid() { adb shell pidof "$PKG" | tr -d '\r' || true; }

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
  [[ $title != *"$APP_LABEL"* ]] || fail "the system reports the app is not responding: $title" failure-anr
  if [[ -n $title && $title != *Shelvr* && -n $close ]]; then
    log "closing a system dialog: $title"
    adb shell input tap $close
  else
    log "waiting on a system dialog: ${title:-untitled}"
    adb shell input tap $wait
  fi
}

wait_for() {
  local id=$1 want=${2:-} seconds=${3:-60} value="" deadline
  deadline=$((SECONDS + seconds))
  while ((SECONDS < deadline)); do
    dismiss_system_dialog
    if [[ -z $want ]]; then value=$(find_node "$id" present); else value=$(text "$id"); fi
    if [[ -n $value && ( -z $want || $value == "$want" ) ]]; then
      return 0
    fi
    sleep 2
  done
  fail "$id is '${value:-absent}', expected '${want:-present}' after ${seconds}s" "failure-$id"
}

tap() {
  local center
  wait_for "$1" "" 30
  center=$(find_node "$1" center)
  [[ -n $center ]] || fail "nothing to tap at $1" "failure-tap-$1"
  adb shell input tap $center
}

tap_until() {
  local target=$1 next=$2 deadline=$((SECONDS + ${3:-90})) center
  while ((SECONDS < deadline)); do
    dismiss_system_dialog
    if [[ -n $(find_node "$next" present) ]]; then return 0; fi
    center=$(find_node "$target" center)
    if [[ -n $center ]]; then adb shell input tap $center; fi
    sleep 5
  done
  wait_for "$next" "" 1
}

kill_app() {
  local before deadline
  before=$(pid)
  deadline=$((SECONDS + 30))
  while ((SECONDS < deadline)); do
    dismiss_system_dialog
    adb shell input keyevent KEYCODE_HOME
    sleep 2
    adb shell am kill "$PKG"
    sleep 1
    if [[ -z $(pid) ]]; then
      log "process $before killed"
      return 0
    fi
  done
  fail "process $before survived am kill for 30s" failure-kill
}

launch() { adb shell am start -W -n "$PKG/$ACTIVITY" >/dev/null; }

open_link() { adb shell "am start -W -a android.intent.action.VIEW -p $PKG -d '$1'" >/dev/null; log "opened $1"; }

open_push() {
  adb shell "am start -W -n $PKG/$ACTIVITY --es url '$1'${2:+ --es registrationId '$2'}" >/dev/null
  log "opened a push for $1${2:+ sent to $2}"
}

AIRPLANE=disable
airplane() { adb shell cmd connectivity airplane-mode "$1"; AIRPLANE=$1; log "airplane mode $1"; }
restore_network() { [[ $AIRPLANE == disable ]] || adb shell cmd connectivity airplane-mode disable >/dev/null 2>&1 || true; }
trap restore_network EXIT

same_account() {
  local account
  account=$(text account_id)
  [[ $account == "$ACCOUNT" ]] || fail "account changed from $ACCOUNT to ${account:-nothing} $1" failure-account
}

wait_for_subscription_after() {
  local after=$1 seconds=${2:-90} subscription="" live="" deadline
  deadline=$((SECONDS + seconds))
  while ((SECONDS < deadline)); do
    dismiss_system_dialog
    subscription=$(text live_query_subscription)
    live=$(text live_query)
    if [[ $subscription =~ ^[0-9]+$ ]] && ((subscription > after)) && [[ $live == "$SIGNED_IN" ]]; then
      log "subscription $subscription reads '$live'"
      return 0
    fi
    sleep 2
  done
  fail "no subscription after $after read '$SIGNED_IN' within ${seconds}s (subscription '${subscription:-absent}', live query '${live:-absent}')" failure-new-subscription
}

fresh_subscription() {
  local before after
  before=$(pid)
  after=$1
  adb shell input keyevent KEYCODE_HOME
  sleep 8
  launch
  [[ $(pid) == "$before" ]] || fail "process $before was replaced by $(pid) while in the background" failure-background
  wait_for_subscription_after "$after" 90
  same_account "in a new subscription"
}

check_logs() {
  adb logcat -d >"$OUT/logcat.txt" || true
  adb logcat -d -b crash >"$OUT/crash.txt" || true
  if grep -q "Process: $PKG" "$OUT/crash.txt"; then fail "the app crashed during the run (crash.txt)" failure-crash; fi
  if grep -q "ANR in $PKG" "$OUT/logcat.txt"; then fail "the app stopped responding during the run" failure-anr; fi
  python3 - "$OUT/logcat.txt" "$OUT/strictmode.txt" <<'EOF'
import re, sys
blocks, current = [], {}
for line in open(sys.argv[1], errors="replace"):
    if not re.search(r"\bD StrictMode:", line):
        continue
    thread = re.match(r"\S+\s+\S+\s+(\d+)\s+(\d+)\s", line)
    key = thread.groups() if thread else None
    body = line.split("StrictMode:", 1)[1].rstrip()
    if "StrictMode policy violation" in body:
        current[key] = [body]
        blocks.append(current[key])
    elif key in current:
        current[key].append(body)
ours = [b for b in blocks if any("app.shelvr." in l for l in b)]
jna = [b for b in ours if any("com.sun.jna." in l for l in b) and any("ShelvrApplication.onCreate" in l for l in b)]
rest = [b for b in ours if b not in jna]
with open(sys.argv[2], "w") as out:
    for b in ours:
        out.write("\n".join(b) + "\n\n")
print(f"{len(ours)} main-thread disk violations with app frames, {len(jna)} from loading the Convex client's native library, {len(rest)} others")
sys.exit(1 if rest else 0)
EOF
}

source "$(dirname "${BASH_SOURCE[0]}")/emulator-dns.sh"
wait_for_dns || fail "backend DNS unavailable" failure-dns

adb install -r -t "$APK" >/dev/null
adb shell pm clear "$PKG" >/dev/null
adb logcat -c || true
adb logcat -b crash -c || true

log "1. welcome, then the sign-in screen"
launch
wait_for welcome_sign_in "" 90
shot 01-welcome
tap welcome_sign_in
wait_for sign_in_google
shot 01-sign-in

log "2. anonymous sign-in reads users:getCurrentUser"
tap sign_in_anonymous
wait_for map_tab "" 90
shot 02-map-tab
tap_until open_profile live_query
wait_for live_query "$SIGNED_IN" 90
wait_for connection "Connected" 60
ACCOUNT=$(text account_id)
[[ -n $ACCOUNT ]] || fail "no account_id text after sign-in" failure-account-id
log "signed in as $ACCOUNT"
shot 02-signed-in-profile

log "3. process death"
kill_app
launch
wait_for live_query "$SIGNED_IN" 90
same_account "after process death"
log "new process $(pid) reads the subscription as $ACCOUNT"
shot 03-after-process-death

log "4. reconnect after ${OFFLINE_SECONDS}s offline"
BEFORE_OUTAGE=$(text live_query_subscription)
[[ $BEFORE_OUTAGE =~ ^[0-9]+$ ]] || fail "no subscription number before the outage" failure-subscription
shown offline_strip && fail "the offline strip shows on a working network" failure-offline-strip
airplane enable
wait_for offline_strip "" 20
wait_for connection "Connecting" 120
shot 04-offline
sleep "$OFFLINE_SECONDS"
airplane disable
wait_for connection "Connected" 180
sleep 2
shown offline_strip && fail "the offline strip stayed after the network returned" failure-offline-strip
fresh_subscription "$BEFORE_OUTAGE"
log "a new subscription after ${OFFLINE_SECONDS}s offline reads $ACCOUNT"
shot 05-after-reconnect

log "5. process death after the reconnect"
kill_app
launch
wait_for live_query "$SIGNED_IN" 90
same_account "after the reconnect and process death"
shot 06-after-reconnect-and-process-death

log "a start with no network says so"
adb shell am force-stop "$PKG"
airplane enable
open_link "shelvr-preview:///(app)/(tabs)/(spaces)"
wait_for library_tab "" 90
wait_for offline_strip "" 20
shot 06b-offline-library
airplane disable
for _ in $(seq 1 30); do
  shown offline_strip || break
  sleep 2
done
shown offline_strip && fail "the offline strip stayed 60s after the network returned" failure-offline-strip
open_link "shelvr-preview://"
wait_for map_tab "" 30
open_link "shelvr-preview:///profile"
wait_for live_query "$SIGNED_IN" 90
same_account "after a start with no network"

log "6. every link shape opens its screen"
open_link "shelvr-preview:///item/abc"
wait_for item_detail "" 30
shot 07-link-item
adb shell input keyevent KEYCODE_BACK
wait_for map_tab
log "back from a link returns to the Map"
open_link "shelvr-preview://city/New%20York"
wait_for city_title "New York" 30
shot 08-link-city
open_link "https://tryshelvr.app/l/tok123"
wait_for list_invite_dead "" 30
shot 09-app-link-list-invite
adb shell input keyevent KEYCODE_BACK
open_link "https://shelvr-web.vercel.app/l/tok456/"
wait_for list_invite_dead "" 30
open_link "shelvr-preview:///digest/d1?from=push"
wait_for library_tab
shot 10-retired-digest-opens-library
adb shell input keyevent KEYCODE_BACK
wait_for map_tab
log "back from the Library returns to the Map"
open_link "shelvr-preview:///(app)/(tabs)/(spaces)"
wait_for library_tab
open_link "shelvr-preview://"
wait_for map_tab
open_link "shelvr-preview:///item/before-callback"
wait_for item_detail "" 30
open_link "https://tryshelvr.app/auth/callback?code=stale"
sleep 3
wait_for item_detail "" 5
log "a stray OAuth callback leaves the open screen in place"
open_link "shelvr-preview://"
wait_for map_tab
for recipient in "" "another-session"; do
  open_push "/city/Paris" "$recipient"
  sleep 5
  wait_for map_tab
  [[ -z $(find_node city_title present) ]] || fail "a push sent to '${recipient:-no session}' opened its screen" failure-push-account
done
shot 11-push-elsewhere
log "a push without this session's registration opens nothing"
tap tab_toggle
wait_for library_tab
tap add_spots
wait_for add_spots_screen
shot 12-add-spots
tap add_spots_how_to_share
wait_for how_to_share
shot 12-how-to-share
adb shell input keyevent KEYCODE_BACK
wait_for add_spots_screen
adb shell input keyevent KEYCODE_BACK
wait_for library_tab
tap tab_toggle
wait_for map_tab
tap go_out
wait_for city_title "Go out" 30
shot 13-go-out
open_link "shelvr-preview:///add"
wait_for paste_link_field "" 30
shot 13-add-link-opens-paste
for _ in 1 2 3; do
  shown paste_link_field || break
  adb shell input keyevent KEYCODE_BACK
  sleep 2
done
shown paste_link_field && fail "the paste sheet stayed open after three Back presses" failure-add-link
wait_for library_tab
[[ -z $(find_node city_title present) ]] || fail "Go out is still open under the Library after /add" failure-add-link
log "a new trip shows its Share trip section"
open_link "shelvr-preview:///new-trip?city=Lisbon"
wait_for blank_trip "" 30
tap trip_setup_countries
tap trip_country_search
adb shell input text Portugal
tap trip_country_PT
for _ in 1 2 3; do
  [[ -n $(find_node trip_country_search present) ]] || break
  adb shell input keyevent KEYCODE_BACK
  sleep 2
done
tap trip_setup_start
tap trip_setup_decide_later
wait_for trip "" 60
for _ in $(seq 1 15); do
  [[ -n $(find_node trip_share_create present) ]] && break
  adb shell input swipe 540 1600 540 500 300
  sleep 1
done
wait_for trip_share_create "" 30
sleep 2
shot 13b-trip-share
adb shell am force-stop "$PKG"
open_link "shelvr-preview:///item/cold"
wait_for item_detail "" 90
shot 14-cold-start-link
log "Go out asks when, and a dated date plan shows its day"
open_link "shelvr-preview:///go-out?city=Lisbon"
wait_for go_out_tonight "" 30
shot 14b-go-out-when
open_link "shelvr-preview:///date-plan?city=Lisbon&date=2030-01-05"
wait_for date_plan_day "" 30
shot 14c-dated-date-plan
log "the Calendar tab shows a week and the chosen day"
open_link "shelvr-preview:///calendar"
wait_for calendar_tab "" 30
wait_for calendar_week "" 30
wait_for calendar_day_title "" 30
shot 14d-calendar
open_link "shelvr-preview:///profile"
wait_for live_query "$SIGNED_IN" 90
same_account "after the link checks"

log "7. the Offline screen reconnects and signs out"
offline_screen() {
  kill_app
  adb shell run-as "$PKG" mkdir -p no_backup/pending-sign-out
  launch
  wait_for offline_retry "" 90
}
allow_session() {
  adb shell run-as "$PKG" rmdir no_backup/pending-sign-out
  sleep 5
  shown offline_retry || fail "the Offline screen closed before $1" failure-offline-early
}
reconnected() {
  wait_for live_query "$SIGNED_IN" 90
  same_account "$1"
}
offline_screen
shot 15-offline-screen
allow_session "Try again"
tap offline_retry
reconnected "after Try again"
log "Try again on the Offline screen reconnects"
airplane enable
offline_screen
allow_session "the network returned"
airplane disable
reconnected "after the network returned on the Offline screen"
log "the Offline screen reconnects when the network returns"
offline_screen
tap offline_sign_out
wait_for sign_in_google "" 60
airplane enable
sleep 5
airplane disable
sleep 15
wait_for sign_in_google "" 5
log "a network change after signing out stays signed out"

log "8. app logs"
check_logs || fail "main-thread disk access in app code (strictmode.txt)" failure-strictmode
log "PASS"
