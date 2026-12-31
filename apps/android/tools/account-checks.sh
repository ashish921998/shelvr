#!/usr/bin/env bash
set -euo pipefail

OUT=${1:-build/account-checks}
PKG=app.shelvr.save.preview
ACTIVITY=app.shelvr.save.MainActivity
mkdir -p "$OUT"

refuse() { echo "account-checks: $*" >&2; exit 2; }
[[ ${ANDROID_SERIAL:-} == emulator-* ]] ||
  refuse "set ANDROID_SERIAL to a disposable emulator (adb devices lists it as emulator-NNNN). The script clears the data of $PKG."
export ANDROID_SERIAL
qemu=$(adb shell 'getprop ro.kernel.qemu; getprop ro.boot.qemu' 2>/dev/null | tr -d '\r' || true)
[[ $qemu == *1* ]] || refuse "$ANDROID_SERIAL is not a running emulator"
packages=$(adb shell pm list packages "$PKG" 2>&1) || refuse "could not list the packages on $ANDROID_SERIAL: $packages"
grep -qx "package:$PKG" <<<"${packages//$'\r'/}" || refuse "$PKG is not installed on $ANDROID_SERIAL. Install the debug build first."

log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*" | tee -a "$OUT/checks.log"; }

ui() {
  local dump=/sdcard/account-ui-$RANDOM$RANDOM.xml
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
        if field == "center":
            a, b = n.get("bounds").strip("[]").split("][")
            x1, y1 = map(int, a.split(",")); x2, y2 = map(int, b.split(","))
            print((x1 + x2) // 2, (y1 + y2) // 2)
        elif field == "text":
            texts = [c.get("text") for c in n.iter("node") if c.get("text")]
            print(texts[0] if texts else "")
        elif field == "selected":
            if any(c.get("checked") == "true" or c.get("selected") == "true" for c in n.iter("node")):
                print("selected")
        else:
            print("present")
        break
' "$1" "$2"
}

has() { [[ -n $(find_node "$1" present) ]]; }

shot() { adb exec-out screencap -p >"$OUT/$1.png"; log "screenshot $1.png"; }

fail() {
  log "FAIL: $1"
  shot "failure-${2:-account}"
  ui >"$OUT/failure-${2:-account}.xml"
  adb logcat -d >"$OUT/logcat.txt" || true
  adb logcat -d -b crash || true
  exit 1
}

dismiss_system_dialog() {
  local title button=close center
  [[ -n $(find_node android:id/aerr_wait present) ]] || return 0
  title=$(find_node android:id/alertTitle text) || return 0
  [[ -n $title && $title != *Shelvr* ]] || button=wait
  center=$(find_node "android:id/aerr_$button" center) || return 0
  [[ -z $center ]] || { log "tapping $button on a system dialog: ${title:-untitled}"; adb shell input tap $center || true; }
}

wait_for() {
  local id=$1 seconds=${2:-60} deadline
  deadline=$((SECONDS + seconds))
  while ((SECONDS < deadline)); do
    dismiss_system_dialog
    has "$id" && return 0
    sleep 2
  done
  fail "$id is absent after ${seconds}s" "failure-$id"
}

tap() {
  local center
  wait_for "$1" 30
  center=$(find_node "$1" center)
  [[ -n $center ]] || fail "nothing to tap at $1" "failure-tap-$1"
  adb shell input tap $center
}

step() {
  wait_for "onboarding_$1" 30
  shot "$2"
}

launch() { adb shell am start -W -n "$PKG/$ACTIVITY" >/dev/null; }

enter_app() {
  local deadline=$((SECONDS + 120))
  while ((SECONDS < deadline)); do
    dismiss_system_dialog
    has map_tab && return 0
    if has billing_sheet; then
      shot "$1-paywall"
      adb shell input keyevent KEYCODE_BACK
      sleep 3
      ! has onboarding_carousel || fail "closing the paywall left onboarding open" failure-paywall
    fi
    sleep 2
  done
  fail "the app did not open after onboarding" failure-enter-app
}

skip_onboarding() {
  local deadline=$((SECONDS + 180)) center
  wait_for onboarding_opener 90
  tap onboarding_continue
  while ((SECONDS < deadline)); do
    dismiss_system_dialog
    if has map_tab || has billing_sheet; then
      enter_app "$1"
      return 0
    fi
    center=$(find_node onboarding_skip center)
    [[ -z $center ]] || adb shell input tap $center
    sleep 2
  done
  fail "skipping every step did not finish onboarding" failure-skip
}

scroll_profile() {
  if [[ $1 == up ]]; then adb shell input swipe 540 1800 540 600 300; else adb shell input swipe 540 600 540 1800 300; fi
  sleep 1
}

account() {
  local id deadline
  tap open_profile >&2
  wait_for sign_out 60 >&2
  sleep 2
  scroll_profile up
  deadline=$((SECONDS + 30))
  until id=$(find_node account_id text) && [[ -n $id ]]; do
    ((SECONDS < deadline)) || break
    sleep 2
    dismiss_system_dialog >&2
  done
  scroll_profile down
  echo "$id"
}

source "$(dirname "${BASH_SOURCE[0]}")/emulator-dns.sh"
wait_for_dns

adb shell pm clear "$PKG" >/dev/null
adb logcat -c || true
adb logcat -b crash -c || true

log "1. a fresh install opens the welcome walk-through"
launch
step opener 01-opener
tap onboarding_continue
step saved_count 02-saved-count
tap choice_Few
tap onboarding_continue
step goal 03-goal
tap choice_date
tap onboarding_continue
step been_cities 04-been
tap city_austin
tap onboarding_continue
step progress_chart 05-chart
tap onboarding_continue
step city 06-city
tap city_austin
step city_echo 07-city-echo
tap onboarding_continue
step aha_share 08-share
tap onboarding_continue
wait_for share_guide_0 30
shot 09-share-guide
tap share_guide_next
wait_for share_guide_1 30
tap share_guide_next
wait_for share_guide_shelvr 30
tap share_guide_shelvr
step first_save 10-first-save
tap onboarding_continue
step aha_spots 11-spots
tap onboarding_continue
step carousel 12-carousel
for page in 1 2 3; do
  tap onboarding_continue
  sleep 2
done
step notification_ask 13-notifications

log "2. the last answer asks for an account, and Back returns to the questions"
tap onboarding_skip
wait_for sign_in_back 30
shot 14-sign-in-after-questions
tap sign_in_back
step notification_ask 15-back-to-questions
tap onboarding_skip
wait_for sign_in_anonymous 30

log "3. signing in finishes onboarding with the answers"
tap sign_in_anonymous
enter_app 16
shot 17-map-after-onboarding

log "the practice reel reaches the new account"
tap tab_toggle
wait_for recent_save 120
shot 17b-practice-reel-saved
tap tab_toggle
wait_for map_tab 30
FIRST=$(account)
[[ -n $FIRST ]] || fail "no account id on Profile" failure-first-account
log "signed in as $FIRST"
log "the city picked during onboarding is stamped on the account"
deadline=$((SECONDS + 90))
scroll_profile up
until [[ ,$(find_node city_stamps text), == *,austin,* ]]; do
  ((SECONDS < deadline)) || fail "the account has no Austin stamp: '$(find_node city_stamps text)'" failure-stamp
  sleep 2
  dismiss_system_dialog
  scroll_profile up
done
shot 18-profile

log "Profile offers Invite friends and Got an invite code, and the invite sheet shows the slots"
wait_for open_invite 30
wait_for open_redeem 30
shot 18b-profile-invite-rows
tap open_invite
wait_for invite_sheet 30
wait_for invite_code 60
has invite_slots || fail "the invite sheet shows no slots" failure-invite-slots
shot 18c-invite-sheet
adb shell input keyevent KEYCODE_BACK
sleep 1
scroll_profile down

log "4. sign-out returns to sign-in, not the welcome walk-through"
for ((i = 0; i < 3; i++)); do
  has sign_in_anonymous && break
  ((i == 0)) || has sign_out || break
  tap sign_out
  for ((j = 0; j < 10; j++)); do
    has sign_in_anonymous && break 2
    has sign_out_failed && fail "sign-out failed" failure-sign-out
    sleep 1
  done
done
wait_for sign_in_anonymous 90
has welcome_sign_in && fail "sign-out reopened the welcome walk-through" failure-welcome-after-sign-out
has sign_in_back && fail "sign-in after sign-out offers Back" failure-sign-in-back
shot 19-signed-out
adb shell am force-stop "$PKG"
launch
wait_for sign_in_anonymous 90
log "still signed out after process death"

log "5. a new account sees onboarding, and deletion signs it out"
tap sign_in_anonymous
skip_onboarding 20
SECOND=$(account)
[[ -n $SECOND && $SECOND != "$FIRST" ]] || fail "expected a new account, got '$SECOND' after '$FIRST'" failure-second-account
tap open_settings
wait_for delete_account 30
shot 21-settings
log "Settings switches the app to warm dark"
tap appearance_warmDark
deadline=$((SECONDS + 30))
until [[ -n $(find_node appearance_warmDark selected) ]]; do
  ((SECONDS < deadline)) || fail "Warm dark is not selected after 30s" failure-warm-dark
  sleep 1
  dismiss_system_dialog
done
sleep 1
shot 21b-settings-warm-dark
tap delete_account
wait_for delete_account_confirm 30
shot 22-delete-confirm
tap delete_account_confirm
wait_for sign_in_anonymous 90
shot 23-deleted
log "deleting $SECOND signed it out"

crashes=$(adb logcat -d -b crash | grep -F "$PKG" || true)
[[ -z $crashes ]] || { log "FAIL: the app crashed"; echo "$crashes"; exit 1; }
log "PASS"
