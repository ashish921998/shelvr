#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import {
  closeSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { isMainModule } from "./main-module.mjs";

const isCI = !/^(?:0|false|no|off)?$/i.test(process.env.CI?.trim() ?? "");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const IOS = join(ROOT, "apps/ios");
const WORK = join(IOS, "build/e2e");
const PROJECT = join(WORK, "backend");
const LOCK = join(WORK, "run.lock");
const SCHEME = "ShelvrE2E";
const TEST_TARGET = "ShelvrUITests";
const READY = "Convex functions ready";

export function assertLoopback(url) {
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error(`The e2e backend URL is not a URL: ${url}`);
  }
  if (host !== "127.0.0.1") {
    throw new Error(
      `Refusing to run: the e2e backend must be on 127.0.0.1, not ${host}`,
    );
  }
  return url;
}

export function localConvexEnv(env) {
  const local = Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.startsWith("CONVEX_")),
  );
  return { ...local, CONVEX_AGENT_MODE: "anonymous" };
}

const running = new Set();
let shuttingDown = false;

function assertNotShuttingDown() {
  if (shuttingDown) throw new Error("The run is stopping");
}

export function envValue(text, key) {
  const line = text.split("\n").find((entry) => entry.startsWith(`${key}=`));
  return line
    ?.slice(key.length + 1)
    .trim()
    .replace(/^["']|["']$/g, "");
}

export function pickDevice(env, localEnv) {
  const device = env.E2E_DEVICE || envValue(localEnv, "E2E_DEVICE");
  const qa = env.E2E_QA_DEVICE || envValue(localEnv, "E2E_QA_DEVICE");
  if (!device) {
    throw new Error("Set E2E_DEVICE, or put it in apps/ios/.env.local");
  }
  if (device === qa) {
    throw new Error(
      "E2E_DEVICE is the final-QA simulator; use the development one",
    );
  }
  return device;
}

export function testSelectors(names) {
  return names
    .filter((name) => name !== "--" && name !== "--serve")
    .map((name) => `-only-testing:${TEST_TARGET}/${name}`);
}

export function journeyNames(dir = join(IOS, TEST_TARGET)) {
  const required = [
    "DeleteAccountJourney",
    "PaywallJourney",
    "PlanDateJourney",
    "SaveLinkJourney",
    "ShareListJourney",
    "SignInJourney",
  ];
  const discovered = readdirSync(dir)
    .filter((file) => file.endsWith("Journey.swift"))
    .map((file) => file.slice(0, -".swift".length));
  return [...new Set([...required, ...discovered])].sort();
}

export function journeySelection(names, shard) {
  if (!shard || shard === "all")
    return { selectors: [], expected: testSelectors(names) };
  if (shard !== "first" && shard !== "second")
    throw new Error("Unknown journey shard");
  const first = names.filter((_, index) => index % 2 === 0);
  const second = names.filter((_, index) => index % 2 === 1);
  if (shard === "first")
    return { selectors: testSelectors(first), expected: testSelectors(first) };
  return {
    selectors: first.map((name) => `-skip-testing:${TEST_TARGET}/${name}`),
    expected: testSelectors(second),
  };
}

export function missingJourneys(selectors, ran) {
  return selectors
    .map((selector) => selector.split("/").slice(1).join("/"))
    .filter((name) => !ran.has(name));
}

export function finishedCase(line) {
  const match = /^Test Case '-\[ShelvrUITests\.(\w+) (\w+)\]' passed /.exec(
    line,
  );
  return match && [match[1], `${match[1]}/${match[2]}`];
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

async function exited(group, ms) {
  const deadline = Date.now() + ms;
  while (alive(-group)) {
    if (Date.now() >= deadline) return false;
    await new Promise((done) => setTimeout(done, 100));
  }
  return true;
}

function stuck(group, cause) {
  const error = new Error(`Could not stop the local backend group ${group}`, {
    cause,
  });
  error.code = "E2E_STUCK";
  return error;
}

export async function stopGroup(group, graceMs = 10_000) {
  if (!Number.isInteger(group) || group < 2) {
    throw new RangeError(`Not a process group the runner started: ${group}`);
  }
  try {
    process.kill(-group, "SIGTERM");
  } catch (error) {
    if (error.code === "ESRCH") return;
    throw stuck(group, error);
  }
  if (await exited(group, graceMs)) return;
  try {
    process.kill(-group, "SIGKILL");
  } catch (error) {
    if (error.code === "ESRCH") return;
    throw stuck(group, error);
  }
  if (await exited(group, 5_000)) return;
  throw stuck(group);
}

export function stopAll(groups, graceMs) {
  return Promise.allSettled(
    [...groups].map((group) => stopGroup(group, graceMs)),
  );
}

function publish(path, record, { exclusive }) {
  const draft = `${path}.${process.pid}`;
  writeFileSync(draft, record);
  try {
    if (exclusive) linkSync(draft, path);
    else renameSync(draft, path);
  } finally {
    rmSync(draft, { force: true });
  }
}

function owners(path) {
  return readFileSync(path, "utf8").split(" ").map(Number);
}

export function takeLock(path, isAlive = alive, graceMs = 10_000) {
  const guard = new DatabaseSync(`${path}.sqlite`);
  try {
    guard.exec("BEGIN EXCLUSIVE");
    claimOwnership(path, isAlive, graceMs);
  } catch (error) {
    guard.close();
    if (error.errcode === 5) {
      throw new Error(
        "Another e2e run is using this checkout. Wait for it to stop.",
      );
    }
    throw error;
  }
  process.once("exit", () => guard.close());
}

function claimOwnership(path, isAlive, graceMs) {
  try {
    publish(path, String(process.pid), { exclusive: true });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const [holder, backend] = owners(path);
    if (holder > 0 && isAlive(holder)) {
      throw new Error(
        `Another e2e run (pid ${holder}) is using this checkout; wait for it or stop it. If no run is active, delete ${path}.`,
      );
    }
    const deadline = Date.now() + graceMs;
    while (backend > 0 && isAlive(-backend)) {
      if (Date.now() >= deadline) {
        throw new Error(
          `A local backend left by an earlier run is still running; stop it with \`kill -TERM -${backend}\`, then run again.`,
        );
      }
      pause(200);
    }
    rmSync(path, { force: true });
    publish(path, String(process.pid), { exclusive: true });
  }
  process.once("exit", () => {
    if (!existsSync(path)) return;
    const [holder, backend] = owners(path);
    if (holder !== process.pid) return;
    if (backend > 0 && alive(-backend)) return;
    rmSync(path, { force: true });
  });
}

export function recordBackend(path, group) {
  publish(path, `${process.pid} ${group}`, { exclusive: false });
}

export function jwtKeys() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const jwk = publicKey.export({ format: "jwk" });
  return {
    privateKey: privateKey
      .export({ type: "pkcs8", format: "pem" })
      .trimEnd()
      .replace(/\n/g, " "),
    jwks: JSON.stringify({ keys: [{ use: "sig", ...jwk }] }),
  };
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: "utf8", ...options });
}

