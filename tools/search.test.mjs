import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
  renameSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const tool = fileURLToPath(new URL("./search.mjs", import.meta.url));
function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), "project-search-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, text) => writeFileSync(join(root, path), text);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    write(path, text);
  }
  const git = (...args) => execFileSync("git", args, { cwd: root });
  git("init", "-q");
  git("add", "-f", ".");
  mkdirSync(join(root, "nested"));
  const run = (...args) => {
    const r = spawnSync(process.execPath, [tool, ...args], {
      cwd: join(root, "nested"),
      encoding: "utf8",
    });
    assert.ifError(r.error);
    return r;
  };
  const ok = (...args) => {
    const r = run(...args);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
    return r.stdout;
  };
  return { root, run, ok, git, write };
}

test("batches literal terms from any directory, quotes paths and merges overlapping context", (t) => {
  const file = "app/(tabs)/[id] file.swift";
  const { ok, write } = fixture(t, {
    [file]: "old",
    "s.kt": 'val one = "a+b"\n',
    "decoy.kt": "aaab\n",
  });
  write(file, "first\nalpha()\nshared\nA+B\nlast\n");
  write("untracked.swift", "alpha()");
  const out = ok("-C", "1", "ALPHA()", "a+b");
  assert.equal(out.split(file).length, 2);
  assert.equal(out.split("3:shared").length, 2);
  assert.match(out, /1:first\n2:alpha\(\)\n3:shared\n4:A\+B\n5:last/);
  assert.match(out, /s.kt\n1:val one/);
  assert.doesNotMatch(out, /aaab|untracked/);
  assert.equal(ok("--files", "-g", "*.swift", "alpha()").trim(), file);
});

test("shows direct imported constants in context without mixing names from different modules", (t) => {
  const { ok } = fixture(t, {
    "lib/limit.ts": "export const STOP = 12;\nexport const UNUSED = 17;\n",
    "unrelated.ts": "export const STOP = 42;\n",
    "src/use.ts":
      'import {\n STOP as CAP, UNUSED,\n} from "../lib/limit";\nconst allow = rows < CAP;\n',
  });
  const out = ok("const allow");
  assert.match(out, /lib\/limit.ts\n1:export const STOP = 12/);
  assert.match(out, /4:const allow = rows < CAP/);
  assert.doesNotMatch(out, /42|17/);
});

test("numbered ranges use tracked files, deduplicate lines and reject invalid requests atomically", (t) => {
  const { run, ok, root, git, write } = fixture(t, { "a.ts": "a\nb\nc\n" });
  const out = ok("--lines", "a.ts:1-2", "a.ts:2-3");
  assert.match(out, /1:a\n2:b\n3:c/);
  assert.equal(out.split("2:b").length, 2);
  write("private.ts", "stay private");
  symlinkSync("private.ts", join(root, "alias.ts"));
  git("add", "alias.ts");
  for (const path of [
    "private.ts:1",
    "alias.ts:1",
    "../private.ts:1",
    "a.ts:2-1",
    "a.ts:4",
    "a.ts:0",
  ]) {
    const r = run("--lines", "a.ts:1", path);
    assert.equal(r.status, 2, path);
    assert.equal(r.stdout, "");
    assert.doesNotMatch(r.stderr, /stay private/);
  }
});

test("a real miss differs from invalid options and an empty scope", (t) => {
  const { run, ok } = fixture(t, { "a.ts": "--files\n" });
  assert.match(ok("--", "--files"), /1:--files/);
  for (const args of [["absent"], ["-g", "*.swift", "absent"]]) {
    const r = run(...args);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /no .*matches/i);
  }
  for (const args of [
    [],
    [""],
    ["-C", "-1", "word"],
    ["--page", "0", "a"],
    ["--page", "2", "files"],
    ["--globz", "abc"],
  ]) {
    const r = run(...args);
    assert.equal(r.status, 2);
    assert.equal(r.stdout, "");
  }
});

test("pagination never silently loses a late match or duplicates lines", (t) => {
  const rows = Array.from(
    { length: 550 },
    (_, i) => "needle " + String(i + 1) + " " + "x".repeat(58),
  );
  const { ok } = fixture(t, { "long.swift": rows.join("\n") });
  let page = 1;
  const seen = [];
  for (;;) {
    const out = ok("--page", String(page), "needle");
    assert.ok(Buffer.byteLength(out) <= 12288);
    assert.match(out, /long.swift/);
    seen.push(
      ...Array.from(out.matchAll(/^\d+:needle (\d+)/gm), (m) => Number(m[1])),
    );
    if (!out.includes("--page ")) break;
    assert.ok(++page < 10);
    assert.ok(out.includes("--page " + page));
  }
  assert.ok(page > 1);
  assert.deepEqual(
    seen,
    rows.map((_, i) => i + 1),
  );
});

