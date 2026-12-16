import assert from "node:assert/strict";
import { test } from "node:test";
import verifyCi from "./verify-ci.cjs";

const passingRun = {
  head_sha: "selected-sha",
  head_repository: { full_name: "owner/repo" },
  run_number: 10,
  status: "completed",
  conclusion: "success",
};

async function checkCi(runs, payload = {}, mainHead = "selected-sha") {
  const failures = [];
  const outputs = {};
  await verifyCi({
    context: {
      repo: { owner: "owner", repo: "repo" },
      sha: "selected-sha",
      payload,
    },
    core: {
      setFailed: (message) => failures.push(message),
      setOutput: (name, value) => {
        outputs[name] = value;
      },
      notice: () => {},
    },
    github: {
      rest: {
        actions: { listWorkflowRuns: "listWorkflowRuns" },
        repos: {
          getBranch: async (args) => {
            assert.equal(args.branch, "main");
            return { data: { commit: { sha: mainHead } } };
          },
        },
      },
      paginate: async (method, args) => {
        assert.equal(method, "listWorkflowRuns");
        assert.equal(args.workflow_id, "ci.yml");
        assert.equal(args.head_sha, "selected-sha");
        assert.equal(args.branch, "main");
        assert.equal(args.event, "push");
        return runs;
      },
    },
  });
  return { failures, deployable: outputs.deployable };
}

test("deploys the tip of main when its CI passed", async () => {
  for (const payload of [{}, { workflow_run: { head_sha: "selected-sha" } }]) {
    const result = await checkCi([passingRun], payload);
    assert.deepEqual(result.failures, []);
    assert.equal(result.deployable, "true");
  }
});

test("rejects missing, failed, pending, wrong-commit and fork CI", async () => {
  for (const runs of [
    [],
    [{ ...passingRun, conclusion: "failure" }],
    [{ ...passingRun, status: "in_progress", conclusion: null }],
    [{ ...passingRun, head_sha: "another-sha" }],
    [{ ...passingRun, head_repository: { full_name: "fork/repo" } }],
    [passingRun, { ...passingRun, run_number: 11, conclusion: "failure" }],
  ]) {
    const result = await checkCi(runs);
    assert.equal(result.failures.length, 1);
    assert.equal(result.deployable, "false");
  }
});

test("does not deploy a commit main has already moved past", async () => {
  const result = await checkCi([passingRun], {}, "newer-sha");
  assert.equal(result.deployable, "false");
  assert.deepEqual(result.failures, []);
});

async function checkTip(mainHead) {
  const failures = [];
  await verifyCi.requireTip({
    context: {
      repo: { owner: "owner", repo: "repo" },
      sha: "selected-sha",
      payload: {},
    },
    core: { setFailed: (message) => failures.push(message) },
    github: {
      rest: {
        repos: {
          getBranch: async (args) => {
            assert.equal(args.branch, "main");
            return { data: { commit: { sha: mainHead } } };
          },
        },
      },
    },
  });
  return failures;
}

test("refuses a deploy when main advances while it is queued", async () => {
  assert.deepEqual(await checkTip("selected-sha"), []);
  const failures = await checkTip("newer-sha");
  assert.equal(failures.length, 1);
  assert.match(failures[0], /newer-sha/);
});
