#!/usr/bin/env bash
set -euo pipefail

APK=${1:?usage: share-checks.sh <app-debug.apk> [output dir]}
OUT=${2:-build/share-checks}
PKG=app.shelvr.save.preview
ACTIVITY=app.shelvr.save.MainActivity
SHARE=app.shelvr.save.saving.ShareActivity
RUN=$(date -u +%Y%m%d%H%M%S)-$RANDOM
BASE="https://example.com/shelvr-share-check/$RUN"
mkdir -p "$OUT"

refuse() { echo "share-checks: $*" >&2; exit 2; }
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
  local dump=/sdcard/share-ui-$RANDOM$RANDOM.xml
  adb shell uiautomator dump "$dump" >/dev/null 2>&1 && adb exec-out cat "$dump" 2>/dev/null || true
  adb shell rm -f "$dump" >/dev/null 2>&1 || true
}

nodes() {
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
            break
        print(n.get("text", "") or "present")
' "$1" "$2"
}

shot() { adb exec-out screencap -p >"$OUT/$1.png"; log "screenshot $1.png"; }

fail() {
  log "FAIL: $*"
  shot "failure"
  ui >"$OUT/failure.xml"
  adb logcat -d >"$OUT/logcat.txt" || true
  exit 1
}

dismiss_system_dialog() {
  local center
  center=$(nodes android:id/aerr_wait center)
  [[ -n $center ]] && adb shell input tap $center
  return 0
}

wait_for() {
  local id=$1 seconds=${2:-60}
  for ((i = 0; i < seconds; i += 2)); do
    dismiss_system_dialog
    [[ -n $(nodes "$id" text | head -1) ]] && return 0
    sleep 2
  done
  fail "$id is absent after ${seconds}s"
}

tap() {
  local center
  center=$(nodes "$1" center)
  [[ -n $center ]] || fail "nothing to tap at $1"
  adb shell input tap $center
}

show_library() {
  [[ -n $(nodes library_tab text | head -1) ]] && return 0
  local center
  center=$(nodes tab_toggle center)
  [[ -n $center ]] && adb shell input tap $center
  return 0
}

