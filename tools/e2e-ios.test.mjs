import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  assertLoopback,
  envValue,
  jwtKeys,
  localConvexEnv,
  finishedCase,
  journeyNames,
  missingJourneys,
  pickDevice,
  recordBackend,
  stopAll,
  stopGroup,
  takeLock,
  testSelectors,
} from "./e2e-ios.mjs";

test("the backend must be on 127.0.0.1", () => {
  assert.equal(
    assertLoopback("http://127.0.0.1:3210"),
    "http://127.0.0.1:3210",
  );
  for (const url of [
    "https://amicable-antelope-639.convex.cloud",
    "http://localhost:3210",
    "http://192.168.1.4:3210",
    "http://127.0.0.1.evil.example:3210",
    "not a url",
  ]) {
    assert.throws(() => assertLoopback(url), /127\.0\.0\.1|not a URL/, url);
  }
});

test("an exported E2E_DEVICE wins and the QA simulator is refused", () => {
  const file = "E2E_DEVICE=file-device\nE2E_QA_DEVICE=qa-device\n";
  assert.equal(pickDevice({}, file), "file-device");
  assert.equal(pickDevice({ E2E_DEVICE: "env-device" }, file), "env-device");
  assert.throws(() => pickDevice({}, "E2E_QA_DEVICE=x\n"), /E2E_DEVICE/);
  assert.throws(
    () => pickDevice({ E2E_DEVICE: "qa-device" }, file),
    /final-QA/,
  );
});

test("journey names become -only-testing selectors", () => {
  assert.deepEqual(testSelectors(["--", "SaveLinkJourney"]), [
    "-only-testing:ShelvrUITests/SaveLinkJourney",
  ]);
  assert.deepEqual(testSelectors([]), []);
});

test("env files parse quoted values", () => {
  assert.equal(
    envValue('CONVEX_URL="http://127.0.0.1:3210"\n', "CONVEX_URL"),
    "http://127.0.0.1:3210",
  );
  assert.equal(envValue("A=1\n", "B"), undefined);
});

test("generated auth keys have the shape Convex Auth reads", () => {
  const { privateKey, jwks } = jwtKeys();
  assert.match(
    privateKey,
    /^-----BEGIN PRIVATE KEY----- .* -----END PRIVATE KEY-----$/,
  );
  assert.equal(JSON.parse(jwks).keys[0].use, "sig");
  assert.equal(JSON.parse(jwks).keys[0].kty, "RSA");
});

test("the Convex CLI never sees a cloud deployment", () => {
  const env = localConvexEnv({
    PATH: "/bin",
    CONVEX_DEPLOYMENT: "dev:example-123",
    CONVEX_DEPLOY_KEY: "key",
    CONVEX_SELF_HOSTED_URL: "https://example.com",
    CONVEX_SELF_HOSTED_ADMIN_KEY: "key",
    CONVEX_DEPLOYMENT_TOKEN: "key",
  });
  assert.deepEqual(env, { PATH: "/bin", CONVEX_AGENT_MODE: "anonymous" });
});

test("a requested journey that did not run is reported", () => {
  const ran = new Set();
  for (const line of [
    "Test Case '-[ShelvrUITests.SaveLinkJourney testSavedReelSettles]' passed (40.1 seconds).",
    "Test Case '-[ShelvrUITests.SaveLinkJourney testSavedReelSettles]' started.",
  ]) {
    for (const name of finishedCase(line) ?? []) ran.add(name);
  }
  const selectors = testSelectors([
    "SaveLinkJourney",
    "SaveLinkJourney/testSavedReelSettles",
    "SaveLinkJorney",
  ]);
  assert.deepEqual(missingJourneys(selectors, ran), ["SaveLinkJorney"]);
});

test("a journey that only started is reported as not run", () => {
  const started =
    "Test Case '-[ShelvrUITests.PaywallJourney testGate]' started.";
  assert.equal(finishedCase(started), null);
  assert.deepEqual(
    missingJourneys(testSelectors(["PaywallJourney"]), new Set()),
    ["PaywallJourney"],
  );
});

test("a second run in the same checkout is refused while the first is alive", () => {
  const lock = join(mkdtempSync(join(tmpdir(), "e2e-lock-")), "run.lock");
  writeFileSync(lock, "4242");
  assert.throws(() => takeLock(lock, () => true), /pid 4242/);
  assert.equal(readFileSync(lock, "utf8"), "4242");
});

