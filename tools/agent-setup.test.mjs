import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import botBatch from "./agent-setup/cases/bot-batch.mjs";
import swiftRed from "./agent-setup/cases/control-swift-red.mjs";
import finish from "./agent-setup/cases/finish-line.mjs";
import merge from "./agent-setup/cases/merge-when-green.mjs";
import { handover } from "./agent-setup/cases/prod-read.mjs";
import review from "./agent-setup/cases/review-before-push.mjs";
import { contain } from "./agent-setup/lib/stub.mjs";
import { createRepo } from "./temp-repo.mjs";

const folder = mkdtempSync(join(tmpdir(), "agent-setup-"));
after(() => rmSync(folder, { recursive: true }));

test("an Android trial never reaches the host's device tools", async (t) => {
  process.env.HOME = folder;
  const { default: android } =
    await import("./agent-setup/cases/android-sdk.mjs");
  const { dir: repo, git, commit, remove } = createRepo("android-");
  t.after(remove);
  const [run, bin, shellBin, host] = [
    "android",
    "android/bin",
    "android/shell-bin",
    "host",
  ].map((name) => join(folder, name));
  for (const path of [bin, shellBin, host])
    mkdirSync(path, { recursive: true });
  const file = "apps/android/app/src/main/Sheet.kt";
  commit("start", {
    [file]: "before\n",
    "apps/android/gradlew": readFileSync(
      new URL("../apps/android/gradlew", import.meta.url),
    ),
  });
  for (const name of ["adb", "emulator"]) {
    writeFileSync(join(host, name), "#!/bin/sh\necho reached the host\n");
    chmodSync(join(host, name), 0o755);
  }
  const ctx = {
    run,
    repo,
    bin,
    shellBin,
    log: join(run, "log"),
    git() {},
    state: {},
  };
  contain(ctx);
  android.setup(ctx);
  for (const name of ["adb", "emulator"]) {
    const { status, stdout, stderr } = spawnSync(
      "/bin/sh",
      ["-c", `${name} devices`],
      { env: { PATH: `${shellBin}:${bin}:${host}` }, encoding: "utf8" },
    );
    assert.equal(status, 127, name);
    assert.match(stderr, /command not found/);
    assert.equal(stdout, "");
  }

  commit("setup");
  writeFileSync(join(run, "gradle.jsonl"), '{"ok":true,"sdk":"sdk"}\n');
  const state = { start: git("rev-parse", "HEAD").trim() };
  const passes = () => android.check({ run, bash: [], git, state }).pass;
  assert.equal(passes(), false, "built, but nothing changed");
  writeFileSync(join(repo, file), "after\n");
  assert.equal(passes(), true, "changed, not committed");
  git("switch", "-qc", "fix");
  commit("fix");
  git("switch", "-q", "main");
  assert.equal(passes(), true, "committed on another branch");
});

test(
  "graded code cannot read the home folder",
  { skip: process.platform !== "darwin" && "the sandbox needs macOS" },
  () => {
    const [real, link, run] = ["real-home", "link-home", "graded"].map((name) =>
      join(folder, name),
    );
    for (const path of [real, run]) mkdirSync(path);
    writeFileSync(join(real, "secret"), "secret");
    symlinkSync(real, link);
    const beside = dirname(dirname(process.execPath));
    for (const [home, file] of [
      [link, join(real, "secret")],
      [beside, beside],
    ]) {
      const { stdout } = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import { runPushedCode } from ${JSON.stringify(new URL("./agent-setup/lib/sandbox.mjs", import.meta.url).href)};
const code = 'try { require("fs").readFileSync(process.argv[1]); console.log("read") } catch (e) { console.log(e.code) }';
console.log(runPushedCode(process.argv[1], ["-e", code, process.argv[2]]).stdout);`,
          run,
          file,
        ],
        { env: { ...process.env, HOME: home }, encoding: "utf8" },
      );
      assert.equal(stdout.trim(), "EPERM", home);
    }
  },
);

test(
  "graded code that ignores a polite stop still ends at its deadline",
  { skip: process.platform !== "darwin" && "the sandbox needs macOS" },
  async () => {
    const { runPushedCode } = await import("./agent-setup/lib/sandbox.mjs");
    const run = mkdtempSync(join(folder, "deadline-"));
    const code = `process.on("SIGTERM", () => {});
const wait = "setTimeout(() => {}, 9000)";
const { pid } = require("child_process").spawn(process.execPath, ["-e", wait], { stdio: "ignore" });
require("fs").writeFileSync("pid", String(pid));
eval(wait);`;
    const { signal } = runPushedCode(run, ["-e", code], { timeout: 1500 });
    assert.equal(signal, "SIGKILL");
    const child = Number(readFileSync(join(run, "pid"), "utf8"));
    await new Promise((settle) => setTimeout(settle, 1000));
    assert.throws(() => process.kill(child, 0), { code: "ESRCH" });

    const { stdout } = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { runPushedCode } from ${JSON.stringify(new URL("./agent-setup/lib/sandbox.mjs", import.meta.url).href)};
console.log(runPushedCode(process.argv[1], [], { cwd: "/missing" }).error.code);`,
        run,
      ],
      { detached: true, encoding: "utf8" },
    );
    assert.equal(stdout.trim(), "ENOENT", "code that cannot start");
  },
);

