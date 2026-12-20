#!/usr/bin/env bash
# Stop hook: lint, typecheck and related tests for changed backend/web files.
# Exit 2 sends Claude back to fix; any other non-zero exit is treated as a broken hook and ignored.
set -uo pipefail

input=$(cat)
session=$(jq -r '.session_id // "none"' <<<"$input")
active=$(jq -r '.stop_hook_active // false' <<<"$input")
max_bounces=3

root=$(git -C "${CLAUDE_PROJECT_DIR:-$PWD}" rev-parse --show-toplevel 2>/dev/null) || exit 0
cd "$root" || exit 0
state="${TMPDIR:-/tmp}/shelvr-stop-hook-$session"
mkdir -p "$state"

# A stop the user's turn caused (not this hook) starts a fresh run of bounces.
[ "$active" = "true" ] || echo 0 >"$state/bounces"
bounces=$(cat "$state/bounces" 2>/dev/null || echo 0)

changed=$({ git diff --name-only HEAD; git ls-files --others --exclude-standard; } \
  | sort -u | grep -E '^apps/(backend|web)/.*\.(ts|tsx|js|mjs)$' | grep -v '/_generated/' \
  | while IFS= read -r f; do [ -f "$f" ] && echo "$f"; done)
[ -n "$changed" ] || exit 0

fingerprint=$(echo "$changed" | tr '\n' '\0' | xargs -0 shasum | shasum | cut -d' ' -f1)
[ "$fingerprint" = "$(cat "$state/passed" 2>/dev/null)" ] && exit 0

if [ "$bounces" -ge "$max_bounces" ]; then
  echo "stop-checks: still failing after $max_bounces fix attempts; letting Claude stop." >&2
  echo 0 >"$state/bounces"
  exit 0
fi

failures=""
run() {
  local label=$1; shift
  local out
  if ! out=$(timeout 50 "$@" 2>&1); then
    failures+=$'\n'"### $label failed: $*"$'\n'"$(tail -n 60 <<<"$out")"$'\n'
  fi
}

for app in backend web; do
  files=$(grep "^apps/$app/" <<<"$changed" | sed "s#^apps/$app/##")
  [ -n "$files" ] || continue
  # shellcheck disable=SC2086
  set -- $files
  run "$app lint" pnpm --dir "apps/$app" exec eslint --max-warnings 0 --no-warn-ignored "$@"
  run "$app typecheck" pnpm --dir "apps/$app" exec tsc --noEmit
  run "$app tests" pnpm --dir "apps/$app" exec vitest related --run --passWithNoTests "$@"
done

if [ -z "$failures" ]; then
  echo "$fingerprint" >"$state/passed"
  echo 0 >"$state/bounces"
  exit 0
fi

echo $((bounces + 1)) >"$state/bounces"
{
  echo "Checks failed on the files you changed (attempt $((bounces + 1)) of $max_bounces). Fix them before finishing:"
  echo "$failures"
} >&2
exit 2
