import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const device = `
sleep() { SECONDS=$((SECONDS + $1)); }
popup() { rm -f "$OUT/refused"; touch "$OUT/popup"; }
node() { printf '<node resource-id="%s" text="%s" bounds="%s" checked="%s"/>' "$1" "$2" "$3" "$4"; }
screen() {
  local id account=first dark=false
  if [[ -f $OUT/popup ]]; then node android:id/aerr_wait Wait "[2,2][4,4]" false; return; fi
  if [[ -f $OUT/again ]]; then account=$SECOND; fi
  if [[ -f $OUT/dark ]]; then dark=true; fi
  if [[ ! -f $OUT/signed-in ]]; then node sign_in_back "" "[0,0][2,2]" false; fi
  node sign_in_anonymous "" "[4,4][6,6]" false
  node open_profile "" "[6,6][8,8]" false
  node appearance_warmDark "" "[8,8][10,10]" "$dark"
  node account_id "$account" "[0,0][2,2]" false
  node city_stamps austin "[0,0][2,2]" false
  for id in map_tab tab_toggle recent_save sign_out open_settings \\
    onboarding_{opener,saved_count,goal,been_cities,progress_chart,city,city_echo,aha_share,first_save,aha_spots,carousel,notification_ask,continue,skip} \\
    choice_Few choice_date city_austin share_guide_{0,1,next,shelvr} \\
    open_invite open_redeem invite_{sheet,code,slots} delete_account{,_confirm}; do
    node "$id" "" "[0,0][2,2]" false
  done
}
adb() {
  case "$*" in
    "shell getprop "*) echo 1 ;;
    "shell pm list packages "*) echo package:app.shelvr.save.preview ;;
    "shell ping "*) echo PING ;;
    "exec-out cat "*) echo "<hierarchy>$(screen)</hierarchy>" ;;
    "shell input tap 3 3")
      if [[ $FLAKY == 1 && ! -f $OUT/refused ]]; then touch "$OUT/refused"; return 1; fi
      rm -f "$OUT/popup"
      ;;
    "shell input tap 5 5")
      if [[ -f $OUT/signed-in ]]; then touch "$OUT/again"; fi
      touch "$OUT/signed-in"
      ;;
    "shell input tap 7 7" | "shell input swipe "*) popup ;;
    "shell input tap 9 9") touch "$OUT/dark"; popup ;;
  esac
}
source apps/android/tools/account-checks.sh "$1"
`;

function run(t, { second = "second", flaky = "0" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "account-checks-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = spawnSync("bash", ["-c", device, "fixture", dir], {
    env: {
      ...process.env,
      ANDROID_SERIAL: "emulator-fixture",
      SECOND: second,
      FLAKY: flaky,
    },
    encoding: "utf8",
    timeout: 60000,
  });
  return { ...result, log: readFileSync(join(dir, "checks.log"), "utf8") };
}

test("system pop-ups over Profile and Settings do not fail the account checks", (t) => {
  const { status, stdout, stderr, log } = run(t);
  assert.equal(status, 0, stdout + stderr);
  assert.match(stdout, /signed in as first\n/);
  assert.match(stdout, /deleting second signed it out\n/);
  assert.match(stderr, /dismissing a system/);
  assert.match(log, /dismissing a system[^]*signed in as first\n/);
});

test("dismissed pop-ups cannot make the same account look different", (t) => {
  const { status, stdout, stderr } = run(t, { second: "first" });
  assert.equal(status, 1, stdout + stderr);
  assert.match(
    stdout,
    /FAIL: expected a new account, got 'first' after 'first'\n/,
  );
});

test("a refused tap on a pop-up is retried", (t) => {
  const { status, stdout, stderr } = run(t, { flaky: "1" });
  assert.equal(status, 0, stdout + stderr);
});
