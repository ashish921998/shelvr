#!/bin/bash
# This Mac has room for one simulator, and each session used to count only its own.
input=$(cat)
command=$(jq -r '.tool_input | .command // ((.udid // .avdName // empty) | "simctl boot \(.)")' <<<"$input")
wants=$(grep -oE 'simctl (create|clone)|simctl boot +"?[0-9A-F-]{36}|simctl boot +"?[A-Za-z]+[^"&;|]*|emulator +(-avd|@)' <<<"$command" | head -1)
[ -n "$wants" ] || exit 0
booted=$(xcrun simctl list devices booted | grep -oE '[^ ].*\([0-9A-F-]{36}\) \(Booted\)' | head -1)
[ -n "$booted" ] || exit 0
name=${booted%% (*}
id=$(grep -oE '[0-9A-F-]{36}' <<<"$booted")
case "$wants" in *"$id"* | "simctl boot $name"* | "simctl boot \"$name"*) exit 0 ;; esac
case "$command" in *"simctl shutdown $id"*"simctl boot"*) exit 0 ;; esac
echo "Not run: $name ($id) is already booted, and this Mac runs one simulator at a time across all sessions. If it is the one this task needs, use it. If not, wait until no other session uses it, then shut it down before you boot another. Never shut down a device another session is using." >&2
exit 2
