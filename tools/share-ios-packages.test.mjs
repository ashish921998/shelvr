import assert from "node:assert/strict";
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

import { inUse, sharePackages } from "./share-ios-packages.mjs";

const clone = async (from, to) => cpSync(from, to, { recursive: true });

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
  assert.equal(existsSync(join(target, "packages-shared.noindex")), false);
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
  assert.equal(existsSync(join(target, "packages-shared.noindex")), false);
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

test("a folder is in use when a process opens it or names it", () => {
  assert.equal(inUse("/b/one", ["/b/one/build.db"], []), true);
  assert.equal(
    inUse("/b/one", [], ["xcodebuild -derivedDataPath /b/one"]),
    true,
  );
  assert.equal(inUse("/b/one", ["/b/one-two/build.db"], ["node"]), false);
  assert.equal(inUse("/b/one", [], ["zsh -c du /b/one"]), false);
});
