import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  readlinkSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { createRepo } from "./temp-repo.mjs";
import { inUse, sharePackages } from "./share-ios-packages.mjs";

const clone = async (from, to) => cpSync(from, to, { recursive: true });

const scratch = (target, pid = process.pid) =>
  join(target, `packages-shared.${pid}.noindex`);

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), "share-packages-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (build, name) =>
    join(dir, build, "SourcePackages/artifacts", name);
  const build = (name, files) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(path(name, file)), { recursive: true });
      writeFileSync(path(name, file), text);
    }
    return join(dir, name);
  };
  return { build, path };
}

test("identical files are replaced and keep their mode and time", async (t) => {
  const { build, path } = workspace(t);
  const donor = build("donor", { "sentry/lib": "same" });
  const target = build("target", { "sentry/lib": "same" });
  const file = path("target", "sentry/lib");
  chmodSync(file, 0o755);
  utimesSync(file, 1000, 1000);
  const before = statSync(file);

  assert.equal(await sharePackages(target, [donor], clone), 4);

  const after = statSync(file);
  assert.notEqual(after.ino, before.ino);
  assert.equal(after.mode, before.mode);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.equal(readFileSync(file, "utf8"), "same");
  assert.equal(existsSync(scratch(target)), false);
});

test("linked folders inside a framework are left alone", async (t) => {
  const { build, path } = workspace(t);
  const donor = build("donor", { "Versions/A/lib": "same" });
  const target = build("target", { "Versions/A/lib": "same" });
  symlinkSync("A", path("donor", "Versions/Current"));
  symlinkSync("A", path("target", "Versions/Current"));
  const keepLinks = async (from, to) =>
    cpSync(from, to, { recursive: true, verbatimSymlinks: true });

  assert.equal(await sharePackages(target, [donor], keepLinks), 4);

  assert.equal(readlinkSync(path("target", "Versions/Current")), "A");
});

test("a file that differs from every donor is kept", async (t) => {
  const { build, path } = workspace(t);
  const donor = build("donor", { lib: "old!", extra: "donor only" });
  const target = build("target", { lib: "new!", own: "mine" });

  assert.equal(await sharePackages(target, [donor], clone), 0);

  assert.equal(readFileSync(path("target", "lib"), "utf8"), "new!");
  assert.equal(readFileSync(path("target", "own"), "utf8"), "mine");
  assert.equal(existsSync(path("target", "extra")), false);
});

test("a later donor supplies what the first one lacks", async (t) => {
  const { build } = workspace(t);
  const first = build("first", { a: "aa" });
  const second = build("second", { a: "aa", b: "bbb" });
  const target = build("target", { a: "aa", b: "bbb" });

  assert.equal(await sharePackages(target, [first, second], clone), 5);
});

test("a shared build is skipped until its packages change", async (t) => {
  const { build, path } = workspace(t);
  const donor = build("donor", { lib: "same" });
  const target = build("target", { lib: "same" });
  await sharePackages(target, [donor], clone);
  const unused = () => assert.fail("cloned an unchanged build");
  assert.equal(await sharePackages(target, [donor], unused), 0);

  await new Promise((done) => setTimeout(done, 20));
  writeFileSync(path("target", "lib"), "same");
  assert.equal(await sharePackages(target, [donor], clone), 4);
});

test("a failed clone leaves the build as it was", async (t) => {
  const { build, path } = workspace(t);
  const donor = build("donor", { lib: "same" });
  const target = build("target", { lib: "same" });
  const broken = async (from, to) => {
    cpSync(from, to, { recursive: true });
    throw new Error("disk full");
  };

  await assert.rejects(sharePackages(target, [donor], broken), /disk full/);

  assert.equal(readFileSync(path("target", "lib"), "utf8"), "same");
  assert.equal(existsSync(scratch(target)), false);
});

test(
  "the macOS clone is independent of its donor",
  { skip: process.platform !== "darwin" },
  async (t) => {
    const { build, path } = workspace(t);
    const donor = build("donor", { lib: "same" });
    const target = build("target", { lib: "same" });
    assert.equal(await sharePackages(target, [donor]), 4);
    writeFileSync(path("target", "lib"), "edit");
    assert.equal(readFileSync(path("donor", "lib"), "utf8"), "same");
  },
);

