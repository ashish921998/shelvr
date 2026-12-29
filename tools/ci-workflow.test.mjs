import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const { jobs } = parse(readFileSync(".github/workflows/ci.yml", "utf8"));
const { backend, check } = jobs;

test("CI runs each local gate command, with backend coverage split across runners", () => {
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
  const expected = scripts["check:code"]
    .replace("pnpm run coverage", scripts.coverage)
    .split(" && ");
  const commands = check.needs
    .flatMap((id) => jobs[id].steps)
    .filter(
      (step) =>
        step.run?.startsWith("pnpm ") &&
        !step.if &&
        !step.run.startsWith("pnpm install"),
    )
    .flatMap(({ run }) => {
      if (run !== "pnpm exec turbo run lint typecheck")
        return run.split(" --shard=")[0];
      assert.equal(scripts.lint, "turbo run lint");
      assert.equal(scripts.typecheck, "turbo run typecheck");
      return ["pnpm run lint", "pnpm run typecheck"];
    });
  assert.deepEqual(commands.sort(), expected.sort());
});

test("the required check rejects any failed, cancelled or skipped dependency", () => {
  assert.equal(check.name, "check");
  assert.equal(check.if, "always()");
  const gate = check.steps[0];
  assert.equal(
    gate.env.OUTCOME,
    check.needs.map((id) => "${{ needs." + id + ".result }}").join("/"),
  );
  const results = check.needs.map(() => "success");
  const run = () =>
    spawnSync("bash", ["-e", "-c", gate.run], {
      env: { ...process.env, OUTCOME: results.join("/") },
    }).status;
  assert.equal(run(), 0);
  for (const index of results.keys()) {
    for (const state of ["failure", "cancelled", "skipped", ""]) {
      results[index] = state;
      assert.equal(run(), 1);
    }
    results[index] = "success";
  }
});

test("the combined backend check needs a nonempty report from every shard and applies the default thresholds", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ci-reports-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const reports = join(dir, "reports");
  mkdirSync(reports);
  const merge = check.steps.at(-1);
  const run = () =>
    spawnSync("bash", ["-e", "-c", 'pnpm() { echo "$@"; }\n' + merge.run], {
      env: { ...process.env, RUNNER_TEMP: dir },
      encoding: "utf8",
    });
  const shards = backend.strategy.matrix.shard;
  assert.deepEqual(
    shards,
    Array.from({ length: shards.length }, (_, i) => i + 1),
  );
  for (const shard of shards) {
    const file = join(reports, `blob-${shard}.json`);
    writeFileSync(file, "report");
  }
  assert.equal(
    run().stdout.trim(),
    `--filter backend test:coverage --mergeReports=${reports}`,
  );
  for (const shard of shards) {
    const file = join(reports, `blob-${shard}.json`);
    const rejected = () => {
      const result = run();
      assert.equal(result.status, 1);
      assert.match(result.stdout, new RegExp(`::error::.*shard ${shard}\\b`));
      assert.doesNotMatch(result.stdout, /--mergeReports/);
    };
    writeFileSync(file, "");
    rejected();
    rmSync(file);
    rejected();
    writeFileSync(file, "report");
  }
});