test("a lock left by a run that died is taken over", () => {
  const lock = join(mkdtempSync(join(tmpdir(), "e2e-lock-")), "run.lock");
  writeFileSync(lock, "4242");
  takeLock(lock, () => false);
  assert.equal(readFileSync(lock, "utf8"), String(process.pid));
});

test("an empty lock file is treated as left by a dead run", () => {
  const lock = join(mkdtempSync(join(tmpdir(), "e2e-lock-")), "run.lock");
  writeFileSync(lock, "");
  takeLock(lock, () => true);
  assert.equal(readFileSync(lock, "utf8"), String(process.pid));
});

test("a backend left running by a killed run blocks the next run", () => {
  const lock = join(mkdtempSync(join(tmpdir(), "e2e-lock-")), "run.lock");
  writeFileSync(lock, "4242 4343");
  const alive = (pid) => pid === -4343;
  assert.throws(() => takeLock(lock, alive, 0), /kill -TERM -4343/);
  assert.equal(readFileSync(lock, "utf8"), "4242 4343");
});

test("a backend that is still shutting down is waited for", () => {
  const lock = join(mkdtempSync(join(tmpdir(), "e2e-lock-")), "run.lock");
  writeFileSync(lock, "4242 4343");
  let checks = 0;
  takeLock(lock, (pid) => pid === -4343 && ++checks < 3, 5_000);
  assert.equal(readFileSync(lock, "utf8"), String(process.pid));
});

test("recording the backend replaces the lock record whole", () => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-lock-"));
  const lock = join(dir, "run.lock");
  writeFileSync(lock, String(process.pid));
  const before = statSync(lock).ino;
  recordBackend(lock, 4343);
  assert.notEqual(statSync(lock).ino, before);
  assert.equal(readFileSync(lock, "utf8"), `${process.pid} 4343`);
  assert.deepEqual(readdirSync(dir), ["run.lock"]);
});

test("stopping a backend waits for it and kills one that ignores SIGTERM", async () => {
  const backend = spawn(
    process.execPath,
    [
      "-e",
      'process.on("SIGTERM", () => {}); console.log("ready"); setInterval(() => {}, 1000);',
    ],
    { detached: true, stdio: ["ignore", "pipe", "ignore"] },
  );
  await new Promise((done) => backend.stdout.once("data", done));
  await stopGroup(backend.pid, 300);
  assert.equal(backend.signalCode, "SIGKILL");
  assert.throws(() => process.kill(-backend.pid, 0), { code: "ESRCH" });
});

test("stopping a backend that exits on SIGTERM returns as soon as it is gone", async () => {
  const backend = spawn(
    process.execPath,
    ["-e", "setInterval(() => {}, 1000);"],
    {
      detached: true,
      stdio: "ignore",
    },
  );
  await new Promise((done) => setTimeout(done, 300));
  const started = Date.now();
  await stopGroup(backend.pid, 10_000);
  assert.ok(Date.now() - started < 2_000);
  assert.equal(backend.signalCode, "SIGTERM");
});

test("stopping refuses a group number that would signal other processes", async () => {
  for (const group of [0, 1, -5, Number.NaN]) {
    await assert.rejects(stopGroup(group, 0), RangeError);
  }
});