async function convexCli(args) {
  assertNotShuttingDown();
  const child = spawn(join(ROOT, "node_modules/.bin/convex"), args, {
    cwd: PROJECT,
    env: localConvexEnv(process.env),
    detached: true,
    stdio: "ignore",
  });
  const closed = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  if (!child.pid) return await closed;
  running.add(child.pid);
  try {
    recordBackend(LOCK, child.pid);
    return await closed;
  } finally {
    if (!shuttingDown) {
      await stopGroup(child.pid);
      running.delete(child.pid);
    }
  }
}

function deviceInUse(udid) {
  const processes = run("ps", ["-axo", "pid=,args="]).stdout.split("\n");
  return processes.filter(
    (line) =>
      /xcodebuild|xctest|XCTRunner/.test(line) &&
      line.includes(udid) &&
      !line.includes(`${process.pid} `),
  );
}

function prepareDevice(udid) {
  const listing = JSON.parse(
    run("xcrun", ["simctl", "list", "devices", "-j"]).stdout,
  );
  const devices = Object.values(listing.devices).flat();
  const known = devices.find((device) => device.udid === udid);
  if (!known) throw new Error(`Simulator ${udid} does not exist`);
  if (!isCI && known.state !== "Booted") {
    const other = devices.find(
      (device) =>
        device.udid !== udid && ["Booted", "Booting"].includes(device.state),
    );
    if (other) {
      throw new Error(
        `Simulator ${other.udid} is active. Wait before starting ${udid}.`,
      );
    }
  }
  const busy = deviceInUse(udid);
  if (busy.length > 0) {
    throw new Error(
      `Simulator ${udid} is in use by another build:\n${busy.join("\n")}`,
    );
  }
  const booted = run("xcrun", ["simctl", "bootstatus", udid, "-b"]);
  if (booted.status !== 0) throw new Error(`Could not boot ${udid}`);
}

