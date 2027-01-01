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
  assert.equal(build.if, "steps.products.outputs.cache-hit != 'true'");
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

test("both caches are saved before runtime configuration and never written by PRs", () => {
  const configure = steps.findIndex(
    (step) => step.env?.EXPO_PUBLIC_REVENUECAT_TEST_KEY,
  );
  const saves = steps.filter((step) =>
    step.uses?.startsWith("actions/cache/save@"),
  );
  assert.equal(saves.length, 2);
  assert.doesNotMatch(JSON.stringify(steps.slice(0, configure)), /secrets\./);
  for (const save of saves) {
    assert.ok(steps.indexOf(save) < configure);
    assert.match(save.if, /github.event_name != 'pull_request'/);
    assert.match(
      save.with.path,
      /^\$\{\{ runner\.temp \}\}\/journeys\/(Build\/Products|SourcePackages\/repositories)$/,
    );
    assert.ok(
      steps.some(
        (step) =>
          step.uses?.startsWith("actions/cache/restore@") &&
          step.with.path === save.with.path,
      ),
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
