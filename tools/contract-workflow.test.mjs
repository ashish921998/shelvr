import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";

import { createRepo } from "./temp-repo.mjs";

const { steps } = parse(readFileSync(".github/workflows/ci.yml", "utf8")).jobs[
  "convex-api"
];

test("the contract job can read both trees and older PR trailers offline", (t) => {
  const remote = createRepo("contract-remote-");
  t.after(remote.remove);
  const local = createRepo("contract-local-");
  t.after(local.remove);
  const path = "apps/backend/convex/items.ts";
  remote.git("config", "uploadpack.allowFilter", "true");
  remote.commit("root", { [path]: "export const items = 1;" });
  remote.git("checkout", "-qb", "topic");
  remote.commit("first\n\nConvex-Api: changed", {
    [path]: "export const items = 2;",
  });
  remote.commit("second");
  remote.commit("third");
  remote.git("checkout", "-q", "main");
  remote.commit("base moved");
  remote.git("merge", "--no-ff", "-qm", "merge", "topic");
  const sha = remote.git("rev-parse", "HEAD").trim();

  const [checkout, history] = steps;
  assert.equal(checkout.with["persist-credentials"], false);
  local.git("remote", "add", "origin", pathToFileURL(remote.dir).href);
  local.git(
    "fetch",
    "--quiet",
    "--no-tags",
    "--depth=" + checkout.with["fetch-depth"],
    "origin",
    sha,
  );
  local.git("checkout", "--quiet", "--detach", sha);
  const result = spawnSync("bash", ["-e", "-c", history.run], {
    cwd: local.dir,
    env: { ...process.env, GITHUB_SHA: sha, GH_TOKEN: "" },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  local.git("remote", "remove", "origin");
  for (const step of steps.slice(-2)) {
    const [, base, head] = step.run.match(
      /^node tools\/verify-(?:convex-api|comments)\.mjs (\S+) (\S+)$/,
    );
    assert.equal(
      local.git("show", base + ":" + path),
      "export const items = 1;",
    );
    assert.equal(
      local.git("show", head + ":" + path),
      "export const items = 2;",
    );
    assert.equal(
      local
        .git(
          "log",
          "--format=%(trailers:key=Convex-Api,valueonly)",
          base + ".." + head,
        )
        .trim(),
      "changed",
    );
  }
});
