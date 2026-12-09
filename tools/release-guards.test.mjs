import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import verifyCi from "./verify-ci.cjs";

const validEnv = {
  EXPO_PUBLIC_CONVEX_URL: "https://amiable-setter-120.convex.cloud",
  EXPO_PUBLIC_CONVEX_SITE_URL: "https://amiable-setter-120.convex.site",
  EXPO_PUBLIC_REVENUECAT_IOS_KEY: "appl_fixture",
  EXPO_PUBLIC_REVENUECAT_ANDROID_KEY: "goog_fixture",
  GOOGLE_MAPS_API_KEY: "maps_fixture",
  POSTHOG_PROJECT_TOKEN: "posthog_fixture",
  POSTHOG_HOST: "https://example.com",
};

function validateEnv(values) {
  const directory = mkdtempSync(join(tmpdir(), "shelvr-ota-test-"));
  const path = join(directory, "environment");
  try {
    writeFileSync(
      path,
      Object.entries(values)
        .map(([name, value]) => `${name}=${value}`)
        .join("\n"),
    );
    return spawnSync(
      process.execPath,
      [new URL("./verify-ota-env.mjs", import.meta.url).pathname, path],
      {
        encoding: "utf8",
        env: { ...process.env, ...validEnv },
      },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("accepts valid OTA-readable production values", () => {
  assert.equal(validateEnv(validEnv).status, 0);
});

test("rejects Secret-visibility fingerprint inputs omitted by env:pull", () => {
  for (const name of [
    "GOOGLE_MAPS_API_KEY",
    "POSTHOG_PROJECT_TOKEN",
    "POSTHOG_HOST",
  ]) {
    const values = { ...validEnv };
    delete values[name];
    values[`# ${name}`] = "***** (secret)";
    const result = validateEnv(values);
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(name));
  }
});

for (const name of Object.keys(validEnv)) {
  test(`rejects unavailable ${name} even when the runner has a value`, () => {
    const values = { ...validEnv };
    delete values[name];
    const result = validateEnv(values);
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(name));
  });
}

test("rejects incorrect values without logging their contents", () => {
  for (const [name, value] of [
    ["EXPO_PUBLIC_CONVEX_URL", "https://example.com"],
    [
      "EXPO_PUBLIC_CONVEX_SITE_URL",
      "https://amiable-setter-120.convex.site/wrong",
    ],
    ["EXPO_PUBLIC_REVENUECAT_IOS_KEY", "test_invalid_fixture"],
    ["EXPO_PUBLIC_REVENUECAT_ANDROID_KEY", ""],
    ["APP_VARIANT", "preview"],
  ]) {
    const result = validateEnv({ ...validEnv, [name]: value });
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(name));
    if (value) assert.ok(!result.stderr.includes(value));
  }
});

const passingRun = {
  head_sha: "selected-sha",
  head_repository: { full_name: "owner/repo" },
  run_number: 10,
  status: "completed",
  conclusion: "success",
};

async function checkCi(runs, payload = {}, mainHead = "selected-sha") {
  const failures = [];
  const outputs = {};
  await verifyCi({
    context: {
      repo: { owner: "owner", repo: "repo" },
      sha: "selected-sha",
      payload,
    },
    core: {
      setFailed: (message) => failures.push(message),
      setOutput: (name, value) => {
        outputs[name] = value;
      },
      notice: () => {},
    },
    github: {
      rest: {
        actions: { listWorkflowRuns: "listWorkflowRuns" },
        repos: {
          getBranch: async (args) => {
            assert.equal(args.branch, "main");
            return { data: { commit: { sha: mainHead } } };
          },
        },
      },
      paginate: async (method, args) => {
        assert.equal(method, "listWorkflowRuns");
        assert.equal(args.workflow_id, "ci.yml");
        assert.equal(args.head_sha, "selected-sha");
        assert.equal(args.branch, "main");
        assert.equal(args.event, "push");
        return runs;
      },
    },
  });
  return { failures, deployable: outputs.deployable };
}

test("deploys the tip of main when its CI passed", async () => {
  for (const payload of [{}, { workflow_run: { head_sha: "selected-sha" } }]) {
    const result = await checkCi([passingRun], payload);
    assert.deepEqual(result.failures, []);
    assert.equal(result.deployable, "true");
  }
});

test("rejects missing, failed, pending, wrong-commit and fork CI", async () => {
  for (const runs of [
    [],
    [{ ...passingRun, conclusion: "failure" }],
    [{ ...passingRun, status: "in_progress", conclusion: null }],
    [{ ...passingRun, head_sha: "another-sha" }],
    [{ ...passingRun, head_repository: { full_name: "fork/repo" } }],
    [passingRun, { ...passingRun, run_number: 11, conclusion: "failure" }],
  ]) {
    const result = await checkCi(runs);
    assert.equal(result.failures.length, 1);
    assert.equal(result.deployable, "false");
  }
});

test("does not deploy a commit main has already moved past", async () => {
  const result = await checkCi([passingRun], {}, "newer-sha");
  assert.equal(result.deployable, "false");
  assert.deepEqual(result.failures, []);
});

async function checkTip(mainHead) {
  const failures = [];
  await verifyCi.requireTip({
    context: {
      repo: { owner: "owner", repo: "repo" },
      sha: "selected-sha",
      payload: {},
    },
    core: { setFailed: (message) => failures.push(message) },
    github: {
      rest: {
        repos: {
          getBranch: async (args) => {
            assert.equal(args.branch, "main");
            return { data: { commit: { sha: mainHead } } };
          },
        },
      },
    },
  });
  return failures;
}

test("refuses a deploy when main advances while it is queued", async () => {
  assert.deepEqual(await checkTip("selected-sha"), []);
  const failures = await checkTip("newer-sha");
  assert.equal(failures.length, 1);
  assert.match(failures[0], /newer-sha/);
});

test("the Expo release workflow never builds, verifies or updates iOS", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/release.yml", import.meta.url),
    "utf8",
  );
  const code = workflow
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
  const steps = code.split(/\n\s*- name:/).slice(1);
  const releaseSteps = steps.filter((step) =>
    /eas build|eas update|verify-ota-compatibility\.mjs/.test(step),
  );
  assert.equal(releaseSteps.length, 3);
  for (const step of releaseSteps) {
    const platforms = [...step.matchAll(/--platform\s+["']?(\w+)/g)].map(
      ([, platform]) => platform,
    );
    assert.deepEqual(platforms, ["android"], step);
  }
  const allPlatforms = [...code.matchAll(/--platform\s+["']?(\w+)/g)].map(
    ([, platform]) => platform,
  );
  assert.ok(allPlatforms.every((platform) => platform === "android"));
  assert.doesNotMatch(code, /^\s+platform:/m);
});
