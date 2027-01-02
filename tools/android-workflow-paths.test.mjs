import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, readdirSync, readlinkSync, unlinkSync } from "node:fs";
import { dirname, join, matchesGlob, relative, resolve } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { createRepo } from "./temp-repo.mjs";

const { on, jobs } = parse(
  readFileSync(".github/workflows/android.yml", "utf8"),
);

function triggerPaths(trigger) {
  const paths = on[trigger]?.paths;
  assert.ok(
    Array.isArray(paths) && paths.length > 0,
    `${trigger} has no paths filter`,
  );
  return paths;
}

function symlinkTargets(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink())
      return [relative(".", resolve(dir, readlinkSync(path)))];
    if (entry.isDirectory() && !["build", ".gradle"].includes(entry.name))
      return symlinkTargets(path);
    return [];
  });
}

test("Android workflow runs when a file it reads through a symlink changes", () => {
  const targets = symlinkTargets("apps/android");
  assert.ok(targets.length > 0);
  for (const trigger of ["pull_request", "push"]) {
    const globs = triggerPaths(trigger);
    const missing = targets.filter(
      (target) => !globs.some((glob) => matchesGlob(target, glob)),
    );
    assert.deepEqual(
      missing,
      [],
      `add these to ${trigger}.paths in .github/workflows/android.yml`,
    );
  }
});

const fixtures = "apps/ios/ShelvrKit/Tests/ShelvrKitTests/Fixtures";

test("Android watches the shared map fixtures and skips Swift-only changes", () => {
  for (const trigger of ["pull_request", "push"]) {
    const paths = triggerPaths(trigger);
    for (const [path, expected] of [
      [fixtures + "/map-places.json", true],
      [fixtures + "/map-parity.json", true],
      [fixtures + "/design-baseline.json", false],
      ["apps/ios/Shelvr/SavedPlacesMap.swift", false],
      ["apps/android/package.json", false],
      ["apps/android/app/src/main/AndroidManifest.xml", true],
    ]) {
      let included = false;
      for (const glob of paths) {
        if (matchesGlob(path, glob.replace(/^!/, "")))
          included = !glob.startsWith("!");
      }
      assert.equal(included, expected, trigger + " " + path);
    }
  }
});

test("emulator scope distinguishes test inputs from runtime changes", (t) => {
  const repo = createRepo("android-scope-");
  t.after(repo.remove);
  const script = jobs.build.steps.find((step) => step.id === "scope")?.run;
  assert.ok(script);
  const outputFile = join(repo.dir, "github-output");
  repo.commit("base");
  for (const [path, run] of [
    [fixtures + "/map-places.json", false],
    ["apps/ios/TestData/city-rules.json", false],
    ["apps/android/kit/src/test/kotlin/Example.kt", false],
    ["apps/android/app/src/main/res/values/copy.xml", true],
    ["apps/android/kit/src/main/kotlin/Example.kt", true],
    ["apps/ios/Shelvr/CityPictures/rome.jpg", true],
    ["apps/ios/Shelvr/OnboardingReels.json", true],
    ["apps/android/tools/map-checks.sh", true],
  ]) {
    repo.commit(path, { [path]: "changed" });
    execFileSync("bash", ["-e", "-c", script], {
      cwd: repo.dir,
      env: { ...process.env, BASE_SHA: "HEAD^", GITHUB_OUTPUT: outputFile },
    });
    const output = readFileSync(outputFile, "utf8");
    unlinkSync(outputFile);
    assert.equal(output.trim(), "emulator=" + run, path);
  }
});

