#!/usr/bin/env bash
# Exit 2 sends Claude back to fix; any other non-zero exit is treated as a broken hook and ignored.
set -uo pipefail

command -v jq >/dev/null && command -v timeout >/dev/null || exit 0
input=$(cat)
session=$(jq -r '.session_id // "none"' <<<"$input")
active=$(jq -r '.stop_hook_active // false' <<<"$input")
transcript=$(jq -r '.transcript_path // ""' <<<"$input")
max_bounces=3
app_limit=90
kit_limit=150
session_files="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/session-files.mjs"

root=$(git -C "${CLAUDE_PROJECT_DIR:-$PWD}" rev-parse --show-toplevel 2>/dev/null) || exit 0
cd "$root" || exit 0
base_dir="${XDG_CACHE_HOME:-$HOME/.cache}/shelvr-stop-hook"
mkdir -p "$base_dir" && chmod 700 "$base_dir" || exit 0
state="$base_dir/${session//[^A-Za-z0-9_-]/_}"
mkdir -p "$state" || exit 0

[ "$active" = "true" ] || echo 0 >"$state/bounces"
bounces=$(cat "$state/bounces" 2>/dev/null || echo 0)

baseline=$(git merge-base HEAD origin/main 2>/dev/null || git merge-base HEAD main 2>/dev/null) || {
  echo "stop-checks: no origin/main or main to diff from; checking uncommitted changes only." >&2
  baseline=HEAD
}
app_path='^apps/(backend|web|ios/ShelvrKit|android/kit)/'
code_file='\.(ts|tsx|js|mjs)$'
passing_test='(Test|Suite) .* (started\.|passed after [0-9.]+ seconds\.)$'
changed=()
while IFS= read -r -d '' f; do
  [[ "$f" =~ $app_path && "$f" != */_generated/* && "$f" != *.md ]] && changed+=("$f")
done < <({
  git diff -z --no-renames --name-only "$baseline"
  git ls-files -z --others --exclude-standard
} | sort -zu)
[ ${#changed[@]} -gt 0 ] || exit 0

work=$(mktemp -d) || exit 0
trap 'rm -rf "$work"' EXIT

cp "$(git rev-parse --git-path index)" "$work/index" 2>/dev/null
GIT_INDEX_FILE="$work/index" git add --all --intent-to-add 2>/dev/null
renames=(-z -M -l1000 --diff-filter=R --name-status)
{
  GIT_INDEX_FILE="$work/index" git diff "${renames[@]}" "$baseline"
  GIT_INDEX_FILE="$work/index" git diff "${renames[@]}" HEAD
  git log "${renames[@]}" --format= "$baseline..HEAD"
} >"$work/renames" 2>/dev/null

others=()
owner_note="Could not tell which files this session changed, so all of them were checked."
if [ -r "$transcript" ] &&
  node "$session_files" "$transcript" "$root" "${CLAUDE_PROJECT_DIR:-$root}" "$work/renames" "${changed[@]}" >"$work/owners" 2>/dev/null; then
  own=()
  while IFS= read -r -d '' owner && IFS= read -r -d '' f; do
    if [ "$owner" = own ]; then own+=("$f"); else others+=("$f"); fi
  done <"$work/owners"
  [ ${#own[@]} -gt 0 ] || exit 0
  changed=("${own[@]}")
  owner_note=""
fi

fingerprint=$(
  {
    command -v swift
    [ -x apps/android/gradlew ] && echo gradlew
    present=()
    for f in pnpm-lock.yaml "${changed[@]}"; do
      if [ -f "$f" ]; then
        present+=("$f")
        printf 'present %s\0' "$f"
      else
        printf 'deleted %s\0' "$f"
      fi
    done
    [ ${#present[@]} -eq 0 ] || git hash-object -- "${present[@]}"
  } | git hash-object --stdin
) || exit 0
[ "$fingerprint" = "$(cat "$state/settled" 2>/dev/null)" ] && exit 0
if [ "$bounces" -ge "$max_bounces" ]; then
  echo "stop-checks: already sent back $max_bounces times; letting Claude stop." >&2
  exit 0
fi

failures=""
failed_checks=""
timed_out=false
checks=()
start() {
  local n=${#checks[@]} limit=$1 label=$2
  shift 2
  checks+=("$label failed: $*")
  {
    timeout -k 2 "$limit" "$@" >"$work/$n.log" 2>&1
    echo $? >"$work/$n.status"
  } &
}
collect() {
  local n status
  [ ${#checks[@]} -gt 0 ] || return 0
  wait
  for n in "${!checks[@]}"; do
    status=$(cat "$work/$n.status" 2>/dev/null || echo 124)
    if [ "$status" -eq 124 ] || [ "$status" -eq 137 ]; then
      timed_out=true
    elif [ "$status" -ne 0 ]; then
      failed_checks+="${checks[n]%%:*};"
      failures+=$'\n'"### ${checks[n]}"$'\n'"$(grep -avE "$passing_test" "$work/$n.log" | tail -n 60)"$'\n'
    fi
  done
  checks=()
}

for app in backend web; do
  touched=false
  files=()
  for f in "${changed[@]}"; do
    [[ "$f" == "apps/$app/"* ]] || continue
    touched=true
    [ -f "$f" ] && [[ "$f" =~ $code_file ]] && files+=("./${f#"apps/$app/"}")
  done
  $touched || continue
  start "$app_limit" "$app typecheck" pnpm --dir "apps/$app" exec tsc --noEmit
  [ ${#files[@]} -gt 0 ] || continue
  start "$app_limit" "$app lint" pnpm --dir "apps/$app" exec eslint --max-warnings 0 --no-warn-ignored "${files[@]}"
  start "$app_limit" "$app tests" pnpm --dir "apps/$app" exec vitest related --run --maxWorkers=2 --passWithNoTests "${files[@]}"
done
collect

native_touched() {
  local f
  for f in "${changed[@]}"; do [[ "$f" == "$1/"* ]] && return 0; done
  return 1
}
if native_touched apps/ios/ShelvrKit && command -v swift >/dev/null; then
  start "$kit_limit" "ShelvrKit tests" swift test --jobs 3 --package-path apps/ios/ShelvrKit --skip Live
  collect
fi
if native_touched apps/android/kit && [ -x apps/android/gradlew ]; then
  start "$kit_limit" "Android kit tests" apps/android/gradlew -p apps/android :kit:test --quiet --max-workers=3
  collect
fi

settle() { $timed_out || echo "$fingerprint" >"$state/settled"; }

if [ -z "$failures" ] && $timed_out; then
  echo "stop-checks: a check timed out; these files will be checked again at the next stop." >&2
  exit 0
fi

if [ -z "$failures" ]; then
  settle
  echo 0 >"$state/bounces"
  exit 0
fi

failure="$fingerprint $failed_checks"
if { [ ${#others[@]} -gt 0 ] || { $timed_out && [ "$active" != "true" ]; }; } && [ "$failure" = "$(cat "$state/failed" 2>/dev/null)" ]; then
  echo "stop-checks: still failing, and this session's files have not changed; letting Claude stop." >&2
  settle
  exit 0
fi

bounces=$((bounces + 1))
echo "$bounces" >"$state/bounces" || exit 0
echo "$failure" >"$state/failed"
[ "$bounces" -lt "$max_bounces" ] || settle
{
  echo "Checks failed on the files you changed (attempt $bounces of $max_bounces). Fix them before finishing:"
  echo "$failures"
  [ -z "$owner_note" ] || echo "$owner_note"
  if [ ${#others[@]} -gt 0 ]; then
    echo "This session did not change these files, which also differ from main. If one of them causes a failure, leave it alone and say so:"
    printf '%s\n' "${others[@]}" | head -n 20
  fi
} >&2
exit 2
