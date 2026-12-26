import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { createRepo } from "./temp-repo.mjs";
import { addedComments, comments, isChecked } from "./verify-comments.mjs";

const texts = (path, source) => comments(path, source).map(({ text }) => text);

test("finds line, block, JSX and end-of-block comments", () => {
  const source = `// top
const a = 1; // trailing
function f() {
  return a;
  // before the brace
}
export const C = () => <div>{/* jsx */}https://example.com // text</div>;
`;
  assert.deepEqual(texts("a.tsx", source), [
    "// top",
    "// trailing",
    "// before the brace",
    "/* jsx */",
  ]);
});

test("reads JSX text as text when it starts like a comment", () => {
  const source = `export const A = () => <div>/* literal */</div>;
export const B = () => <a href="x">// see docs</a>;
export const C = (p) => <div>{p.x}// after expr</div>;
export const D = () => <div>/* one */ /* two */</div>;
export const E = () => <div>{/* real */}/* literal */</div>;
`;
  assert.deepEqual(texts("a.tsx", source), ["/* real */"]);
  assert.deepEqual(
    addedComments("a.tsx", "", "const C = () => <div>/* text */</div>;\n"),
    [],
  );
});

test("ignores pragmas and comment-like strings", () => {
  const source = `// @vitest-environment edge-runtime
// eslint-disable-next-line no-console
const url = "https://example.com // not a comment";
const re = /\\/\\//;
`;
  assert.deepEqual(texts("a.ts", source), []);
});

test("counts a comment that only mentions a pragma", () => {
  const source = `// explain eslint-disable behaviour
/* see c8 ignore docs */
/**
 * explain @ts-expect-error
 */
export {};
`;
  assert.deepEqual(texts("a.ts", source), [
    "// explain eslint-disable behaviour",
    "/* see c8 ignore docs */",
    "/**\n * explain @ts-expect-error\n */",
  ]);
});

test("ignores a pragma in every comment form", () => {
  const source = `/// <reference types="node" />
/** @vitest-environment edge-runtime */
/* eslint-disable no-console */
//@ts-expect-error reason
/// @ts-expect-error reason
/**
 * @ts-expect-error reason */
/*
 * @vitest-environment jsdom
 */
const a = /* @__PURE__ */ f();
const b = /*#__PURE__*/ f();
export const C = () => <div>{/* eslint-disable-next-line x */}</div>;
`;
  assert.deepEqual(texts("a.tsx", source), []);
});

test("fails a file only when its comment count goes up", () => {
  const base = "// one\n// two\nexport {};\n";
  assert.deepEqual(addedComments("a.ts", base, "// shorter\nexport {};\n"), []);
  assert.deepEqual(
    addedComments("a.ts", base, "  // two\n// one\n// three\nexport {};\n").map(
      ({ text, line }) => [line, text],
    ),
    [[3, "// three"]],
  );
  assert.equal(addedComments("a.ts", null, "// new file\n").length, 1);
});

test("checks app and tool sources, not generated ones", () => {
  assert.equal(isChecked("apps/web/src/lib/a.ts"), true);
  assert.equal(isChecked("tools/verify-comments.mjs"), true);
  assert.equal(isChecked("apps/backend/convex/_generated/api.d.ts"), false);
  assert.equal(isChecked("docs/a.ts"), false);
});

const checkScript = fileURLToPath(
  new URL("./verify-comments.mjs", import.meta.url),
);
const { dir: repo, git, commit, remove } = createRepo("verify-comments-");
after(() => remove());

const check = (head) =>
  spawnSync(process.execPath, [checkScript, "main", head], {
    cwd: repo,
    encoding: "utf8",
  });
const file = "apps/native/src/lib/a.ts";
commit("root", { [file]: "export const a = 1;\n" });
const branch = (name, message, source) => {
  git("checkout", "--quiet", "-b", name, "main");
  commit(message, { [file]: source });
  git("checkout", "--quiet", "main");
};
branch("plain", "feat: b", "export const a = 1;\nexport const b = 2;\n");
branch("commented", "feat: b", "// b is two\nexport const a = 1;\n");
branch(
  "kept",
  "feat: licence\n\nThe photo licence cannot live in code.\n\nComments: kept",
  "// Photos: Unsplash licence\nexport const a = 1;\n",
);
commit("main moves on", { "apps/native/src/lib/c.ts": "// on main\n" });

test("passes a branch that adds no comment", () => {
  const result = check("plain");
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("fails a branch that adds one and names the line", () => {
  const result = check("commented");
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(
    result.stdout,
    /apps\/native\/src\/lib\/a\.ts:1 {2}\/\/ b is two/,
  );
  assert.match(result.stdout, /Comments: kept/);
});

test("passes one acknowledged by the trailer", () => {
  const result = check("kept");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Acknowledged/);
});

const moved = createRepo("verify-comments-moved-");
after(() => moved.remove());
const legacyFile = "apps/native/convex/a.ts";
moved.commit("root", { [legacyFile]: "// kept\nexport const a = 1;\n" });
moved.git("checkout", "--quiet", "-b", "move", "main");
mkdirSync(join(moved.dir, "apps/backend"), { recursive: true });
moved.git("mv", "apps/native/convex", "apps/backend/convex");
moved.commit("refactor: move convex");
const checkMoved = (head) =>
  spawnSync(process.execPath, [checkScript, "main", head], {
    cwd: moved.dir,
    encoding: "utf8",
  });

test("moving a file that keeps its comments adds none", () => {
  const result = checkMoved("move");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /No comment added/);
});

test("a comment added after the move is charged", () => {
  moved.commit("feat: note", {
    "apps/backend/convex/a.ts": "// kept\n// new\nexport const a = 1;\n",
  });
  const result = checkMoved("move");
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /apps\/backend\/convex\/a\.ts:2 {2}\/\/ new/);
});

test("with no refs, checks the files on disk, and with a base only, the commits", () => {
  const disk = createRepo("verify-comments-disk-");
  after(() => disk.remove());
  const run = (...refs) =>
    spawnSync(process.execPath, [checkScript, ...refs], {
      cwd: disk.dir,
      encoding: "utf8",
    });
  disk.commit("root", { [file]: "export const a = 1;\n" });
  disk.git("update-ref", "refs/remotes/origin/main", "main");
  assert.equal(run().status, 0);

  writeFileSync(join(disk.dir, "apps/native/src/lib/new.ts"), "// not added\n");
  const result = run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.equal(run("origin/main").status, 0);
  assert.match(result.stdout, /new\.ts:1 {2}\/\/ not added/);
  assert.equal(
    disk.git("status", "--porcelain"),
    "?? apps/native/src/lib/new.ts\n",
  );
});
