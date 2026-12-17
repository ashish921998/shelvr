import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { createRepo } from "./temp-repo.mjs";

test("mobile files belong to native workspaces without affecting web", (t) => {
  const repo = createRepo("mobile-workspaces-");
  t.after(repo.remove);
  const files = [
    "package.json",
    "pnpm-workspace.yaml",
    "pnpm-lock.yaml",
    "turbo.json",
    "apps/backend/package.json",
    "apps/web/package.json",
    "apps/ios/package.json",
    "apps/android/package.json",
  ];
  repo.commit(
    "workspace",
    Object.fromEntries(files.map((path) => [path, readFileSync(path)])),
  );
  for (const [path, expected] of [
    ["apps/ios/Shelvr/HomeBar.swift", "shelvr-ios"],
    ["apps/android/kit/src/main/kotlin/Main.kt", "shelvr-android"],
    ["apps/web/src/app/page.tsx", "web-app"],
  ]) {
    repo.commit(path, { [path]: "changed" });
    const result = execFileSync(
      resolve("node_modules/.bin/turbo"),
      ["ls", "--filter=...[HEAD^]", "--output=json"],
      { cwd: repo.dir, encoding: "utf8" },
    );
    const affected = JSON.parse(result).packages.items.map((item) => item.name);
    assert.deepEqual(affected, [expected], path);
  }
});
