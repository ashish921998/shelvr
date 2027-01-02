import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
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
import { tempDir } from "./temp-repo.mjs";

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

test("a second run in the same checkout is refused while the first is alive", (t) => {
  const lock = join(tempDir(t, "e2e-lock-"), "run.lock");
  writeFileSync(lock, "4242");
  assert.throws(() => takeLock(lock, () => true), /pid 4242/);
  assert.equal(readFileSync(lock, "utf8"), "4242");
});

test("a lock left by a run that died is taken over", (t) => {
  const lock = join(tempDir(t, "e2e-lock-"), "run.lock");
  writeFileSync(lock, "4242");
  takeLock(lock, () => false);
  assert.equal(readFileSync(lock, "utf8"), String(process.pid));
});

test("an empty lock file is treated as left by a dead run", (t) => {
  const lock = join(tempDir(t, "e2e-lock-"), "run.lock");
  writeFileSync(lock, "");
  takeLock(lock, () => true);
  assert.equal(readFileSync(lock, "utf8"), String(process.pid));
});

test("a backend left running by a killed run blocks the next run", (t) => {
  const lock = join(tempDir(t, "e2e-lock-"), "run.lock");
  writeFileSync(lock, "4242 4343");
  const alive = (pid) => pid === -4343;
  assert.throws(() => takeLock(lock, alive, 0), /kill -TERM -4343/);
  assert.equal(readFileSync(lock, "utf8"), "4242 4343");
});

test("a backend that is still shutting down is waited for", (t) => {
  const lock = join(tempDir(t, "e2e-lock-"), "run.lock");
  writeFileSync(lock, "4242 4343");
  let checks = 0;
  takeLock(lock, (pid) => pid === -4343 && ++checks < 3, 5_000);
  assert.equal(readFileSync(lock, "utf8"), String(process.pid));
});

test("recording the backend replaces the lock record whole", (t) => {
  const dir = tempDir(t, "e2e-lock-");
  const lock = join(dir, "run.lock");
  writeFileSync(lock, String(process.pid));
  const before = statSync(lock).ino;
  recordBackend(lock, 4343);
  assert.notEqual(statSync(lock).ino, before);
  assert.equal(readFileSync(lock, "utf8"), `${process.pid} 4343`);
  assert.deepEqual(readdirSync(dir), ["run.lock"]);
});

const STUBBORN =
  'process.on("SIGTERM", () => {}); console.log("ready"); setInterval(() => {}, 1000);';
const POLITE = 'console.log("ready"); setInterval(() => {}, 1000);';