type_into() {
  local id=$1 text=$2 current= cleared=0
  for ((round = 0; round < 60; round++)); do
    current=$(nodes "$id" text | head -1)
    [[ $current == "$text" ]] && return 0
    if [[ $current == http* && $text == "$current"* ]]; then
      cleared=0
    elif ((cleared)); then
      current=
    else
      log "$id holds '$current', clearing it"
      adb shell input keyevent KEYCODE_MOVE_END $(printf 'KEYCODE_DEL %.0s' $(seq $((${#current} + 1))))
      cleared=1
      continue
    fi
    adb shell input text "'${text:${#current}:8}'"
    cleared=0
    sleep 2
  done
  fail "$id never held $text, last '$current'"
}

saved_count() { nodes recent_save text | grep -cxF "$1" || true; }

wait_saved_once() {
  local url=$1 seconds=${2:-90} count=0
  for ((i = 0; i < seconds; i += 2)); do
    dismiss_system_dialog
    show_library
    count=$(saved_count "$url")
    [[ $count == 1 ]] && { log "saved once: $url"; return 0; }
    [[ $count -gt 1 ]] && fail "$url saved $count times"
    sleep 2
  done
  fail "$url not in recent saves after ${seconds}s"
}

queued() {
  local listing
  listing=$(adb shell "run-as $PKG sh -c 'ls -d no_backup/share-inbox/*.ready 2>/dev/null; echo end-of-inbox'" 2>&1 | tr -d '\r' || true)
  [[ $(tail -n 1 <<<"$listing") == end-of-inbox ]] || { echo unreadable; return 0; }
  grep -c '\.ready$' <<<"$listing" || true
}

wait_queued() {
  local want=$1 seconds=${2:-60}
  for ((i = 0; i < seconds; i += 2)); do
    [[ $(queued) == "$want" ]] && { log "share inbox holds $want batch(es)"; return 0; }
    sleep 2
  done
  fail "share inbox holds $(queued) batch(es), expected $want"
}

wait_inbox_empty() { wait_queued 0; }

kill_app() {
  for ((i = 0; i < 30; i += 3)); do
    dismiss_system_dialog
    adb shell input keyevent KEYCODE_HOME
    sleep 2
    adb shell am kill "$PKG"
    sleep 1
    [[ -z $(adb shell pidof "$PKG" | tr -d '\r' || true) ]] && { log "process killed"; return 0; }
  done
  fail "process survived am kill"
}

share_text() {
  adb shell am start -W -a android.intent.action.SEND -t text/plain \
    --es android.intent.extra.SUBJECT "'Shelvr share check'" \
    --es android.intent.extra.TEXT "'$1'" -n "$PKG/$SHARE" >/dev/null
}

share_many() {
  local joined
  joined=$(IFS=,; echo "$*")
  adb shell am start -W -a android.intent.action.SEND_MULTIPLE -t text/plain \
    --esal android.intent.extra.TEXT "'$joined'" -n "$PKG/$SHARE" >/dev/null
}

reopen() {
  adb shell input keyevent KEYCODE_HOME
  sleep 3
  adb shell am start -W -n "$PKG/$ACTIVITY" >/dev/null
}

running() { [[ -n $(adb shell pidof "$PKG" | tr -d '\r' || true) ]]; }

adb install -r -t "$APK" >/dev/null
adb shell pm clear "$PKG" >/dev/null
adb logcat -c || true

log "1. cold share before sign-in waits for sign-in"
running && fail "app still running after pm clear"
share_text "Look at this place $BASE/before-sign-in"
wait_for welcome_sign_in 90
[[ $(queued) == 1 ]] || fail "expected one queued batch before sign-in, found $(queued)"
shot 01-share-waits-for-sign-in
tap welcome_sign_in
wait_for sign_in_anonymous
tap sign_in_anonymous
wait_for tab_toggle 120
show_library
wait_for recent_saves 120
wait_saved_once "$BASE/before-sign-in"
wait_inbox_empty
shot 02-saved-after-sign-in

log "2. warm share, the way Chrome shares a page"
adb shell input keyevent KEYCODE_HOME
sleep 2
running || fail "expected a warm process"
share_text "$BASE/warm"
wait_saved_once "$BASE/warm"
wait_inbox_empty
shot 03-warm-share

log "3. cold share while signed in"
kill_app
share_text "$BASE/cold"
wait_saved_once "$BASE/cold"
wait_inbox_empty
shot 04-cold-share

log "4. multi-item share where one item fails"
share_many "$BASE/many-1" "https://example.com:8443/shelvr-share-check/$RUN/refused" "$BASE/many-2"
wait_for share_failure 90
shot 05-one-item-failed
tap share_close
wait_saved_once "$BASE/many-1"
wait_saved_once "$BASE/many-2"
[[ $(queued) == 1 ]] || fail "expected the refused item to stay queued"
reopen
wait_for share_failure 90
tap share_retry
wait_for share_failure 90
shot 06-retry-still-refused
share_text "$BASE/while-failed"
wait_queued 2 30
wait_for share_failure 30
tap share_close
wait_queued 1 90
wait_for share_failure 90
shot 07-share-saved-after-close
tap share_delete
wait_inbox_empty
wait_saved_once "$BASE/while-failed"
[[ $(saved_count "$BASE/many-1") == 1 && $(saved_count "$BASE/many-2") == 1 ]] || fail "saved items changed after delete"
shot 08-refused-item-deleted

log "5. retry after the server committed but the response was lost"
adb shell run-as "$PKG" touch no_backup/drop-next-save-response
share_text "$BASE/lost-response"
wait_for share_failure 90
shot 09-response-lost
tap share_close
wait_saved_once "$BASE/lost-response"
[[ $(queued) == 1 ]] || fail "expected the share to stay queued after the lost response"
reopen
wait_inbox_empty
wait_saved_once "$BASE/lost-response"
[[ -z $(nodes share_failure text) ]] || fail "the retry failed"
shot 10-retry-saved-once

log "6. paste a link"
tap open_paste_link
wait_for paste_link_field
type_into paste_link_field "$BASE/pasted"
tap paste_link_save
wait_saved_once "$BASE/pasted"
[[ $(saved_count "$BASE/lost-response") == 1 ]] || fail "$BASE/lost-response saved $(saved_count "$BASE/lost-response") times"
shot 11-pasted-link

log "7. share an image from another app"
IMAGE=shelvr-share-check-$RUN.png
python3 - "$OUT/share-image.png" <<'PY'
import struct, sys, zlib
width = height = 64
rows = b"".join(b"\x00" + b"".join(bytes((x * 4, y * 4, 160)) for x in range(width)) for y in range(height))
def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
png += chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")
open(sys.argv[1], "wb").write(png)
PY
adb push "$OUT/share-image.png" "/sdcard/Pictures/$IMAGE" >/dev/null
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file:///sdcard/Pictures/$IMAGE" >/dev/null || true
image_uri=
for ((i = 0; i < 30; i += 2)); do
  id=$(adb shell "content query --uri content://media/external/images/media --projection _id --where \"_display_name='$IMAGE'\"" | tr -d '\r' | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -1 || true)
  [[ -n $id ]] && { image_uri=content://media/external/images/media/$id; break; }
  sleep 2
done
[[ -n $image_uri ]] || fail "MediaStore never listed $IMAGE"
show_library
top_before=$(nodes recent_save text | head -n 1 || true)
adb shell cmd package query-activities --brief -a android.intent.action.SEND -t image/png | tr -d '\r' | grep -qE "$PKG/(app\.shelvr\.save)?\.saving\.ShareActivity\b" ||
  fail "$SHARE does not answer an image/png share, so Shelvr is missing from the share sheet"
log "sharing $image_uri"
adb shell am start -W -a android.intent.action.SEND -t image/png -d "$image_uri" --grant-read-uri-permission \
  --eu android.intent.extra.STREAM "$image_uri" -p "$PKG" >/dev/null
outcome=
for ((i = 0; i < 90; i += 2)); do
  dismiss_system_dialog
  [[ -n $(nodes share_failure text) ]] && { outcome=refused; break; }
  show_library
  top=$(nodes recent_save text | head -n 1 || true)
  [[ -n $top && $top != "$top_before" ]] && { outcome=saved; break; }
  sleep 2
done
case $outcome in
  saved)
    wait_inbox_empty
    log "the shared image saved as '$top'"
    shot 12-image-saved
    ;;
  refused)
    shot failure-image-share
    fail "the shared image was refused; the dev anonymous account has Pro, so it must save"
    ;;
  *) fail "the shared image did not save after 90s" ;;
esac
adb shell rm -f "/sdcard/Pictures/$IMAGE" >/dev/null 2>&1 || true

log "all share checks passed"
