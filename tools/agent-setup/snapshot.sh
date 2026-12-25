#!/bin/bash
# Freeze the live agent setup into setups/<name>, so a run never reads or changes the real one.
# Usage: tools/agent-setup/snapshot.sh current [git-ref]
# Copy a setup to try a change:  tools/agent-setup/snapshot.sh --copy current next
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(git -C "$here" rev-parse --show-toplevel)

rewrite() { # <env user dir> <old prefix>
  python3 - "$1" "$2" <<'PY'
import pathlib, sys
user, old = pathlib.Path(sys.argv[1]), sys.argv[2]
for name in ("settings.json", "plugins/installed_plugins.json", "plugins/known_marketplaces.json"):
    path = user / name
    text = path.read_text()
    text = text.replace(old + "/", f"{user}/")
    if name == "settings.json":
        text = text.replace("~/.claude/mods", f"{user}/mods")
    path.write_text(text)
PY
}

if [ "$1" = "--copy" ]; then
  from="$here/setups/$2" to="$here/setups/$3"
  [ ! -e "$to" ] || { echo "$to already exists" >&2; exit 1; }
  cp -cR "$from" "$to"
  rm -rf "$to/user/projects" "$to/user/sessions" "$to/user/session-env" "$to/user/shell-snapshots"
  [ ! -d "$to/user" ] || rewrite "$to/user" "$from/user"
  exit 0
fi

env="$here/setups/$1" ref="${2:-HEAD}" live="$HOME/.claude"
[ ! -e "$env/user" ] || { echo "$env/user already exists" >&2; exit 1; }
mkdir -p "$env/user"

cp "$live/CLAUDE.md" "$live/pstack-models.md" "$live/settings.json" "$env/user/"
sed -i '' 's#@~/.claude/pstack-models.md#@pstack-models.md#' "$env/user/CLAUDE.md"
for dir in hooks mods skills plugins; do cp -cR "$live/$dir" "$env/user/$dir"; done
# Many skills are links to ../../.agents/skills, so keep that folder at the same distance.
mkdir -p "$env/.agents" && cp -cR "$HOME/.agents/skills" "$env/.agents/skills"
rewrite "$env/user" "$live"

# A setup from git has everything except this private copy.
[ ! -e "$env/project" ] || { echo "wrote $env/user"; exit 0; }
mkdir -p "$env/project"

(cd "$root" && git archive "$ref" AGENTS.md CLAUDE.md REVIEW.md .agents .husky) | tar -x -C "$env/project"
main=$(dirname "$(git -C "$root" rev-parse --path-format=absolute --git-common-dir)")
mkdir -p "$env/project/.claude"
cp -R "$main/.claude/hooks" "$main/.claude/settings.json" "$env/project/.claude/"
: >"$env/system-append.md"
git -C "$root" rev-parse "$ref" >"$env/base-commit"
echo "wrote $env"