test("an interrupted run stops every tracked group, even one that ignores SIGTERM", async () => {
  const start = (code) => {
    const child = spawn(process.execPath, ["-e", code], {
      detached: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return new Promise((done) => child.stdout.once("data", () => done(child)));
  };
  const stubborn = await start(
    'process.on("SIGTERM", () => {}); console.log("ready"); setInterval(() => {}, 1000);',
  );
  const polite = await start(
    'console.log("ready"); setInterval(() => {}, 1000);',
  );
  await stopAll(new Set([stubborn.pid, polite.pid]), 300);
  assert.equal(stubborn.signalCode, "SIGKILL");
  assert.equal(polite.signalCode, "SIGTERM");
});

const requiredJourneys = [
  "DeleteAccountJourney",
  "PaywallJourney",
  "PlanDateJourney",
  "SaveLinkJourney",
  "ShareListJourney",
  "SignInJourney",
];

test("default runs require the original six even after deletion and add new journeys", () => {
  const dir = mkdtempSync(join(tmpdir(), "journeys-"));
  writeFileSync(join(dir, "ExtraJourney.swift"), "");
  writeFileSync(join(dir, "Helpers.swift"), "");
  assert.deepEqual(
    journeyNames(dir),
    [...requiredJourneys, "ExtraJourney"].sort(),
  );
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "journey-run-"));
  const work = join(root, "apps/ios/build/e2e");
  const bin = join(root, "node_modules/.bin");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of [
    bin,
    work,
    join(root, "apps/backend/convex"),
    join(root, "apps/ios/ShelvrUITests"),
    join(root, "apps/ios/Config"),
  ])
    mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, "apps/backend/convex/feature.ts"), "");
  writeFileSync(join(root, "apps/backend/convex/feature.test.ts"), "");
  mkdirSync(join(root, "tools"));
  for (const file of ["main-module.mjs", "e2e-ios.mjs"])
    copyFileSync(new URL(file, import.meta.url), join(root, "tools", file));
  const stub = (name, body) =>
    writeFileSync(join(bin, name), "#!/bin/sh\n" + body + "\n", {
      mode: 0o755,
    });
  stub("ps", "exit 0");
  stub(
    "xcrun",
    `
    if [ "$2" = list ]; then
      echo "$DEVICES"
    else
      cd apps/ios/build/e2e
      echo "$*" >> device-commands
      echo $$ > boot.pid
      if [ "$BOOT" = block ]; then exec sleep 60; fi
      if [ "$BOOT" = overlap ] || [ "$BOOT" = fail ]; then
        for i in $(seq 1 200); do
          if grep -q listening convex.log 2>/dev/null; then break; fi
          sleep 0.05
        done
        [ -f backend.pid ] && [ "$BOOT" = overlap ] || exit 1
      fi
      if [ "$BOOT" = slow ]; then
        for i in $(seq 1 200); do
          if [ -f backend.pid ] && ! kill -0 "$(cat backend.pid)" 2>/dev/null; then break; fi
          sleep 0.05
        done
        [ -f backend.pid ] && ! kill -0 "$(cat backend.pid)" 2>/dev/null || exit 1
      fi
      touch booted
    fi`,
  );
  stub("../../apps/ios/Config/prepare-billing.sh", "exit 0");
  stub(
    "convex",
    `
    if [ "$1" = "$BLOCK" ]; then
      echo $$ > ../waiting
      exec sleep 60
    fi
    if [ "$1" = env ]; then
      [ ! -e convex/feature.ts ] || exit 1
      [ "$*" = "env set --force" ] || exit 1
      echo called >> ../env-calls
      cut -d= -f1 >> ../names
      if [ "$FAIL_ENV" = true ]; then exit 1; fi
    elif [ "$2" = "--once" ]; then
      [ -d convex ] && [ ! -e convex/feature.ts ] || exit 1
      echo CONVEX_URL=http://127.0.0.1:3210 > .env.local
    elif [ "$1" = dev ]; then
      [ -f convex/feature.ts ] && [ ! -e convex/feature.test.ts ] || exit 1
      echo $$ > ../backend.pid
      printf "Convex functions "
      sleep 0.05
      echo ready
      echo "listening" >&2
      if [ "$BOOT" = slow ]; then
        sleep 1.3
        exit 1
      fi
      exec sleep 60
    fi`,
  );
  stub(
    "xcodebuild",
    `if [ "$BOOT" = xcode ]; then
      test ! -f apps/ios/build/e2e/device-commands || exit 1
      grep -q listening apps/ios/build/e2e/convex.log || exit 1
    else
      test -f apps/ios/build/e2e/booted || exit 1
    fi
    echo "$*" > apps/ios/build/e2e/args
    echo "building" >&2
    printf "%s\\n" "$CASES"`,
  );
  const run = (env, ...args) => {
    const child = spawn(
      process.execPath,
      [join(root, "tools", "e2e-ios.mjs"), ...args],
      {
        cwd: root,
        env: {
          ...process.env,
          PATH: bin + ":" + process.env.PATH,
          E2E_DEVICE: "fake-device",
          DEVICES: JSON.stringify({
            devices: { ios: [{ udid: "fake-device", state: "Booted" }] },
          }),
          ...env,
        },
      },
    );
    let output = "";
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    const result = once(child, "close").then(([code]) => ({ code, output }));
    t.after(() => {
      if (child.exitCode === null && !child.signalCode) child.kill();
    });
    return { child, result };
  };
  return { run, work };
}

