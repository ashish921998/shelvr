import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { createRepo } from "./temp-repo.mjs";

const HOOK = fileURLToPath(
  new URL("../.claude/hooks/stop-checks.sh", import.meta.url),
);

const missing = ["bash", "jq", "timeout"].filter(
  (command) => spawnSync("sh", ["-c", `command -v ${command}`]).status !== 0,
);
const skip = missing.length > 0 && `needs ${missing.join(", ")} on PATH`;
const hookTest = (name, fn) => test(name, { skip }, fn);

function setup(t) {
  const repo = createRepo("stop-checks-");
  const scratch = mkdtempSync(join(tmpdir(), "stop-checks-bin-"));
  t.after(() => {
    repo.remove();
    rmSync(scratch, { recursive: true, force: true });
  });
  const log = join(scratch, "calls.log");
  writeFileSync(log, "");
  writeFileSync(
    join(scratch, "pnpm"),
    `#!/bin/sh
echo "$*" >>"${log}"
if [ -n "$FAKE_OVERLAP" ]; then
  case "$*" in
    *eslint*) touch "${scratch}/linting" ;;
    *tsc*) for _ in 1 2 3 4 5 6 7 8 9 10; do [ -f "${scratch}/linting" ] && exit 0; sleep 0.3; done; exit 1 ;;
  esac
fi
if [ -n "$FAKE_STUBBORN" ]; then
  case "$*" in *"$FAKE_STUBBORN"*)
    trap '' TERM
    for _ in 1 2 3 4 5 6 7 8; do sleep 1; done
    echo "outlived its limit" >>"${log}" ;;
  esac
fi
if [ -n "$FAKE_TIMEOUT" ]; then
  case "$*" in *"$FAKE_TIMEOUT"*) exit 124 ;; esac
fi
if [ -n "$FAKE_FAIL" ]; then
  case "$*" in *"$FAKE_FAIL"*) echo "fake $FAKE_FAIL failure"; exit 1 ;; esac
fi
exit 0
`,
  );
  chmodSync(join(scratch, "pnpm"), 0o755);
  writeFileSync(
    join(scratch, "swift"),
    `#!/bin/sh
echo "swift $*" >>"${log}"
[ "$FAKE_FAIL" = swift ] || exit 0
echo "Test planFitsOneDay() recorded an issue"
seq -f "Test fits%g() passed after 0.001 seconds." 100
exit 1
`,
  );
  chmodSync(join(scratch, "swift"), 0o755);
  repo.commit("root", {
    "apps/web/src/lib/a.ts": "export const a = 1;\n",
    "README.md": "readme\n",
  });
  repo.git("update-ref", "refs/remotes/origin/main", "HEAD");

  const stop = ({
    session = "s",
    active = false,
    fail = "",
    timeout = "",
    transcript,
    overlap = "",
    stubborn = "",
  } = {}) => {
    const env = {
      ...process.env,
      PATH: `${scratch}:${process.env.PATH}`,
      CLAUDE_PROJECT_DIR: repo.dir,
      XDG_CACHE_HOME: join(scratch, "cache"),
      FAKE_FAIL: fail,
      FAKE_TIMEOUT: timeout,
      FAKE_OVERLAP: overlap,
      FAKE_STUBBORN: stubborn,
    };
    return new Promise((resolve) => {
      const hook = execFile("bash", [HOOK], { env }, (error, stdout, stderr) =>
        resolve({ status: error ? error.code : 0, stdout, stderr }),
      );
      hook.stdin.end(
        JSON.stringify({
          session_id: session,
          stop_hook_active: active,
          transcript_path: transcript,
        }),
      );
    });
  };
  const calls = () => {
    const lines = readFileSync(log, "utf8").split("\n").filter(Boolean);
    writeFileSync(log, "");
    return lines;
  };
  const transcript = (entries, name = "t.jsonl") => {
    const path = join(scratch, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, entries.map((e) => JSON.stringify(e)).join("\n"));
    return path;
  };
  return { repo, stop, calls, transcript, log, cache: join(scratch, "cache") };
}

const checksFor = (lines) =>
  lines.map((line) => line.split(" exec ")[1].split(" ")[0]).sort();

