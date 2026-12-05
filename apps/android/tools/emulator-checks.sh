#!/usr/bin/env bash
set -Eeuo pipefail

APK=${1:?usage: emulator-checks.sh <app-debug.apk> [output dir]}
OUT=${2:-build/emulator-checks}
OFFLINE_SECONDS=${OFFLINE_SECONDS:-15}
PKG=app.shelvr.save.preview
APP_LABEL="Shelvr Preview"
ACTIVITY=app.shelvr.save.MainActivity
SIGNED_IN="Signed in as this account"
BACKEND_HOST=${BACKEND_HOST:-amicable-antelope-639.convex.cloud}
mkdir -p "$OUT"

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

dismiss_system_dialog() {
  local center title
  center=$(find_node android:id/aerr_wait center)
  [[ -n $center ]] || return 0
  title=$(text android:id/alertTitle)
  [[ $title != *"$APP_LABEL"* ]] || fail "the system reports the app is not responding: $title" failure-anr
  log "dismissing a system dialog: $title"
  adb shell input tap $center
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
  dismiss_system_dialog
  center=$(find_node "$1" center)
  [[ -n $center ]] || fail "nothing to tap at $1" "failure-tap-$1"
  adb shell input tap $center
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

open_push() { adb shell "am start -W -n $PKG/$ACTIVITY --es url '$1'" >/dev/null; log "opened a push for $1"; }

expect_route() { wait_for destination_route "$1" "${2:-30}"; }

post_push() {
  local body="{\\\"url\\\":\\\"$2\\\",\\\"kind\\\":\\\"$3\\\",\\\"notificationId\\\":\\\"$4\\\"}"
  adb shell "am broadcast -n $PKG/app.shelvr.save.platform.DebugPushReceiver --es title '$1' --es message 'Tap to open' --es channelId save-reminders --es body \"$body\"" | grep -q 'result=1' ||
    fail "the notification for $2 was not posted" failure-post-push
  log "posted a notification for $2"
}

tap_notification() {
  local center="" deadline=$((SECONDS + 30))
  adb shell cmd statusbar expand-notifications
  while [[ -z $center ]] && ((SECONDS < deadline)); do
    sleep 2
    center=$(ui | python3 -c '
import sys, xml.etree.ElementTree as ET
try:
    root = ET.fromstring(sys.stdin.read())
except ET.ParseError:
    sys.exit(0)
for n in root.iter("node"):
    if n.get("text") == sys.argv[1]:
        a, b = n.get("bounds").strip("[]").split("][")
        x1, y1 = map(int, a.split(",")); x2, y2 = map(int, b.split(","))
        print((x1 + x2) // 2, (y1 + y2) // 2)
        break
' "$1")
  done
  [[ -n $center ]] || fail "no notification titled '$1' in the shade" failure-notification
  dismiss_system_dialog
  adb shell input tap $center
  log "tapped the notification '$1'"
}

airplane() { adb shell cmd connectivity airplane-mode "$1"; log "airplane mode $1"; }

same_account() {
  local account
  account=$(text account_id)
  [[ $account == "$ACCOUNT" ]] || fail "account changed from $ACCOUNT to ${account:-nothing} $1" failure-account
}

fresh_subscription() {
  local before
  before=$(pid)
  adb shell input keyevent KEYCODE_HOME
  sleep 8
  launch
  [[ $(pid) == "$before" ]] || fail "process $before was replaced by $(pid) while in the background" failure-background
  wait_for live_query "$SIGNED_IN" 90
  same_account "in a new subscription"
}

check_logs() {
  adb logcat -d >"$OUT/logcat.txt" || true
  adb logcat -d -b crash >"$OUT/crash.txt" || true
  if grep -q "Process: $PKG" "$OUT/crash.txt"; then fail "the app crashed during the run (crash.txt)" failure-crash; fi
  if grep -q "ANR in $PKG" "$OUT/logcat.txt"; then fail "the app stopped responding during the run" failure-anr; fi
  python3 - "$OUT/logcat.txt" "$OUT/strictmode.txt" <<'EOF'
import re, sys
blocks, current = [], None
for line in open(sys.argv[1], errors="replace"):
    if not re.search(r"\bD StrictMode:", line):
        current = None
        continue
    body = line.split("StrictMode:", 1)[1].rstrip()
    if "StrictMode policy violation" in body:
        current = [body]
        blocks.append(current)
    elif current is not None:
        current.append(body)
ours = [b for b in blocks if any("app.shelvr." in l for l in b)]
kit = [b for b in ours if any(re.search(r"app\.shelvr\.kit\.|KeystoreSecretStore\.(read|write|key)", l) for l in b)]
with open(sys.argv[2], "w") as out:
    for b in ours:
        out.write("\n".join(b) + "\n\n")
print(f"{len(ours)} main-thread disk violations with app frames, {len(kit)} in the session or its store")
sys.exit(1 if kit else 0)
EOF
}

wait_for_dns() {
  local deadline reply=""
  deadline=$((SECONDS + 180))
  while ((SECONDS < deadline)); do
    reply=$(adb shell ping -c 1 -W 2 "$BACKEND_HOST" 2>&1 || true)
    if [[ $reply == PING* ]]; then
      log "the emulator resolves $BACKEND_HOST"
      return 0
    fi
    sleep 3
  done
  fail "the emulator could not resolve $BACKEND_HOST for 180s, so no check ran: ${reply//$'\n'/ }" failure-dns
}

wait_for_dns
adb install -r -t "$APK" >/dev/null
adb shell pm clear "$PKG" >/dev/null
adb logcat -c || true
adb logcat -b crash -c || true

log "1. sign-in screen"
launch
wait_for sign_in_google
shot 01-sign-in

log "2. anonymous sign-in reads users:getCurrentUser"
tap sign_in_anonymous
wait_for map_tab "" 90
shot 02-map-tab
tap open_profile
wait_for live_query "$SIGNED_IN" 90
wait_for connection "Connected" 60
ACCOUNT=$(text account_id)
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
airplane enable
wait_for connection "Connecting" 120
shot 04-offline
sleep "$OFFLINE_SECONDS"
airplane disable
wait_for connection "Connected" 180
wait_for live_query "$SIGNED_IN" 120
fresh_subscription
log "a new subscription after ${OFFLINE_SECONDS}s offline reads $ACCOUNT"
shot 05-after-reconnect

log "5. process death after the reconnect"
kill_app
launch
wait_for live_query "$SIGNED_IN" 90
same_account "after the reconnect and process death"
shot 06-after-reconnect-and-process-death

log "6. every link shape opens its screen"
open_link "shelvr-preview:///item/abc"
expect_route /item/abc
shot 07-link-item
adb shell input keyevent KEYCODE_BACK
wait_for map_tab
log "back from a link returns to the Map"
open_link "shelvr-preview://city/New%20York"
expect_route /city/New%20York
shot 08-link-city
open_link "https://tryshelvr.app/l/tok123"
expect_route /list-invite/tok123
shot 09-app-link-list-invite
open_link "https://shelvr-web.vercel.app/l/tok456/"
expect_route /list-invite/tok456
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
expect_route /item/before-callback
open_link "https://tryshelvr.app/auth/callback?code=stale"
sleep 3
expect_route /item/before-callback
log "a stray OAuth callback leaves the open screen in place"
open_push "/trip-plan/abc"
expect_route /trip-plan/abc
shot 11-push-trip-plan
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS
post_push "A save to read" /item/push-save read_reminder r1
tap_notification "A save to read"
expect_route /item/push-save
shot 11a-notification-save
post_push "Your trip starts tomorrow" "shelvr-preview:///trip-plan/push-trip" trip_eve t1
tap_notification "Your trip starts tomorrow"
expect_route /trip-plan/push-trip
shot 11b-notification-trip
open_push "/digest/d1"
wait_for library_tab
tap add_spots
expect_route /add-spots
shot 12-add-spots
adb shell input keyevent KEYCODE_BACK
wait_for library_tab
tap tab_toggle
wait_for map_tab
tap go_out
expect_route /go-out
shot 13-go-out
adb shell am force-stop "$PKG"
open_link "shelvr-preview:///item/cold"
expect_route /item/cold 90
shot 14-cold-start-link
open_link "shelvr-preview:///profile"
wait_for live_query "$SIGNED_IN" 90
same_account "after the link checks"

log "7. app logs"
check_logs || fail "main-thread disk access in the session or its store (strictmode.txt)" failure-strictmode
log "PASS"
