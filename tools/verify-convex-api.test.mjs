import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { createRepo } from "./temp-repo.mjs";
import {
  ACKNOWLEDGEMENT,
  diffSignatures,
  formatReport,
  isAcknowledged,
  isBreaking,
  moduleName,
  signatures,
} from "./verify-convex-api.mjs";

const path = (name) => `apps/backend/convex/${name}.ts`;
const tree = (modules) =>
  new Map(
    Object.entries(modules).map(([name, source]) => [path(name), source]),
  );

const shared = `
import { v } from "convex/values";
export const itemValidator = v.object({ _id: v.id("items"), title: v.string() });
`;

const items = `
import { v } from "convex/values";
import { query, mutation, internalQuery } from "./_generated/server";
import { itemValidator } from "./model/items";

export const listItems = query({
  args: {},
  returns: v.array(itemValidator),
  handler: async (ctx) => [],
});

export const deleteItem = mutation({
  args: { itemId: v.id("items") },
  returns: v.null(),
  handler: async (ctx, args) => null,
});

export const reindex = internalQuery({
  args: { cursor: v.string() },
  returns: v.null(),
  handler: async () => null,
});
`;

const base = tree({ items, "model/items": shared });

test("a module path reads as the Convex API path", () => {
  assert.equal(moduleName(path("items")), "items");
  assert.equal(moduleName(path("model/items")), "model/items");
});

test("public functions are collected and internal ones are not", () => {
  const found = [...signatures(base).keys()].sort();
  assert.deepEqual(found, ["items:deleteItem", "items:listItems"]);
});

test("narrowing an argument validator is a change", () => {
  const head = tree({
    "model/items": shared,
    items: items.replace(
      'args: { itemId: v.id("items") }',
      'args: { itemId: v.id("items"), reason: v.string() }',
    ),
  });
  const diff = diffSignatures(signatures(base), signatures(head));
  assert.deepEqual(diff.changed, ["items:deleteItem"]);
  assert.equal(isBreaking(diff), true);
});

test("a validator that moved in another file changes every caller's contract", () => {
  const head = tree({
    items,
    "model/items": shared.replace(
      "title: v.string()",
      "title: v.optional(v.string())",
    ),
  });
  const diff = diffSignatures(signatures(base), signatures(head));
  assert.deepEqual(diff.changed, ["items:listItems"]);
  assert.equal(isBreaking(diff), true);
});

test("a new function is additive and does not fail", () => {
  const head = tree({
    "model/items": shared,
    items: `${items}
export const pinItem = mutation({
  args: { itemId: v.id("items") },
  returns: v.null(),
  handler: async () => null,
});
`,
  });
  const diff = diffSignatures(signatures(base), signatures(head));
  assert.deepEqual(diff.added, ["items:pinItem"]);
  assert.deepEqual(diff.changed, []);
  assert.equal(isBreaking(diff), false);
});

test("a function an installed app could still call is a removal", () => {
  const head = tree({
    "model/items": shared,
    items: items.replace(/export const deleteItem[\s\S]*?\n\}\);\n/, ""),
  });
  const diff = diffSignatures(signatures(base), signatures(head));
  assert.deepEqual(diff.removed, ["items:deleteItem"]);
  assert.equal(isBreaking(diff), true);
});

test("reformatting and handler edits are not contract changes", () => {
  for (const source of [
    items.replace(/\n/g, "\n   "),
    items.replace(
      "handler: async (ctx) => []",
      "handler: async (ctx) => {\n    return [];\n  }",
    ),
  ]) {
    const diff = diffSignatures(
      signatures(base),
      signatures(tree({ items: source, "model/items": shared })),
    );
    assert.deepEqual(diff.changed, [], "no contract moved");
    assert.equal(isBreaking(diff), false);
  }
});

test("only the exact trailer value acknowledges", () => {
  assert.equal(isAcknowledged(["changed"]), true);
  assert.equal(isAcknowledged([" changed "]), true);
  assert.equal(isAcknowledged([]), false);
  assert.equal(isAcknowledged(["changed later"]), false);
});

test("the report names the function, the sequence and the trailer", () => {
  const diff = { added: [], removed: [], changed: ["items:deleteItem"] };
  const report = formatReport({
    baseRef: "origin/main",
    headRef: "HEAD",
    diff,
    acknowledged: false,
  });
  assert.match(report, /items:deleteItem/);
  assert.match(report, /Expand first, deploy, move/);
  assert.ok(report.includes(ACKNOWLEDGEMENT));
});

