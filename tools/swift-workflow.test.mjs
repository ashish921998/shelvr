import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { createRepo } from "./temp-repo.mjs";

const file = ".github/workflows/swift-ios.yml";
const source = readFileSync(file, "utf8");
const { on, jobs } = parse(source);
const { scope, "swift-ios": build, "swift-gate": gate } = jobs;
const paths = on.push.paths;
const RESULTS = ["success", "failure", "cancelled", "skipped"];

const runStep = (step, options) =>
  spawnSync("bash", ["-e", "-c", step.run], { encoding: "utf8", ...options });

test("the Swift gate reports on every pull request and is never skipped", () => {
  assert.ok(Object.hasOwn(on, "pull_request"));
  assert.equal(on.pull_request, null);
  assert.equal(gate.if, "always()");
  assert.deepEqual(gate.needs, ["scope", "swift-ios"]);
  assert.equal(gate.strategy, undefined);
  assert.equal(gate.steps.length, 1);
  assert.equal(gate.steps[0].if, undefined);
});

test("no other job reports under the Swift gate's name", () => {
  const names = readdirSync(".github/workflows").flatMap((name) => {
    const workflow = parse(readFileSync(`.github/workflows/${name}`, "utf8"));
    return Object.entries(workflow.jobs).map(([id, job]) => job.name ?? id);
  });
  assert.equal(names.filter((name) => name === gate.name).length, 1);
});

test("the Swift gate passes only when the Mac passed or was out of scope", () => {
  assert.deepEqual(gate.steps[0].env, {
    OUTCOME:
      "${{ needs.scope.result }}/${{ needs.scope.outputs.swift }}/${{ needs.swift-ios.result }}",
  });
  const passed = [];
  for (const scopeResult of RESULTS) {
    for (const changed of ["true", "false", ""]) {
      for (const result of RESULTS) {
        const OUTCOME = `${scopeResult}/${changed}/${result}`;
        const { status } = runStep(gate.steps[0], {
          env: { ...process.env, OUTCOME },
        });
        if (status === 0) passed.push(OUTCOME);
      }
    }
  }
  assert.deepEqual(passed, ["success/true/success", "success/false/skipped"]);
});

test("Swift tests and the simulator build overlap and either failure blocks the gate", (t) => {
  for (const [id, job] of Object.entries(jobs)) {
    for (const part of [job, ...job.steps])
      assert.equal(part["continue-on-error"], undefined, id);
  }
  const step = build.steps.find(({ run }) => run?.startsWith("swift test"));
  assert.equal(step.if, undefined);
  for (const [tests, app] of [
    [0, 0],
    [7, 0],
    [0, 8],
    [7, 8],
  ]) {
    const cwd = mkdtempSync(join(tmpdir(), "swift-checks-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    for (const [name, other, code] of [
      ["swift", "xcodebuild", tests],
      ["xcodebuild", "swift", app],
    ]) {
      writeFileSync(
        join(cwd, name),
        `#!/bin/bash
printf '%s\\n' "$@" > ${name}.args
for i in {1..100}; do
  if [[ -f ${other}.args ]]; then exit ${code}; fi
  sleep 0.02
done
exit 99
`,
        { mode: 0o755 },
      );
    }
    const result = runStep(step, {
      cwd,
      timeout: 5000,
      env: {
        ...process.env,
        PATH: cwd + ":" + process.env.PATH,
        RUNNER_TEMP: cwd,
      },
    });
    assert.equal(result.status, tests || app ? 1 : 0, result.stderr);
    assert.match(
      result.stdout,
      new RegExp(`ShelvrKit exit ${tests}, simulator build exit ${app}`),
    );
    const args = (name) =>
      readFileSync(join(cwd, `${name}.args`), "utf8")
        .trimEnd()
        .split("\n");
    const swift = args("swift");
    const xcode = args("xcodebuild");
    const cachePaths = (args, flag) =>
      args.flatMap((arg, i) => (arg === flag ? [args[i + 1]] : []));
    assert.deepEqual(cachePaths(swift, "--cache-path"), [
      join(cwd, "swift-packages"),
    ]);
    assert.deepEqual(cachePaths(xcode, "-packageCachePath"), [
      join(cwd, "xcode-packages"),
    ]);
    assert.match(
      swift.join(" "),
      /^test --package-path ShelvrKit .* --skip Live/,
    );
    assert.match(
      xcode.join(" "),
      /-scheme Shelvr .*platform=iOS Simulator .*ARCHS=arm64 .*build/,
    );
  }
});