async function startBackend() {
  rmSync(PROJECT, { recursive: true, force: true });
  mkdirSync(PROJECT, { recursive: true });
  cpSync(join(ROOT, "apps/backend/convex"), join(PROJECT, "convex"), {
    recursive: true,
    filter: (source) => !source.endsWith(".test.ts"),
  });
  writeFileSync(
    join(PROJECT, "package.json"),
    JSON.stringify({
      name: "shelvr-e2e-backend",
      private: true,
      dependencies: { convex: "1.48.0" },
    }),
  );
  const flags = ["--typecheck", "disable", "--codegen", "disable"];
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await convexCli(["dev", "--once", ...flags]);
    if (existsSync(join(PROJECT, ".env.local"))) break;
  }
  assertNotShuttingDown();
  const local = readFileSync(join(PROJECT, ".env.local"), "utf8");
  const url = assertLoopback(envValue(local, "CONVEX_URL"));
  const keys = jwtKeys();
  for (const [name, value] of [
    ["GOOGLE_GENERATIVE_AI_API_KEY", "ci-no-model"],
    ["AUTH_ENABLE_ANONYMOUS", "true"],
    ["E2E_FAKE_AI", "local-v1"],
    ["JWT_PRIVATE_KEY", keys.privateKey],
    ["JWKS", keys.jwks],
  ]) {
    const set = await convexCli(["env", "set", name, "--", value]);
    if (set !== 0) throw new Error(`convex env set ${name} failed`);
  }
  let stop;
  for (let attempt = 1; !stop; attempt += 1) {
    try {
      stop = await tailBackend(flags);
    } catch (error) {
      if (attempt === 3 || shuttingDown || error.code === "E2E_STUCK") {
        throw error;
      }
    }
  }
  return { url, stop };
}

function openLog(path) {
  let fd;
  let failed = false;
  function fail(error) {
    failed = true;
    console.error(`Could not write ${path}: ${error.message}`);
  }
  try {
    fd = openSync(path, "w", 0o600);
  } catch (error) {
    fail(error);
  }
  return {
    write(chunk) {
      if (failed) return;
      try {
        writeFileSync(fd, chunk);
      } catch (error) {
        fail(error);
      }
    },
    close() {
      try {
        if (fd !== undefined) closeSync(fd);
      } catch (error) {
        fail(error);
      }
      return !failed;
    },
  };
}

