#!/usr/bin/env bash

log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*" | tee -a "$OUT/checks.log"; }

launch() { adb shell am start -W -n "$PKG/$ACTIVITY" >/dev/null; }

text() { find_node "$1" text; }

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
