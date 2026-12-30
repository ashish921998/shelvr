import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), "workspace-tests-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const helper = join(root, "tools/test-workspace.sh");
  for (const folder of ["tools", "apps/backend", "apps/web"]) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  copyFileSync(new URL("./test-workspace.sh", import.meta.url), helper);
  writeFileSync(join(root, "apps/backend/job.test.ts"), "");
  writeFileSync(join(root, "apps/web/page.test.tsx"), "");
  writeFileSync(
    join(root, "pnpm"),
    `#!/bin/sh
printf '%s\\n' "$*"
if [ "$1" = install ]; then exit "\${INSTALL_STATUS:-0}"; fi
exit "\${TEST_STATUS:-0}"
`,
    { mode: 0o755 },
  );
  const run = (args, env = {}) =>
    spawnSync("sh", [helper, ...args], {
      cwd: join(root, "apps/backend"),
      encoding: "utf8",
      env: { PATH: root + ":/usr/bin:/bin", ...env },
    });
  return { root, run };
}

test("a missing file or an out-of-workspace path never triggers an install", (t) => {
  const { run } = workspace(t);
  for (const args of [
    [],
    ["backend"],
    ["web", "missing.test.ts"],
    ["web", "../backend/job.test.ts"],
    ["unknown", "file"],
  ]) {
    const result = run(args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
  }
});

test("a fresh worktree installs once, propagates setup failure and returns the test status", (t) => {
  const { run } = workspace(t);
  const args = ["backend", "job.test.ts"];
  const install =
    "install --frozen-lockfile --prefer-offline --ignore-scripts\n";
  const bad = run(args, { INSTALL_STATUS: "7" });
  assert.equal(bad.status, 7);
  assert.equal(bad.stdout, install);
  const red = run(args, { TEST_STATUS: "1" });
  assert.equal(red.status, 1);
  assert.equal(
    red.stdout,
    install + "--dir apps/backend exec vitest run job.test.ts\n",
  );
});

test("a root or app Vitest install runs the selected suite without reinstalling", (t) => {
  for (const location of [".", "apps/web"]) {
    const { root, run } = workspace(t);
    const bin = join(root, location, "node_modules/.bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "vitest"), "", { mode: 0o755 });
    const result = run(["web", "page.test.tsx", "-t", "first render"]);
    assert.equal(result.status, 0);
    assert.equal(
      result.stdout,
      "--dir apps/web exec vitest run page.test.tsx -t first render\n",
    );
  }
});
