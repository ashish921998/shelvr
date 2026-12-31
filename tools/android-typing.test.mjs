import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const device = `
set -Eeuo pipefail
trap 'echo "ERR trap"' ERR
waited=0
sleep() { waited=$((waited + $1)); }
log() { echo "$*"; }
shot() { echo "screenshot $1"; return "$SHOT_STATUS"; }
dismiss_system_dialog() { :; }
adb() {
  case "$*" in
    "shell dumpsys input_method")
      if ((waited < 2)); then return 1; fi
      if ((waited >= OPENS_AFTER)); then echo "  mInputShown=true"; else echo "  mInputShown=false"; fi
      ;;
    "logcat -d") echo "FATAL EXCEPTION" ;;
    "shell input text "*) echo "typed \${*:4} after $waited" ;;
  esac
}
source apps/android/tools/session-library-ui.sh
type_text ramen
`;

function type(t, opensAfter, shotStatus = 0) {
  const dir = mkdtempSync(join(tmpdir(), "typing-checks-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = spawnSync("bash", ["-c", device], {
    env: {
      ...process.env,
      OUT: dir,
      OPENS_AFTER: String(opensAfter),
      SHOT_STATUS: String(shotStatus),
    },
    encoding: "utf8",
    timeout: 30000,
  });
  return { ...result, dir };
}

test("text is typed only once the keyboard is open", (t) => {
  const result = type(t, 6);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "typed ramen after 6\n");
});

for (const [name, shotStatus] of [
  ["works", 0],
  ["fails", 1],
]) {
  test(`a keyboard that never opens fails the check when the screenshot ${name}`, (t) => {
    const result = type(t, 1000, shotStatus);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /FAIL: the keyboard never opened/);
    assert.match(result.stdout, /screenshot failure-keyboard/);
    assert.doesNotMatch(result.stdout, /typed/);
    assert.match(
      readFileSync(join(result.dir, "logcat.txt"), "utf8"),
      /FATAL EXCEPTION/,
    );
  });
}
