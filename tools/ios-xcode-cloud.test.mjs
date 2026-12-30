import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const IOS = fileURLToPath(new URL("../apps/ios/", import.meta.url));
const KEY = "appl_DummyKey123";
const TOKEN = "phc_dummy_Token";
const SENTRY = "sntrys_dummyToken";
const VALID = {
  CI_BUILD_NUMBER: "74",
  EXPO_PUBLIC_REVENUECAT_IOS_KEY: KEY,
  POSTHOG_PROJECT_TOKEN: TOKEN,
  POSTHOG_HOST: "https://eu.i.posthog.com/",
  SENTRY_AUTH_TOKEN: SENTRY,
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

function command(ios, name, body) {
  writeFileSync(join(ios, name), `#!/bin/sh\nset -eu\n${body}\n`, {
    mode: 0o755,
  });
}

function macRelease(t) {
  const ios = copyIos();
  t.after(() => rmSync(join(ios, ".."), { recursive: true }));
  const release = join(ios, "build", "release-74");
  const archive = join(release, "Shelvr.xcarchive");
  mkdirSync(archive, { recursive: true });
  writeFileSync(join(archive, "marker"), "previous");
  writeFileSync(join(release, "old.ipa"), "previous");
  command(
    ios,
    "xcodebuild",
    `
step=archive
while [ "$#" -gt 0 ]; do
  case "$1" in
    -archivePath) archive=$2 ;;
    -exportPath) step=export; out=$2 ;;
  esac
  shift
done
if [ "$step" = archive ]; then
  mkdir -p "$archive"
  printf new > "$archive/marker"
else
  test "$(cat "$archive/marker")" = new
  printf new > "$out/Shelvr.ipa"
  printf %s "$out" > "$0.stage"
fi
if [ "$step" = "$FAIL" ]; then exit 65; fi
case "$step $FAIL" in "export stop-"*) kill -s "\${FAIL#stop-}" "$PPID" ;; esac
`,
  );
  command(
    ios,
    "closed.sh",
    'exec "$(dirname "$0")/Config/release.sh" "$@" 2>&-',
  );
  function retry(fail = "") {
    const script = fail === "stderr" ? "closed.sh" : "Config/release.sh";
    return run(ios, script, ["74", "export"], {
      ...VALID,
      PATH: `${ios}:${process.env.PATH}`,
      FAIL: fail,
      REAL_NODE: process.execPath,
      RELEASE: release,
      ...(fail === "billing" && { EXPO_PUBLIC_REVENUECAT_IOS_KEY: "" }),
    });
  }
  const staged = () => readFileSync(join(ios, "xcodebuild.stage"), "utf8");
  return { ios, release, archive, retry, staged };
}

test("a Mac release retry replaces the prior archive only after export succeeds", (t) => {
  const { ios, release, archive, retry } = macRelease(t);
  for (const step of ["billing", "archive"]) {
    const result = retry(step);
    assert.equal(result.status, step === "billing" ? 1 : 65, result.stderr);
    assert.equal(readFileSync(join(archive, "marker"), "utf8"), "previous");
    assert.deepEqual(readdirSync(release).sort(), [
      "Shelvr.xcarchive",
      "old.ipa",
    ]);
    assert.deepEqual(readdirSync(join(ios, "build")), ["release-74"]);
  }
  const result = retry();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(archive, "marker"), "utf8"), "new");
  assert.equal(readFileSync(join(release, "Shelvr.ipa"), "utf8"), "new");
  assert.deepEqual(readdirSync(join(ios, "build")), ["release-74"]);
  assert.deepEqual(readdirSync(release).sort(), [
    "ExportOptions.plist",
    "Shelvr.ipa",
    "Shelvr.xcarchive",
  ]);
});

for (const [failure, status] of [
  ["export", 65],
  ["stop-HUP", 1],
  ["stop-INT", 1],
  ["stop-TERM", 1],
]) {
  test(`a Mac release keeps both archives if the upload does not finish (${failure})`, (t) => {
    const { release, archive, retry, staged } = macRelease(t);
    const result = retry(failure);
    assert.equal(result.status, status, result.stderr);
    assert.equal(readFileSync(join(archive, "marker"), "utf8"), "previous");
    assert.equal(readFileSync(join(release, "old.ipa"), "utf8"), "previous");
    const kept = join(staged(), "Shelvr.xcarchive");
    assert.equal(readFileSync(join(kept, "marker"), "utf8"), "new");
    assert.ok(result.stderr.includes(kept));
    assert.match(result.stderr, /did not finish/);

    const again = retry();
    assert.equal(again.status, 0, again.stderr);
    assert.equal(readFileSync(join(archive, "marker"), "utf8"), "new");
    assert.equal(readFileSync(join(kept, "marker"), "utf8"), "new");
  });
}

