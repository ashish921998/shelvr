import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const device = `
set -Eeuo pipefail
trap 'echo "ERR trap"' ERR
waited=0
sleep() { waited=$((waited + $1)); }
log() { echo "$*"; }
shot() { echo "screenshot $1"; }
dismiss_system_dialog() { :; }
adb() {
  case "$*" in
    "shell dumpsys input_method")
      if ((waited < 2)); then return 1; fi
      if ((waited >= OPENS_AFTER)); then echo "  mInputShown=true"; else echo "  mInputShown=false"; fi
      ;;
    "shell input text "*) echo "typed \${*:4} after $waited" ;;
  esac
}
source apps/android/tools/session-library-ui.sh
type_text ramen
`;

const type = (opensAfter) =>
  spawnSync("bash", ["-c", device], {
    env: { ...process.env, OPENS_AFTER: String(opensAfter) },
    encoding: "utf8",
    timeout: 30000,
  });

test("text is typed only once the keyboard is open", () => {
  const result = type(6);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "typed ramen after 6\n");
});

test("a keyboard that never opens fails the check without typing", () => {
  const result = type(1000);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /FAIL: the keyboard never opened/);
  assert.match(result.stdout, /screenshot failure-keyboard/);
  assert.doesNotMatch(result.stdout, /typed/);
});
