#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
case "${1-}" in
  backend|web) app="apps/$1" ;;
  *) echo "usage: sh tools/test-workspace.sh backend|web <file> [vitest arguments]" >&2; exit 2 ;;
esac
shift
case "${1-}" in
  -*|/*|../*|*/../*) echo "Pass a test file relative to $app" >&2; exit 2 ;;
esac
if [ ! -f "$app/${1-}" ]; then
  echo "Pass a test file relative to $app" >&2
  exit 2
fi
if [ ! -x node_modules/.bin/vitest ] && [ ! -x "$app/node_modules/.bin/vitest" ]; then
  pnpm install --frozen-lockfile --prefer-offline --ignore-scripts
fi
exec pnpm --dir "$app" exec vitest run "$@"