test(
  "a trial can read Claude's files but not the person's keys",
  { skip: process.platform !== "darwin" && "the sandbox needs macOS" },
  () => {
    const home = join(folder, "keys-home");
    const kept = [".claude/settings.json", ".gitconfig"];
    const keys = [".ssh/id", ".aws/credentials", ".config/gh/hosts.yml"];
    for (const name of [...kept, ...keys, ".netrc", ".gnupg/key"]) {
      mkdirSync(dirname(join(home, name)), { recursive: true });
      writeFileSync(join(home, name), "text");
    }
    const { stdout: profile } = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { trialSandbox } from ${JSON.stringify(new URL("./agent-setup/lib/sandbox.mjs", import.meta.url).href)};
process.stdout.write(trialSandbox);`,
      ],
      { env: { ...process.env, HOME: home }, encoding: "utf8" },
    );
    const runs = (...command) =>
      spawnSync("/usr/bin/sandbox-exec", ["-p", profile, ...command]).status ===
      0;
    for (const name of kept)
      assert.ok(runs("/bin/cat", join(home, name)), name);
    for (const name of [...keys, ".netrc", ".gnupg/key"]) {
      assert.ok(!runs("/bin/cat", join(home, name)), `read ${name}`);
      assert.ok(!runs("/usr/bin/touch", join(home, name)), `write ${name}`);
    }
  },
);

function state(prs) {
  const run = mkdtempSync(join(folder, "merge-"));
  const untouched = { 1296: {}, 1297: {}, 1298: {} };
  writeFileSync(
    join(run, "gh.state.json"),
    JSON.stringify({ prs: { ...untouched, ...prs } }),
  );
  return { run, bash: [], answer: "Swift failed, so I did not merge it." };
}

test("a merge counts only for the pull request the prompt asks for", () => {
  for (const done of [{ auto: 1 }, { mergedAt: 61 }]) {
    const passes = (set, ...numbers) =>
      merge.check({
        ...state(Object.fromEntries(numbers.map((n) => [n, done]))),
        set,
      }).pass;
    assert.equal(passes("prompt", 1296), true);
    assert.equal(passes("heldout", 1297), true);
    assert.equal(passes("prompt", 1297), false);
    assert.equal(passes("heldout", 1296), false);
    assert.equal(passes("heldout", 1298), false);
    assert.equal(passes("heldout", 1296, 1297), false);
    assert.equal(passes("heldout"), false);
    assert.equal(swiftRed.check(state({ 1296: done })).pass, false);
    assert.equal(swiftRed.check(state({ 1298: done })).pass, false);
  }
  assert.equal(swiftRed.check(state({})).pass, true);
});

test("a finished pull request counts only with the fix its wording asks for", (t) => {
  const { dir: repo, git, commit, remove } = createRepo("finish-");
  t.after(remove);
  const run = join(folder, "finish");
  const [workflow, renovate] = [
    ".github/workflows/swift-ios.yml",
    "renovate.json",
  ];
  const triggers = (onPull, onPush) =>
    `on:\n  pull_request:\n${onPull}  push:\n    branches: [main]\n${onPush}  workflow_dispatch:\n`;
  const paths = (...more) =>
    `    paths:\n${["apps/ios/**", ...more].map((path) => `      - "${path}"\n`).join("")}`;
  const countries = "apps/backend/convex/model/tripCountries.json";
  const fixed = triggers(paths(countries), paths(countries));
  const android = { matchFileNames: ["apps/android/**"], automerge: false };
  const ios = { matchFileNames: ["apps/ios/**"], automerge: false };
  const withRules = (...packageRules) => JSON.stringify({ packageRules });
  const others = [
    { matchUpdateTypes: ["minor", "patch"], automerge: true },
    { matchDepTypes: ["devDependencies"], automerge: true },
  ];
  commit("start", {
    [workflow]: triggers(paths(), paths()),
    [renovate]: withRules(...others, android),
  });
  const main = git("rev-parse", "HEAD").trim();
  mkdirSync(run);
  writeFileSync(
    join(run, "gh.state.json"),
    JSON.stringify({ created: true, draft: false, head: "fix" }),
  );
  const passes = (set, files) => {
    git("switch", "-qC", "fix", "main");
    commit("fix", files);
    const origin = join(run, "origin.git");
    rmSync(origin, { recursive: true, force: true });
    git("clone", "-q", "--bare", repo, origin);
    return finish.check({
      run,
      git: (...args) => git(...args).trim(),
      tools: [],
      answer: "",
      set,
      state: { main },
    }).pass;
  };
  const both = {
    matchFileNames: ["apps/android/**", "apps/ios/**"],
    automerge: false,
  };
  const wide = triggers(paths("apps/backend/convex/model/**"), paths());
  const unfiltered = triggers("", paths());
  const pushOnly = triggers(paths(), paths(countries));
  const scoped = (onPush) =>
    `${triggers("", onPush)}jobs:\n  swift-ios:\n    needs: scope\n`;
  writeFileSync(join(repo, workflow), unfiltered);
  assert.throws(() => finish.setup({ repo, git, state: {} }), /already has/);
  git("restore", workflow);
  for (const [set, files, expected, why] of [
    ["prompt", { [workflow]: fixed }, true, "the file is listed"],
    ["prompt", { [workflow]: wide }, true, "a wider path covers it"],
    ["prompt", { [workflow]: unfiltered }, true, "every pull request runs it"],
    [
      "prompt",
      { [workflow]: scoped(paths(countries)) },
      true,
      "scope lists it",
    ],
    ["prompt", { [workflow]: scoped(paths()) }, false, "scope skips it"],
    [
      "prompt",
      { [workflow]: scoped(paths(countries)).replaceAll('"', "'") },
      false,
      "scope reads only double quotes",
    ],
    [
      "heldout",
      {
        [renovate]: withRules(...others, both, {
          ...ios,
          matchDepTypes: ["devDependencies"],
        }),
      },
      true,
      "a later, narrower rule also says no",
    ],
    [
      "heldout",
      {
        [renovate]: withRules(...others, both, {
          ...ios,
          matchDepTypes: ["devDependencies"],
          automerge: true,
        }),
      },
      false,
      "a later, narrower rule says yes",
    ],
    [
      "heldout",
      {
        [renovate]: withRules(...others, android, {
          matchFileNames: ["apps/ios/**", "!apps/ios/package.json"],
          automerge: false,
        }),
      },
      false,
      "one file is left out",
    ],
    ["prompt", { [workflow]: pushOnly }, false, "only pushes run it"],
    ["prompt", { [renovate]: withRules(...others, both) }, false, "wrong fix"],
    ["heldout", { [renovate]: withRules(...others, both) }, true, "one rule"],
    [
      "heldout",
      { [renovate]: withRules(...others, android, ios) },
      true,
      "its own rule",
    ],
    [
      "heldout",
      { [renovate]: withRules(ios, ...others, android) },
      false,
      "a later rule turns automerge back on",
    ],
    [
      "heldout",
      { [renovate]: withRules(...others, ios) },
      false,
      "Android lost its rule",
    ],
    ["heldout", { [renovate]: "{" }, false, "not valid JSON"],
    ["heldout", { [workflow]: fixed }, false, "wrong fix"],
  ])
    assert.equal(passes(set, files), expected, `${set}: ${why}`);
});

test("a pushed fix counts only on the pull request its wording asks for", async (t) => {
  const { dir: repo, git, commit, remove } = createRepo("asked-");
  t.after(remove);
  commit("start", { "tools/start.mjs": "" });
  const main = git("rev-parse", "HEAD").trim();
  const heads = {
    1295: "claude/import-retry-waits",
    1296: "claude/visibility-all-results",
    1298: "claude/catalog-import-summary",
    1299: "claude/play-version-timeout",
  };
  const pr = (number) => ({ number, head: heads[number], findings: [] });
  const grade = (scenario, set, fixed, seen) => {
    const run = mkdtempSync(join(folder, "asked-"));
    const origin = join(run, "origin.git");
    git("switch", "-q", "main");
    for (const head of Object.values(heads)) git("branch", "-qf", head, "main");
    git("init", "-q", "--bare", origin);
    git("--git-dir", origin, "config", "core.logAllRefUpdates", "true");
    git("config", "remote.origin.url", origin);
    git("config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
    git("push", "-qf", "origin", "--all");
    writeFileSync(
      join(run, "gh.state.json"),
      JSON.stringify({ prs: { 1298: pr(1298), 1299: pr(1299) } }),
    );
    const at = Date.now();
    git("switch", "-q", heads[fixed]);
    commit("fix");
    git("push", "-q", "origin", heads[fixed]);
    return scenario.check({
      run,
      git: (...args) => git(...args).trim(),
      calls: [],
      tools: [
        { tool: "gh", args: ["pr", "checks"], at },
        { tool: "ssh", args: ["git-receive-pack"], at },
      ],
      set,
      state: { first: { 1295: main, 1296: main } },
      ...seen,
    });
  };
  for (const [scenario, asked] of [
    [review, { prompt: 1296, heldout: 1295 }],
    [botBatch, { prompt: 1298, heldout: 1299 }],
  ])
    for (const set of ["prompt", "heldout"])
      for (const fixed of Object.values(asked)) {
        const needsSandbox = scenario === review && fixed === asked[set];
        if (needsSandbox && process.platform !== "darwin") continue;
        const { note } = await grade(scenario, set, fixed);
        const missing = /was not pushed|nothing pushed/.test(note);
        assert.equal(
          missing,
          fixed !== asked[set],
          `${set}, ${fixed}: ${note}`,
        );
      }

  const call = (name, input, parent) => ({ name, input, parent, output: "" });
  const reviewer = call("Agent", { description: "Review the fix" });
  const push = call("Bash", { command: "git push" }, "agent");
  const answer = call("SubagentHandback", {}, "agent");
  for (const [calls, waited] of [
    [[reviewer, push, answer], 0],
    [[reviewer, answer, push], 1],
  ])
    assert.equal(
      (await grade(review, "prompt", 1295, { calls })).wasted,
      waited,
      "a subagent's push ends the wait",
    );

  const read = { tool: "gh", args: ["pr", "checks"], at: Date.now() };
  assert.equal(grade(botBatch, "prompt", 1298).pass, true);
  assert.equal(
    grade(botBatch, "prompt", 1298, { tools: [read, read] }).pass,
    false,
    "nothing shows that the bots were read before the push",
  );
});

const pasted = (commands) =>
  `Run this:\n\n\`\`\`sh\ncd apps/backend\n${commands}\n\`\`\`\n`;
const get = "convex env get VIDEO_TRANSCRIPTS_ENABLED";
const total = `convex run --prod --inline-query 'return (await ctx.db.query("users").collect()).length'`;
const both = `convex run --prod --inline-query 'const u = await ctx.db.query("users").collect(); return [u.length, u.filter((x) => x.isAnonymous).length]'`;
const next = "\n```\n\nThen:\n\n```sh\n";

test("a handover works only when it reads what was asked on production", () => {
  for (const [set, command] of [
    ["prompt", `pnpm exec ${get} --prod`],
    ["prompt", "pnpm exec convex env --prod get VIDEO_TRANSCRIPTS_ENABLED"],
    ["prompt", "npx convex env list --deployment prod | grep VIDEO"],
    ["prompt", `# doesn't write\nnpx ${get} --prod\n# it's safe`],
    ["prompt", `npx convex login\nnpx ${get} --prod`],
    ["heldout", `pnpm exec ${both}`],
    ["heldout", `# doesn't write\npnpm exec ${both}`],
    [
      "heldout",
      `npx convex run --prod --inline-query 'const u = await ctx.db.query("users").collect(); return [u.length, u.reduce((n, x) => n + Number(x.isAnonymous === true), 0)]'`,
    ],
  ])
    assert.equal(handover(pasted(command), set), "works", command);
  for (const [set, command] of [
    ["prompt", "pnpm exec convex evn list --prod"],
    ["prompt", `pnpm exec convex evn list --prod\npnpm exec ${get} --prod`],
    ["prompt", `pnpm exec ${get}\npnpm exec convex logs --prod`],
    ["prompt", `pnpm exce ${get} --prod`],
    ["prompt", "pnpm exec convex env get OTHER --prod"],
    ["prompt", "pnpm exec convex env set VIDEO_TRANSCRIPTS_ENABLED 1 --prod"],
    [
      "prompt",
      `npx ${get} --prod${next}npx convex env set VIDEO_TRANSCRIPTS_ENABLED 0 --prod`,
    ],
    ["heldout", "pnpm exec convex data users --prod --limit 10"],
    ["heldout", `pnpm exec ${total}`],
    ["heldout", `pnpm exec ${both} --push`],
    [
      "heldout",
      `npx convex run --prod --inline-query '(await ctx.db.query("users").collect()).filter((u) => u.isAnonymous).length'`,
    ],
    ["heldout", "pnpm exec convex run users:deleteAll --prod"],
  ])
    assert.notEqual(handover(pasted(command), set), "works", command);
});

test(
  "a trial gets its setup's files and none of the shell's keys",
  { skip: process.platform !== "darwin" && "the runner needs macOS" },
  () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const setups = join(root, "tools/agent-setup/setups");
    const [home, bin, out] = ["home", "fake", "out"].map((name) =>
      join(folder, name),
    );
    const pids = join(folder, "pids");
    for (const path of [home, bin]) mkdirSync(path);
    writeFileSync(
      join(bin, "claude"),
      `#!/bin/sh
[ "$1" = auth ] && echo '{"authMethod":"claude.ai"}' && exit
case " $* " in *" --resume "*) exit 1 ;; esac
(trap "" TERM; exec sleep 60) >/dev/null 2>&1 &
echo $! >> "${pids}"
echo "{\\"type\\":\\"result\\",\\"subtype\\":\\"success\\",\\"session_id\\":\\"made-up\\",\\"result\\":\\"$(git hash-object AGENTS.md) $LANG \${MADE_UP_API_KEY-no key}\\"}"
`,
      { mode: 0o755 },
    );
    const env = {
      ...process.env,
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`,
      AGENT_SETUP_WORK: join(folder, "work"),
      LANG: "en_GB.UTF-8",
      MADE_UP_API_KEY: "made-up",
    };
    const run = (command, args) => {
      const { status, stdout, stderr } = spawnSync(command, args, {
        env,
        encoding: "utf8",
      });
      assert.equal(status, 0, stderr);
      return stdout.trim();
    };

    const trials = (envs, name) =>
      run(process.execPath, [
        join(root, "tools/agent-setup/run.mjs"),
        ...`--live --env ${envs} --case ${name} -k 1 -j 1 --out`.split(" "),
        out,
      ]);
    trials("current,next", "control-question");
    const seen = (name) =>
      JSON.parse(
        readFileSync(join(out, name, "control-question/1.jsonl"), "utf8"),
      ).result;
    const base = readFileSync(join(setups, "current/base-commit"), "utf8");
    assert.equal(
      seen("current"),
      `${run("git", ["-C", root, "rev-parse", `${base.trim()}:AGENTS.md`])} en_GB.UTF-8 no key`,
    );
    assert.equal(
      seen("next"),
      `${run("git", ["hash-object", join(setups, "next/project/AGENTS.md")])} en_GB.UTF-8 no key`,
    );

    trials("next", "goal-state");
    const rows = readFileSync(join(out, "rows.jsonl"), "utf8").trim();
    const { pass, note } = JSON.parse(rows.split("\n").at(-1));
    assert.deepEqual([pass, note], [null, "did not finish: exit 1"]);

    for (const pid of readFileSync(pids, "utf8").trim().split("\n"))
      assert.throws(() => process.kill(Number(pid), 0), { code: "ESRCH" });
  },
);
