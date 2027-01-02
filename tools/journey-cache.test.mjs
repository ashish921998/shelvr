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

const workflow = readFileSync(".github/workflows/e2e-ios.yml", "utf8");
const { jobs, on } = parse(workflow);
const steps = jobs.journeys.steps;

test("only an exact match for the current simulator build can skip Xcode", () => {
  const lookup = steps.find((step) => step.id === "products");
  const build = steps.find((step) => step.run?.includes("build-for-testing"));
  const inputs = steps.find((step) => step.id === "build").run;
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

test("every miss builds before the secrets step, and only trusted runs save the build", () => {
  const build = steps.find((step) => step.id === "compile");
  const save = steps.find((step) =>
    step.with?.key?.includes("steps.products.outputs.cache-primary-key"),
  );
  const tests = steps.find((step) => step.run === "pnpm e2e:ios");
  const lookup = steps.find((step) => step.id === "products");
  assert.ok(steps.indexOf(build) < steps.indexOf(tests));
  assert.equal(build["continue-on-error"], undefined);
  assert.doesNotMatch(build.run, /\|\|/);
  assert.equal(tests.if, undefined);
  assert.equal(tests.env.E2E_TEST_PRODUCTS, lookup.with.path);
  for (const event of ["pull_request", "push", "workflow_dispatch"]) {
    for (const hit of ["true", "false", ""]) {
      const context = {
        github: { event_name: event },
        steps: { products: { outputs: { hit } } },
      };
      const enabled = (step) =>
        runInNewContext(step.if.replaceAll("cache-hit", "hit"), context);
      assert.equal(enabled(build), hit !== "true");
      assert.equal(enabled(save), event !== "pull_request" && hit !== "true");
    }
  }
});

test("a compiler hit still builds and only a successful push can seed the compiler cache", () => {
  const products = steps.find((step) => step.id === "products");
  const restore = steps.find((step) => step.id === "compiler");
  const compile = steps.find((step) => step.id === "compile");
  const save = steps.find((step) =>
    step.with?.key?.includes("steps.compiler.outputs.cache-primary-key"),
  );
  assert.ok(steps.indexOf(products) < steps.indexOf(restore));
  assert.ok(steps.indexOf(restore) < steps.indexOf(compile));
  assert.ok(steps.indexOf(compile) < steps.indexOf(save));
  assert.match(restore.with.key, /steps\.build\.outputs\.platform/);
  assert.match(restore.with.key, /hashFiles\(.*Package\.resolved/);
  assert.doesNotMatch(restore.with.key, /steps\.build\.outputs\.inputs/);
  assert.equal(restore.with["restore-keys"], undefined);
  assert.equal(restore.if, compile.if);
  assert.match(compile.run, /COMPILATION_CACHE_ENABLE_CACHING=YES/);
  assert.ok(
    compile.run.includes('COMPILATION_CACHE_CAS_PATH="$RUNNER_TEMP/compiler"'),
  );
  for (const event of ["pull_request", "push", "workflow_dispatch"]) {
    for (const hit of ["true", "false", ""]) {
      for (const outcome of ["success", "skipped", "failure"]) {
        const enabled = runInNewContext(
          save.if.replaceAll("cache-hit", "hit"),
          {
            github: { event_name: event },
            steps: { compiler: { outputs: { hit } }, compile: { outcome } },
          },
        );
        assert.equal(
          enabled,
          event === "push" && outcome === "success" && hit !== "true",
        );
      }
    }
  }
});

test("only test products and compiler outputs are saved before runtime configuration", () => {
  const configure = steps.findIndex(
    (step) => step.env?.EXPO_PUBLIC_REVENUECAT_TEST_KEY,
  );
  const saves = steps.filter((step) =>
    step.uses?.startsWith("actions/cache/save@"),
  );
  assert.equal(saves.length, 2);
  assert.doesNotMatch(JSON.stringify(steps.slice(0, configure)), /secrets\./);
  for (const [id, path] of [
    ["products", "journeys/Build/Products"],
    ["compiler", "compiler"],
  ]) {
    const lookup = steps.find((step) => step.id === id);
    const save = saves.find((step) => step.with.path === lookup.with.path);
    assert.ok(save && steps.indexOf(save) < configure);
    assert.equal(save.with.path, "${{ runner.temp }}/" + path);
    assert.equal(
      save.with.key,
      "${{ steps." + id + ".outputs.cache-primary-key }}",
    );
  }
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
