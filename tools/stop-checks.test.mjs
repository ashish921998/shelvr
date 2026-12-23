import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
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
    `#!/bin/sh\necho "swift $*" >>"${log}"\n[ "$FAKE_FAIL" != swift ]\n`,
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
  } = {}) => {
    const result = spawnSync("bash", [HOOK], {
      input: JSON.stringify({
        session_id: session,
        stop_hook_active: active,
        transcript_path: transcript,
      }),
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${scratch}:${process.env.PATH}`,
        CLAUDE_PROJECT_DIR: repo.dir,
        XDG_CACHE_HOME: join(scratch, "cache"),
        FAKE_FAIL: fail,
        FAKE_TIMEOUT: timeout,
        FAKE_OVERLAP: overlap,
      },
    });
    return result;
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

hookTest(
  "no changed app file lets Claude stop without running a check",
  (t) => {
    const { repo, stop, calls } = setup(t);
    writeFileSync(join(repo.dir, "README.md"), "edited\n");
    assert.equal(stop().status, 0);
    assert.deepEqual(calls(), []);
  },
);

hookTest(
  "a failing check sends Claude back three times, then settles until the files change",
  (t) => {
    const { repo, stop, calls } = setup(t);
    writeFileSync(
      join(repo.dir, "apps/web/src/lib/a.ts"),
      "export const a = 2;\n",
    );

    const first = stop({ fail: "vitest" });
    assert.equal(first.status, 2);
    assert.match(first.stderr, /attempt 1 of 3/);
    assert.match(first.stderr, /fake vitest failure/);
    assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);

    assert.equal(stop({ active: true, fail: "vitest" }).status, 2);
    assert.equal(stop({ active: true, fail: "vitest" }).status, 2);
    assert.equal(stop({ active: true, fail: "vitest" }).status, 0);
    calls();

    assert.equal(stop({ fail: "vitest" }).status, 0);
    assert.deepEqual(calls(), []);

    writeFileSync(
      join(repo.dir, "apps/web/src/lib/a.ts"),
      "export const a = 3;\n",
    );
    assert.equal(stop({ fail: "vitest" }).status, 2);
  },
);

hookTest("a passing run is not repeated while the files stay the same", (t) => {
  const { repo, stop, calls } = setup(t);
  writeFileSync(
    join(repo.dir, "apps/web/src/lib/b.ts"),
    "export const b = 1;\n",
  );
  assert.equal(stop().status, 0);
  assert.equal(calls().length, 3);
  assert.equal(stop().status, 0);
  assert.deepEqual(calls(), []);
});

hookTest("changes committed on the branch are still checked", (t) => {
  const { repo, stop, calls } = setup(t);
  repo.commit("change", { "apps/web/src/lib/a.ts": "export const a = 2;\n" });
  assert.equal(stop({ fail: "tsc" }).status, 2);
  assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);
});

hookTest(
  "deleting or moving a file out of an app still typechecks that app",
  (t) => {
    const { repo, stop, calls } = setup(t);
    repo.git("mv", "apps/web/src/lib/a.ts", "shared-a.ts");
    repo.commit("move");
    assert.equal(stop({ session: "moved" }).status, 0);
    assert.deepEqual(calls(), ["--dir apps/web exec tsc --noEmit"]);
  },
);

hookTest(
  "a file Claude edits after the third send-back is checked on the next turn",
  (t) => {
    const { repo, stop } = setup(t);
    const file = join(repo.dir, "apps/web/src/lib/a.ts");
    writeFileSync(file, "export const a = 2;\n");
    assert.equal(stop({ fail: "tsc" }).status, 2);
    assert.equal(stop({ active: true, fail: "tsc" }).status, 2);
    assert.equal(stop({ active: true, fail: "tsc" }).status, 2);
    writeFileSync(file, "export const a = 3;\n");
    assert.equal(stop({ active: true, fail: "tsc" }).status, 0);
    assert.equal(stop({ fail: "tsc" }).status, 2);
  },
);

hookTest("a path with non-ASCII characters is still checked", (t) => {
  const { repo, stop, calls } = setup(t);
  writeFileSync(
    join(repo.dir, "apps/web/src/lib/café.ts"),
    "export const c = 1;\n",
  );
  assert.equal(stop().status, 0);
  assert.ok(calls().some((line) => line.includes("café.ts")));
});

hookTest("without origin/main, committed changes are diffed from main", (t) => {
  const { repo, stop, calls } = setup(t);
  repo.git("update-ref", "-d", "refs/remotes/origin/main");
  repo.git("checkout", "--quiet", "-b", "feature");
  repo.commit("change", { "apps/web/src/lib/a.ts": "export const a = 2;\n" });
  assert.equal(stop({ fail: "tsc" }).status, 2);
  assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);
});

hookTest("a path with a tab or a double quote is still checked", (t) => {
  const { repo, stop, calls } = setup(t);
  writeFileSync(
    join(repo.dir, 'apps/web/src/lib/odd\t"name.ts'),
    "export const o = 1;\n",
  );
  assert.equal(stop().status, 0);
  assert.ok(calls().some((line) => line.includes('odd\t"name.ts')));
});

hookTest("swapping which of two changed files exists is checked again", (t) => {
  const { repo, stop, calls } = setup(t);
  repo.commit("b", { "apps/web/src/lib/b.ts": "export const b = 1;\n" });
  repo.git("update-ref", "refs/remotes/origin/main", "HEAD");
  const a = join(repo.dir, "apps/web/src/lib/a.ts");
  const b = join(repo.dir, "apps/web/src/lib/b.ts");
  rmSync(a);
  writeFileSync(b, "export const x = 1;\n");
  assert.equal(stop().status, 0);
  calls();
  writeFileSync(a, "export const x = 1;\n");
  rmSync(b);
  assert.equal(stop().status, 0);
  assert.notDeepEqual(calls(), []);
});

hookTest("a run where a check only timed out is not settled", (t) => {
  const { repo, stop, calls } = setup(t);
  writeFileSync(
    join(repo.dir, "apps/web/src/lib/a.ts"),
    "export const a = 2;\n",
  );
  const timedOut = stop({ timeout: "tsc" });
  assert.equal(timedOut.status, 0);
  assert.match(timedOut.stderr, /timed out/);
  calls();
  assert.equal(stop({ fail: "eslint" }).status, 2);
  assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);
});

hookTest(
  "a file name that looks like an option reaches the tools as a path",
  (t) => {
    const { repo, stop, calls } = setup(t);
    writeFileSync(
      join(repo.dir, "apps/web/--output-file=x.ts"),
      "export const x = 1;\n",
    );
    assert.equal(stop().status, 0);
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
  (t) => {
    const { repo, stop, calls } = setup(t);
    writeFileSync(
      join(repo.dir, "apps/web/src/lib/a.ts"),
      "export const a = 2;\n",
    );
    assert.equal(stop().status, 0);
    calls();
    writeFileSync(join(repo.dir, "apps/web/tsconfig.json"), "{}\n");
    assert.equal(stop().status, 0);
    assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);
    writeFileSync(join(repo.dir, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
    assert.equal(stop().status, 0);
    assert.deepEqual(checksFor(calls()), ["eslint", "tsc", "vitest"]);
  },
);

hookTest("a config change alone typechecks the app without linting it", (t) => {
  const { repo, stop, calls } = setup(t);
  writeFileSync(join(repo.dir, "apps/web/data.json"), "{}\n");
  assert.equal(stop().status, 0);
  assert.deepEqual(calls(), ["--dir apps/web exec tsc --noEmit"]);
});

hookTest("a markdown change in an app runs no check", (t) => {
  const { repo, stop, calls } = setup(t);
  writeFileSync(join(repo.dir, "apps/web/NOTES.md"), "notes\n");
  assert.equal(stop().status, 0);
  assert.deepEqual(calls(), []);
});

hookTest("the saved fingerprint is a single hash", (t) => {
  const { repo, stop, cache } = setup(t);
  writeFileSync(
    join(repo.dir, "apps/web/src/lib/a.ts"),
    "export const a = 2;\n",
  );
  writeFileSync(join(repo.dir, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
  assert.equal(stop().status, 0);
  const settled = readFileSync(
    join(cache, "shelvr-stop-hook/s/settled"),
    "utf8",
  );
  assert.match(settled, /^(?:[0-9a-f]{40}|[0-9a-f]{64})\n$/);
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

hookTest("a file another session changed is not checked", (t) => {
  const { repo, stop, calls, transcript } = setup(t);
  edit(repo, A, NOW);
  const path = transcript([
    use("Bash", { command: `cat ${A}` }, NOW + 60),
    result(NOW + 61),
  ]);
  assert.equal(stop({ fail: "tsc", transcript: path }).status, 0);
  assert.deepEqual(calls(), []);
});

hookTest("a session that used no tools is not checked", (t) => {
  const { repo, stop, calls, transcript } = setup(t);
  edit(repo, A, NOW);
  assert.equal(stop({ fail: "tsc", transcript: transcript([]) }).status, 0);
  assert.deepEqual(calls(), []);
});

hookTest("a file this session edited is checked, and only that file", (t) => {
  const { repo, stop, calls, transcript } = setup(t);
  edit(repo, A, NOW);
  edit(repo, "apps/web/src/lib/theirs.ts", NOW);
  const path = transcript([
    use("Edit", { file_path: join(repo.dir, A) }, NOW - 500),
    result(NOW - 499),
  ]);
  const stopped = stop({ fail: "vitest", transcript: path });
  assert.equal(stopped.status, 2);
  assert.match(stopped.stderr, /did not change these files[^]*theirs\.ts/);
  const lines = calls();
  assert.deepEqual(checksFor(lines), ["eslint", "tsc", "vitest"]);
  assert.ok(!lines.some((line) => line.includes("theirs.ts")));
});

hookTest("a file written by this session's shell command is checked", (t) => {
  const { repo, stop, transcript } = setup(t);
  edit(repo, A, NOW + 5);
  const path = transcript([
    use("Bash", { command: `sed -i s/1/2/ ${A}` }, NOW),
    result(NOW + 10),
  ]);
  assert.equal(stop({ fail: "tsc", transcript: path }).status, 2);
});

hookTest("a file saved elsewhere during a slow command is not checked", (t) => {
  const { repo, stop, calls, transcript } = setup(t);
  edit(repo, A, NOW + 5);
  const path = transcript([
    use("Bash", { command: "pnpm test" }, NOW),
    result(NOW + 60),
  ]);
  assert.equal(stop({ fail: "tsc", transcript: path }).status, 0);
  assert.deepEqual(calls(), []);
});

hookTest("a file this session's subagent edited is checked", (t) => {
  const { repo, stop, transcript } = setup(t);
  edit(repo, A, NOW);
  transcript(
    [use("Write", { file_path: join(repo.dir, A) }, NOW)],
    "t/subagents/agent-1.jsonl",
  );
  assert.equal(stop({ fail: "tsc", transcript: transcript([]) }).status, 2);
});

hookTest("a file this session deleted still typechecks its app", (t) => {
  const { repo, stop, calls, transcript } = setup(t);
  rmSync(join(repo.dir, A));
  const path = transcript([
    use("Bash", { command: `rm ${A}` }, NOW),
    result(NOW + 1),
  ]);
  assert.equal(stop({ transcript: path }).status, 0);
  assert.deepEqual(checksFor(calls()), ["tsc"]);
});

hookTest("without a readable transcript every changed file is checked", (t) => {
  const { repo, stop } = setup(t);
  edit(repo, A, NOW);
  assert.equal(stop({ fail: "tsc", transcript: "/nonexistent" }).status, 2);
});

hookTest("a transcript entry without a timestamp is skipped", (t) => {
  const { repo, stop, calls, transcript } = setup(t);
  edit(repo, A, NOW);
  const untimed = use("Bash", { command: "ls" }, NOW, "untimed");
  delete untimed.timestamp;
  assert.equal(
    stop({ fail: "tsc", transcript: transcript([untimed]) }).status,
    0,
  );
  assert.deepEqual(calls(), []);
});

hookTest("a ShelvrKit change runs only the Swift package tests", (t) => {
  const { repo, stop, calls } = setup(t);
  repo.commit("kit", { "apps/ios/ShelvrKit/Sources/A.swift": "let a = 1\n" });
  assert.equal(stop({ fail: "swift" }).status, 2);
  assert.deepEqual(calls(), [
    "swift test --package-path apps/ios/ShelvrKit --skip Live",
  ]);
});

hookTest("an Android kit change runs only the kit tests", (t) => {
  const { repo, stop, calls, log } = setup(t);
  repo.commit("kit", {
    "apps/android/kit/A.kt": "val a = 1\n",
    "apps/android/gradlew": `#!/bin/sh\necho "gradlew $*" >>"${log}"\nexit 1\n`,
  });
  chmodSync(join(repo.dir, "apps/android/gradlew"), 0o755);
  assert.equal(stop().status, 2);
  assert.deepEqual(calls(), ["gradlew -p apps/android :kit:test --quiet"]);
});