for (const [failure, status] of [
  ["rename", 1],
  ["INT", 130],
  ["TERM", 143],
  ["restore", 1],
  ["stderr", 1],
]) {
  test(`a Mac release preserves both archives on publication failure (${failure})`, (t) => {
    const { ios, release, retry, staged: stagedPath } = macRelease(t);
    command(
      ios,
      "node",
      `
if [ -d "$RELEASE" ] || { [ -f "$0.failed" ] && [ "$FAIL" != restore ]; }; then
  exec "$REAL_NODE" "$@"
fi
echo "$FAIL" >> "$0.failed"
case "$FAIL" in INT|TERM) kill -s "$FAIL" $$ ;; esac
exit 1
`,
    );
    const result = retry(failure);
    const faults = readFileSync(join(ios, "node.failed"), "utf8")
      .trim()
      .split("\n");
    assert.deepEqual(
      faults,
      failure === "restore" ? ["restore", "restore"] : [failure],
    );
    assert.equal(result.status, status, result.stderr);
    const staged = stagedPath();
    const previous = failure === "restore" ? staged + ".previous" : release;
    assert.equal(readFileSync(join(previous, "old.ipa"), "utf8"), "previous");
    assert.equal(
      readFileSync(join(previous, "Shelvr.xcarchive", "marker"), "utf8"),
      "previous",
    );
    assert.equal(
      readFileSync(join(staged, "Shelvr.xcarchive", "marker"), "utf8"),
      "new",
    );
    if (failure === "stderr") return assert.equal(result.stderr, "");
    assert.ok(result.stderr.includes(join(staged, "Shelvr.xcarchive")));
    assert.match(result.stderr, /local publication failed/);
    if (failure === "restore") assert.ok(result.stderr.includes(previous));
  });
}

test("a Mac release succeeds and warns with the backup path if cleanup fails", (t) => {
  const { ios, release, archive, retry, staged } = macRelease(t);
  command(ios, "rm", "exit 1");
  const result = retry();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(archive, "marker"), "utf8"), "new");
  assert.equal(readFileSync(join(release, "Shelvr.ipa"), "utf8"), "new");
  const path = staged() + ".previous";
  assert.equal(readFileSync(join(path, "old.ipa"), "utf8"), "previous");
  assert.match(result.stderr, /warning/i);
  assert.ok(result.stderr.includes(path));
  assert.equal(retry("stderr").status, 0);
});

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
    new RegExp(`${KEY}|${TOKEN}|${SENTRY}`),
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
    { SENTRY_AUTH_TOKEN: "" },
    { SENTRY_AUTH_TOKEN: "sntrys Secret1" },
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
      SENTRY,
      ...Object.values(change).filter((v) => v.length > 3),
    ]) {
      assert.ok(!result.stderr.includes(value), label);
    }
  }
});

function fakeCurl(root, mode) {
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "curl"),
    `#!/bin/sh
echo called >"${join(root, "curl-called")}"
[ "${mode}" = fail ] && exit 22
while [ $# -gt 0 ]; do [ "$1" = -o ] && echo tampered >"$2"; shift; done
`,
  );
  chmodSync(join(bin, "curl"), 0o755);
  return `${bin}:${process.env.PATH}`;
}

function postBuild(t, env, { mode = "ok", dsyms = true } = {}) {
  const ios = copyIos();
  const root = join(ios, "..");
  t.after(() => rmSync(root, { recursive: true }));
  const archive = join(root, "A.xcarchive");
  if (dsyms) mkdirSync(join(archive, "dSYMs"), { recursive: true });
  const result = spawnSync(join(ios, "ci_scripts/ci_post_xcodebuild.sh"), [], {
    cwd: "/",
    encoding: "utf8",
    env: {
      PATH: fakeCurl(root, mode),
      HOME: process.env.HOME,
      CI_ARCHIVE_PATH: archive,
      SENTRY_AUTH_TOKEN: SENTRY,
      ...env,
    },
  });
  let curled = true;
  try {
    statSync(join(root, "curl-called"));
  } catch {
    curled = false;
  }
  return { ...result, curled };
}

const ARCHIVED = {
  CI_XCODEBUILD_ACTION: "archive",
  CI_XCODEBUILD_EXIT_CODE: "0",
};

test("dSYM upload skips builds that are not successful archives", (t) => {
  for (const env of [
    { CI_XCODEBUILD_ACTION: "test", CI_XCODEBUILD_EXIT_CODE: "0" },
    { CI_XCODEBUILD_ACTION: "archive", CI_XCODEBUILD_EXIT_CODE: "65" },
    { CI_XCODEBUILD_ACTION: "archive" },
  ]) {
    const result = postBuild(t, env);
    assert.equal(result.status, 0, JSON.stringify(env));
    assert.equal(result.curled, false, JSON.stringify(env));
  }
});

test("dSYM upload fails the build when it cannot upload", (t) => {
  const cases = [
    [{ dsyms: false }, /No dSYMs folder/],
    [{ mode: "fail" }, /Could not download the Sentry CLI/],
    [{}, /does not match its checksum/],
  ];
  for (const [options, message] of cases) {
    const result = postBuild(t, ARCHIVED, options);
    assert.equal(result.status, 1, String(message));
    assert.match(result.stderr, message);
    assert.ok(!(result.stdout + result.stderr).includes(SENTRY));
  }
});