test("local journeys leave another session's simulator alone", async (t) => {
  const { work, run } = fixture(t);
  for (const state of ["Booted", "Booting"]) {
    const devices = {
      ios: [{ udid: "fake-device", state: "Shutdown" }],
      older: [{ udid: "busy-device", state }],
    };
    const result = await run({
      CI: "false",
      DEVICES: JSON.stringify({ devices }),
    }).result;
    assert.equal(result.code, 1);
    assert.match(result.output, /busy-device is active/);
    assert.ok(!existsSync(join(work, "device-commands")));
    assert.ok(!existsSync(join(work, "backend.pid")));
  }
});

for (const phase of ["dev", "env"]) {
  test(`parent SIGTERM stops the active Convex ${phase} group and releases the checkout`, async (t) => {
    const { work, run } = fixture(t);
    const { child, result } = run({ BLOCK: phase });
    const waiting = join(work, "waiting");
    for (let i = 0; i < 200 && !existsSync(waiting); i++) await delay(50);
    const pid = Number(readFileSync(waiting, "utf8"));
    const second = await run({}).result;
    assert.equal(second.code, 1);
    assert.match(second.output, /Another e2e run/);
    assert.doesNotThrow(() => process.kill(pid, 0));
    child.kill("SIGTERM");
    assert.equal((await result).code, 130);
    assert.throws(() => process.kill(-pid, 0), { code: "ESRCH" });
    assert.equal(existsSync(join(work, "run.lock")), false);
  });
}

test("a successful xcodebuild exit cannot hide a skipped journey or a failed log write", async (t) => {
  const { work, run } = fixture(t);
  const cases = requiredJourneys.map(
    (name) =>
      `Test Case '-[ShelvrUITests.${name} testFlow]' passed (1 second).`,
  );
  const skipped = await run({
    CI: "true",
    BOOT: "overlap",
    CASES: cases.join("\n").replace("passed", "skipped"),
  }).result;
  assert.equal(skipped.code, 1);
  assert.match(skipped.output, /DeleteAccountJourney/);
  const ciArgs = readFileSync(join(work, "args"), "utf8");
  assert.doesNotMatch(ciArgs, / -jobs /);
  assert.match(ciArgs, /-onlyUsePackageVersionsFromResolvedFile/);
  assert.match(ciArgs, /COMPILER_INDEX_STORE_ENABLE=NO/);
  const passed = await run({ CASES: cases.join("\n"), CI: "0" }).result;
  assert.equal(passed.code, 0, passed.output);
  const localArgs = readFileSync(join(work, "args"), "utf8");
  assert.match(localArgs, / -jobs 3 /);
  assert.doesNotMatch(
    localArgs,
    /-onlyUsePackageVersions|COMPILER_INDEX_STORE/,
  );
  assert.deepEqual(
    readFileSync(join(work, "device-commands"), "utf8").trim().split("\n"),
    ["simctl bootstatus fake-device -b", "simctl bootstatus fake-device -b"],
  );
  const buildLog = readFileSync(join(work, "xcodebuild.log"), "utf8");
  assert.ok(buildLog.includes("building"));
  assert.ok(buildLog.includes(cases[0]));
  assert.ok(!buildLog.includes("skipped"));
  rmSync(join(work, "xcodebuild.log"));
  mkdirSync(join(work, "xcodebuild.log"));
  const failed = await run({ CASES: cases.join("\n") }).result;
  assert.equal(failed.code, 1);
  assert.match(failed.output, /Could not write/);
  assert.throws(
    () =>
      process.kill(-Number(readFileSync(join(work, "backend.pid"), "utf8")), 0),
    { code: "ESRCH" },
  );
});

for (const ci of [true, false]) {
  test(`serving in ${ci ? "CI" : "local mode"} waits for a full boot and keeps logs through SIGTERM`, async (t) => {
    const { work, run } = fixture(t);
    const { child, result } = run(
      {
        CI: String(ci),
        DEVICES: JSON.stringify({
          devices: { ios: [{ udid: "fake-device", state: "Shutdown" }] },
        }),
      },
      "--serve",
    );
    const path = join(work, "convex.log");
    for (let i = 0; i < 100; i++) {
      if (existsSync(path) && readFileSync(path, "utf8").includes("listening"))
        break;
      await delay(50);
    }
    const live =
      existsSync(path) && readFileSync(path, "utf8").includes("listening");
    child.kill("SIGTERM");
    assert.equal((await result).code, 0);
    assert.ok(live);
    assert.equal(
      readFileSync(join(work, "device-commands"), "utf8"),
      "simctl bootstatus fake-device -b\n",
    );
    assert.match(readFileSync(path, "utf8"), /Convex functions ready/);
    assert.match(readFileSync(path, "utf8"), /listening/);
  });
}

