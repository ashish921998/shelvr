import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createRepo } from "./temp-repo.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const { scripts } = JSON.parse(
  readFileSync(join(ROOT, "package.json"), "utf8"),
);
const UNFORMATTED = '{"a":1,\n"b":   2}\n';
const FORMATTED = '{ "a": 1, "b": 2 }\n';

const isLocked = (lock) =>
  lstatSync(lock, { throwIfNoEntry: false }) !== undefined;

const installPackages = (dir) =>
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));

function createRepoWithWorktree(t) {
  const main = createRepo("git-hooks-");
  const worktrees = `${main.dir}-worktrees`;
  const worktree = join(worktrees, "topic");
  t.after(() => {
    main.remove();
    rmSync(worktrees, { recursive: true, force: true });
  });

  const tracked = main
    .git(
      ...["-C", ROOT, "ls-files", "-z", "--"],
      ...[".husky", ".gitignore", ".lintstagedrc", ".prettierrc"],
    )
    .split("\0")
    .filter(Boolean);
  for (const file of tracked) cpSync(join(ROOT, file), join(main.dir, file));
  main.commit("root");

  const prepare = spawnSync("sh", ["-c", scripts.prepare], {
    cwd: main.dir,
    encoding: "utf8",
  });
  assert.equal(prepare.status, 0, prepare.stderr);
  main.git("worktree", "add", "--quiet", "-b", "topic", worktree);
  const otherTools = join(worktrees, "node_modules", ".bin");
  mkdirSync(otherTools, { recursive: true });
  writeFileSync(
    join(otherTools, "prettier"),
    "#!/bin/sh\necho 'not the Prettier of this repository' >&2\nexit 1\n",
    { mode: 0o755 },
  );

  const inWorktree = (...args) => main.attempt("-C", worktree, ...args);
  return {
    main,
    worktree,
    tracked,
    lock: join(main.dir, ".git", "lint-staged.lock"),
    inWorktree,
    commit: (file, source) => {
      writeFileSync(join(worktree, file), source);
      main.git("-C", worktree, "add", file);
      return inWorktree("commit", "--quiet", "-m", file);
    },
    committed: (file) => inWorktree("show", `HEAD:${file}`).stdout,
  };
}

function expectFormatting({ commit, committed, inWorktree, lock }) {
  const formatted = commit("a.json", UNFORMATTED);
  assert.equal(formatted.status, 0, formatted.stderr);
  assert.equal(committed("a.json"), FORMATTED);

  const broken = commit("broken.json", '{"a": \n');
  assert.notEqual(broken.status, 0, "A file Prettier rejects was committed.");
  assert.notEqual(inWorktree("cat-file", "-e", "HEAD:broken.json").status, 0);
  assert.equal(isLocked(lock), false, "The hook left its lock behind.");
}

test("every hook has a tracked starter in the folder core.hooksPath names", (t) => {
  const { main, tracked } = createRepoWithWorktree(t);
  const hooksPath = main.git("config", "core.hooksPath").trim();
  const hooks = tracked.filter((file) => /^\.husky\/[^/]+$/.test(file));
  assert.notEqual(hooks.length, 0);
  for (const hook of hooks) {
    const starter = `${hooksPath}/${basename(hook)}`;
    assert.match(
      main.git("ls-files", "--stage", "--", starter),
      /^100755 /,
      `Git skips ${hook} unless ${starter} is tracked and executable. Use git add --force: an older install can leave a .gitignore there.`,
    );
  }
});

test("a worktree without packages formats with the main checkout's", (t) => {
  const repo = createRepoWithWorktree(t);
  installPackages(repo.main.dir);
  expectFormatting(repo);
});

test("a worktree with packages does not need the main checkout's", (t) => {
  const repo = createRepoWithWorktree(t);
  installPackages(repo.worktree);
  expectFormatting(repo);
});

test("a commit waits while another worktree formats, because they share a stash", (t) => {
  const { main, worktree, lock, commit, committed } = createRepoWithWorktree(t);
  installPackages(main.dir);
  const released = `${worktree}-released`;
  symlinkSync(String(process.pid), lock);
  const release = `
    const { rmSync, writeFileSync } = require("node:fs");
    const [released, lock] = process.argv.slice(1);
    setTimeout(() => {
      writeFileSync(released, "");
      rmSync(lock);
    }, 2000);
  `;
  spawn(process.execPath, ["-e", release, released, lock]);

  const result = commit("a.json", UNFORMATTED);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(released), true, "The commit did not wait.");
  assert.equal(result.stderr.match(/waiting up to/g)?.length, 1);
  assert.equal(committed("a.json"), FORMATTED);
});

test("a commit clears the lock of a process that is gone", (t) => {
  const repo = createRepoWithWorktree(t);
  installPackages(repo.main.dir);
  symlinkSync(String(spawnSync("true").pid), repo.lock);
  const result = repo.commit("a.json", UNFORMATTED);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /waiting/);
  assert.equal(repo.committed("a.json"), FORMATTED);
  assert.equal(isLocked(repo.lock), false);
});

test("with no packages anywhere a commit goes through and says so once", (t) => {
  const { commit, committed } = createRepoWithWorktree(t);
  const result = commit("a.json", UNFORMATTED);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(committed("a.json"), UNFORMATTED);
  assert.match(
    result.stdout + result.stderr,
    /^pre-commit: formatting was not checked, [^\n]+\n$/,
  );
});

test("with no packages anywhere a bad push is still refused", (t) => {
  const { main, commit, inWorktree } = createRepoWithWorktree(t);
  const remote = createRepo("git-hooks-remote-");
  t.after(remote.remove);
  main.git("remote", "add", "origin", remote.dir);
  const push = () => inWorktree("push", "--quiet", "origin", "topic");

  commit("a.txt", "one\n");
  const clean = push();
  assert.equal(clean.status, 0, clean.stderr);

  commit("a.txt", "one \n");
  const refused = push();
  assert.notEqual(refused.status, 0, "Trailing whitespace was pushed.");
  assert.match(refused.stderr, /a\.txt:1: trailing whitespace/);
});
