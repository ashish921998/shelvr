#!/usr/bin/env bash
# Exit 2 sends Claude back to fix; any other non-zero exit is treated as a broken hook and ignored.
set -uo pipefail

command -v jq >/dev/null && command -v timeout >/dev/null || exit 0
input=$(cat)
session=$(jq -r '.session_id // "none"' <<<"$input")
active=$(jq -r '.stop_hook_active // false' <<<"$input")
transcript=$(jq -r '.transcript_path // ""' <<<"$input")
max_bounces=3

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
changed=()
while IFS= read -r -d '' f; do
  [[ "$f" =~ $app_path && "$f" != */_generated/* && "$f" != *.md ]] && changed+=("$f")
done < <({
  git diff -z --no-renames --name-only "$baseline"
  git ls-files -z --others --exclude-standard
} | sort -zu)
[ ${#changed[@]} -gt 0 ] || exit 0

# Sessions can share a checkout, and git cannot say which one changed a file. The transcript can.
own_indexes() {
  local times
  times=$(perl -e 'print "[", join(",", map { my @s = stat $_; @s ? "[$s[9],$s[10]]" : "[]" } @ARGV), "]"' -- "${changed[@]}") || return 1
  {
    cat "$transcript"
    find "${transcript%.jsonl}/subagents" -name '*.jsonl' -exec cat {} + 2>/dev/null || true
  } | { grep -E '"type":"tool_(use|result)"' || true; } |
    jq -nRr --arg root "$root" --arg dir "${CLAUDE_PROJECT_DIR:-$root}" --argjson times "$times" '
      def seconds: sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601;
      reduce (inputs | fromjson? | .timestamp as $at | .message.content | arrays[] | objects | . + {at: $at}) as $e
        ({edited: {}, runs: {}};
          if $e.type == "tool_use" and ($e.name | IN("Edit", "Write", "MultiEdit", "NotebookEdit")) then
            .edited[$e.input.file_path // $e.input.notebook_path // ""] = true
          elif $e.type == "tool_use" and $e.name == "Bash" and $e.at then
            .runs[$e.id] = {
              from: ($e.at | seconds),
              command: ($e.input.command // ""),
              background: ($e.input.run_in_background == true)
            }
          elif $e.type == "tool_result" and $e.at and .runs[$e.tool_use_id].background == false then
            .runs[$e.tool_use_id].to = ($e.at | seconds) + 1
          else . end)
      | .edited as $edited
      | [.runs[]] as $runs
      | $ARGS.positional
      | to_entries[]
      | .key as $i
      | .value as $file
      | ($file | split("/")) as $parts
      | [$runs[] | select(.command | contains($parts[-1]))] as $naming
      | select(
          $edited[$root + "/" + $file] or $edited[$dir + "/" + $file]
          or if $times[$i] == [] then
              any($naming[].command; contains($parts[-2:] | join("/")) and test("\\b(rm|mv|unlink|trash)\\b"))
            else
              ($naming | length > 0)
              and any(($naming + [$runs[] | select(.command | test("git commit|prettier|format|--fix|--write"))])[];
                . as $run | any($times[$i][]; $run.from <= . and . <= ($run.to // now)))
            end)
      | $i' --args "${changed[@]}"
}
others=()
if [ -r "$transcript" ] && own=$(own_indexes); then
  mine=()
  for i in "${!changed[@]}"; do
    if grep -qx "$i" <<<"$own"; then mine+=("${changed[i]}"); else others+=("${changed[i]}"); fi
  done
  [ ${#mine[@]} -gt 0 ] || exit 0
  changed=("${mine[@]}")
fi

existing=()
present=()
for f in "${changed[@]}"; do
  if [ -f "$f" ]; then
    existing+=("$f")
    present+=(1)
  else
    present+=(0)
  fi
done
hashes=()
if [ ${#existing[@]} -gt 0 ]; then
  while IFS= read -r h; do hashes+=("$h"); done < <(git hash-object -- "${existing[@]}")
  [ ${#hashes[@]} -eq ${#existing[@]} ] || exit 0
fi

fingerprint=$(
  {
    printf 'pnpm-lock.yaml\0%s\n' "$(git hash-object -- pnpm-lock.yaml 2>/dev/null)"
    i=0
    for j in "${!changed[@]}"; do
      if [ "${present[j]}" = 1 ]; then
        printf '%s\0%s\n' "${changed[j]}" "${hashes[i]}"
        i=$((i + 1))
      else
        printf '%s\0deleted\n' "${changed[j]}"
      fi
    done
  } | git hash-object --stdin
) || exit 0
[ "$fingerprint" = "$(cat "$state/settled" 2>/dev/null)" ] && exit 0
if [ ${#others[@]} -gt 0 ] && [ "$fingerprint" = "$(cat "$state/failed" 2>/dev/null)" ]; then
  echo "stop-checks: still failing with no change from this session; letting Claude stop." >&2
  echo "$fingerprint" >"$state/settled"
  exit 0
fi

if [ "$bounces" -ge "$max_bounces" ]; then
  echo "stop-checks: still failing after $max_bounces fix attempts; letting Claude stop." >&2
  [ "$fingerprint" = "$(cat "$state/failed" 2>/dev/null)" ] && echo "$fingerprint" >"$state/settled"
  exit 0
fi

failures=""
timed_out=false
logs=$(mktemp -d) || exit 0
trap 'rm -rf "$logs"' EXIT
checks=()
start() {
  local n=${#checks[@]} label=$1
  shift
  checks+=("$label failed: $*")
  {
    timeout "$limit" "$@" >"$logs/$n.log" 2>&1
    echo $? >"$logs/$n.status"
  } &
}
collect() {
  local n status
  [ ${#checks[@]} -gt 0 ] || return 0
  wait
  for n in "${!checks[@]}"; do
    status=$(cat "$logs/$n.status" 2>/dev/null || echo 124)
    if [ "$status" -eq 124 ]; then
      timed_out=true
    elif [ "$status" -ne 0 ]; then
      failures+=$'\n'"### ${checks[n]}"$'\n'"$(tail -n 60 "$logs/$n.log")"$'\n'
    fi
  done
  checks=()
}

limit=90
for app in backend web; do
  touched=false
  files=()
  for f in "${changed[@]}"; do
    [[ "$f" == "apps/$app/"* ]] || continue
    touched=true
    [ -f "$f" ] && [[ "$f" =~ $code_file ]] && files+=("./${f#"apps/$app/"}")
  done
  $touched || continue
  start "$app typecheck" pnpm --dir "apps/$app" exec tsc --noEmit
  [ ${#files[@]} -gt 0 ] || continue
  start "$app lint" pnpm --dir "apps/$app" exec eslint --max-warnings 0 --no-warn-ignored "${files[@]}"
  start "$app tests" pnpm --dir "apps/$app" exec vitest related --run --passWithNoTests "${files[@]}"
done
collect

limit=150
native_touched() {
  local f
  for f in "${changed[@]}"; do [[ "$f" == "$1/"* ]] && return 0; done
  return 1
}
if native_touched apps/ios/ShelvrKit && command -v swift >/dev/null; then
  start "ShelvrKit tests" swift test --package-path apps/ios/ShelvrKit --skip Live
  collect
fi
if native_touched apps/android/kit && [ -x apps/android/gradlew ]; then
  start "Android kit tests" apps/android/gradlew -p apps/android :kit:test --quiet
  collect
fi

if [ -z "$failures" ] && $timed_out; then
  echo "stop-checks: a check timed out; these files will be checked again at the next stop." >&2
  exit 0
fi

if [ -z "$failures" ]; then
  echo "$fingerprint" >"$state/settled"
  echo 0 >"$state/bounces"
  exit 0
fi

echo $((bounces + 1)) >"$state/bounces"
echo "$fingerprint" >"$state/failed"
{
  echo "Checks failed on the files you changed (attempt $((bounces + 1)) of $max_bounces). Fix them before finishing:"
  echo "$failures"
  if [ ${#others[@]} -gt 0 ]; then
    echo "This session did not change these files, which also differ from main. If one of them causes a failure, leave it alone and say so:"
    printf '%s\n' "${others[@]}" | head -n 20
  fi
} >&2
exit 2
