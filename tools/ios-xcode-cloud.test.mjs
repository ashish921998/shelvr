import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const IOS = fileURLToPath(new URL("../apps/ios/", import.meta.url));
const KEY = "appl_DummyKey123";
const TOKEN = "phc_dummy_Token";
const VALID = {
  CI_BUILD_NUMBER: "74",
  EXPO_PUBLIC_REVENUECAT_IOS_KEY: KEY,
  POSTHOG_PROJECT_TOKEN: TOKEN,
  POSTHOG_HOST: "https://eu.i.posthog.com/",
};

function copyIos() {
  const root = mkdtempSync(join(tmpdir(), "shelvr-ios-"));
  for (const dir of ["Config", "ci_scripts"]) {
    cpSync(join(IOS, dir), join(root, "ios", dir), {
      recursive: true,
      filter: (source) => !source.endsWith("Secrets.xcconfig"),
    });
  }
  return join(root, "ios");
}

function run(ios, file, args, env) {
  const { PATH, HOME } = process.env;
  return spawnSync(join(ios, file), args, {
    cwd: "/",
    encoding: "utf8",
    env: { PATH, HOME, ...env },
  });
}

function secrets(ios) {
  return readFileSync(join(ios, "Config", "Secrets.xcconfig"), "utf8");
}

test("Xcode Cloud writes what the Mac release scripts write, plus the build number", (t) => {
  const cloud = copyIos();
  const mac = copyIos();
  t.after(() => {
    rmSync(join(cloud, ".."), { recursive: true });
    rmSync(join(mac, ".."), { recursive: true });
  });

  const result = run(cloud, "ci_scripts/ci_post_clone.sh", [], VALID);
  assert.equal(result.status, 0, result.stderr);
  for (const script of ["prepare-billing.sh", "prepare-analytics.sh"]) {
    const prepared = run(mac, `Config/${script}`, ["Release"], VALID);
    assert.equal(prepared.status, 0, prepared.stderr);
  }

  assert.equal(secrets(cloud), `${secrets(mac)}CURRENT_PROJECT_VERSION = 74\n`);
  assert.match(
    secrets(cloud),
    /^RELEASE_POSTHOG_HOST = https:\/\$\(\)\/eu\.i\.posthog\.com$/m,
  );
  assert.equal(
    statSync(join(cloud, "Config", "Secrets.xcconfig")).mode & 0o777,
    0o600,
  );
  assert.doesNotMatch(
    result.stdout + result.stderr,
    new RegExp(`${KEY}|${TOKEN}`),
  );
});

test("Xcode Cloud defaults the analytics host", (t) => {
  const ios = copyIos();
  t.after(() => rmSync(join(ios, ".."), { recursive: true }));
  const { POSTHOG_HOST: _host, ...env } = VALID;

  assert.equal(run(ios, "ci_scripts/ci_post_clone.sh", [], env).status, 0);
  assert.match(
    secrets(ios),
    /^RELEASE_POSTHOG_HOST = https:\/\$\(\)\/us\.i\.posthog\.com$/m,
  );
});

test("Xcode Cloud keeps a host port", (t) => {
  const ios = copyIos();
  t.after(() => rmSync(join(ios, ".."), { recursive: true }));
  const env = { ...VALID, POSTHOG_HOST: "https://ph.example.com:8443/" };

  assert.equal(run(ios, "ci_scripts/ci_post_clone.sh", [], env).status, 0);
  assert.match(
    secrets(ios),
    /^RELEASE_POSTHOG_HOST = https:\/\$\(\)\/ph\.example\.com:8443$/m,
  );
});

test("Xcode Cloud refuses bad settings without printing them", (t) => {
  const ios = copyIos();
  t.after(() => rmSync(join(ios, ".."), { recursive: true }));
  const cases = [
    { CI_BUILD_NUMBER: "73" },
    { CI_BUILD_NUMBER: "" },
    { CI_BUILD_NUMBER: "074" },
    { CI_BUILD_NUMBER: "7a" },
    { EXPO_PUBLIC_REVENUECAT_IOS_KEY: "test_Secret1" },
    { EXPO_PUBLIC_REVENUECAT_IOS_KEY: "appl_" },
    { EXPO_PUBLIC_REVENUECAT_IOS_KEY: "appl_Sec-ret1" },
    { POSTHOG_PROJECT_TOKEN: "" },
    { POSTHOG_PROJECT_TOKEN: "phc Secret1" },
    { POSTHOG_HOST: "http://secret1.example" },
    { POSTHOG_HOST: "https://secret1.example/path" },
    { POSTHOG_HOST: "https://user:secret1@example.com" },
    { POSTHOG_HOST: "https://secret1.example?q=1" },
    { POSTHOG_HOST: "https://:" },
    { POSTHOG_HOST: "https://:8443" },
    { POSTHOG_HOST: "https://secret1.example:abc" },
    { POSTHOG_HOST: "https://secret1.example:0" },
    { POSTHOG_HOST: "https://secret1.example:65536" },
    { POSTHOG_HOST: "https://secret1.example:1:2" },
  ];

  for (const change of cases) {
    const result = run(ios, "ci_scripts/ci_post_clone.sh", [], {
      ...VALID,
      ...change,
    });
    const label = JSON.stringify(change);
    assert.equal(result.status, 1, label);
    assert.match(result.stderr, /^error: /, label);
    for (const value of [
      KEY,
      TOKEN,
      ...Object.values(change).filter((v) => v.length > 3),
    ]) {
      assert.ok(!result.stderr.includes(value), label);
    }
  }
});
