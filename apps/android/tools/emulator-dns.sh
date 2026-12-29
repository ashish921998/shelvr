#!/usr/bin/env bash

wait_for_dns() {
  local BACKEND_HOST=${BACKEND_HOST:-amicable-antelope-639.convex.cloud}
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
  log "FAIL: the emulator could not resolve $BACKEND_HOST for 180s, so no check ran: ${reply//$'\n'/ }"
  return 1
}