async function startGroup(code) {
  const child = spawn(process.execPath, ["-e", code], {
    detached: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  await once(child.stdout, "data");
  return child;
}

test("stopping a backend waits for it and kills one that ignores SIGTERM", async () => {
  const backend = await startGroup(STUBBORN);
  await stopGroup(backend.pid, 300);
  assert.equal(backend.signalCode, "SIGKILL");
  assert.throws(() => process.kill(-backend.pid, 0), { code: "ESRCH" });
});

test("stopping a backend that exits on SIGTERM returns as soon as it is gone", async () => {
  const backend = await startGroup(POLITE);
  const started = Date.now();
  await stopGroup(backend.pid, 10_000);
  assert.ok(Date.now() - started < 2_000);
  assert.equal(backend.signalCode, "SIGTERM");
});

test("a group that has exited but is not reaped yet counts as stopped once it is gone", async (t) => {
  const answers = ["EPERM", "EPERM", "ESRCH"];
  t.mock.method(process, "kill", () => {
    throw Object.assign(new Error("kill"), { code: answers.shift() });
  });
  await stopGroup(4242, 1_000);
  assert.deepEqual(answers, []);
});

test("a group that is already gone is never looked up or signalled again", async (t) => {
  const { mock } = t.mock.method(process, "kill", () => {
    throw Object.assign(new Error("kill"), { code: "ESRCH" });
  });
  await stopGroup(4242, 1_000);
  assert.equal(mock.callCount(), 1);
});

test("a group that stays out of reach still stops the run", async (t) => {
  let now = 0;
  t.mock.method(Date, "now", () => (now += 1_000));
  t.mock.method(process, "kill", () => {
    throw Object.assign(new Error("kill"), { code: "EPERM" });
  });
  await assert.rejects(stopGroup(4242, 1_000), { code: "E2E_STUCK" });
});

test("stopping refuses a group number that would signal other processes", async () => {
  for (const group of [0, 1, -5, Number.NaN]) {
    await assert.rejects(stopGroup(group, 0), RangeError);
  }
});

test("an interrupted run stops every tracked group, even one that ignores SIGTERM", async () => {
  const stubborn = await startGroup(STUBBORN);
  const polite = await startGroup(POLITE);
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

test("default runs require the original six even after deletion and add new journeys", (t) => {
  const dir = tempDir(t, "journeys-");
  writeFileSync(join(dir, "ExtraJourney.swift"), "");
  writeFileSync(join(dir, "Helpers.swift"), "");
  assert.deepEqual(
    journeyNames(dir),
    [...requiredJourneys, "ExtraJourney"].sort(),
  );
});

function fixture(t) {
  const root = tempDir(t, "journey-run-");
  const work = join(root, "apps/ios/build/e2e");
  const bin = join(root, "node_modules/.bin");
  for (const dir of [
    bin,
    work,
    join(root, "apps/backend/convex"),
    join(root, "apps/ios/ShelvrUITests"),
    join(root, "apps/ios/Config"),
  ])
    mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, "tools"));
  for (const file of [
    "main-module.mjs",
    "share-ios-packages.mjs",
    "e2e-ios.mjs",
  ])
    copyFileSync(new URL(file, import.meta.url), join(root, "tools", file));
  const stub = (name, body) =>
    writeFileSync(join(bin, name), "#!/bin/sh\n" + body + "\n", {
      mode: 0o755,
    });
  stub("ps", "exit 0");
  stub("git", "exit 1");
  stub(
    "xcrun",
    `
    if [ "$2" = list ]; then
      if [ -n "$AFTER_SETUP" ] && [ -f apps/ios/build/e2e/backend.pid ]; then
        echo "$AFTER_SETUP"
      else
        echo "$DEVICES"
      fi
    else
      echo "$*" >> apps/ios/build/e2e/device-commands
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
    if [ "$2" = "--once" ]; then
      echo CONVEX_URL=http://127.0.0.1:3210 > .env.local
    elif [ "$1" = dev ]; then
      echo $$ > ../backend.pid
      printf "Convex functions "
      sleep 0.05
      echo ready
      echo "listening" >&2
      exec sleep 60
    fi`,
  );
  stub(
    "xcodebuild",
    `echo "$*" > apps/ios/build/e2e/args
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
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk) => {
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

test("local journeys cannot start an idle simulator even with CI set", async (t) => {
  const { work, run } = fixture(t);
  for (const state of ["Shutdown", "Booting"]) {
    for (const CI of ["false", "true"]) {
      const result = await run({
        CI,
        GITHUB_ACTIONS: "",
        DEVICES: JSON.stringify({
          devices: { ios: [{ udid: "fake-device", state }] },
        }),
      }).result;
      assert.ok(
        !existsSync(join(work, "device-commands")),
        `${state}, CI=${CI} issued a simulator command`,
      );
      assert.equal(result.code, 1);
      assert.match(result.output, /fake-device must already be booted/);
      assert.ok(!existsSync(join(work, "backend.pid")));
      assert.ok(!existsSync(join(work, "args")));
    }
  }
});

test("local journeys recheck the selected device before Xcode starts", async (t) => {
  const { work, run } = fixture(t);
  const result = await run({
    CI: "false",
    AFTER_SETUP: JSON.stringify({
      devices: { ios: [{ udid: "fake-device", state: "Shutdown" }] },
    }),
  }).result;
  assert.ok(existsSync(join(work, "backend.pid")));
  assert.ok(!existsSync(join(work, "args")), "Xcode started after shutdown");
  assert.equal(result.code, 1);
  assert.match(result.output, /must already be booted/);
});

test("only GitHub Actions can boot a fresh journey device", async (t) => {
  const { work, run } = fixture(t);
  const cases = requiredJourneys
    .map(
      (name) =>
        `Test Case '-[ShelvrUITests.${name} testFlow]' passed (1 second).`,
    )
    .join("\n");
  const local = await run({ CI: "false", GITHUB_ACTIONS: "", CASES: cases })
    .result;
  assert.equal(local.code, 0, local.output);
  assert.ok(!existsSync(join(work, "device-commands")));
  const ci = await run({
    CI: "true",
    GITHUB_ACTIONS: "true",
    CASES: cases,
    DEVICES: JSON.stringify({
      devices: { ios: [{ udid: "fake-device", state: "Shutdown" }] },
    }),
  }).result;
  assert.equal(ci.code, 0, ci.output);
  assert.equal(
    readFileSync(join(work, "device-commands"), "utf8").trim(),
    "simctl bootstatus fake-device -b",
  );
});

test("package sharing runs only locally and cannot fail a passing run", async (t) => {
  const { work, run } = fixture(t);
  const artifacts = join(work, "derived/SourcePackages/artifacts");
  mkdirSync(artifacts, { recursive: true });
  writeFileSync(join(artifacts, "lib"), "package");
  const CASES = requiredJourneys
    .map(
      (name) =>
        `Test Case '-[ShelvrUITests.${name} testFlow]' passed (1 second).`,
    )
    .join("\n");
  const local = await run({ CI: "false", CASES }).result;
  assert.equal(local.code, 0, local.output);
  assert.match(local.output, /Could not share package files/);
  const ci = await run({ CI: "true", CASES }).result;
  assert.equal(ci.code, 0, ci.output);
  assert.doesNotMatch(ci.output, /package files/);
});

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
    assert.match(result.output, /fake-device must already be booted/);
    assert.match(result.output, /busy-device is active\. Leave it running/);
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
    CASES: cases.join("\n").replace("passed", "skipped"),
  }).result;
  assert.equal(skipped.code, 1);
  assert.match(skipped.output, /DeleteAccountJourney/);
  assert.doesNotMatch(readFileSync(join(work, "args"), "utf8"), / -jobs /);
  const passed = await run({ CASES: cases.join("\n"), CI: "0" }).result;
  assert.equal(passed.code, 0, passed.output);
  assert.match(readFileSync(join(work, "args"), "utf8"), / -jobs 3 /);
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

test("the backend log is available while serving and survives SIGTERM", async (t) => {
  const { work, run } = fixture(t);
  const { child, result } = run({}, "--serve");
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
  assert.match(readFileSync(path, "utf8"), /Convex functions ready/);
  assert.match(readFileSync(path, "utf8"), /listening/);
});

test("a competing process cannot replace the owner during stale recovery", (t) => {
  const dir = tempDir(t, "e2e-lock-");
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
