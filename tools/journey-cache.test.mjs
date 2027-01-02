import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parse } from "yaml";

const workflow = readFileSync(".github/workflows/e2e-ios.yml", "utf8");
const { jobs, on } = parse(workflow);
const steps = jobs.journeys.steps;

test("edits to the package test target reuse the app but changes to build inputs never do", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "journey-key-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd });
  git("init", "-q");
  const script = steps.find((step) => step.id === "build").run;
  const key = (path, content = "first") => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), content);
    git("add", "--", path);
    const output = join(cwd, "output");
    writeFileSync(output, "");
    execFileSync(
      "bash",
      [
        "-e",
        "-c",
        `xcodebuild() { [[ "$*" == "-version" ]] && echo 'Build version X'; }
        xcrun() { [[ "$*" == "--sdk iphonesimulator --show-sdk-build-version" ]] && echo SDK; }
        ${script}`,
      ],
      {
        cwd,
        env: {
          ...process.env,
          RUNNER_TEMP: cwd,
          RUNNER_ARCH: "arm64",
          GITHUB_OUTPUT: output,
        },
      },
    );
    const result = readFileSync(output, "utf8");
    assert.match(result, /platform=arm64-X-SDK/);
    assert.match(result, /inputs=[a-f0-9]{64}/);
    return result;
  };
  const unit = "apps/ios/ShelvrKit/Tests/ShelvrKitTests/ModelTests.swift";
  const original = key("apps/ios/Shelvr/App.swift");
  assert.equal(key(unit), original);
  assert.equal(key(unit, "changed"), original);
  for (const input of [
    "apps/ios/Shelvr/App.swift",
    "apps/ios/ShelvrKit/Package.swift",
    "apps/ios/ShelvrKit/Sources/ShelvrKit/Model.swift",
    "apps/ios/ShelvrUITests/Journey.swift",
    "apps/ios/ShareExtension/Share.swift",
    "locales/en.json",
    ".github/workflows/e2e-ios.yml",
  ]) {
    assert.notEqual(key(input), key(input, "changed"), input);
  }
});

test("only an exact match for the current simulator build can skip Xcode", () => {
  const lookup = steps.find((step) => step.id === "products");
  const build = steps.find((step) => step.run?.includes("build-for-testing"));
  assert.ok(lookup.with.key.includes("steps.build.outputs.inputs"));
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

test("only a run started by hand takes screenshots and keeps them where the tests wrote them", () => {
  const ask = steps.find((step) => step.run?.includes("JOURNEY_SCREENSHOTS="));
  const keep = steps.find((step) => step.with?.name === "ios-screenshots");
  const tests = steps.find((step) => step.run === "pnpm e2e:ios");
  assert.ok(steps.indexOf(ask) < steps.indexOf(tests));
  assert.ok(steps.indexOf(keep) > steps.indexOf(tests));
  for (const event of ["pull_request", "push", "workflow_dispatch"]) {
    const context = { github: { event_name: event }, cancelled: () => false };
    for (const step of [ask, keep]) {
      assert.equal(
        runInNewContext(step.if, context),
        event === "workflow_dispatch",
      );
    }
  }
  assert.ok(
    ask.run.includes(
      'TEST_RUNNER_JOURNEY_SCREENSHOTS=$RUNNER_TEMP/screenshots" >>',
    ),
  );
  assert.equal(keep.with.path, "${{ runner.temp }}/screenshots/*.png");
  const missing = keep.with["if-no-files-found"].slice(3, -2);
  for (const [status, expected] of [
    ["success", "error"],
    ["failure", "ignore"],
  ]) {
    assert.equal(runInNewContext(missing, { job: { status } }), expected);
  }
  const helper = readFileSync(
    "apps/ios/ShelvrUITests/Support/Capture.swift",
    "utf8",
  );
  assert.ok(helper.includes('environment["JOURNEY_SCREENSHOTS"]'));
});

test("the journeys boot without background services but keep those their screens use", () => {
  const { run } = steps.find((step) => step.run?.includes("simctl create"));
  const list = "tools/journey-simulator-services-off.plist";
  assert.ok(run.includes(`${list} "$store/disabled.plist"`));
  assert.ok(on.pull_request.paths.includes(list));
  const off = readFileSync(list, "utf8").matchAll(/<key>(.+?)<\/key>/g);
  const names = [...off].map(([, service]) =>
    service.replace("com.apple.", ""),
  );
  assert.ok(names.includes("apsd"));
  for (const used of [
    "storekitd",
    "sharingd",
    "assetsd",
    "MapKit.SnapshotService",
    "akd",
    "swcd",
    "contactsd",
    "calaccessd",
    "assistantd",
  ]) {
    assert.ok(!names.includes(used), used);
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