test("a file rebuilt during the comparison keeps its new content", async (t) => {
  const { build, path } = workspace(t);
  const donor = build("donor", { lib: "v1" });
  const target = build("target", { lib: "v1" });
  const racing = async (from, to) => {
    cpSync(from, to, { recursive: true });
    await new Promise((done) => setTimeout(done, 20));
    writeFileSync(path("target", "lib"), "v1");
  };
  const { ino } = statSync(path("target", "lib"));

  assert.equal(await sharePackages(target, [donor], racing), 0);

  assert.equal(statSync(path("target", "lib")).ino, ino);
});

test("a run clears what a crashed run left and no other run's files", async (t) => {
  const { build } = workspace(t);
  const donor = build("donor", { lib: "same" });
  const target = build("target", { lib: "same" });
  const crashed = spawnSync(process.execPath, ["-e", ""]).pid;
  for (const pid of [crashed, process.ppid]) mkdirSync(scratch(target, pid));

  assert.equal(await sharePackages(target, [donor], clone), 4);

  assert.equal(existsSync(scratch(target, crashed)), false);
  assert.equal(existsSync(scratch(target, process.ppid)), true);
});

test(
  "the command shares idle checkouts and skips one in use",
  { skip: process.platform !== "darwin" },
  async (t) => {
    const repo = createRepo("share-command-");
    t.after(repo.remove);
    const tools = new URL(".", import.meta.url);
    for (const name of ["main-module.mjs", "share-ios-packages.mjs"])
      cpSync(new URL(name, tools), join(repo.dir, "tools", name));
    repo.commit("start");
    const files = ["", "idle", "busy"].map((name) => {
      const checkout = join(repo.dir, name);
      if (name) repo.git("worktree", "add", "--quiet", "--detach", checkout);
      const file = join(
        checkout,
        "apps/ios/build/e2e/derived/SourcePackages/artifacts/lib",
      );
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "same");
      return file;
    });
    const before = files.map((file) => statSync(file).ino);
    const holder = spawn("/usr/bin/tail", ["-f", files[2]]);
    t.after(() => holder.kill());
    await once(holder.stdout, "data");

    const result = spawnSync(
      process.execPath,
      [join(repo.dir, "tools/share-ios-packages.mjs")],
      { encoding: "utf8", env: { ...process.env, HOME: repo.dir } },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Skipped sharing package files: .*busy/);
    const changed = files.map((file, i) => statSync(file).ino !== before[i]);
    assert.deepEqual(changed, [true, true, false]);
  },
);

test("a folder is in use when a process opens it or names it", () => {
  assert.equal(inUse("/b/one", ["/b/one/build.db"], []), true);
  assert.equal(
    inUse("/b/one", [], ["xcodebuild -derivedDataPath /b/one"]),
    true,
  );
  assert.equal(inUse("/b/one", ["/b/one-two/build.db"], ["node"]), false);
  assert.equal(inUse("/b/one", [], ["zsh -c du /b/one"]), false);
});

test("a build that does not name its folder counts where it may write", () => {
  const derived = "/r/apps/ios/build/e2e/derived";
  const xcode = "/u/Library/Developer/Xcode/DerivedData/Shelvr-a";
  const bare = ["/X.app/usr/bin/xcodebuild -scheme Shelvr build"];
  assert.equal(inUse(xcode, [], bare), true);
  assert.equal(inUse(derived, [], bare), false);
  const relative = ["xcodebuild -derivedDataPath build/e2e/derived test"];
  assert.equal(inUse(derived, [], relative), true);
  const nearby = ["xcodebuild -derivedDataPath ../build/e2e/derived test"];
  assert.equal(inUse(derived, [], nearby), true);
  for (const path of ["build/e2e/derived/", "./build/e2e/x/../derived"]) {
    const command = [`xcodebuild -derivedDataPath ${path} test`];
    assert.equal(inUse(derived, [], command), true, path);
  }
  const dotted = [
    "xcodebuild -derivedDataPath /r/apps/ios/./build/e2e/derived/",
  ];
  assert.equal(inUse(derived, [], dotted), true);
  const linked = ["xcodebuild -derivedDataPath /tmp/r/./derived test"];
  assert.equal(inUse("/private/tmp/r/derived", [], linked), true);
  const run = "/r/apps/ios/build/e2e";
  assert.equal(inUse(derived, [], relative, run), true);
  assert.equal(inUse(derived, [`${run}/run.lock.sqlite`], [], run), true);
  const shell = ['zsh -c "xcodebuild -derivedDataPath build/e2e/derived"'];
  assert.equal(inUse(derived, [], shell), false);
  const elsewhere = ["xcodebuild -derivedDataPath /other/derived test"];
  assert.equal(inUse(derived, [], elsewhere), false);
  assert.equal(inUse(xcode, [], elsewhere), false);
});
