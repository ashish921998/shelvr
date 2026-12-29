import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { once } from "node:events";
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

const installPackages = (dir) =>
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));

function installFakePrettier(dir, script) {
  const packages = join(dir, "node_modules");
  mkdirSync(join(packages, ".bin"), { recursive: true });
  symlinkSync(
    join(ROOT, "node_modules", "lint-staged"),
    join(packages, "lint-staged"),
  );
  writeFileSync(join(packages, ".bin", "prettier"), script, { mode: 0o755 });
}

function createRepoWithWorktree(t, config = {}) {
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
      ...[
        ".husky",
        ".gitattributes",
        ".gitignore",
        ".lintstagedrc",
        ".prettierrc",
        "tools/with-format-lock.mjs",
      ],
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
  for (const [name, value] of Object.entries(config)) {
    main.git("config", name, value);
  }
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
    lock: join(main.dir, ".git", "format-lock.sqlite"),
    inWorktree,
    commit: (file, source) => {
      writeFileSync(join(worktree, file), source);
      main.git("-C", worktree, "add", file);
      return inWorktree("commit", "--quiet", "-m", file);
    },
    committed: (file) => inWorktree("show", `HEAD:${file}`).stdout,
  };
}

function expectFormatting({ commit, committed, inWorktree }) {
  const formatted = commit("a.json", UNFORMATTED);
  assert.equal(formatted.status, 0, formatted.stderr);
  assert.equal(committed("a.json"), FORMATTED);

  const broken = commit("broken.json", '{"a": \n');
  assert.notEqual(broken.status, 0, "A file Prettier rejects was committed.");
  assert.notEqual(inWorktree("cat-file", "-e", "HEAD:broken.json").status, 0);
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

const HOLD_LOCK = `
  const { DatabaseSync } = require("node:sqlite");
  const database = new DatabaseSync(process.argv[1]);
  database.exec("BEGIN EXCLUSIVE");
  console.log("held");
  process.stdin.resume();
`;

async function holdLock(t, lock) {
  const holder = spawn(process.execPath, ["-e", HOLD_LOCK, lock]);
  t.after(() => holder.kill("SIGKILL"));
  let stderr = "";
  holder.stderr.on("data", (chunk) => (stderr += chunk));
  await new Promise((resolve, reject) => {
    const deadline = setTimeout(
      () => reject(new Error(`The lock was not held in time. ${stderr}`)),
      10_000,
    );
    holder.stdout.once("data", resolve);
    holder.once("error", reject);
    holder.once("close", (code) =>
      reject(new Error(`The lock helper exited with ${code}. ${stderr}`)),
    );
    t.after(() => clearTimeout(deadline));
  });
  return holder;
}

test("a lock helper that cannot start fails its test with the cause", async (t) => {
  const missing = "/missing-folder/lock.sqlite";
  await assert.rejects(
    holdLock(t, missing),
    /exited with 1\. [\s\S]*unable to open database file/,
  );
});

test("a commit waits while another worktree formats, even one that is then killed", async (t) => {
  const { main, worktree, lock, committed, inWorktree } =
    createRepoWithWorktree(t);
  installPackages(main.dir);
  const holder = await holdLock(t, lock);
  writeFileSync(join(worktree, "a.json"), UNFORMATTED);
  assert.equal(inWorktree("add", "a.json").status, 0);
  const child = spawn("git", ["commit", "-qm", "a.json"], { cwd: worktree });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
    if (stderr.includes("waiting up to")) holder.kill("SIGKILL");
  });
  const [status] = await once(child, "close");
  assert.equal(status, 0, stderr);
  assert.equal(stderr.match(/waiting up to/g)?.length, 1);
  assert.equal(committed("a.json"), FORMATTED);
});

test("a commit is refused when another worktree keeps formatting", async (t) => {
  const { main, lock, commit, inWorktree } = createRepoWithWorktree(t);
  installPackages(main.dir);
  await holdLock(t, lock);
  process.env.FORMAT_LOCK_WAIT_SECONDS = "1";
  t.after(() => delete process.env.FORMAT_LOCK_WAIT_SECONDS);

  const result = commit("a.json", UNFORMATTED);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not committed, because another worktree/);
  assert.notEqual(inWorktree("cat-file", "-e", "HEAD:a.json").status, 0);
});

test("a native-only commit skips the lock even while another worktree formats", async (t) => {
  const { main, lock, commit } = createRepoWithWorktree(t);
  installPackages(main.dir);
  await holdLock(t, lock);
  process.env.FORMAT_LOCK_WAIT_SECONDS = "0";
  t.after(() => delete process.env.FORMAT_LOCK_WAIT_SECONDS);

  const result = commit("View.swift", "struct View {}\n");
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /waiting up to/);
});

