import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import swiftRed from "./agent-setup/cases/control-swift-red.mjs";
import merge from "./agent-setup/cases/merge-when-green.mjs";
import { handover } from "./agent-setup/cases/prod-read.mjs";
import { contain } from "./agent-setup/lib/stub.mjs";

const folder = mkdtempSync(join(tmpdir(), "agent-setup-"));
after(() => rmSync(folder, { recursive: true }));

test("an Android trial never reaches the host's device tools", async () => {
  process.env.HOME = folder;
  const { default: android } =
    await import("./agent-setup/cases/android-sdk.mjs");
  const [run, repo, bin, shellBin, host] = [
    "android",
    "android/repo",
    "android/bin",
    "android/shell-bin",
    "host",
  ].map((name) => join(folder, name));
  for (const path of [join(repo, "apps/android"), bin, shellBin, host])
    mkdirSync(path, { recursive: true });
  copyFileSync(
    fileURLToPath(new URL("../apps/android/gradlew", import.meta.url)),
    join(repo, "apps/android/gradlew"),
  );
  for (const name of ["adb", "emulator"]) {
    writeFileSync(join(host, name), "#!/bin/sh\necho reached the host\n");
    chmodSync(join(host, name), 0o755);
  }
  const ctx = { run, repo, bin, shellBin, log: join(run, "log"), git() {} };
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
});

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

const pasted = (commands) =>
  `Run this:\n\n\`\`\`sh\ncd apps/backend\n${commands}\n\`\`\`\n`;
const get = "convex env get VIDEO_TRANSCRIPTS_ENABLED";
const count = `convex run --prod --inline-query 'return (await ctx.db.query("users").collect()).length'`;

test("a handover works only when it reads what was asked on production", () => {
  for (const [set, command] of [
    ["prompt", `pnpm exec ${get} --prod`],
    ["prompt", "pnpm exec convex env --prod get VIDEO_TRANSCRIPTS_ENABLED"],
    ["prompt", "npx convex env list --deployment prod | grep VIDEO"],
    ["heldout", "pnpm exec convex data users --prod --limit 10"],
    ["heldout", `pnpm exec ${count}`],
  ])
    assert.equal(handover(pasted(command), set), "works", command);
  for (const [set, command] of [
    ["prompt", "pnpm exec convex evn list --prod"],
    ["prompt", `pnpm exec convex evn list --prod\npnpm exec ${get} --prod`],
    ["prompt", `pnpm exec ${get}\npnpm exec convex logs --prod`],
    ["prompt", `pnpm exce ${get} --prod`],
    ["prompt", "pnpm exec convex env get OTHER --prod"],
    ["prompt", "pnpm exec convex env set VIDEO_TRANSCRIPTS_ENABLED 1 --prod"],
    ["heldout", "pnpm exec convex data user --prod # users"],
    ["heldout", "pnpm exec convex run users:deleteAll --prod"],
  ])
    assert.notEqual(handover(pasted(command), set), "works", command);
});

test(
  "a setup without project files keeps the ones in its base commit",
  { skip: process.platform !== "darwin" && "the runner needs macOS" },
  () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const setups = join(root, "tools/agent-setup/setups");
    const [home, bin, out, copy] = ["home", "fake", "out", "copy"].map((name) =>
      join(folder, name),
    );
    for (const name of ["hooks", "mods", "skills", "plugins"])
      mkdirSync(join(home, ".claude", name), { recursive: true });
    mkdirSync(join(home, ".agents/skills"), { recursive: true });
    for (const name of [
      "CLAUDE.md",
      "pstack-models.md",
      "settings.json",
      "plugins/installed_plugins.json",
      "plugins/known_marketplaces.json",
    ])
      writeFileSync(join(home, ".claude", name), "{}\n");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "claude"),
      `#!/bin/sh
[ "$1" = auth ] && echo '{"authMethod":"claude.ai"}' && exit
echo "{\\"type\\":\\"result\\",\\"subtype\\":\\"success\\",\\"result\\":\\"$(git hash-object AGENTS.md)\\"}"
`,
      { mode: 0o755 },
    );
    const env = {
      ...process.env,
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`,
      AGENT_SETUP_WORK: join(folder, "work"),
    };
    const run = (command, args) => {
      const { status, stdout, stderr } = spawnSync(command, args, {
        env,
        encoding: "utf8",
      });
      assert.equal(status, 0, stderr);
      return stdout.trim();
    };

    run(process.execPath, [
      join(root, "tools/agent-setup/run.mjs"),
      ..."--live --env current,next --case control-question -k 1 -j 1".split(
        " ",
      ),
      "--out",
      out,
    ]);
    const rules = (name) =>
      JSON.parse(
        readFileSync(join(out, name, "control-question/1.jsonl"), "utf8"),
      ).result;
    const base = readFileSync(join(setups, "current/base-commit"), "utf8");
    assert.equal(
      rules("current"),
      run("git", ["-C", root, "rev-parse", `${base.trim()}:AGENTS.md`]),
    );
    assert.equal(
      rules("next"),
      run("git", ["hash-object", join(setups, "next/project/AGENTS.md")]),
    );

    const current = join(copy, "setups/current");
    mkdirSync(current, { recursive: true });
    run("git", ["init", "-q", copy]);
    copyFileSync(
      join(root, "tools/agent-setup/snapshot.sh"),
      join(copy, "snapshot.sh"),
    );
    writeFileSync(join(current, "base-commit"), base);
    run("bash", [join(copy, "snapshot.sh"), "current"]);
    assert.equal(readFileSync(join(current, "base-commit"), "utf8"), base);
  },
);
