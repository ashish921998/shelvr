import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const device = `
sleep() { SECONDS=$((SECONDS + $1)); }
swipe() {
  if [[ -f $OUT/popup ]]; then return; fi
  if (($2 < $4)); then rm -f "$OUT/scrolled"; touch "$OUT/popup"; return; fi
  if [[ ! -f $OUT/swiped ]]; then touch "$OUT/swiped" "$OUT/popup"; fi
  touch "$OUT/scrolled"
}
node() { printf '<node resource-id="%s" text="%s" bounds="%s" checked="%s"/>' "$1" "$2" "$3" "$4"; }
screen() {
  local id account=first dark=false hung="Pixel Launcher"
  if [[ -f $OUT/clean && $(<"$OUT/clean") == xx ]]; then touch "$OUT/popup"; fi
  if [[ -f $OUT/dark ]]; then hung=Shelvr; fi
  if [[ -f $OUT/popup ]]; then
    node android:id/alertTitle "$hung isn't responding" "[0,0][2,2]" false
    node android:id/aerr_close "Close app" "[10,10][12,12]" false
    node android:id/aerr_wait Wait "[2,2][4,4]" false
    return
  fi
  printf x >>"$OUT/clean"
  if [[ -f $OUT/again ]]; then account=$SECOND; fi
  if [[ -f $OUT/dark ]]; then dark=true; fi
  if [[ ! -f $OUT/signed-in ]]; then node sign_in_back "" "[0,0][2,2]" false; fi
  node sign_in_anonymous "" "[4,4][6,6]" false
  node open_profile "" "[6,6][8,8]" false
  node appearance_warmDark "" "[8,8][10,10]" "$dark"
  node account_id "$account" "[0,0][2,2]" false
  if [[ -f $OUT/scrolled ]]; then node city_stamps austin "[0,0][2,2]" false; fi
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
      if [[ ! -f $OUT/dark ]]; then return; fi
      if [[ ! -f $OUT/refused ]]; then touch "$OUT/refused"; return 1; fi
      rm -f "$OUT/popup" "$OUT/clean"
      ;;
    "shell input tap 5 5")
      if [[ -f $OUT/signed-in ]]; then touch "$OUT/again"; fi
      touch "$OUT/signed-in"
      ;;
    "shell input tap 11 11") if [[ ! -f $OUT/dark ]]; then rm -f "$OUT/popup" "$OUT/clean"; fi ;;
    "shell input swipe "*) swipe "\${@:4}" ;;
    "shell input tap 7 7") touch "$OUT/popup" ;;
    "shell input tap 9 9") touch "$OUT/dark" "$OUT/popup" ;;
  esac
}
source apps/android/tools/account-checks.sh "$1"
`;

function run(t, second) {
  const dir = mkdtempSync(join(tmpdir(), "account-checks-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = spawnSync("bash", ["-c", device, "fixture", dir], {
    env: {
      ...process.env,
      ANDROID_SERIAL: "emulator-fixture",
      SECOND: second,
    },
    encoding: "utf8",
    timeout: 60000,
  });
  return { ...result, log: readFileSync(join(dir, "checks.log"), "utf8") };
}

test("recurring system pop-ups do not fail the account checks", (t) => {
  const { status, stdout, stderr, log } = run(t, "second");
  assert.equal(status, 0, stdout + stderr);
  assert.match(stdout, /signed in as first\n/);
  assert.match(stdout, /deleting second signed it out\n/);
  assert.match(stderr, /tapping close on a system dialog: Pixel Launcher/);
  assert.match(stdout, /tapping wait on a system dialog: Shelvr/);
  assert.match(log, /tapping close[^]*signed in as first\n/);
});

test("dismissed pop-ups cannot make the same account look different", (t) => {
  const { status, stdout, stderr } = run(t, "first");
  assert.equal(status, 1, stdout + stderr);
  assert.match(
    stdout,
    /FAIL: expected a new account, got 'first' after 'first'\n/,
  );
});
