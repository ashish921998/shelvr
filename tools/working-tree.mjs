import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function forkPoint(baseRef, headRef) {
  try {
    return execFileSync("git", ["merge-base", baseRef, headRef], {
      encoding: "utf8",
    }).trim();
  } catch (error) {
    if (error.status !== 1) throw error;
    throw new Error(
      `${baseRef} and ${headRef} share no history. Fetch it all (actions/checkout fetch-depth: 0).`,
    );
  }
}

export function workingTree() {
  const folder = mkdtempSync(join(tmpdir(), "working-tree-"));
  const index = join(folder, "index");
  const git = (...args) =>
    execFileSync("git", args, {
      encoding: "utf8",
      env: { ...process.env, GIT_INDEX_FILE: index },
    }).trim();
  try {
    copyFileSync(
      execFileSync("git", ["rev-parse", "--git-path", "index"], {
        encoding: "utf8",
      }).trim(),
      index,
    );
    git("add", "--all");
    return git("write-tree");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
