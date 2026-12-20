import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  } = {}) => {
    const result = spawnSync("bash", [HOOK], {
      input: JSON.stringify({ session_id: session, stop_hook_active: active }),
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${scratch}:${process.env.PATH}`,
        CLAUDE_PROJECT_DIR: repo.dir,
        XDG_CACHE_HOME: join(scratch, "cache"),
        FAKE_FAIL: fail,
        FAKE_TIMEOUT: timeout,
      },
    });
    return result;
  };
  const calls = () => {
    const lines = readFileSync(log, "utf8").split("\n").filter(Boolean);
    writeFileSync(log, "");
    return lines;
  };
  return { repo, stop, calls, cache: join(scratch, "cache") };
}

const checksFor = (lines) =>
  lines.map((line) => line.split(" exec ")[1].split(" ")[0]);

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
    assert.deepEqual(checksFor(calls()), ["tsc", "eslint", "vitest"]);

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
  assert.deepEqual(checksFor(calls()), ["tsc", "eslint", "vitest"]);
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
  assert.deepEqual(checksFor(calls()), ["tsc", "eslint", "vitest"]);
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
  assert.deepEqual(checksFor(calls()), ["tsc", "eslint", "vitest"]);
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
    assert.deepEqual(checksFor(calls()), ["tsc", "eslint", "vitest"]);
    writeFileSync(join(repo.dir, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
    assert.equal(stop().status, 0);
    assert.deepEqual(checksFor(calls()), ["tsc", "eslint", "vitest"]);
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
