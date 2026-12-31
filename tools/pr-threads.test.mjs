import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { summarizeThreads } from "./pr-threads.mjs";

const thread = (id, fields = {}) => ({
  id,
  path: "example.ts",
  line: 5,
  isResolved: false,
  isOutdated: false,
  ...fields,
});
function page(
  nodes,
  { head = "a".repeat(40), total = nodes.length, more = false } = {},
) {
  const reviewThreads = {
    totalCount: total,
    nodes,
    pageInfo: { hasNextPage: more, endCursor: "cursor" },
  };
  const pullRequest = {
    number: 7,
    headRefOid: head,
    baseRefName: "main",
    state: "OPEN",
    isDraft: false,
    reviewDecision: null,
    reviewThreads,
  };
  return { data: { repository: { pullRequest } } };
}

test("include the last page even when every thread on the first was resolved", () => {
  const full = Array.from({ length: 100 }, (_, i) =>
    thread(String(i), { isResolved: true }),
  );
  const result = summarizeThreads(7, [
    page(full, { total: 102, more: true }),
    page([thread("open"), thread("old", { line: null, isOutdated: true })], {
      total: 102,
    }),
  ]);
  assert.deepEqual(result, {
    number: 7,
    headRefOid: "a".repeat(40),
    baseRefName: "main",
    state: "OPEN",
    isDraft: false,
    reviewDecision: null,
    totalThreads: 102,
    unresolved: [
      { id: "open", path: "example.ts", line: 5, isOutdated: false },
      { id: "old", path: "example.ts", line: null, isOutdated: true },
    ],
  });
});

test("a fresh request reflects resolutions even when the head stays the same", (t) => {
  const run = cli(t);
  const current = (isResolved) =>
    JSON.parse(
      run(JSON.stringify([page([thread("t", { isResolved })])])).stdout,
    );
  assert.equal(current(false).unresolved.length, 1);
  assert.deepEqual(current(true).unresolved, []);
  assert.equal(summarizeThreads(7, [page([])]).totalThreads, 0);
});

test("reject incomplete, inconsistent or duplicated pages instead of reporting a clear PR", () => {
  const first = page([thread("a")], { total: 2, more: true });
  for (const pages of [
    [],
    [{ data: { repository: { pullRequest: null } } }],
    [{ ...page([]), errors: [{ message: "partial" }] }],
    [page([], { total: 1 })],
    [{ ...page([]), errors: {} }],
    [page([thread("a", { isResolved: null })])],
    [page([thread({})])],
    [page([thread("a", { path: true })])],
    [page([thread("a", { line: 0 })])],
    [page([thread("a", { isOutdated: "false" })])],
    [first],
    [first, page([thread("a")], { total: 2 })],
    [first, page([thread("b")], { total: 2, head: "b".repeat(40) })],
    [first, page([thread("b")], { total: 3 })],
  ])
    assert.throws(() => summarizeThreads(7, pages));
  assert.throws(() => summarizeThreads(8, [page([])]));
});

test("invalid PR numbers do not contact GitHub", (t) => {
  const run = cli(t);
  for (const args of [
    [],
    ["0"],
    ["-1"],
    ["abc"],
    ["7", "8"],
    ["1e2"],
    ["2147483648"],
  ]) {
    const result = run("[]", { args });
    assert.equal(result.status, 1);
    assert.deepEqual(result.args, []);
    assert.match(result.stderr, /Usage/);
  }
});

test("reject a retargeted PR or changed review decision on the same head", () => {
  for (const change of [
    { baseRefName: "release" },
    { reviewDecision: "CHANGES_REQUESTED" },
    { state: "CLOSED" },
    { isDraft: true },
  ]) {
    const second = page([thread("b")], { total: 2 });
    Object.assign(second.data.repository.pullRequest, change);
    assert.throws(
      () =>
        summarizeThreads(7, [
          page([thread("a")], { total: 2, more: true }),
          second,
        ]),
      /changed during pagination/,
    );
  }
});

const script = fileURLToPath(new URL("./pr-threads.mjs", import.meta.url));