test("matches both top-level and nested files under a recursive filter", (t) => {
  const { ok } = fixture(t, {
    "src/main.ts": "sample",
    "src/helper/task.ts": "sample",
    "src/other.kt": "sample",
    "other.ts": "sample",
  });
  assert.equal(
    ok("--files", "-g", "src/**/*.ts", "sample"),
    "src/helper/task.ts\nsrc/main.ts\n",
  );
  assert.equal(
    ok("--files", "-g", "*.ts", "-g", "!src/helper/**", "sample"),
    "other.ts\nsrc/main.ts\n",
  );
});

test("extended patterns distinguish syntax errors from empty matches", (t) => {
  const { ok, run } = fixture(t, {
    "src/main.swift": "let apple = 1\nlet banana = 2",
    "src/time.kt": "val cherry = 9",
  });
  const found = ok("-E", "apple|CHERR[Y]$|cherry = [0-9]");
  assert.match(found, /apple = 1/);
  assert.match(found, /cherry = 9/);
  assert.doesNotMatch(found, /banana/);
  assert.equal(run("-E", "[").status, 2);
  assert.equal(run("-E", "nothing_here").status, 1);
});

test("wide lines do not block previous pages or leak partial line contents", (t) => {
  const { run, ok } = fixture(t, {
    "src/time.kt":
      "needle first\nneedle " + "x".repeat(25000) + "\nneedle last",
  });
  assert.equal(ok("--files", "needle"), "src/time.kt\n");
  const out = ok("needle");
  assert.match(out, /1:needle first/);
  assert.match(out, /2:\[.*bytes.*omitted/);
  assert.match(out, /3:needle last/);
  assert.doesNotMatch(out, /xxxx/);
  assert.equal(run("--lines", "src/time.kt:2").status, 2);
});

test("rejects empty files and binary contents, but preserves numbered blank lines", (t) => {
  const { run, ok } = fixture(t, {
    "empty.ts": "",
    "binary.ts": "a\0b",
    "blank.ts": "\nhello\r\n",
  });
  for (const file of ["empty.ts", "binary.ts"]) {
    const r = run("--lines", file + ":1");
    assert.equal(r.status, 2, file);
    assert.equal(r.stdout, "");
  }
  assert.match(ok("--lines", "blank.ts:1-2"), /1:\n2:hello\n/);
});

test("labels neighboring definitions as hints, even outside a narrow glob", (t) => {
  const { ok } = fixture(t, {
    "app.ts": 'import { FEE } from "./config";\nconst total = cost + FEE;',
    "config.ts": "export const FEE = 7;",
  });
  const out = ok("-g", "app.ts", "total");
  assert.match(out, /app.ts\n2:const total/);
  assert.match(out, /Related definitions.*\nconfig.ts\n1:export const FEE = 7/);
  assert.equal(ok("--files", "-g", "app.ts", "total"), "app.ts\n");
});

test("accepts a combined -iE query and lists the same files with -l", (t) => {
  const { ok } = fixture(t, {
    "chat.kt": "val last_day = 5",
    "notify.swift": "let lastDay = 7",
  });
  assert.match(ok("-iE", "last_?day"), /lastDay = 7/);
  assert.equal(ok("--no-ignore-case", "-lE", "last_?day"), "chat.kt\n");
  assert.equal(ok("-ilE", "last_?day"), "chat.kt\nnotify.swift\n");
});

test("an unstaged move leaves real hits visible without following the old import", (t) => {
  const { run, ok, root } = fixture(t, {
    "policy.ts": "export const MAX_SIZE = 6;\n",
    "use.ts":
      'import { MAX_SIZE } from "./policy";\nconst fits = size < MAX_SIZE;\n',
  });
  renameSync(join(root, "policy.ts"), join(root, "moved.ts"));
  const out = ok("-g", "use.ts", "fits");
  assert.match(out, /use.ts\n2:const fits = size < MAX_SIZE;/);
  assert.doesNotMatch(out, /MAX_SIZE = 6/);
  assert.equal(run("--lines", "policy.ts:1").status, 2);
});

test("batched ranges accept unique file suffixes and reject ambiguous names with locations", (t) => {
  const { run, ok } = fixture(t, {
    "ios/map/Pin.swift": "one\ntwo\nthree",
    "ios/map/PinTests.swift": "four\nfive",
    "ios/other/Pin.swift": "other",
  });
  const out = ok(
    "--lines",
    "map/Pin.swift:1-2",
    "PinTests.swift",
    "map/Pin.swift:2-3",
  );
  assert.equal(
    out,
    "ios/map/Pin.swift\n1:one\n2:two\n3:three\nios/map/PinTests.swift\n1:four\n2:five\n",
  );
  const ambiguous = run("--lines", "PinTests.swift", "Pin.swift:2");
  assert.equal(ambiguous.status, 2);
  assert.equal(ambiguous.stdout, "");
  assert.match(ambiguous.stderr, /ios\/map\/Pin.swift/);
  assert.match(ambiguous.stderr, /ios\/other\/Pin.swift/);
  assert.equal(run("--lines", "../PinTests.swift").status, 2);
  assert.equal(run("--lines", "inTests.swift").status, 2);
});
