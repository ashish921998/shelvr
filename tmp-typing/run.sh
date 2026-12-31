#!/usr/bin/env bash
set -euo pipefail
if [[ $1 == harness ]]; then
  adb install -t typing.apk
else
  sed '/^log "3\. search"/,$d' apps/android/tools/library-checks.sh >apps/android/tools/tmp-prefix.sh
  bash apps/android/tools/tmp-prefix.sh build/app-debug.apk typing-out/setup
fi
python3 -u tmp-typing/trials.py "$1" 15 typing-out/trials