function cli(t) {
  const dir = mkdtempSync(join(tmpdir(), "pr-threads-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, "gh"),
    `#!/bin/sh
printf '%s\\0' "$@" > calls
/bin/cat response
exit "$GH_STATUS"
`,
    { mode: 0o700 },
  );
  return (response, { args = ["7"], status = 0 } = {}) => {
    writeFileSync(join(dir, "response"), response);
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd: dir,
      env: { PATH: dir, GH_STATUS: String(status) },
      encoding: "utf8",
    });
    const file = join(dir, "calls");
    return {
      ...result,
      args: existsSync(file)
        ? readFileSync(file, "utf8").split("\0").slice(0, -1)
        : [],
    };
  };
}

test("the CLI requests and reads every page, even above 1 MiB", (t) => {
  const pages = Array.from({ length: 60 }, (_, i) =>
    page(
      Array.from({ length: 100 }, (_, j) =>
        thread("T" + (i * 100 + j), {
          path: "folder/".repeat(15) + "example.ts",
          isResolved: i !== 59 || j !== 99,
        }),
      ),
      { total: 6000, more: i < 59 },
    ),
  );
  const raw = JSON.stringify(pages);
  assert.ok(Buffer.byteLength(raw) > 1024 * 1024);
  const { status, stdout, stderr, args } = cli(t)(raw);
  assert.equal(status, 0, stderr);
  assert.deepEqual(args.slice(0, 2), ["api", "graphql"]);
  for (const flag of [
    "--paginate",
    "--slurp",
    "owner={owner}",
    "repo={repo}",
    "number=7",
  ])
    assert.ok(args.includes(flag), flag);
  const query = args.find((a) => a.startsWith("query="));
  assert.match(query, /\$endCursor:\s*String\b/);
  assert.match(query, /pullRequest\(number:\s*\$number\)/);
  for (const name of [
    "number",
    "headRefOid",
    "baseRefName",
    "state",
    "isDraft",
    "reviewDecision",
    "totalCount",
  ])
    assert.ok(query.split(/\W+/).includes(name), name);
  assert.match(query, /after:\s*\$endCursor\b/);
  assert.match(query, /pageInfo\s*\{[^}]*hasNextPage[^}]*endCursor/);
  const fields = query
    .match(/nodes\s*\{([^}]+)\}/)[1]
    .trim()
    .split(/\s+/);
  assert.deepEqual(fields.sort(), [
    "id",
    "isOutdated",
    "isResolved",
    "line",
    "path",
  ]);
  const result = JSON.parse(stdout);
  assert.equal(result.totalThreads, 6000);
  assert.deepEqual(
    result.unresolved.map((t) => t.id),
    ["T5999"],
  );
});

test("the CLI fails without partial output on a failed command, invalid JSON or excessive input", (t) => {
  const run = cli(t);
  const valid = JSON.stringify([page([])]);
  for (const [input, code, reason] of [
    [valid, 1, /gh.*failed/i],
    ["invalid JSON", 0, /invalid JSON/i],
    [valid.padEnd(8 * 1024 * 1024 + 1), 0, /8 MiB/],
  ]) {
    const result = run(input, { status: code });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, reason);
  }
});

test("malformed GitHub fields cannot report success and unrequested data never reaches stdout", (t) => {
  const run = cli(t);
  for (const overrides of [
    { headRefOid: true },
    { headRefOid: "truncated" },
    { headRefOid: ["a".repeat(40)] },
    { baseRefName: null },
    { state: undefined },
    { isDraft: 1 },
    { reviewDecision: [] },
    {
      reviewThreads: {
        nodes: "",
        totalCount: 0,
        pageInfo: { hasNextPage: false },
      },
    },
  ]) {
    const item = page([]);
    Object.assign(item.data.repository.pullRequest, overrides);
    const result = run(JSON.stringify([item]));
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
  }
  const item = page([]);
  item.data.repository.pullRequest.body = "unrequested";
  const result = run(JSON.stringify([item]));
  assert.equal(result.status, 0);
  assert.equal("body" in JSON.parse(result.stdout), false);
});
