#!/usr/bin/env bash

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

tap() {
  local center
  center=$(find_node "$1" center)
  [[ -n $center ]] || fail "$1" "nothing to tap at $1"
  adb shell input tap $center
}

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