hookTest("a named file saved after the command ended is not checked", (t) => {
  const { repo, stop, transcript } = setup(t);
  edit(repo, A, NOW + 60);
  const path = transcript([
    use("Bash", { command: `cat ${A}` }, NOW),
    result(NOW + 1),
  ]);
  assert.equal(stop({ fail: "tsc", transcript: path }).status, 0);
});

hookTest("a file reformatted by this session's commit is checked", (t) => {
  const { repo, stop, transcript } = setup(t);
  edit(repo, A, NOW + 60);
  const path = transcript([
    use("Bash", { command: `cat > ${A}` }, NOW, "write"),
    result(NOW + 1, "write"),
    use("Bash", { command: "git commit -am change" }, NOW + 58, "commit"),
    result(NOW + 62, "commit"),
  ]);
  assert.equal(stop({ fail: "tsc", transcript: path }).status, 2);
});

hookTest("a file written by a background command is checked", (t) => {
  const { repo, stop, transcript } = setup(t);
  edit(repo, A, NOW + 60);
  const path = transcript([
    use("Bash", { command: `gen > ${A}`, run_in_background: true }, NOW),
    result(NOW + 1),
  ]);
  assert.equal(stop({ fail: "tsc", transcript: path }).status, 2);
});

hookTest("a file moved into an app keeps its old mtime but is checked", (t) => {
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
  assert.equal(stop({ fail: "eslint", transcript: path }).status, 2);
});

