#!/usr/bin/env node
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import {
  chmod,
  lstat,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { isMainModule } from "./main-module.mjs";

const exec = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DERIVED = "apps/ios/build/e2e/derived";
const ARTIFACTS = "SourcePackages/artifacts";
const BACKGROUND = ["-c", "^mdworker", "-c", "^fileprovi"];
const OUTPUT = { maxBuffer: 256 * 1024 * 1024 };

async function cloneTree(from, to) {
  await exec("/bin/cp", ["-cRp", from, to]);
}

async function regularFiles(root, folder = "", files = new Map()) {
  const entries = await readdir(join(root, folder), { withFileTypes: true });
  for (const entry of entries) {
    const name = join(folder, entry.name);
    if (entry.isDirectory()) await regularFiles(root, name, files);
    else if (entry.isFile()) files.set(name, await lstat(join(root, name)));
  }
  return files;
}

async function unchangedSince(marker, files) {
  if (!existsSync(marker)) return false;
  const { mtimeMs } = await lstat(marker);
  return [...files.values()].every((file) => file.ctimeMs <= mtimeMs);
}

async function replaceIfSame(clone, path, stat) {
  const [ours, theirs] = await Promise.all([readFile(path), readFile(clone)]);
  if (!ours.equals(theirs)) return false;
  await chmod(clone, stat.mode & 0o7777);
  await utimes(clone, stat.atime, stat.mtime);
  const now = await lstat(path);
  if (now.ino !== stat.ino || now.ctimeMs !== stat.ctimeMs) return false;
  await rename(clone, path);
  return true;
}

const scratchName = (pid) => `packages-shared.${pid}.noindex`;

function exited(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
}

async function clearCrashedRuns(target) {
  for (const name of await readdir(target)) {
    const pid = Number(/^packages-shared\.(\d+)\.noindex$/.exec(name)?.[1]);
    if (pid > 0 && exited(pid))
      await rm(join(target, name), { recursive: true, force: true });
  }
}

export async function sharePackages(target, donors, clone = cloneTree) {
  const artifacts = join(target, ARTIFACTS);
  if (!existsSync(artifacts)) return 0;
  const marker = join(target, "packages-shared");
  const scratch = join(target, scratchName(process.pid));
  await clearCrashedRuns(target);
  const pending = await regularFiles(artifacts);
  if (pending.size === 0 || (await unchangedSince(marker, pending))) return 0;
  let bytes = 0;
  try {
    for (const donor of donors) {
      if (pending.size === 0) break;
      const source = join(donor, ARTIFACTS);
      if (!existsSync(source)) continue;
      await rm(scratch, { recursive: true, force: true });
      await clone(source, scratch);
      for (const [name, stat] of await regularFiles(scratch)) {
        const ours = pending.get(name);
        if (ours?.size !== stat.size) continue;
        const path = join(artifacts, name);
        if (!(await replaceIfSame(join(scratch, name), path, ours))) continue;
        pending.delete(name);
        bytes += ours.size;
      }
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  if (pending.size === 0) await writeFile(marker, "");
  return bytes;
}

function mayBuildIn(folder, command) {
  if (!/^(\/((?! -).)*\/)?xcodebuild( |$)/.test(command)) return false;
  if (command.includes(folder)) return true;
  const path = /-derivedDataPath (\S+)/.exec(command)?.[1];
  if (!path) return folder.includes("/DerivedData/");
  const place = normalize(`${path}/`).replace(/^(\.\.\/)+|\/$/g, "");
  return place.startsWith("/")
    ? [place, `/private${place}`].includes(folder)
    : folder.endsWith(`/${place}`);
}

export function inUse(folder, openPaths, commands, run = folder) {
  return (
    openPaths.some((path) => path === run || path.startsWith(`${run}/`)) ||
    commands.some((command) => mayBuildIn(folder, command))
  );
}

async function activity() {
  const [open, processes] = await Promise.all([
    exec("/usr/sbin/lsof", ["-wnP", ...BACKGROUND, "-Fn"], OUTPUT).catch(
      (error) => error,
    ),
    exec("/bin/ps", ["-axo", "args="], OUTPUT),
  ]);
  if (!open.stdout) throw new Error("Could not list open files");
  const paths = open.stdout
    .split("\n")
    .filter((line) => line.startsWith("n/"))
    .map((line) => line.slice(1));
  return [paths, processes.stdout.split("\n")];
}

async function buildFolders() {
  const { stdout } = await exec("git", [
    ...["-C", ROOT, "worktree", "list", "--porcelain", "-z"],
  ]);
  const checkouts = stdout
    .split("\0")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => join(line.slice("worktree ".length), DERIVED));
  const xcode = join(homedir(), "Library/Developer/Xcode/DerivedData");
  const builds = existsSync(xcode) ? await readdir(xcode) : [];
  const folders = [
    ...checkouts,
    ...builds
      .filter((name) => name.startsWith("Shelvr-"))
      .map((name) => join(xcode, name)),
  ].filter((folder) => existsSync(join(folder, ARTIFACTS)));
  return Promise.all(folders.map((folder) => realpath(folder)));
}

function report(folder, bytes) {
  const size = `${(bytes / 1e9).toFixed(1)} GB`;
  console.log(`Shared ${size} of package files in ${folder}`);
}

async function shareFolder(folder, run = folder) {
  const active = await activity();
  if (inUse(folder, ...active, run)) {
    console.log(`Skipped sharing package files: ${folder} is in use`);
    return;
  }
  const donors = (await buildFolders()).filter(
    (donor) => donor !== folder && !inUse(donor, ...active),
  );
  const bytes = await sharePackages(folder, donors);
  if (bytes > 0) report(folder, bytes);
}

export async function shareOwnPackages(derived) {
  if (!existsSync(join(derived, ARTIFACTS))) return;
  await shareFolder(await realpath(derived));
}

async function main() {
  let failed = false;
  for (const folder of await buildFolders()) {
    const run = basename(folder) === "derived" ? dirname(folder) : folder;
    try {
      await shareFolder(folder, run);
    } catch (error) {
      failed = true;
      console.error(`Could not share ${folder}: ${error.message}`);
    }
  }
  return failed ? 1 : 0;
}

if (isMainModule(import.meta.url)) process.exitCode = await main();
