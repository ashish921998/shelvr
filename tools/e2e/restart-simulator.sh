#!/usr/bin/env bash
set -eu
udid=$1
"$(dirname "$0")/stop-agent-device.sh"
xcrun simctl shutdown "$udid" || true
xcrun simctl bootstatus "$udid" -b