test("an acknowledged change reports as acknowledged and stops there", () => {
  const report = formatReport({
    baseRef: "origin/main",
    headRef: "HEAD",
    diff: { added: [], removed: [], changed: ["items:deleteItem"] },
    acknowledged: true,
  });
  assert.match(report, /Acknowledged by a Convex-Api: changed trailer/);
  assert.doesNotMatch(report, /Expand first/);
});

test("an unchanged tree says so", () => {
  const diff = diffSignatures(signatures(base), signatures(base));
  assert.equal(isBreaking(diff), false);
  assert.match(
    formatReport({ baseRef: "a", headRef: "b", diff, acknowledged: false }),
    /No public contract was narrowed/,
  );
});

test("a validator reached through a re-export is part of the contract", () => {
  const leaf = (extra) => `
import { v } from "convex/values";
export const tagValidator = v.object({ name: v.string()${extra} });
`;
  const relay = `
import { tagValidator } from "./model/tags";
export { tagValidator };
`;
  const api = `
import { v } from "convex/values";
import { query } from "./_generated/server";
import { tagValidator } from "./tags";

export const listTags = query({
  args: {},
  returns: v.array(tagValidator),
  handler: async () => [],
});
`;
  const build = (extra) =>
    signatures(tree({ "model/tags": leaf(extra), tags: relay, api }));
  const diff = diffSignatures(build(""), build(", color: v.string()"));
  assert.deepEqual(diff.changed, ["api:listTags"]);
  assert.equal(isBreaking(diff), true);
});

test("withdrawing an export is a removal", () => {
  const head = tree({
    "model/items": shared,
    items: items.replace(
      "export const deleteItem = mutation({",
      "const deleteItem = mutation({",
    ),
  });
  const diff = diffSignatures(signatures(base), signatures(head));
  assert.deepEqual(diff.removed, ["items:deleteItem"]);
  assert.equal(isBreaking(diff), true);
});

test("a function exported by a later statement is still public", () => {
  const head = tree({
    "model/items": shared,
    items: `${items}
const pinItem = mutation({
  args: { itemId: v.id("items") },
  returns: v.null(),
  handler: async () => null,
});
export { pinItem };
`,
  });
  const diff = diffSignatures(signatures(base), signatures(head));
  assert.deepEqual(diff.added, ["items:pinItem"]);
  assert.deepEqual(diff.removed, []);
});

test("changing a query to a mutation is a change", () => {
  const head = tree({
    "model/items": shared,
    items: items.replace(
      "export const listItems = query({",
      "export const listItems = mutation({",
    ),
  });
  const diff = diffSignatures(signatures(base), signatures(head));
  assert.deepEqual(diff.changed, ["items:listItems"]);
  assert.equal(isBreaking(diff), true);
});

test("a validator re-exported under a different name is still followed", () => {
  const leaf = (extra) => `
import { v } from "convex/values";
export const tagValidator = v.object({ name: v.string()${extra} });
`;
  const relay = `
import { tagValidator } from "./model/tags";
export { tagValidator as publicTag };
`;
  const api = `
import { v } from "convex/values";
import { query } from "./_generated/server";
import { publicTag } from "./tags";

export const listTags = query({
  args: {},
  returns: v.array(publicTag),
  handler: async () => [],
});
`;
  const build = (extra) =>
    signatures(tree({ "model/tags": leaf(extra), tags: relay, api }));
  const diff = diffSignatures(build(""), build(", color: v.string()"));
  assert.deepEqual(diff.changed, ["api:listTags"]);
});

test("a function exported under a different name is that name's contract", () => {
  const head = tree({
    "model/items": shared,
    items: `${items}
const pinItem = mutation({
  args: { itemId: v.id("items") },
  returns: v.null(),
  handler: async () => null,
});
export { pinItem as favouriteItem };
`,
  });
  const diff = diffSignatures(signatures(base), signatures(head));
  assert.deepEqual(diff.added, ["items:favouriteItem"]);
});

test("whitespace inside a literal is part of the contract", () => {
  const withStatus = (status) => `
import { v } from "convex/values";
import { query } from "./_generated/server";

export const listStates = query({
  args: {},
  returns: v.array(v.literal("${status}")),
  handler: async () => [],
});
`;
  const diff = diffSignatures(
    signatures(tree({ api: withStatus("in  progress") })),
    signatures(tree({ api: withStatus("in progress") })),
  );
  assert.deepEqual(diff.changed, ["api:listStates"]);
});

