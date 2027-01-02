#!/usr/bin/env bash

shot() {
  if ! adb exec-out screencap -p >"$OUT/$1.png"; then
    rm -f "$OUT/$1.png"
    return 1
  fi
  log "screenshot $1.png"
}

has() { [[ -n $(find_node "$1" present) ]]; }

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
