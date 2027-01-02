#!/usr/bin/env bash
set -euo pipefail

OUT=${1:-build/social-checks}
PKG=app.shelvr.save.preview
ACTIVITY=app.shelvr.save.MainActivity
mkdir -p "$OUT"

tools_dir=$(dirname "${BASH_SOURCE[0]}")
source "$tools_dir/emulator-ui.sh"
require_emulator "set ANDROID_SERIAL to the emulator library-checks.sh ran on (adb devices lists it as emulator-NNNN)."
app_installed || refuse "$PKG is not installed on $ANDROID_SERIAL. Run library-checks.sh first: this script starts from its signed-in account, which has Pro from the dev fixtures, and signs it out."
source "$tools_dir/emulator-actions.sh"
source "$tools_dir/map-social-ui.sh"

count() { { ui | grep -o "resource-id=\"$1\"" || true; } | wc -l | tr -d " "; }

LIST_ON_SCREEN=0
redact() { sed -E 's#(list-invite/|/l/)[^"&<> ]+#\1REDACTED#g'; }

fail() {
  {
    log "FAIL: $2"
    if [[ $LIST_ON_SCREEN == 0 ]]; then shot "failure-$1"; else log "no failure screenshot: a list on screen may show the invite link"; fi
    ui | redact >"$OUT/failure-$1.xml"
    adb logcat -d | redact >"$OUT/logcat.txt" || true
    describe "$OUT/failure-$1.xml" | redact
  } >&2
  exit 1
}

hide_keyboard() {
  [[ $(adb shell dumpsys input_method) == *mInputShown=true* ]] || return 0
  adb shell input keyevent KEYCODE_BACK
  sleep 1
  log "closed the keyboard"
}

open_link() { adb shell "am start -W -a android.intent.action.VIEW -p $PKG -d '$1'" >/dev/null; log "opened $1"; }

type_into() {
  tap "$1"
  sleep 1
  adb shell input text "${2// /%s}"
  sleep 1
}

signed_in() {
  local state center deadline=$((SECONDS + 180))
  state=$(wait_any 90 tab_toggle sign_in_anonymous onboarding_opener)
  [[ $state != sign_in_anonymous ]] || fail signed-out "the app is signed out: run library-checks.sh first"
  [[ $state == onboarding_opener ]] || return 0
  log "skipping onboarding for the new account"
  tap onboarding_continue
  while ((SECONDS < deadline)); do
    dismiss_system_dialog
    has tab_toggle && return 0
    if has billing_sheet; then
      adb shell input keyevent KEYCODE_BACK
      sleep 3
      continue
    fi
    center=$(find_node onboarding_skip center)
    [[ -z $center ]] || adb shell input tap $center
    sleep 2
  done
  fail onboarding "skipping onboarding did not open the app"
}

open_profile() {
  open_link "shelvr-preview:///profile"
  wait_for account_id
}

name_if_asked() {
  local state
  state=$(wait_any 60 member_name "$2")
  if [[ $state == member_name ]]; then
    type_into member_name "$1"
    tap member_name_save
    log "named this account $1"
  fi
}

adb logcat -c || true
adb logcat -b crash -c || true

log "1. the first account opens Trips and the Passport"
launch
signed_in
open_profile
OWNER=$(text account_id)
[[ $OWNER == *[![:space:]]* ]] || fail account-owner "no account_id for the first account"
open_link "shelvr-preview:///trips"
wait_for trips_links "" 60
sleep 3
shot 20-trips
open_link "shelvr-preview:///passport"
wait_for passport "" 60
sleep 3
shot 21-passport

log "2. the first account starts a list"
open_link "shelvr-preview:///new-shared-list"
wait_for list_name "" 60
type_into list_name "Austin weekend"
type_into list_cities "Austin"
shot 22-new-list
LIST_ON_SCREEN=1
tap list_create
name_if_asked Ana list_invite_link
wait_for list_invite_link "" 60
INVITE=$(text list_invite_link)
[[ $INVITE == shelvr-preview://list-invite/?* ]] || fail invite "the list shows no preview invite link"
log "read the invite link; its token stays out of the logs and screenshots"
sleep 2

log "3. sign out and sign in as a second account"
open_profile
hide_keyboard
for ((i = 0; i < 3; i++)); do
  has sign_in_anonymous && break
  ((i == 0)) || has sign_out || break
  for ((k = 0; k < 3; k++)); do
    adb shell input swipe 540 1800 540 600 300
    sleep 1
  done
  tap sign_out
  for ((j = 0; j < 10; j++)); do
    has sign_in_anonymous && break 2
    has sign_out_failed && fail sign-out "sign-out failed"
    sleep 1
  done
done
wait_for sign_in_anonymous "" 60
tap sign_in_anonymous
signed_in
open_profile
MEMBER=$(text account_id)
[[ $MEMBER == *[![:space:]]* ]] || fail account-member "no account_id for the second account"
[[ $MEMBER != "$OWNER" ]] || fail account-same "the second sign-in reused the first account"

log "4. the second account opens the invite and joins"
adb shell "am start -W -a android.intent.action.VIEW -p $PKG -d '$INVITE'" >/dev/null
log "opened the invite link"
wait_for list_join "" 60
sleep 2
shot 24-invite
tap list_join
name_if_asked Ben list_invite_link
wait_for shared_list "" 60
members=0
for ((i = 0; i < 30; i += 2)); do
  members=$(count list_member)
  [[ $members -eq 2 ]] && break
  sleep 2
done
[[ $members -eq 2 ]] || fail members "the joined list shows $members members, expected 2"
log "the joined list shows both members"

log "5. the joined list survives process death"
kill_app
launch
wait_for shared_list "" 90
[[ $(count list_member) -eq 2 ]] || fail members-restored "the restored list does not show both members"

adb logcat -d | redact >"$OUT/logcat.txt" || true
crashes=$(adb logcat -d -b crash | grep -F "$PKG" || true)
[[ -z $crashes ]] || { log "FAIL: the app crashed"; echo "$crashes"; exit 1; }
log "PASS"