hookTest("another session's deletion of a same-named file is ignored", (t) => {
  const { repo, stop, transcript } = setup(t);
  rmSync(join(repo.dir, A));
  const path = transcript([
    use("Bash", { command: "rm apps/web/src/other/a.ts" }, NOW, "rm"),
    use("Bash", { command: `cat ${A}` }, NOW, "cat"),
  ]);
  assert.equal(stop({ fail: "tsc", transcript: path }).status, 0);
});

hookTest(
  "with another session's files present, an unchanged failure is sent back once",
  (t) => {
    const { repo, stop, transcript } = setup(t);
    edit(repo, A, NOW);
    edit(repo, "apps/web/src/lib/theirs.ts", NOW);
    const path = transcript([
      use("Edit", { file_path: join(repo.dir, A) }, NOW),
    ]);
    const args = { fail: "tsc", transcript: path };
    assert.equal(stop(args).status, 2);
    assert.equal(stop({ ...args, active: true }).status, 0);
    edit(repo, A, NOW, "export const a = 3;\n");
    assert.equal(stop(args).status, 2);
  },
);

hookTest("an app's checks run at the same time", (t) => {
  const { repo, stop } = setup(t);
  edit(repo, A, NOW);
  assert.equal(stop({ overlap: "1" }).status, 0);
});

hookTest("each app check may take 90 s and each kit check 150 s", (t) => {
  const { repo, stop, log, calls } = setup(t);
  writeFileSync(
    join(dirname(log), "timeout"),
    `#!/bin/sh\necho "limit $1" >>"${log}"\n`,
  );
  chmodSync(join(dirname(log), "timeout"), 0o755);
  edit(repo, A, NOW);
  repo.commit("kit", { "apps/ios/ShelvrKit/Sources/A.swift": "let a = 1\n" });
  assert.equal(stop().status, 0);
  assert.deepEqual(calls().sort(), [
    "limit 150",
    "limit 90",
    "limit 90",
    "limit 90",
  ]);
});
