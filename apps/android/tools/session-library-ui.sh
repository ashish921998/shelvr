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
            print(n.get("text", ""))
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
    if n.get("resource-id") or n.get("text"):
        print(n.get("package"), repr(n.get("resource-id")), repr(n.get("text")))
' "$1" || true
  echo "--- crashes and app log"
  adb logcat -d -b crash || true
  adb logcat -d | grep -E 'AndroidRuntime|shelvr|Shelvr|convex' | tail -60 || true
}

type_text() {
  local i
  for ((i = 0; i < 30; i += 2)); do
    if [[ $(adb shell dumpsys input_method || true) == *mInputShown=true* ]]; then
      adb shell input text "$1"
      return
    fi
    dismiss_system_dialog
    sleep 2
  done
  log "FAIL: the keyboard never opened to type '$1'"
  adb logcat -d >"$OUT/logcat.txt" || true
  shot failure-keyboard
  exit 1
}