test("Android starts each emulator with its prerequisites and keeps separate evidence", () => {
  const { build, variants, emulator, benchmark } = jobs;
  assert.equal(variants.if, build.if);
  assert.deepEqual(benchmark.needs, ["build", "variants"]);
  assert.equal(emulator.needs, "build");
  assert.equal(emulator.strategy["fail-fast"], false);
  const scripts = Object.fromEntries(
    emulator.strategy.matrix.include.map(({ suite, script }) => [
      suite,
      script,
    ]),
  );
  assert.equal(
    emulator.steps.find((step) => step.with?.script).with.script,
    "${{ matrix.script }}",
  );
  assert.equal(
    emulator.steps.at(-1).with.name,
    "emulator-checks-${{ matrix.suite }}",
  );

  const run = (script, screens = "0") =>
    execFileSync(
      "bash",
      [
        "-eu",
        "-c",
        `
      bash() { echo "\${1##*/} \${*:2}"; }
      adb() { echo "adb $*"; }
      ${script}`,
      ],
      { encoding: "utf8", env: { ...process.env, SCREENS: screens } },
    )
      .trim()
      .split("\n");
  const commands = (script) => run(script).map((line) => line.split(" ")[0]);
  assert.deepEqual(commands(scripts.session), [
    "emulator-checks.sh",
    "locale-screenshots.sh",
    "share-checks.sh",
  ]);
  assert.deepEqual(commands(scripts.library), [
    "library-checks.sh",
    "map-checks.sh",
  ]);
  assert.match(run(scripts.library)[1], / --separate-account$/);
  const light = [
    "adb install -t build/app-debug.apk",
    "account-checks.sh build/emulator-checks/account",
  ];
  assert.deepEqual(run(scripts.account), light);
  assert.deepEqual(run(scripts.account, "1"), [
    ...light,
    "adb shell cmd uimode night yes",
    "account-checks.sh build/emulator-checks/account-dark",
  ]);
});

test("a failed screenshot preserves the remaining emulator diagnostics", (t) => {
  const repo = createRepo("android-failure-");
  t.after(repo.remove);
  const run = spawnSync("bash", ["-s"], {
    encoding: "utf8",
    env: { ...process.env, OUT: repo.dir },
    input: `
      set -euo pipefail
      source apps/android/tools/emulator-ui.sh
      source apps/android/tools/emulator-actions.sh
      source apps/android/tools/map-social-ui.sh
      adb() {
        case "$*" in
          "exec-out screencap -p") echo "capture failed" >&2; return 42 ;;
          "exec-out cat "*) echo '<node resource-id="map_pin"/>' ;;
          "logcat -d") echo "diagnostic log" ;;
        esac
      }
      fail map "pin missing"
    `,
  });
  assert.match(run.stderr, /capture failed/);
  assert.equal(run.status, 1, run.stderr);
  assert.ok(!readdirSync(repo.dir).includes("failure-map.png"));
  assert.match(
    readFileSync(join(repo.dir, "failure-map.xml"), "utf8"),
    /map_pin/,
  );
  assert.match(
    readFileSync(join(repo.dir, "logcat.txt"), "utf8"),
    /diagnostic log/,
  );
  assert.match(run.stderr, /map_pin/);
  assert.doesNotMatch(run.stderr, /screenshot failure-map.png/);
});

test("each fresh emulator waits for backend DNS before clearing app data", (t) => {
  const repo = createRepo("android-dns-");
  t.after(repo.remove);
  for (const suite of ["emulator", "library", "account"]) {
    for (const ready of ["yes", "no"]) {
      const run = spawnSync("bash", ["-s"], {
        encoding: "utf8",
        env: {
          ...process.env,
          BACKEND_HOST: "backend.test",
          ANDROID_SERIAL: "emulator-1234",
          REPLACE_INSTALL: "1",
          READY: ready,
          SUITE: suite,
          OUTPUT: repo.dir,
        },
        input: `
          sleep() { SECONDS=$((SECONDS + 181)); }
          adb() {
            case "$*" in
              *getprop*) echo 1 ;;
              *"pm list packages"*) echo package:app.shelvr.save.preview ;;
              "shell ping -c 1 -W 2 backend.test")
                if [[ "$READY" == yes ]]; then echo "PING backend.test"; else echo "unknown host"; fi ;;
              "shell pm clear "*) echo "cleared" >&2; exit 42 ;;
            esac
          }
          case "$SUITE" in
            account) source apps/android/tools/account-checks.sh "$OUTPUT" ;;
            library) source apps/android/tools/library-checks.sh test.apk "$OUTPUT" ;;
            emulator) source apps/android/tools/emulator-checks.sh test.apk "$OUTPUT" ;;
          esac
        `,
        timeout: 5000,
      });
      if (ready === "yes") {
        assert.equal(run.status, 42, run.stderr);
        assert.match(run.stdout, /resolves backend\.test/);
      } else {
        assert.equal(run.status, 1, run.stderr);
        assert.match(run.stdout, /could not resolve backend\.test/);
        assert.doesNotMatch(run.stderr, /cleared/);
        if (suite === "emulator")
          assert.match(run.stdout, /screenshot failure-dns\.png/);
      }
    }
  }
});