test("only the scope decides whether the single Mac starts", () => {
  assert.equal(scope.if, undefined);
  assert.equal(scope.outputs.swift, "${{ steps.scope.outputs.swift }}");
  assert.equal(build.needs, "scope");
  assert.equal(build.if, "needs.scope.outputs.swift == 'true'");
  assert.equal(build["runs-on"], "macos-26");
  assert.equal(build.strategy, undefined);
  assert.deepEqual(
    Object.keys(jobs).filter((id) => jobs[id]["runs-on"] !== "ubuntu-latest"),
    ["swift-ios"],
  );
});

const scopeStep = scope.steps.find(({ id }) => id === "scope");

const runScope = (repo, event = "pull_request") => {
  const output = join(repo.dir, ".git/github-output");
  rmSync(output, { force: true });
  const { status } = runStep(scopeStep, {
    cwd: repo.dir,
    env: {
      ...process.env,
      GITHUB_EVENT_NAME: event,
      GITHUB_OUTPUT: output,
    },
  });
  return status === 0 ? readFileSync(output, "utf8").trim() : "failed";
};

const mergePullRequest = (
  repo,
  change,
  base = "main",
  start = "fork-point",
) => {
  repo.git("update-ref", "refs/remotes/origin/main", "main");
  repo.git("switch", "--quiet", "-C", "change", start);
  change();
  repo.git("switch", "--quiet", "--detach", base);
  repo.git("merge", "--quiet", "--no-ff", "-m", "merge", "change");
};

