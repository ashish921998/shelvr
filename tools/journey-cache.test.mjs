import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parse } from "yaml";
import {
  journeyNames,
  journeySelection,
  missingJourneys,
  testSelectors,
} from "./e2e-ios.mjs";

const workflow = readFileSync(".github/workflows/e2e-ios.yml", "utf8");
const { jobs, on } = parse(workflow);
const steps = jobs.journeys.steps;

test("only an exact match for the current simulator build can skip Xcode", () => {
  const lookup = steps.find((step) => step.id === "products");
  const build = steps.find((step) => step.run?.includes("build-for-testing"));
  const inputs =
    jobs.plan.steps.find((step) => step.id === "plan").run +
    steps.find((step) => step.id === "build").run;
  for (const input of [
    "HEAD:apps/ios",
    "HEAD:locales",
    "HEAD:.github/workflows/e2e-ios.yml",
    "xcodebuild -version",
    "--show-sdk-build-version",
    "RUNNER_ARCH",
  ]) {
    assert.ok(inputs.includes(input), input);
  }
  assert.ok(lookup.with.key.includes("needs.plan.outputs.inputs"));
  assert.ok(lookup.with.key.includes("steps.build.outputs.platform"));
  assert.equal(lookup.with["restore-keys"], undefined);
  assert.ok(build.run.includes('xcrun simctl boot "$E2E_DEVICE"'));
  assert.match(build.run, /-onlyUsePackageVersionsFromResolvedFile/);
  assert.ok(
    build.run.includes("-resultBundlePath apps/ios/build/e2e/build.xcresult"),
  );
  assert.ok(
    steps.some(
      (step) =>
        step.if === "failure()" &&
        step.with.path.includes("apps/ios/build/e2e/*.xcresult"),
    ),
  );
  assert.ok(on.pull_request.paths.includes("tools/configure-journeys.py"));
});

test("a PR miss keeps the ordinary test command and only trusted misses compile for reuse", () => {
  const build = steps.find((step) => step.id === "compile");
  const use = steps.find((step) => step.run?.includes("E2E_TEST_PRODUCTS="));
  const save = steps.find((step) =>
    step.uses?.startsWith("actions/cache/save@"),
  );
  const tests = steps.find((step) => step.run === "pnpm e2e:ios");
  assert.ok(steps.indexOf(use) < steps.indexOf(tests));
  assert.equal(tests.env.E2E_TEST_PRODUCTS, undefined);
  for (const event of ["pull_request", "push", "workflow_dispatch"]) {
    for (const hit of ["true", "false", ""]) {
      const context = {
        github: { event_name: event },
        steps: { products: { outputs: { hit } } },
      };
      const enabled = (step) =>
        runInNewContext(step.if.replaceAll("cache-hit", "hit"), context);
      const compile = event !== "pull_request" && hit !== "true";
      assert.equal(enabled(build), compile);
      assert.equal(enabled(save), compile);
      context.steps.compile = { outcome: compile ? "success" : "skipped" };
      assert.equal(enabled(use), compile || hit === "true");
    }
  }
});

test("only test products are saved, before runtime configuration and never by PRs", () => {
  const configure = steps.findIndex(
    (step) => step.env?.EXPO_PUBLIC_REVENUECAT_TEST_KEY,
  );
  const saves = steps.filter((step) =>
    step.uses?.startsWith("actions/cache/save@"),
  );
  assert.equal(saves.length, 1);
  assert.doesNotMatch(JSON.stringify(steps.slice(0, configure)), /secrets\./);
  const [save] = saves;
  assert.ok(steps.indexOf(save) < configure);
  assert.match(save.if, /github.event_name != 'pull_request'/);
  assert.equal(save.with.path, "${{ runner.temp }}/journeys/Build/Products");
  const lookup = steps.find((step) => step.id === "products");
  assert.equal(save.with.path, lookup.with.path);
  assert.equal(
    save.with.key,
    "${{ steps.products.outputs.cache-primary-key }}",
  );
});

