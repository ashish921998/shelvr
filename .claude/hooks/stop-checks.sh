#!/usr/bin/env bash
# Exit 2 sends Claude back to fix; any other non-zero exit is treated as a broken hook and ignored.
set -uo pipefail

command -v jq >/dev/null && command -v timeout >/dev/null || exit 0
input=$(cat)
session=$(jq -r '.session_id // "none"' <<<"$input")
active=$(jq -r '.stop_hook_active // false' <<<"$input")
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
app_path='^apps/(backend|web)/'
code_file='\.(ts|tsx|js|mjs)$'
changed=()
while IFS= read -r -d '' f; do
  [[ "$f" =~ $app_path && "$f" != */_generated/* && "$f" != *.md ]] && changed+=("$f")
done < <({
  git diff -z --no-renames --name-only "$baseline"
  git ls-files -z --others --exclude-standard
} | sort -zu)
[ ${#changed[@]} -gt 0 ] || exit 0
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

if [ "$bounces" -ge "$max_bounces" ]; then
  echo "stop-checks: still failing after $max_bounces fix attempts; letting Claude stop." >&2
  [ "$fingerprint" = "$(cat "$state/failed" 2>/dev/null)" ] && echo "$fingerprint" >"$state/settled"
  exit 0
fi

failures=""
timed_out=false
run() {
  local label=$1 out status
  shift
  out=$(timeout 25 "$@" 2>&1)
  status=$?
  if [ "$status" -eq 124 ]; then
    timed_out=true
    return
  fi
  [ "$status" -eq 0 ] && return
  failures+=$'\n'"### $label failed: $*"$'\n'"$(tail -n 60 <<<"$out")"$'\n'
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
  run "$app typecheck" pnpm --dir "apps/$app" exec tsc --noEmit
  [ ${#files[@]} -gt 0 ] || continue
  run "$app lint" pnpm --dir "apps/$app" exec eslint --max-warnings 0 --no-warn-ignored "${files[@]}"
  run "$app tests" pnpm --dir "apps/$app" exec vitest related --run --passWithNoTests "${files[@]}"
done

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
} >&2
exit 2