test("a pull request starts the Swift jobs exactly when it changes a listed path", (t) => {
  const repo = createRepo("swift-scope-");
  t.after(repo.remove);
  repo.commit("base", {
    [file]: source,
    "apps/ios/ShareExtension/Old.swift": "let old = 1\n",
    "README.md": "base\n",
  });
  repo.git("tag", "fork-point");
  repo.commit("Swift change already on main", {
    "apps/ios/Shelvr/Main.swift": "let main = 1\n",
  });

  for (const path of paths) assert.match(path, /^!?[\w./*-]+$/);
  const samples = paths
    .filter((path) => !path.startsWith("!"))
    .map((path) =>
      path.replaceAll("**", "deep/er/file.txt").replaceAll("*", "sample"),
    );
  for (const [path, expected] of [
    ...samples.map((path) => [path, true]),
    ["apps/ios/Shelvr/New.swift", true],
    ["apps/ios/ShelvrKit/Tests/Tests.swift", true],
    ["apps/ios/Config/prepare-billing.sh", true],
    ["apps/ios/Shelvr.xcodeproj/project.pbxproj", true],
    ["apps/ios/DESIGN.md", true],
    ["apps/ios/ShelvrUITests/SaveLinkJourney.swift", false],
    ["apps/ios/ShelvrUITests/Support/Wait.swift", false],
    ["apps/ios/Config/release.sh", false],
    ["apps/ios/ci_scripts/ci_post_clone.sh", false],
    [file, true],
    ["locales/en.json", true],
    ["apps/backend/convex/testdata/push/example.json", true],
    ["apps/backend/convex/model/tripCountries.json", true],
    ["README.md", false],
    ["apps/web/src/app/page.tsx", false],
    ["apps/android/app/Example.kt", false],
    ["apps/backend/convex/model/other.json", false],
    ["locales/nested/en.json", false],
    [".github/workflows/ci.yml", false],
  ]) {
    mergePullRequest(repo, () =>
      repo.commit(path, {
        [path]: path === file ? `${source}\n` : "changed\n",
      }),
    );
    assert.equal(runScope(repo), `swift=${expected}`, path);
  }

  mergePullRequest(repo, () =>
    repo.commit("mixed", {
      "apps/ios/ShelvrUITests/Support/Wait.swift": "test",
      "apps/ios/Shelvr/App.swift": "app",
    }),
  );
  assert.equal(runScope(repo), "swift=true");
  mergePullRequest(repo, () => {
    repo.git("mv", "apps/ios/ShareExtension/Old.swift", "Old.swift");
    repo.commit("move a Swift file out");
  });
  assert.equal(runScope(repo), "swift=true");

  mergePullRequest(repo, () => {
    repo.commit("UI test", { "apps/ios/ShelvrUITests/Journey.swift": "test" });
    repo.git(
      "mv",
      "apps/ios/ShareExtension/Old.swift",
      "apps/ios/ShelvrUITests/Old.swift",
    );
    repo.commit("move a source file into the UI test target");
  });
  assert.equal(runScope(repo), "swift=true");
});

test("a stacked pull request counts the Swift changes it would carry into main", (t) => {
  const repo = createRepo("swift-scope-");
  t.after(repo.remove);
  repo.commit("base", {
    [file]: source,
    "apps/ios/Shelvr/Parent.swift": "main\n",
  });
  for (const [branch, path, change, expected] of [
    ["swift-parent", "apps/ios/Shelvr/Parent.swift", "README.md", true],
    [
      "mixed-parent",
      "apps/ios/Shelvr/Parent.swift",
      "apps/ios/ShelvrUITests/Journey.swift",
      true,
    ],
    ["ui-parent", "apps/ios/ShelvrUITests/Journey.swift", "README.md", false],
    ["docs-parent", "docs/parent.md", "README.md", false],
    [
      "undone-parent",
      "apps/ios/Shelvr/Parent.swift",
      "apps/ios/Shelvr/Parent.swift",
      true,
    ],
  ]) {
    repo.git("switch", "--quiet", "-c", branch, "main");
    repo.commit(branch, { [path]: "parent\n" });
    mergePullRequest(
      repo,
      () => repo.commit("child", { [change]: "main\n" }),
      branch,
      branch,
    );
    assert.equal(runScope(repo), `swift=${expected}`, branch);
  }
});

test("a stacked pull request counts Swift changes its parent reverted after the fork", (t) => {
  const repo = createRepo("swift-scope-");
  t.after(repo.remove);
  repo.commit("base", { [file]: source });
  repo.git("switch", "--quiet", "-c", "parent");
  repo.commit("add Swift", { "apps/ios/Shelvr/New.swift": "let new = 1\n" });
  repo.git("tag", "child-fork");
  repo.git("revert", "--no-edit", "HEAD");
  mergePullRequest(
    repo,
    () => repo.commit("docs", { "README.md": "docs\n" }),
    "parent",
    "child-fork",
  );
  assert.equal(runScope(repo), "swift=true");
});

test("a pull request that undoes a merged Swift change counts it despite two merge bases", (t) => {
  const swiftFile = "apps/ios/Shelvr/New.swift";
  for (const mainFirst of [true, false]) {
    const repo = createRepo("swift-scope-");
    t.after(repo.remove);
    const at = (date) => {
      process.env.GIT_COMMITTER_DATE = `2026-01-0${date}T00:00:00Z`;
    };
    t.after(() => delete process.env.GIT_COMMITTER_DATE);
    at(1);
    repo.commit("base", { [file]: source, [swiftFile]: "old\n" });
    repo.git("switch", "--quiet", "-c", "parent");
    at(mainFirst ? 3 : 2);
    repo.commit("parent", { [swiftFile]: "new\n" });
    repo.git("switch", "--quiet", "main");
    at(mainFirst ? 2 : 3);
    repo.commit("main moves", { "docs/main.md": "main\n" });
    repo.git("tag", "main-moved");
    at(4);
    repo.git("merge", "--quiet", "--no-ff", "-m", "merge parent", "parent");
    mergePullRequest(
      repo,
      () => {
        repo.git("merge", "--quiet", "-m", "merge main", "main-moved");
        repo.commit("undo", { [swiftFile]: "old\n" });
      },
      "main",
      "parent",
    );
    assert.equal(runScope(repo), "swift=true", `main first: ${mainFirst}`);
  }
});

test("a push or manual run always starts the Swift jobs, and an unreadable diff fails", (t) => {
  const repo = createRepo("swift-scope-");
  t.after(repo.remove);
  repo.commit("only commit", { [file]: source });
  assert.equal(runScope(repo, "push"), "swift=true");
  assert.equal(runScope(repo, "workflow_dispatch"), "swift=true");
  assert.equal(runScope(repo), "failed");
  repo.git("tag", "fork-point");
  mergePullRequest(repo, () => repo.commit("docs", { "README.md": "docs\n" }));
  assert.equal(runScope(repo), "swift=false");
  repo.git("update-ref", "-d", "refs/remotes/origin/main");
  assert.equal(runScope(repo), "failed");
  assert.equal(scope.steps[0].if, "github.event_name == 'pull_request'");
  assert.deepEqual(scope.steps[0].with, {
    "persist-credentials": false,
    "fetch-depth": 0,
    filter: "blob:none",
  });
});