const authModule = (names) => `
import { convexAuth } from "@convex-dev/auth/server";

export const { ${names} } = convexAuth({ providers: [] });
`;

test("endpoints from a factory call are public", () => {
  const found = [
    ...signatures(tree({ auth: authModule("signIn, signOut") })).keys(),
  ].sort();
  assert.deepEqual(found, ["auth:signIn", "auth:signOut"]);
});

test("losing one of them is a removal", () => {
  const diff = diffSignatures(
    signatures(tree({ auth: authModule("signIn, signOut, isAuthenticated") })),
    signatures(tree({ auth: authModule("signIn, signOut") })),
  );
  assert.deepEqual(diff.removed, ["auth:isAuthenticated"]);
  assert.equal(isBreaking(diff), true);
});

test("a factory result that is not exported is not public", () => {
  const source = `
import { convexAuth } from "@convex-dev/auth/server";

const { signIn } = convexAuth({ providers: [] });
`;
  assert.deepEqual([...signatures(tree({ auth: source })).keys()], []);
});

const registrarModule = (importLine, callee) => `
import { v } from "convex/values";
import { ${importLine} } from "./_generated/server";

export const listTags = ${callee}({
  args: {},
  returns: v.null(),
  handler: async () => null,
});
`;

test("a registrar renamed on import is the registrar it really is", () => {
  const diff = diffSignatures(
    signatures(tree({ api: registrarModule("query", "query") })),
    signatures(tree({ api: registrarModule("mutation as query", "query") })),
  );
  assert.deepEqual(diff.changed, ["api:listTags"]);
});

test("a function called through a renamed registrar is still public", () => {
  const found = [
    ...signatures(tree({ api: registrarModule("query as q", "q") })).keys(),
  ];
  assert.deepEqual(found, ["api:listTags"]);
});

test("a contract spread into the config is part of it", () => {
  const spread = (type) => `
import { v } from "convex/values";
import { query } from "./_generated/server";

const contract = { args: { id: v.${type}() }, returns: v.null() };

export const listTags = query({ ...contract, handler: async () => null });
`;
  const diff = diffSignatures(
    signatures(tree({ api: spread("string") })),
    signatures(tree({ api: spread("number") })),
  );
  assert.deepEqual(diff.changed, ["api:listTags"]);
});

const authedItems = items
  .replace(
    'import { query, mutation, internalQuery } from "./_generated/server";',
    'import { internalQuery } from "./_generated/server";\nimport { authedMutation, authedQuery } from "./model/auth";',
  )
  .replace(
    "export const listItems = query({",
    "export const listItems = authedQuery({",
  )
  .replace(
    "export const deleteItem = mutation({",
    "export const deleteItem = authedMutation({",
  );
const authedBase = tree({ items: authedItems, "model/items": shared });

test("a function built with authedQuery or authedMutation is public", () => {
  const found = [...signatures(authedBase).keys()].sort();
  assert.deepEqual(found, ["items:deleteItem", "items:listItems"]);
});

test("moving a function onto authedQuery or authedMutation is not a contract change", () => {
  const diff = diffSignatures(signatures(base), signatures(authedBase));
  assert.deepEqual(diff, { added: [], removed: [], changed: [] });
});

test("changing authedQuery to authedMutation is a change", () => {
  const head = tree({
    "model/items": shared,
    items: authedItems.replace(
      "export const listItems = authedQuery({",
      "export const listItems = authedMutation({",
    ),
  });
  const diff = diffSignatures(signatures(authedBase), signatures(head));
  assert.deepEqual(diff.changed, ["items:listItems"]);
  assert.equal(isBreaking(diff), true);
});

test("a function built inline by a registrar the scanner does not know fails the scan", () => {
  const head = tree({
    "model/items": shared,
    items: authedItems.replaceAll("authedQuery", "authedAction"),
  });
  assert.throws(
    () => signatures(head),
    /items\.ts: listItems is registered by authedAction, which tools\/verify-convex-api\.mjs does not know/,
  );
});

const checkScript = fileURLToPath(
  new URL("./verify-convex-api.mjs", import.meta.url),
);
const { dir: repo, git, commit, remove } = createRepo("convex-api-");
after(() => remove());

const check = (base, head) =>
  spawnSync(process.execPath, [checkScript, base, head], {
    cwd: repo,
    encoding: "utf8",
  });

commit("root", { [path("items")]: items, [path("model/items")]: shared });

