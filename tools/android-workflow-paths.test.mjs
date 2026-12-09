import assert from "node:assert/strict";
import { readFileSync, readdirSync, readlinkSync } from "node:fs";
import { dirname, join, matchesGlob, relative, resolve } from "node:path";
import { test } from "node:test";

const workflow = readFileSync(".github/workflows/android.yml", "utf8");

function triggerPaths(trigger) {
  const block = workflow.match(
    new RegExp(
      `\\n  ${trigger}:\\n[\\s\\S]*?\\n    paths:\\n((?:      - .+\\n)+)`,
    ),
  )?.[1];
  assert.ok(block, `${trigger} has no paths filter`);
  return [...block.matchAll(/- "([^"]+)"/g)].map(([, glob]) => glob);
}

function symlinkTargets(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink())
      return [relative(".", resolve(dir, readlinkSync(path)))];
    if (entry.isDirectory() && !["build", ".gradle"].includes(entry.name))
      return symlinkTargets(path);
    return [];
  });
}

test("Android workflow runs when a file it reads through a symlink changes", () => {
  const targets = symlinkTargets("apps/android");
  assert.ok(targets.length > 0);
  for (const trigger of ["pull_request", "push"]) {
    const globs = triggerPaths(trigger);
    const missing = targets.filter(
      (target) => !globs.some((glob) => matchesGlob(target, glob)),
    );
    assert.deepEqual(
      missing,
      [],
      `add these to ${trigger}.paths in .github/workflows/android.yml`,
    );
  }
});