test("split only when the build is reusable and the journey queue is clear", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "journey-plan-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const step = jobs.plan.steps.find((item) => item.id === "plan");
  assert.equal(jobs.plan["runs-on"], "ubuntu-latest");
  assert.equal(jobs.plan.permissions.actions, "read");
  assert.equal(
    jobs.journeys.strategy.matrix.shard,
    "${{ fromJSON(needs.plan.outputs.shards) }}",
  );
  writeFileSync(
    join(cwd, "gh"),
    `#!/bin/bash
case "$*" in
  *actions/caches*)
    [[ "$*" == *"ref=refs/heads/main"* && "$*" == *"key=ios-journeys-"* ]] || exit 1
    if [[ "$HITS" == error ]]; then exit 1; fi
    echo "$HITS" ;;
  *workflows/e2e-ios.yml*)
    if [[ "$BUSY" == error ]]; then exit 1; fi
    case "$*" in
      *"status=$BUSY&"*) echo false ;;
      *) echo true ;;
    esac ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o755 },
  );
  const output = join(cwd, "out");
  for (const [hits, busy, serial, split] of [
    ["1", "0", "false", true],
    ["1", "0", "", true],
    ["0", "0", "false", false],
    ...["queued", "pending", "requested", "waiting", "in_progress"].map(
      (status) => ["1", status, "false", false],
    ),
    ["1", "0", "true", false],
    ["error", "0", "false", false],
    ["1", "error", "false", false],
  ]) {
    writeFileSync(output, "");
    const r = spawnSync("bash", ["-e", "-c", step.run], {
      env: {
        PATH: cwd + ":" + process.env.PATH,
        GITHUB_OUTPUT: output,
        RUNNER_TEMP: cwd,
        CACHE_REF: "refs/heads/main",
        HITS: hits,
        BUSY: busy,
        SERIAL: serial,
      },
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    const [inputs, shards] = readFileSync(output, "utf8").trim().split("\n");
    assert.match(inputs, /^inputs=[a-f0-9]{64}$/);
    assert.deepEqual(
      JSON.parse(shards.slice("shards=".length)),
      split ? ["first", "second"] : ["all"],
    );
  }
});

test("the two shards cover all required and new journeys exactly once", () => {
  for (const names of [
    journeyNames(),
    [...journeyNames(), "ExtraJourney"].sort(),
  ]) {
    const a = journeySelection(names, "first");
    const b = journeySelection(names, "second");
    assert.deepEqual(a.selectors, a.expected);
    assert.deepEqual(
      b.selectors,
      a.selectors.map((x) => x.replace("only-testing", "skip-testing")),
    );
    assert.deepEqual(
      [...a.expected, ...b.expected].sort(),
      testSelectors(names),
    );
    for (const shard of [a, b]) {
      const ran = new Set(shard.expected.map((x) => x.split("/")[1]));
      assert.deepEqual(missingJourneys(shard.expected, ran), []);
      const missing = ran.values().next().value;
      ran.delete(missing);
      assert.deepEqual(missingJourneys(shard.expected, ran), [missing]);
    }
    assert.deepEqual(journeySelection(names, "all"), {
      selectors: [],
      expected: testSelectors(names),
    });
    assert.deepEqual(
      journeySelection(names, undefined),
      journeySelection(names, "all"),
    );
    assert.throws(() => journeySelection(names, "third"), /Unknown/);
  }
});

test("every shard must pass and failure artifacts have separate names", () => {
  assert.equal(jobs.journeys.if, jobs.plan.if);
  assert.equal(jobs.journeys.strategy["fail-fast"], false);
  assert.equal(
    steps.find((step) => step.run === "pnpm e2e:ios").env.E2E_JOURNEY_SHARD,
    "${{ matrix.shard }}",
  );
  assert.equal(
    steps.find((step) => step.if === "failure()").with.name,
    "ios-journeys-${{ matrix.shard }}",
  );
  const gate = jobs.gate;
  assert.deepEqual(gate.needs, ["plan", "journeys"]);
  for (const OUTCOME of [
    "success/success",
    "success/failure",
    "success/skipped",
    "success/cancelled",
    "failure/skipped",
  ]) {
    assert.equal(
      spawnSync("bash", ["-e", "-c", gate.steps[0].run], {
        env: { ...process.env, OUTCOME },
      }).status,
      OUTCOME === "success/success" ? 0 : 1,
    );
  }
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "e2e-products-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, "Debug-iphonesimulator", "Shelvr.app");
  const extension = join(app, "PlugIns", "ShareExtension.appex");
  mkdirSync(extension, { recursive: true });
  const bundle = (dir, id) =>
    writeFileSync(
      join(dir, "Info.plist"),
      `<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string></dict></plist>`,
    );
  bundle(app, "app.shelvr.save.e2e");
  bundle(extension, "app.shelvr.save.e2e.expo-sharing-extension");
  writeFileSync(
    join(root, "codesign"),
    '#!/bin/sh\nfor bundle do :; done\nbasename "$bundle" >> "$SIGN_LOG"\nexit "$SIGN_STATUS"\n',
    { mode: 0o755 },
  );
  const run = (options = {}) =>
    spawnSync(
      "python3",
      [
        "tools/configure-journeys.py",
        root,
        options.url ?? "http://127.0.0.1:3210",
      ],
      {
        encoding: "utf8",
        env: {
          PATH: root + ":" + process.env.PATH,
          EXPO_PUBLIC_REVENUECAT_TEST_KEY: options.key ?? "test_fixture",
          SIGN_LOG: join(root, "signed"),
          SIGN_STATUS: options.status ?? "0",
        },
      },
    );
  return { root, app, extension, bundle, run };
}

test("the current loopback address goes to both bundles and only the app gets the test store", (t) => {
  const { root, app, extension, run } = fixture(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    readFileSync(join(root, "signed"), "utf8"),
    "ShareExtension.appex\nShelvr.app\n",
  );
  const check = spawnSync(
    "python3",
    [
      "-c",
      `
import pathlib, plistlib, sys
app, extension = [plistlib.loads((pathlib.Path(p) / "Info.plist").read_bytes()) for p in sys.argv[1:]]
assert app['ShelvrConvexURL'] == extension['ShelvrConvexURL'] == 'http://127.0.0.1:3210'
assert app['ShelvrRevenueCatKey'] == 'test_fixture'
assert 'ShelvrRevenueCatKey' not in extension
`,
      app,
      extension,
    ],
    { encoding: "utf8" },
  );
  assert.equal(check.status, 0, check.stderr);
});

test("remote backends, non-test keys, failed signatures and other bundle IDs stop the run", (t) => {
  const { run, bundle, extension } = fixture(t);
  for (const options of [
    { url: "https://example.com" },
    { key: "wrong" },
    { status: "1" },
  ]) {
    assert.notEqual(run(options).status, 0);
  }
  bundle(extension, "wrong.bundle");
  assert.notEqual(run().status, 0);
});