const withoutDelete = items.replace(
  /export const deleteItem[\s\S]*?\n\}\);\n/,
  "",
);
const branchFromMain = (name, message, files) => {
  git("checkout", "--quiet", "-b", name, "main");
  commit(message, files);
  git("checkout", "--quiet", "main");
};
branchFromMain("unrelated", "feat: unrelated", {
  "apps/native/src/other.ts": "export {};\n",
});
branchFromMain("narrows", "refactor: drop deleteItem", {
  [path("items")]: withoutDelete,
});
branchFromMain(
  "acknowledged",
  "refactor: drop deleteItem\n\nConvex-Api: changed",
  { [path("items")]: withoutDelete },
);
git("checkout", "--quiet", "--orphan", "elsewhere");
commit("unrelated history");
git("checkout", "--quiet", "main");

// Squash-merged: the trailer sits mid-message, where git reads none.
commit(
  "feat: ask why (#1)\n\n* feat: ask why\n\nConvex-Api: changed\n\n* fix: review",
  {
    [path("items")]: items.replace(
      'args: { itemId: v.id("items") }',
      'args: { itemId: v.id("items"), reason: v.string() }',
    ),
  },
);

test("empty and multibyte files keep the following contract aligned", () => {
  branchFromMain("batch", "change validator", {
    [path("a")]: "",
    [path("b with spaces")]: 'export const city = "東京";',
    [path("model/items")]: shared.replace("v.string()", "v.number()"),
  });
  const result = check("main", "batch");
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /items:listItems/);
});

test("a quoted or non-ASCII module name cannot hide a removed function", () => {
  const disk = createRepo("convex-api-paths-");
  after(() => disk.remove());
  const name = path('東京 "west"');
  disk.commit("base", { [name]: items, [path("model/items")]: shared });
  disk.commit("narrow", { [name]: withoutDelete });
  const result = spawnSync(process.execPath, [checkScript, "HEAD^", "HEAD"], {
    cwd: disk.dir,
    encoding: "utf8",
  });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /東京 "west":deleteItem/);
});

test("a branch is not charged for what main changed after it left", () => {
  const result = check("main", "unrelated");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /No public contract was narrowed/);
});

test("a branch's own narrowing still fails once main has moved", () => {
  const result = check("main", "narrows");
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /items:deleteItem/);
});

test("the branch's own trailer acknowledges its own change", () => {
  const result = check("main", "acknowledged");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Acknowledged/);
});

test("a trailer on a commit main gained after the fork acknowledges nothing", () => {
  git("checkout", "--quiet", "-b", "pr", "main");
  commit("refactor: drop deleteItem", { [path("items")]: withoutDelete });
  git("checkout", "--quiet", "-b", "moved", "main");
  commit("chore: elsewhere\n\nConvex-Api: changed");
  git("checkout", "--quiet", "-b", "synthetic", "moved");
  git("merge", "--quiet", "--no-ff", "-m", "Merge pr into moved", "pr");
  git("checkout", "--quiet", "main");
  const result = check("moved", "synthetic");
  assert.equal(result.status, 1, result.stdout + result.stderr);
});

test("a base with no Convex files is refused, not compared", () => {
  git("checkout", "--quiet", "-b", "before-the-backend", "main");
  git("rm", "--quiet", "-r", "apps/backend/convex");
  commit("chore: no backend");
  git("checkout", "--quiet", "-b", "with-the-backend");
  commit("feat: backend", { [path("items")]: withoutDelete });
  git("checkout", "--quiet", "main");
  const result = check("before-the-backend", "with-the-backend");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /has no files in apps\/backend\/convex/);
});

test("refs with no common history are refused, not compared", () => {
  const result = check("main", "elsewhere");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /share no history/);
});

test("with no refs, checks the files on disk, and with a base only, the commits", () => {
  const disk = createRepo("verify-convex-api-disk-");
  after(() => disk.remove());
  const run = (...refs) =>
    spawnSync(process.execPath, [checkScript, ...refs], {
      cwd: disk.dir,
      encoding: "utf8",
    });
  disk.commit("root", {
    [path("items")]: items,
    [path("model/items")]: shared,
  });
  disk.git("update-ref", "refs/remotes/origin/main", "main");
  assert.equal(run().status, 0);

  writeFileSync(join(disk.dir, path("items")), withoutDelete);
  const result = run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.equal(run("origin/main").status, 0);
  assert.match(result.stdout, /items:deleteItem/);
});