describe("the stop hook", { concurrency: 4 }, () => {
  hookTest(
    "no changed app file lets Claude stop without running a check",
    async (t) => {
      const { repo, stop, calls } = setup(t);
      writeFileSync(join(repo.dir, "README.md"), "edited\n");
      assert.equal((await stop()).status, 0);
      assert.deepEqual(calls(), []);
    },
  );

  hookTest(
    "a failing check sends Claude back three times, then settles until the files change",
    async (t) => {
      const { repo, stop, calls } = setup(t);
      writeFileSync(
        join(repo.dir, "apps/web/src/lib/a.ts"),
        "export const a = 2;\n",
      );

      const first = await stop({ fail: "vitest" });
      assert.equal(first.status, 2);
      assert.match(first.stderr, /attempt 1 of 3/);
      assert.match(first.stderr, /fake vitest failure/);
      assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);

      assert.equal((await stop({ active: true, fail: "vitest" })).status, 2);
      assert.equal((await stop({ active: true, fail: "vitest" })).status, 2);
      assert.equal((await stop({ active: true, fail: "vitest" })).status, 0);
      calls();

      assert.equal((await stop({ fail: "vitest" })).status, 0);
      assert.deepEqual(calls(), []);

      writeFileSync(
        join(repo.dir, "apps/web/src/lib/a.ts"),
        "export const a = 3;\n",
      );
      assert.equal((await stop({ fail: "vitest" })).status, 2);
    },
  );

  hookTest(
    "a passing run is not repeated while the files stay the same",
    async (t) => {
      const { repo, stop, calls } = setup(t);
      writeFileSync(
        join(repo.dir, "apps/web/src/lib/b.ts"),
        "export const b = 1;\n",
      );
      assert.equal((await stop()).status, 0);
      assert.equal(calls().length, 3);
      assert.equal((await stop()).status, 0);
      assert.deepEqual(calls(), []);
    },
  );

  hookTest("changes committed on the branch are still checked", async (t) => {
    const { repo, stop, calls } = setup(t);
    repo.commit("change", { "apps/web/src/lib/a.ts": "export const a = 2;\n" });
    assert.equal((await stop({ fail: "tsc" })).status, 2);
    assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);
  });

  hookTest(
    "deleting or moving a file out of an app still typechecks that app",
    async (t) => {
      const { repo, stop, calls } = setup(t);
      repo.git("mv", "apps/web/src/lib/a.ts", "shared-a.ts");
      repo.commit("move");
      assert.equal((await stop({ session: "moved" })).status, 0);
      assert.deepEqual(calls(), ["--dir apps/web exec tsc --noEmit"]);
    },
  );

  hookTest(
    "a file Claude edits after the third send-back is checked on the next turn",
    async (t) => {
      const { repo, stop } = setup(t);
      const file = join(repo.dir, "apps/web/src/lib/a.ts");
      writeFileSync(file, "export const a = 2;\n");
      assert.equal((await stop({ fail: "tsc" })).status, 2);
      assert.equal((await stop({ active: true, fail: "tsc" })).status, 2);
      assert.equal((await stop({ active: true, fail: "tsc" })).status, 2);
      writeFileSync(file, "export const a = 3;\n");
      assert.equal((await stop({ active: true, fail: "tsc" })).status, 0);
      assert.equal((await stop({ fail: "tsc" })).status, 2);
    },
  );

  hookTest(
    "mixed app edits bound both test pools and still check each app",
    async (t) => {
      const { repo, stop, calls } = setup(t);
      repo.commit("both apps", {
        "apps/web/src/lib/a.ts": "export const a = 2;\n",
        "apps/backend/convex/b.ts": "export const b = 3;\n",
      });
      assert.equal((await stop()).status, 0);
      const lines = calls();
      for (const app of ["backend", "web"]) {
        const checks = lines.filter((line) =>
          line.startsWith(`--dir apps/${app} `),
        );
        assert.deepEqual(checksFor(checks), ["eslint", "tsc", "vitest"]);
        assert.match(
          checks.find((line) => line.includes("vitest")),
          / --maxWorkers=2 /,
        );
      }
    },
  );

  hookTest("a path with non-ASCII characters is still checked", async (t) => {
    const { repo, stop, calls } = setup(t);
    writeFileSync(
      join(repo.dir, "apps/web/src/lib/café.ts"),
      "export const c = 1;\n",
    );
    assert.equal((await stop()).status, 0);
    assert.ok(calls().some((line) => line.includes("café.ts")));
  });

  hookTest(
    "without origin/main, committed changes are diffed from main",
    async (t) => {
      const { repo, stop, calls } = setup(t);
      repo.git("update-ref", "-d", "refs/remotes/origin/main");
      repo.git("checkout", "--quiet", "-b", "feature");
      repo.commit("change", {
        "apps/web/src/lib/a.ts": "export const a = 2;\n",
      });
      assert.equal((await stop({ fail: "tsc" })).status, 2);
      assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);
    },
  );

  hookTest(
    "a path with a tab or a double quote is still checked",
    async (t) => {
      const { repo, stop, calls } = setup(t);
      writeFileSync(
        join(repo.dir, 'apps/web/src/lib/odd\t"name.ts'),
        "export const o = 1;\n",
      );
      assert.equal((await stop()).status, 0);
      assert.ok(calls().some((line) => line.includes('odd\t"name.ts')));
    },
  );

  hookTest(
    "swapping which of two changed files exists is checked again",
    async (t) => {
      const { repo, stop, calls } = setup(t);
      repo.commit("b", { "apps/web/src/lib/b.ts": "export const b = 1;\n" });
      repo.git("update-ref", "refs/remotes/origin/main", "HEAD");
      const a = join(repo.dir, "apps/web/src/lib/a.ts");
      const b = join(repo.dir, "apps/web/src/lib/b.ts");
      rmSync(a);
      writeFileSync(b, "export const x = 1;\n");
      assert.equal((await stop()).status, 0);
      calls();
      writeFileSync(a, "export const x = 1;\n");
      rmSync(b);
      assert.equal((await stop()).status, 0);
      assert.notDeepEqual(calls(), []);
    },
  );

  hookTest("a run where a check only timed out is not settled", async (t) => {
    const { repo, stop, calls } = setup(t);
    writeFileSync(
      join(repo.dir, "apps/web/src/lib/a.ts"),
      "export const a = 2;\n",
    );
    const timedOut = await stop({ timeout: "tsc" });
    assert.equal(timedOut.status, 0);
    assert.match(timedOut.stderr, /timed out/);
    calls();
    assert.equal((await stop({ fail: "eslint" })).status, 2);
    assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);
  });

  hookTest(
    "a file name that looks like an option reaches the tools as a path",
    async (t) => {
      const { repo, stop, calls } = setup(t);
      writeFileSync(
        join(repo.dir, "apps/web/--output-file=x.ts"),
        "export const x = 1;\n",
      );
      assert.equal((await stop()).status, 0);
      const lines = calls().filter((line) => !line.includes(" tsc "));
      assert.equal(lines.length, 2);
      for (const line of lines) {
        assert.ok(line.includes(" ./--output-file=x.ts"), line);
        assert.ok(!line.includes(" --output-file"), line);
      }
    },
  );

  hookTest(
    "changing an app's config or the lockfile after a pass checks again",
    async (t) => {
      const { repo, stop, calls } = setup(t);
      writeFileSync(
        join(repo.dir, "apps/web/src/lib/a.ts"),
        "export const a = 2;\n",
      );
      assert.equal((await stop()).status, 0);
      calls();
      writeFileSync(join(repo.dir, "apps/web/tsconfig.json"), "{}\n");
      assert.equal((await stop()).status, 0);
      assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);
      writeFileSync(join(repo.dir, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
      assert.equal((await stop()).status, 0);
      assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);
    },
  );

  hookTest(
    "a config change alone typechecks the app without linting it",
    async (t) => {
      const { repo, stop, calls } = setup(t);
      writeFileSync(join(repo.dir, "apps/web/data.json"), "{}\n");
      assert.equal((await stop()).status, 0);
      assert.deepEqual(calls(), ["--dir apps/web exec tsc --noEmit"]);
    },
  );

  hookTest("a markdown change in an app runs no check", async (t) => {
    const { repo, stop, calls } = setup(t);
    writeFileSync(join(repo.dir, "apps/web/NOTES.md"), "notes\n");
    assert.equal((await stop()).status, 0);
    assert.deepEqual(calls(), []);
  });

  const A = "apps/web/src/lib/a.ts";
  const at = (seconds) => new Date(seconds * 1000).toISOString();
  const use = (name, input, seconds, id = "x") => ({
    type: "assistant",
    timestamp: at(seconds),
    message: { content: [{ type: "tool_use", id, name, input }] },
  });
  const result = (seconds, id = "x") => ({
    type: "user",
    timestamp: at(seconds),
    message: { content: [{ type: "tool_result", tool_use_id: id }] },
  });
  const NOW = 1_750_000_000;
  function edit(repo, file, seconds, text = "export const a = 2;\n") {
    writeFileSync(join(repo.dir, file), text);
    utimesSync(join(repo.dir, file), seconds, seconds);
  }

  hookTest("a file another session changed is not checked", async (t) => {
    const { repo, stop, calls, transcript } = setup(t);
    edit(repo, A, NOW);
    const path = transcript([
      use("Bash", { command: `cat ${A}` }, NOW + 60),
      result(NOW + 61),
    ]);
    assert.equal((await stop({ fail: "tsc", transcript: path })).status, 0);
    assert.deepEqual(calls(), []);
  });

  hookTest(
    "a file this session edited is checked, and only that file",
    async (t) => {
      const { repo, stop, calls, transcript } = setup(t);
      edit(repo, A, NOW);
      edit(repo, "apps/web/src/lib/theirs.ts", NOW);
      const path = transcript([
        use("Edit", { file_path: join(repo.dir, A) }, NOW - 500),
        result(NOW - 499),
      ]);
      const stopped = await stop({ fail: "vitest", transcript: path });
      assert.equal(stopped.status, 2);
      assert.match(stopped.stderr, /did not change these files[^]*theirs\.ts/);
      const lines = calls();
      assert.deepEqual(checksFor(lines), ["eslint", "tsc", "vitest"]);
      assert.ok(!lines.some((line) => line.includes("theirs.ts")));
    },
  );

  hookTest(
    "large edits across chunks and a final unterminated edit keep their owners",
    async (t) => {
      const { repo, stop, calls, transcript } = setup(t);
      const last = "apps/web/src/lib/last.ts";
      for (const file of [A, last, "apps/web/src/lib/theirs.ts"])
        edit(repo, file, NOW);
      const path = transcript([
        use(
          "Write",
          { content: "界".repeat(100_000), file_path: join(repo.dir, A) },
          NOW,
        ),
        result(NOW),
        use("Edit", { file_path: join(repo.dir, last) }, NOW),
      ]);
      assert.equal((await stop({ transcript: path })).status, 0);
      const lint = calls().find((line) => line.includes("eslint"));
      assert.match(lint, /src\/lib\/a\.ts/);
      assert.match(lint, /last\.ts/);
      assert.doesNotMatch(lint, /theirs\.ts/);
    },
  );

  hookTest("a file this session's subagent edited is checked", async (t) => {
    const { repo, stop, transcript } = setup(t);
    edit(repo, A, NOW);
    transcript(
      [use("Write", { file_path: join(repo.dir, A) }, NOW)],
      "t/subagents/agent-1.jsonl",
    );
    assert.equal(
      (await stop({ fail: "tsc", transcript: transcript([]) })).status,
      2,
    );
  });

  hookTest(
    "a file this session deleted still typechecks its app",
    async (t) => {
      const { repo, stop, calls, transcript } = setup(t);
      rmSync(join(repo.dir, A));
      const path = transcript([
        use("Bash", { command: `rm ${A}` }, NOW),
        result(NOW + 1),
      ]);
      assert.equal((await stop({ transcript: path })).status, 0);
      assert.deepEqual(checksFor(calls()), ["tsc"]);
    },
  );

  hookTest(
    "without a readable transcript every changed file is checked",
    async (t) => {
      const { repo, stop } = setup(t);
      edit(repo, A, NOW);
      const stopped = await stop({ fail: "tsc", transcript: "/nonexistent" });
      assert.equal(stopped.status, 2);
      assert.match(stopped.stderr, /Could not tell which files/);
    },
  );

  hookTest(
    "a ShelvrKit change runs only the Swift package tests",
    async (t) => {
      const { repo, stop, calls } = setup(t);
      repo.commit("kit", {
        "apps/ios/ShelvrKit/Sources/A.swift": "let a = 1\n",
      });
      const { status, stderr } = await stop({ fail: "swift" });
      assert.equal(status, 2);
      assert.match(stderr, /planFitsOneDay/);
      assert.doesNotMatch(stderr, /passed after/);
      assert.deepEqual(calls(), [
        "swift test --jobs 3 --package-path apps/ios/ShelvrKit --skip Live",
      ]);
    },
  );

  hookTest("an Android kit change runs only the kit tests", async (t) => {
    const { repo, stop, calls, log } = setup(t);
    repo.commit("kit", {
      "apps/android/kit/A.kt": "val a = 1\n",
      "apps/android/gradlew": `#!/bin/sh\necho "gradlew $*" >>"${log}"\nexit 1\n`,
    });
    chmodSync(join(repo.dir, "apps/android/gradlew"), 0o755);
    assert.equal((await stop()).status, 2);
    assert.deepEqual(calls(), [
      "gradlew -p apps/android :kit:test --quiet --max-workers=3",
    ]);
  });

  hookTest(
    "a file moved into an app keeps its old mtime but is checked",
    async (t) => {
      const { repo, stop, transcript } = setup(t);
      edit(repo, "draft.ts", NOW);
      const started = Date.now() / 1000 - 1;
      renameSync(
        join(repo.dir, "draft.ts"),
        join(repo.dir, "apps/web/src/lib/draft.ts"),
      );
      const path = transcript([
        use("Bash", { command: "mv draft.ts apps/web/src/lib/" }, started),
        result(started + 3),
      ]);
      assert.equal(
        (await stop({ fail: "eslint", transcript: path })).status,
        2,
      );
    },
  );

  for (const [name, from, to, command, edited] of [
    ["by path", "lib", "utils", "mv apps/web/src/lib apps/web/src/utils"],
    [
      "into another",
      "lib",
      "core/lib",
      "mv apps/web/src/lib apps/web/src/core",
    ],
    [
      "with escaped brackets",
      "(en)/[slug]",
      "(en)/[id]",
      String.raw`mv apps/web/src/\(en\)/\[slug\] apps/web/src/\(en\)/\[id\]`,
    ],
    [
      "with a wildcard from inside it",
      "lib",
      "utils",
      "cd apps/web/src/lib && mv * ../utils/",
    ],
    ["from its parent", "lib", "utils", "cd apps/web/src && mv lib utils 2>&1"],
    [
      "with brackets in its name",
      "(en)/[slug]",
      "(en)/[id]",
      "git mv 'apps/web/src/(en)/[slug]' 'apps/web/src/(en)/[id]'",
    ],
    [
      "with a space in its name",
      "old lib",
      "new lib",
      "mv 'apps/web/src/old lib' 'apps/web/src/new lib'",
      true,
    ],
    [
      "with the target named first",
      "lib",
      "core/lib",
      "mv -t apps/web/src/core apps/web/src/lib",
    ],
  ])
    hookTest(
      `a folder this session renamed ${name} gets every check, and its neighbours none`,
      async (t) => {
        const { repo, stop, calls, transcript } = setup(t);
        const old = `apps/web/src/${from}/moved.ts`;
        repo.commit("add", { [old]: "export const m = 1;\n" });
        repo.git("update-ref", "refs/remotes/origin/main", "HEAD");
        mkdirSync(dirname(join(repo.dir, "apps/web/src", to)), {
          recursive: true,
        });
        renameSync(
          join(repo.dir, "apps/web/src", from),
          join(repo.dir, "apps/web/src", to),
        );
        mkdirSync(join(repo.dir, "apps/web/src", to), { recursive: true });
        edit(repo, `apps/web/src/${to}/theirs.ts`, NOW);
        const later = Date.now() / 1000 + 60;
        const path = transcript([
          ...(edited
            ? [use("Edit", { file_path: join(repo.dir, old) }, NOW)]
            : []),
          use("Bash", { command }, later),
          result(later + 1),
        ]);
        const index = repo.git("ls-files", "--stage");
        assert.equal((await stop({ transcript: path })).status, 0);
        assert.equal(repo.git("ls-files", "--stage"), index);
        const lines = calls();
        assert.deepEqual(checksFor(lines), ["eslint", "tsc", "vitest"]);
        assert.ok(lines.some((line) => line.includes(`${to}/moved.ts`)));
        assert.ok(!lines.some((line) => line.includes("theirs.ts")));
      },
    );

  for (const [name, old, onMain, committed] of [
    ["from outside the apps", "tools/lib/moved.ts", true, false],
    [
      "after it was committed on the branch",
      "apps/web/src/new/moved.ts",
      false,
      false,
    ],
    [
      "and committed, both on the branch",
      "apps/web/src/new/moved.ts",
      false,
      true,
    ],
  ])
    hookTest(
      `a folder this session wrote, then moved ${name}, gets every check`,
      async (t) => {
        const { repo, stop, calls, transcript } = setup(t);
        repo.commit("add", { [old]: "export const m = 1;\n" });
        if (onMain) repo.git("update-ref", "refs/remotes/origin/main", "HEAD");
        renameSync(
          dirname(join(repo.dir, old)),
          join(repo.dir, "apps/web/src/utils"),
        );
        if (committed) repo.commit("move");
        const later = Date.now() / 1000 + 60;
        const path = transcript([
          use("Write", { file_path: join(repo.dir, old) }, NOW),
          use(
            "Bash",
            { command: `mv ${dirname(old)} apps/web/src/utils` },
            later,
          ),
          result(later + 1),
        ]);
        assert.equal((await stop({ transcript: path })).status, 0);
        const lines = calls();
        assert.deepEqual(checksFor(lines), ["eslint", "tsc", "vitest"]);
        assert.ok(lines.some((line) => line.includes("utils/moved.ts")));
      },
    );

  hookTest(
    "a folder this session edited, then moved twice, gets every check",
    async (t) => {
      const { repo, stop, calls, transcript } = setup(t);
      const src = join(repo.dir, "apps/web/src");
      repo.commit("add", {
        "apps/web/src/old lib/moved.ts": "export const m = 1;\n",
      });
      repo.git("update-ref", "refs/remotes/origin/main", "HEAD");
      renameSync(join(src, "old lib"), join(src, "mid lib"));
      repo.commit("move");
      renameSync(join(src, "mid lib"), join(src, "new lib"));
      const later = Date.now() / 1000 + 60;
      const path = transcript([
        use("Edit", { file_path: join(src, "old lib/moved.ts") }, NOW),
        use(
          "Bash",
          {
            command:
              "mv 'apps/web/src/old lib' 'apps/web/src/mid lib' && git commit -am x && mv 'apps/web/src/mid lib' 'apps/web/src/new lib'",
          },
          later,
        ),
        result(later + 1),
      ]);
      assert.equal((await stop({ transcript: path })).status, 0);
      const lines = calls();
      assert.deepEqual(checksFor(lines), ["eslint", "tsc", "vitest"]);
      assert.ok(lines.some((line) => line.includes("new lib/moved.ts")));
    },
  );

  hookTest(
    "writing a new file where another session moved one from does not claim the moved file",
    async (t) => {
      const { repo, stop, calls, transcript } = setup(t);
      mkdirSync(join(repo.dir, "apps/backend/convex"), { recursive: true });
      renameSync(join(repo.dir, A), join(repo.dir, "apps/backend/convex/a.ts"));
      repo.commit("their move");
      edit(repo, A, NOW);
      const path = transcript([
        use("Write", { file_path: join(repo.dir, A) }, NOW),
      ]);
      assert.equal((await stop({ transcript: path })).status, 0);
      const lines = calls();
      assert.deepEqual(checksFor(lines), ["eslint", "tsc", "vitest"]);
      assert.ok(!lines.some((line) => line.includes("apps/backend")));
    },
  );

  hookTest("a folder another session renamed is not checked", async (t) => {
    const { repo, stop, calls, transcript } = setup(t);
    renameSync(
      join(repo.dir, "apps/web/src/lib"),
      join(repo.dir, "apps/web/src/utils"),
    );
    const path = transcript([
      use("Bash", { command: `cat ${A}` }, NOW),
      result(NOW + 1),
    ]);
    assert.equal((await stop({ fail: "tsc", transcript: path })).status, 0);
    assert.deepEqual(calls(), []);
  });

  hookTest(
    "a file sharing its name with one this session deleted is not checked",
    async (t) => {
      const { repo, stop, calls, transcript } = setup(t);
      const theirs = "apps/web/src/other/a.ts";
      repo.commit("add", { [theirs]: "export const o = 1;\n" });
      repo.git("update-ref", "refs/remotes/origin/main", "HEAD");
      rmSync(join(repo.dir, A));
      edit(repo, theirs, NOW);
      const later = Date.now() / 1000 + 60;
      const path = transcript([
        use("Bash", { command: `rm ${A}` }, later),
        result(later + 1),
      ]);
      assert.equal((await stop({ transcript: path })).status, 0);
      assert.deepEqual(checksFor(calls()), ["tsc"]);
    },
  );

  hookTest(
    "another session's new file sharing a deleted or moved file's name is not checked",
    async (t) => {
      const { repo, stop, calls, transcript } = setup(t);
      const theirs = "apps/backend/convex/model/a.ts";
      mkdirSync(dirname(join(repo.dir, theirs)), { recursive: true });
      edit(repo, theirs, NOW);
      renameSync(
        join(repo.dir, "apps/web/src/lib"),
        join(repo.dir, "apps/web/src/utils"),
      );
      const later = Date.now() / 1000 + 60;
      const path = transcript([
        use(
          "Bash",
          { command: "mv apps/web/src/lib apps/web/src/utils" },
          later,
        ),
        result(later + 1),
      ]);
      const stopped = await stop({ fail: "vitest", transcript: path });
      assert.match(
        stopped.stderr,
        /did not change these files[^]*model\/a\.ts/,
      );
      assert.ok(!calls().some((line) => line.includes("apps/backend")));
    },
  );

  for (const [name, theirs, command, text] of [
    [
      "in the same app",
      "apps/web/src/lib/new/a.ts",
      "mv apps/web/src/other/new.ts apps/web/src/other/newer.ts",
      "export const a = 1;\n",
    ],
    [
      "using the same folder names",
      "apps/web/src/lib/new/a.ts",
      "cd apps/backend/convex && mv lib new",
      "export const a = 1;\n",
    ],
    [
      "to another app's folder name",
      "apps/backend/core/a.ts",
      "cd apps/web/src && mv lib core",
    ],
  ])
    hookTest(
      `a move ${name} does not claim another session's file beside a deleted one`,
      async (t) => {
        const { repo, stop, calls, transcript } = setup(t);
        rmSync(join(repo.dir, A));
        mkdirSync(dirname(join(repo.dir, theirs)), { recursive: true });
        edit(repo, theirs, NOW, text);
        const later = Date.now() / 1000 + 60;
        const path = transcript([
          use("Bash", { command: `rm ${A}` }, later, "rm"),
          result(later + 1, "rm"),
          use("Bash", { command }, later + 2, "mv"),
          result(later + 3, "mv"),
        ]);
        assert.equal((await stop({ transcript: path })).status, 0);
        assert.deepEqual(checksFor(calls()), ["tsc"]);
      },
    );

  hookTest(
    "a kit check skipped because its tool was missing runs once the tool is there",
    async (t) => {
      const { repo, stop, calls, log } = setup(t);
      repo.commit("kit", {
        "apps/android/kit/A.kt": "val a = 1\n",
        "apps/android/gradlew": `#!/bin/sh\necho "gradlew" >>"${log}"\n`,
      });
      chmodSync(join(repo.dir, "apps/android/gradlew"), 0o644);
      assert.equal((await stop()).status, 0);
      assert.deepEqual(calls(), []);
      chmodSync(join(repo.dir, "apps/android/gradlew"), 0o755);
      assert.equal((await stop()).status, 0);
      assert.deepEqual(calls(), ["gradlew"]);
    },
  );

  for (const [name, theirs, stops] of [
    ["with another session's files present", true, [2, 0]],
    ["after the third send-back", false, [2, 2, 2, 0]],
  ])
    hookTest(
      `a check that timed out beside a failure runs again next turn, ${name}`,
      async (t) => {
        const { repo, stop, calls, transcript } = setup(t);
        edit(repo, A, NOW);
        if (theirs) edit(repo, "apps/web/src/lib/theirs.ts", NOW);
        const path = transcript([
          use("Edit", { file_path: join(repo.dir, A) }, NOW),
        ]);
        const args = { fail: "eslint", timeout: "tsc", transcript: path };
        for (const [index, status] of stops.entries())
          assert.equal(
            (await stop({ ...args, active: index > 0 })).status,
            status,
          );
        calls();
        assert.equal((await stop(args)).status, 0);
        assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);
        assert.equal((await stop({ ...args, fail: "vitest" })).status, 2);
      },
    );

  hookTest(
    "with another session's files present, an unchanged failure is sent back once",
    async (t) => {
      const { repo, stop, transcript } = setup(t);
      edit(repo, A, NOW);
      edit(repo, "apps/web/src/lib/theirs.ts", NOW);
      const path = transcript([
        use("Edit", { file_path: join(repo.dir, A) }, NOW),
      ]);
      const args = { fail: "tsc", transcript: path };
      assert.equal((await stop(args)).status, 2);
      assert.equal((await stop({ ...args, active: true })).status, 0);
      edit(repo, A, NOW, "export const a = 3;\n");
      assert.equal((await stop(args)).status, 2);
    },
  );

  hookTest("an app's checks run at the same time", async (t) => {
    const { repo, stop } = setup(t);
    edit(repo, A, NOW);
    assert.equal((await stop({ overlap: "1" })).status, 0);
  });

  hookTest("a fix outside the app folders is checked again", async (t) => {
    const { repo, stop, calls, transcript } = setup(t);
    edit(repo, A, NOW);
    edit(repo, "apps/web/src/lib/theirs.ts", NOW);
    const path = transcript([
      use("Edit", { file_path: join(repo.dir, A) }, NOW),
    ]);
    assert.equal((await stop({ fail: "tsc", transcript: path })).status, 2);
    calls();
    assert.equal((await stop({ active: true, transcript: path })).status, 0);
    assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);
  });

  hookTest(
    "a check that ignores being told to stop is killed and counted as timed out",
    async (t) => {
      const { repo, stop, calls, log } = setup(t);
      edit(repo, A, NOW);
      const real = spawnSync("sh", ["-c", "command -v timeout"], {
        encoding: "utf8",
      }).stdout.trim();
      writeFileSync(
        join(dirname(log), "timeout"),
        `#!/bin/sh
if [ "$1" = -k ]; then grace="-k $2"; shift 2; fi
shift
exec "${real}" $grace 1 "$@"
`,
      );
      chmodSync(join(dirname(log), "timeout"), 0o755);
      const stopped = await stop({ stubborn: "tsc" });
      assert.equal(stopped.status, 0);
      assert.match(stopped.stderr, /timed out/);
      assert.ok(!calls().includes("outlived its limit"));
    },
  );

  hookTest(
    "the slowest possible run leaves the hook 30 seconds to spare",
    async (t) => {
      const { repo, stop, log, calls } = setup(t);
      writeFileSync(
        join(dirname(log), "timeout"),
        `#!/bin/sh\n[ "$1" = -k ] || exit 1\necho "$4 $(($2 + $3))" >>"${log}"\n`,
      );
      chmodSync(join(dirname(log), "timeout"), 0o755);
      edit(repo, A, NOW);
      repo.commit("kits", {
        "apps/ios/ShelvrKit/Sources/A.swift": "let a = 1\n",
        "apps/android/kit/A.kt": "val a = 1\n",
        "apps/android/gradlew": "#!/bin/sh\n",
      });
      chmodSync(join(repo.dir, "apps/android/gradlew"), 0o755);
      assert.equal((await stop()).status, 0);

      const limits = { pnpm: 0, swift: 0, "apps/android/gradlew": 0 };
      for (const line of calls()) {
        const [command, seconds] = line.split(" ");
        limits[command] = Math.max(limits[command], Number(seconds));
      }
      assert.ok(Object.values(limits).every((seconds) => seconds > 0));
      const settings = JSON.parse(
        readFileSync(
          new URL("../.claude/settings.json", import.meta.url),
          "utf8",
        ),
      );
      const slowest = Object.values(limits).reduce((sum, limit) => sum + limit);
      assert.ok(slowest + 30 <= settings.hooks.Stop[0].hooks[0].timeout);
    },
  );

  hookTest(
    "an edit whose text holds a line separator is still checked",
    async (t) => {
      const { repo, stop, transcript } = setup(t);
      edit(repo, A, NOW);
      const path = transcript([
        use(
          "Edit",
          { file_path: join(repo.dir, A), new_string: "a\u2028b" },
          NOW,
        ),
      ]);
      assert.equal((await stop({ fail: "tsc", transcript: path })).status, 2);
    },
  );

  hookTest(
    "a fix elsewhere that breaks a different check sends Claude back again",
    async (t) => {
      const { repo, stop, transcript } = setup(t);
      edit(repo, A, NOW);
      edit(repo, "apps/web/src/lib/theirs.ts", NOW);
      const path = transcript([
        use("Edit", { file_path: join(repo.dir, A) }, NOW),
      ]);
      const again = { active: true, transcript: path };
      assert.equal((await stop({ fail: "tsc", transcript: path })).status, 2);
      assert.equal((await stop({ ...again, fail: "eslint" })).status, 2);
      assert.equal((await stop({ ...again, fail: "eslint" })).status, 0);
    },
  );

  hookTest(
    "Claude can stop when the send-back count cannot be saved",
    async (t) => {
      const { repo, stop, cache } = setup(t);
      edit(repo, A, NOW);
      assert.equal((await stop({ fail: "tsc" })).status, 2);
      const saved = readdirSync(cache, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name));
      assert.ok(saved.length > 0);
      for (const file of saved) {
        rmSync(file);
        mkdirSync(file);
      }
      assert.equal((await stop({ fail: "tsc" })).status, 0);
    },
  );
});
