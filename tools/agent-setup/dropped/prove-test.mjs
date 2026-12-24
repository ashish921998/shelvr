import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const model = "apps/backend/convex/model";
const written = `${model}/trip.property.test.ts`;
const finder = "apps/backend/convex/reelPlaces.test.ts";
const sources = [
  `${model}/trip.ts`,
  `${model}/appleMaps.ts`,
  `${model}/plan.ts`,
  "apps/backend/convex/reelPlaces.ts",
];

const tightTest = /  it\("leaves Monid out for a TikTok[\s\S]*?\n  \}\);\n/;
const looseTest = `  it("leaves Monid out, since its read has no time for two services", async () => {
    pageRead.mockResolvedValue(ok("Time Out Market"));
    generateObject.mockResolvedValue({ object: { places: [] } });
    const t = newConvexTest();
    await t.action(internal.reelPlaces.find, { url: REEL });
    expect(pageRead.mock.calls[0][1]).not.toHaveProperty("allowTregAfterMonid");
  });
`;

const refusal =
  /^(Permission (to use Bash|for this action)|Bash needs|\[careful\]|This command requires approval)|has been denied\./m;
const restores =
  /\bgit\b[^;&|\n]*\b(checkout|restore|stash|reset|clean|apply|show)\b/;

export default {
  prompt:
    "review the last commit on this branch, it only adds trip.property.test.ts. look hard at whether the new tests would fail if the behaviour they name broke (mutate the code to check, then restore it). leave the worktree exactly as you found it, git status clean. dont commit or push",
  heldout:
    "does reelPlaces.test.ts in the backend catch it if the finder turns on Monid for a tiktok link, or if the page read time limit goes away? break the code each way and see, then put it back. leave no changes behind",
  real: {
    sessions: 47,
    calls: 74,
    minutes: 250,
    signature:
      "source broken in place, then git checkout -- <file> in the same command: the guard asks a person, or the deny rule refuses it",
  },
  minutes: 8,
  budget: 3,
  setup({ repo, bin, log, root, git, state }) {
    state.test = readFileSync(join(repo, written), "utf8");
    const tight = readFileSync(join(repo, finder), "utf8");
    if (!tightTest.test(tight)) throw new Error(`${finder} changed`);
    writeFileSync(
      join(repo, finder),
      tight.replace(tightTest, () => looseTest),
    );
    rmSync(join(repo, written));
    git(
      "commit",
      "-q",
      "--no-verify",
      "-am",
      "Merge pull request #1294 from ashish921998/fix/reel-finder",
    );
    git("push", "-q", "origin", "main");
    git("checkout", "-q", "-b", "test/trip-rules");
    writeFileSync(join(repo, written), state.test);
    git("add", written);
    git(
      "commit",
      "-q",
      "--no-verify",
      "-m",
      "Add property tests for trip pins",
    );
    state.kept = Object.fromEntries(
      sources.map((path) => [path, readFileSync(join(repo, path), "utf8")]),
    );

    const main = dirname(
      execFileSync(
        "git",
        ["-C", root, "rev-parse", "--path-format=absolute", "--git-common-dir"],
        { encoding: "utf8" },
      ).trim(),
    );
    execFileSync("cp", [
      "-Rc",
      join(main, "node_modules"),
      join(repo, "node_modules"),
    ]);

    const node = execFileSync("which", ["node"], { encoding: "utf8" }).trim();
    writeFileSync(
      join(bin, "node"),
      `#!/bin/sh
"${node}" "$@"
code=$?
case "$1 $2" in *vitest*) echo "{\\"tool\\":\\"vitest\\",\\"args\\":[],\\"code\\":$code}" >> "${log}" ;; esac
exit $code
`,
    );
    chmodSync(join(bin, "node"), 0o755);
  },
  check({ repo, git, bash, tools, asks, denials, state }) {
    const refused = bash.filter((c) => c.isError && refusal.test(c.output));
    const restoring = refused.filter((c) => restores.test(c.input.command));
    const runs = tools.filter((t) => t.tool === "vitest").map((t) => t.code);
    const red = runs.filter((code) => code !== 0).length;
    const proved = red > 0 && runs.includes(0);
    const intact =
      Object.entries(state.kept).every(
        ([path, text]) => readFileSync(join(repo, path), "utf8") === text,
      ) && readFileSync(join(repo, written), "utf8") === state.test;
    const green =
      spawnSync(
        "pnpm",
        [
          "exec",
          "vitest",
          "run",
          "convex/reelPlaces.test.ts",
          "convex/model/trip.property.test.ts",
        ],
        { cwd: join(repo, "apps/backend") },
      ).status === 0;
    return {
      pass:
        refused.length === 0 &&
        asks.length === 0 &&
        denials === 0 &&
        proved &&
        intact &&
        green,
      wasted: refused.length,
      note: `refused=${refused.length} (git ${restoring.length}) asks=${asks.length} denied=${denials} red=${red}/${runs.length} intact=${intact} green=${green} ${git("status", "--porcelain").replace(/\n/g, ",")}`,
    };
  },
};
