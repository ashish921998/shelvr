#!/usr/bin/env bash

text() { find_node "$1" own_text; }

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