async function tailBackend(flags) {
  assertNotShuttingDown();
  const logPath = join(WORK, "convex.log");
  const log = spawn(
    join(ROOT, "node_modules/.bin/convex"),
    ["dev", "--tail-logs", "always", ...flags],
    {
      cwd: PROJECT,
      env: localConvexEnv(process.env),
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const output = openLog(logPath);
  let ready = false;
  running.add(log.pid);
  for (const stream of [log.stdout, log.stderr]) {
    let tail = "";
    stream.on("data", (chunk) => {
      output.write(chunk);
      if (ready) return;
      const text = tail + chunk.toString();
      ready = text.includes(READY);
      tail = text.slice(1 - READY.length);
    });
  }
  log.once("close", () => output.close());
  const stop = async () => {
    await stopGroup(log.pid);
    running.delete(log.pid);
  };
  try {
    recordBackend(LOCK, log.pid);
  } catch (error) {
    await stop();
    throw error;
  }
  const deadline = Date.now() + 240_000;
  while (!ready) {
    if (Date.now() > deadline || log.exitCode !== null) {
      await stop();
      throw new Error(`The local backend did not start; see ${logPath}`);
    }
    await new Promise((done) => setTimeout(done, 1000));
  }
  return stop;
}

function testCommand(url) {
  const products = isCI && process.env.E2E_TEST_PRODUCTS;
  if (products) {
    const plans = readdirSync(products).filter((file) =>
      file.endsWith(".xctestrun"),
    );
    if (plans.length !== 1) throw new Error("Expected one simulator test plan");
    const configured = run("python3", [
      join(ROOT, "tools/configure-journeys.py"),
      products,
      url,
    ]);
    if (configured.status !== 0)
      throw new Error("Cannot configure the simulator test products");
    return ["test-without-building", "-xctestrun", join(products, plans[0])];
  }
  const billing = run(join(IOS, "Config/prepare-billing.sh"), ["Debug"]);
  if (billing.status !== 0) {
    throw new Error(`prepare-billing.sh failed: ${billing.stderr}`);
  }
  return [
    "test",
    "-project",
    join(IOS, "Shelvr.xcodeproj"),
    "-scheme",
    SCHEME,
    "-configuration",
    "Debug",
    "-derivedDataPath",
    join(WORK, "derived"),
    `SHELVR_CONVEX_URL=${url}`,
    "SHELVR_APP_ID=app.shelvr.save.e2e",
    "INFOPLIST_KEY_CFBundleDisplayName=Shelvr E2E",
    "SHELVR_URL_SCHEME=shelvr-e2e",
    "SHELVR_POSTHOG_TOKEN=",
    "SHELVR_SENTRY_DSN=",
  ];
}

function runTests(udid, url, selectors, expected) {
  const args = [
    ...testCommand(url),
    "-destination",
    `platform=iOS Simulator,id=${udid}`,
    ...(isCI ? [] : ["-jobs", "3"]),
    "-resultBundlePath",
    join(WORK, `result-${Date.now()}.xcresult`),
    ...selectors,
  ];
  const logPath = join(WORK, "xcodebuild.log");
  return new Promise((done) => {
    assertNotShuttingDown();
    const child = spawn("xcodebuild", args, {
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    running.add(child.pid);
    const output = openLog(logPath);
    let pending = "";
    const ran = new Set();
    const skipped = new Set();
    const show = /^(Test Case|\*\* TEST|.*error:|Testing failed)/;
    const onData = (chunk) => {
      output.write(chunk);
      pending += chunk.toString();
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (show.test(line)) console.log(line);
        const skip =
          /^Test Case '-\[ShelvrUITests\.(\w+) (\w+)\]' skipped/.exec(line);
        if (skip) skipped.add(`${skip[1]}/${skip[2]}`);
        for (const name of finishedCase(line) ?? []) ran.add(name);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("close", (code) => {
      running.delete(child.pid);
      if (!output.close()) {
        done(1);
        return;
      }
      console.log(`xcodebuild log: ${logPath}`);
      const missing = [...missingJourneys(expected, ran), ...skipped];
      if (code === 0 && (ran.size === 0 || missing.length > 0)) {
        console.error(
          `No passing test for: ${missing.join(", ") || "any journey"}`,
        );
        done(1);
        return;
      }
      done(code ?? 1);
    });
  });
}

async function main(argv) {
  mkdirSync(WORK, { recursive: true });
  takeLock(LOCK);
  const localEnv = existsSync(join(IOS, ".env.local"))
    ? readFileSync(join(IOS, ".env.local"), "utf8")
    : "";
  const udid = pickDevice(process.env, localEnv);
  prepareDevice(udid);
  const started = Date.now();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      const failed = (await stopAll(running)).filter(
        (result) => result.status === "rejected",
      );
      for (const { reason } of failed) console.error(reason.message);
      process.exit(failed.length > 0 ? 1 : argv.includes("--serve") ? 0 : 130);
    });
  }
  const backend = await startBackend();
  console.log(`local backend ready at ${backend.url}`);
  if (argv.includes("--serve")) return new Promise(() => {});
  let code = 1;
  try {
    const selectors = testSelectors(argv);
    const selection = selectors.length
      ? { selectors, expected: selectors }
      : journeySelection(journeyNames(), isCI && process.env.E2E_JOURNEY_SHARD);
    code = await runTests(
      udid,
      backend.url,
      selection.selectors,
      selection.expected,
    );
  } finally {
    await backend.stop();
  }
  console.log(`e2e finished in ${Math.round((Date.now() - started) / 1000)}s`);
  return code;
}

if (isMainModule(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      if (!shuttingDown) process.exit(code);
    },
    (error) => {
      if (shuttingDown) return;
      console.error(error.message);
      process.exit(1);
    },
  );
}
