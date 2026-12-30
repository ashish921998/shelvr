import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const device = `
sleep() { :; }
date() { if [[ -f $OUT/switched ]]; then echo 12:05:00; else echo 12:00:00; fi; }
adb() {
  case "$*" in
    "shell getprop "*) echo 1 ;;
    "shell pm list packages "*) echo package:app.shelvr.save.preview ;;
    "shell input tap 3 3") touch "$OUT/switched" ;;
    "shell am kill "*) touch "$OUT/killed" ;;
    "shell pidof "*) if [[ ! -f $OUT/killed ]]; then echo 123; fi ;;
    "exec-out cat "*)
      local id=first node
      if [[ -f $OUT/switched ]]; then id=$SECOND; fi
      echo '<hierarchy>'
      printf '<node resource-id="account_id" text="%s"/>' "$id"
      echo '<node resource-id="sign_in_anonymous" bounds="[2,2][4,4]"/>'
      echo '<node resource-id="list_invite_link" text="shelvr-preview://list-invite/synthetic"/>'
      for node in tab_toggle trips_links passport list_name list_cities list_create list_join shared_list list_member list_member; do
        echo '<node resource-id="'$node'" bounds="[0,0][2,2]"/>'
      done
      echo '</hierarchy>'
      ;;
  esac
}
source apps/android/tools/social-checks.sh "$1"
`;

function run(t, second) {
  const dir = mkdtempSync(join(tmpdir(), "social-checks-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return spawnSync("bash", ["-c", device, "fixture", dir], {
    env: { ...process.env, ANDROID_SERIAL: "emulator-fixture", SECOND: second },
    encoding: "utf8",
    timeout: 30000,
  });
}

test("different timestamps cannot make the same account look different", (t) => {
  const result = run(t, "first");
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /second sign-in reused/);
});

test("a log message cannot stand in for a missing second ID", (t) => {
  for (const second of ["", "   "]) {
    const result = run(t, second);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /no account_id for the second account/);
  }
});

test("different accounts can complete the social workflow", (t) => {
  const result = run(t, "second");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout + result.stderr, /PASS/);
});
