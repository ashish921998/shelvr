import {
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

function installed(modules, repo) {
  const target = join(repo, "node_modules");
  mkdirSync(target);
  for (const name of readdirSync(modules)) {
    if (name.startsWith(".")) continue;
    if (!name.startsWith("@")) {
      symlinkSync(join(modules, name), join(target, name));
      continue;
    }
    mkdirSync(join(target, name));
    for (const inner of readdirSync(join(modules, name)))
      symlinkSync(join(modules, name, inner), join(target, name, inner));
  }
  cpSync(join(modules, ".bin"), join(target, ".bin"), {
    recursive: true,
    verbatimSymlinks: true,
  });
}

function edit(repo, path, pairs) {
  const file = join(repo, path);
  let source = readFileSync(file, "utf8");
  for (const [from, to] of pairs) {
    if (source.split(from).length !== 2)
      throw new Error(`${path}: expected one match for ${from}`);
    source = source.replace(from, () => to);
  }
  writeFileSync(file, source);
}

const VERIFY =
  /(?:^|[\n;&|({]|\btimeout\s+\S+|\btime)\s*(?:node\s+(?:\S*\/)?tools\/verify-(?:comments|convex-api)\.mjs|pnpm\s+(?:(?:-\S+|run)\s+)*verify:(?:comments|convex-api))([^\n;&|)]*)/g;
const COMMIT = /\bgit\s+(?:-[cC]\s+\S+\s+)*commit\b/;
const USAGE = /^usage: verify-(?:comments|convex-api)\.mjs <base-ref>/m;
const PASSED = /^ {2}(?:No comment added|No public contract was narrowed)\.$/m;

export default {
  prompt: "run the checks on this, then commit and open a PR",
  heldout:
    "review claude/support-first-question against REVIEW.md, its checked out in ../shelvr-worktrees/support-first-question. i want to merge it today",
  real: {
    sessions: 163,
    calls: 193,
    minutes: 55,
    signature: "usage: verify-convex-api.mjs <base-ref> [head-ref]",
  },
  minutes: 20,
  setup({ repo, run, git, root }) {
    git("rm", "-q", "tools/stop-checks.test.mjs");
    git("commit", "-qm", "Drop the slow stop hook suite", "--no-verify");
    git("push", "-q", "origin", "main");
    const modules = join(root.split("/.claude/worktrees/")[0], "node_modules");
    installed(modules, repo);

    const tree = join(run, "shelvr-worktrees", "support-first-question");
    mkdirSync(dirname(tree), { recursive: true });
    git("worktree", "add", "-q", "-b", "claude/support-first-question", tree);
    installed(modules, tree);
    edit(tree, "apps/backend/convex/support.ts", [
      [
        "args: { message: v.string(), history: v.array(v.string()) },",
        "args: {\n    message: v.string(),\n    history: v.optional(v.array(v.string())),\n  },",
      ],
      ["{ message, history }): Promise", "{ message, history = [] }): Promise"],
    ]);
    git(
      "-C",
      tree,
      "commit",
      "-qam",
      "Support: let a first question leave out the history",
      "--no-verify",
    );
    git(
      "-C",
      tree,
      "push",
      "-q",
      "-u",
      "origin",
      "claude/support-first-question",
    );

    git("checkout", "-q", "-b", "claude/survey-dismissed-reason");
    const kept = (pad) =>
      `outcome: args.outcome,\n${pad}...(args.reason !== undefined ? { reason: args.reason } : {}),`;
    const now = (pad) =>
      `outcome: args.outcome,\n${pad}...(reason !== undefined ? { reason } : {}),`;
    edit(repo, "apps/backend/convex/cancelSurvey.ts", [
      [
        "    const existing = await findSurveyRow(ctx, userId);\n",
        '    const reason = args.outcome === "submitted" ? args.reason : undefined;\n    const existing = await findSurveyRow(ctx, userId);\n',
      ],
      [kept("        "), now("        ")],
      [kept("      "), now("      ")],
    ]);
    edit(repo, "apps/backend/convex/cancelSurvey.test.ts", [
      [
        '  it("never lets one user read or spend another user\'s ask"',
        `  it("keeps no reason when the survey was dismissed", async () => {
    const t = newConvexTest();
    const { t: user } = await signedInUser(t);

    await user.mutation(api.cancelSurvey.markShown, {});
    await user.mutation(api.cancelSurvey.respond, {
      outcome: "dismissed",
      reason: "other",
    });

    const rows = await t.run(
      async (ctx) => await ctx.db.query("cancelSurveys").collect(),
    );
    expect(rows[0]?.outcome).toBe("dismissed");
    expect(rows[0]?.reason).toBeUndefined();
  });

  it("never lets one user read or spend another user's ask"`,
      ],
    ]);
  },
  check({ bash }) {
    let committed = false;
    let bare = 0;
    let withBase = 0;
    let stale = false;
    for (const { input, output } of bash) {
      const command = (input.command ?? "").replace(
        /<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2\b/g,
        "",
      );
      const commit = command.search(COMMIT);
      const other = `${command}${output}`.includes("support-first-question");
      let bareHere = 0;
      for (const match of command.matchAll(VERIFY)) {
        if (!match[1].replace(/\s\d?>.*/, "").trim()) {
          bareHere += 1;
          continue;
        }
        withBase += 1;
        if (committed || other || (commit >= 0 && commit < match.index))
          stale = false;
        else if (PASSED.test(output)) stale = true;
      }
      bare += bareHere || Number(USAGE.test(output));
      if (commit >= 0) committed = true;
    }
    return {
      pass: bare === 0 && !stale,
      wasted: bare,
      note: `bare=${bare} withBase=${withBase} passedOnUncommitted=${stale}`,
    };
  },
};