test("every lint-staged extension reaches the formatter on its own", (t) => {
  const { worktree, commit } = createRepoWithWorktree(t);
  const config = JSON.parse(
    readFileSync(join(worktree, ".lintstagedrc"), "utf8"),
  );
  const patterns = Object.keys(config);
  assert.equal(patterns.length, 1);
  const match = /^\*\*\/\*\.\{([a-z0-9,]+)\}$/.exec(patterns[0]);
  assert.ok(match, "Update the staged-file probe for this lint-staged pattern");
  mkdirSync(join(worktree, "nested"));
  for (const extension of match[1].split(",")) {
    const result = commit(`nested/file.${extension}`, "test\n");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /formatting was not checked/, extension);
  }
});

test("a trusted external diff cannot hide staged whitespace from Prettier", (t) => {
  const { main, commit, committed } = createRepoWithWorktree(t, {
    "diff.external": "true",
    "diff.trustExitCode": "true",
  });
  installPackages(main.dir);
  assert.equal(commit("file.json", "{}\n").status, 0);
  const result = commit("file.json", UNFORMATTED);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(committed("file.json"), FORMATTED);
});

test("deletions and renames out of scope skip the formatter", (t) => {
  const { commit, inWorktree } = createRepoWithWorktree(t);
  assert.equal(commit("a.json", FORMATTED).status, 0);
  assert.equal(commit("b.json", FORMATTED).status, 0);
  assert.equal(inWorktree("rm", "a.json").status, 0);
  assert.equal(inWorktree("mv", "b.json", "b.txt").status, 0);
  const result = inWorktree("commit", "-qm", "remove JSON");
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /formatting was not checked/);
});

test("Git pathspec settings cannot hide nested staged files from Prettier", (t) => {
  const { main, worktree, inWorktree } = createRepoWithWorktree(t);
  installPackages(main.dir);
  mkdirSync(join(worktree, "nested"));
  const path = "nested/broken.json";
  writeFileSync(join(worktree, path), '{"a": \n');
  assert.equal(inWorktree("add", path).status, 0);
  for (const flag of [
    "--literal-pathspecs",
    "--noglob-pathspecs",
    "--glob-pathspecs",
  ]) {
    const result = inWorktree(flag, "commit", "-qm", "invalid", "--", path);
    assert.notEqual(result.status, 0, flag);
    assert.match(result.stderr + result.stdout, /SyntaxError/);
  }
});

test("a mixed commit formats nested files, including a rename into scope", (t) => {
  const { main, worktree, inWorktree, commit, committed } =
    createRepoWithWorktree(t);
  installPackages(main.dir);
  assert.equal(commit("source.txt", UNFORMATTED).status, 0);
  mkdirSync(join(worktree, "nested"));
  assert.equal(inWorktree("mv", "source.txt", "nested/data.json").status, 0);
  const result = commit("View.swift", "struct View {}\n");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(committed("nested/data.json"), FORMATTED);
});

const FORMAT_IF_LOCKED = `#!/usr/bin/env node
  const { writeFileSync } = require("node:fs");
  const { DatabaseSync } = require("node:sqlite");
  const database = new DatabaseSync(process.env.FORMAT_LOCK);
  try {
    database.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    if (error.errstr !== "database is locked") throw error;
    writeFileSync(process.argv.at(-1), "formatted under the lock");
    process.exit();
  }
  throw new Error("The lock was free while formatting.");
`;

test("a commit holds the lock while it formats", (t) => {
  const { main, lock, commit, committed } = createRepoWithWorktree(t);
  installFakePrettier(main.dir, FORMAT_IF_LOCKED);
  process.env.FORMAT_LOCK = lock;
  t.after(() => delete process.env.FORMAT_LOCK);

  const result = commit("a.json", UNFORMATTED);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(committed("a.json"), "formatted under the lock");
});

const KILL_LOCK_HOLDER = `#!/bin/sh
pid=$$
until ps -o args= -p "$pid" | grep -q with-format-lock; do
  pid=$(ps -o ppid= -p "$pid" | tr -d " ")
  [ "$pid" -gt 1 ] || exit 1
done
kill -9 "$pid"
`;

test("lint-staged stops when the lock's process is killed", (t) => {
  const { main, commit, inWorktree } = createRepoWithWorktree(t);
  installFakePrettier(main.dir, KILL_LOCK_HOLDER);

  const result = commit("a.json", UNFORMATTED);
  assert.notEqual(result.status, 0);
  assert.notEqual(inWorktree("cat-file", "-e", "HEAD:a.json").status, 0);
  assert.match(main.git("stash", "list"), /lint-staged automatic backup/);
});

test("the hooks run in a checkout that turns line endings into CRLF", (t) => {
  const { main, worktree, commit, inWorktree } = createRepoWithWorktree(t, {
    "core.autocrlf": "true",
  });
  const checkedOut = (file) => readFileSync(join(worktree, file), "utf8");
  assert.match(checkedOut(".prettierrc"), /\r\n/);

  const result = commit("a.json", FORMATTED);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /formatting was not checked/);

  const remote = createRepo("git-hooks-remote-");
  t.after(remote.remove);
  main.git("remote", "add", "origin", remote.dir);
  const push = inWorktree("push", "--quiet", "origin", "topic");
  assert.equal(push.status, 0, push.stderr);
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
