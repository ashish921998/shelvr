import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewThreads } from "./pr-threads.mjs";

const thread = (id, fields = {}) => ({
  id,
  path: "example.ts",
  line: 5,
  isResolved: false,
  isOutdated: false,
  ...fields,
});
function page(nodes, { head = "v1", total = nodes.length, more = false } = {}) {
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
  const result = reviewThreads("7", (number) => {
    assert.equal(number, 7);
    return [
      page(full, { total: 102, more: true }),
      page([thread("open"), thread("old", { line: null, isOutdated: true })], {
        total: 102,
      }),
    ];
  });
  assert.deepEqual(result, {
    number: 7,
    headRefOid: "v1",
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

test("a fresh request reflects resolutions even when the head stays the same", () => {
  let pending = true;
  const read = () => [page([thread("t", { isResolved: !pending })])];
  assert.equal(reviewThreads("7", read).unresolved.length, 1);
  pending = false;
  assert.deepEqual(reviewThreads("7", read).unresolved, []);
  assert.equal(reviewThreads("7", () => [page([])]).totalThreads, 0);
});

test("reject incomplete, inconsistent or duplicated pages instead of reporting a clear PR", () => {
  const first = page([thread("a")], { total: 2, more: true });
  for (const pages of [
    [],
    [{ data: { repository: { pullRequest: null } } }],
    [{ ...page([]), errors: [{ message: "partial" }] }],
    [page([], { total: 1 })],
    [page([thread("a", { isResolved: null })])],
    [first],
    [first, page([thread("a")], { total: 2 })],
    [first, page([thread("b")], { total: 2, head: "v2" })],
    [first, page([thread("b")], { total: 3 })],
  ])
    assert.throws(() => reviewThreads("7", () => pages));
  assert.throws(() => reviewThreads("8", () => [page([])]));
});

test("invalid PR numbers do not contact GitHub", () => {
  const read = () => assert.fail("unexpected request");
  for (const arg of ["", "0", "-1", "abc", "7 8", "1e2", "999999999999"])
    assert.throws(() => reviewThreads(arg, read), /Usage/);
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
        reviewThreads("7", () => [
          page([thread("a")], { total: 2, more: true }),
          second,
        ]),
      /changed during pagination/,
    );
  }
});