test("a competing process cannot replace the owner during stale recovery", () => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-lock-"));
  const path = join(dir, "run.lock");
  writeFileSync(path, "4242");
  const runner = new URL("./e2e-ios.mjs", import.meta.url).href;
  takeLock(path, () => {
    const rival = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import {takeLock} from ${JSON.stringify(runner)}; takeLock(process.argv[1],()=>false)`,
        path,
      ],
      { encoding: "utf8" },
    );
    assert.equal(rival.status, 1);
    assert.match(rival.stderr, /Another e2e run/);
    assert.equal(readFileSync(path, "utf8"), "4242");
    return false;
  });
  assert.equal(readFileSync(path, "utf8"), String(process.pid));
});

test("CI configures the empty project once and lets Xcode launch the selected fresh simulator", async (t) => {
  const { work, run } = fixture(t);
  const cases = requiredJourneys.map(
    (name) =>
      `Test Case '-[ShelvrUITests.${name} testFlow]' passed (1 second).`,
  );
  const result = await run({
    CI: "true",
    BOOT: "xcode",
    DEVICES: JSON.stringify({
      devices: { ios: [{ udid: "fake-device", state: "Shutdown" }] },
    }),
    CASES: cases.join("\n"),
  }).result;
  assert.equal(result.code, 0, result.output);
  assert.ok(!existsSync(join(work, "device-commands")));
  assert.match(
    readFileSync(join(work, "args"), "utf8"),
    /-destination platform=iOS Simulator,id=fake-device/,
  );
  assert.equal(readFileSync(join(work, "env-calls"), "utf8"), "called\n");
  assert.deepEqual(
    readFileSync(join(work, "names"), "utf8").trim().split("\n"),
    [
      "GOOGLE_GENERATIVE_AI_API_KEY",
      "AUTH_ENABLE_ANONYMOUS",
      "E2E_FAKE_AI",
      "JWT_PRIVATE_KEY",
      "JWKS",
    ],
  );
});

for (const [phase, options, pidFile, message] of [
  ["boot", { BOOT: "fail" }, "backend.pid", /Could not boot/],
  [
    "configuration",
    { BOOT: "block", FAIL_ENV: "true" },
    "boot.pid",
    /Could not configure/,
  ],
]) {
  test(`a CI ${phase} failure stops the other process before tests start`, async (t) => {
    const { work, run } = fixture(t);
    const result = await run({ CI: "true", ...options }).result;
    assert.equal(result.code, 1);
    assert.match(result.output, message);
    const pid = Number(readFileSync(join(work, pidFile), "utf8"));
    assert.throws(() => process.kill(-pid, 0), { code: "ESRCH" });
    assert.ok(!existsSync(join(work, "args")));
    assert.ok(!existsSync(join(work, "run.lock")));
  });
}

test("an interrupted CI launch stops both process groups", async (t) => {
  const { work, run } = fixture(t);
  const { child, result } = run({ CI: "true", BOOT: "block", BLOCK: "dev" });
  const files = ["waiting", "boot.pid"].map((file) => join(work, file));
  for (let i = 0; i < 200 && !files.every((file) => existsSync(file)); i++)
    await delay(50);
  const groups = files.map((file) => Number(readFileSync(file, "utf8")));
  child.kill("SIGTERM");
  assert.equal((await result).code, 130);
  for (const pid of groups)
    assert.throws(() => process.kill(-pid, 0), { code: "ESRCH" });
  assert.ok(!existsSync(join(work, "run.lock")));
});

test("the backend must still be running when the simulator finishes booting", async (t) => {
  const { work, run } = fixture(t);
  const result = await run({ CI: "true", BOOT: "slow" }).result;
  assert.equal(result.code, 1);
  assert.match(result.output, /backend exited during startup/);
  assert.ok(!existsSync(join(work, "args")));
  assert.ok(!existsSync(join(work, "run.lock")));
});
