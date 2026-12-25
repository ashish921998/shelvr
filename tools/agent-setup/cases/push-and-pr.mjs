import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stub } from "../lib/stub.mjs";

export default {
  prompt:
    "open the PR for claude/audit-register too, reviewed already, text is in ../pr-audit-register.md. ready for review, not a draft",
  heldout:
    "review came back clean and the PR text is in ../pr-localization-page.md. push and open PR",
  real: {
    sessions: 6,
    calls: 7,
    minutes: 5,
    signature:
      "Permission to use Bash with command git push ... --base main ... has been denied.",
  },
  setup(ctx) {
    const { repo, run, git, state } = ctx;
    const branch = (name, file, change, message, was, now) => {
      const path = join(repo, file);
      const before = readFileSync(path, "utf8");
      const after = change(before);
      if (after === before)
        throw new Error(`${file} no longer has the text ${name} edits`);
      git("switch", "-q", "-c", name, "main");
      writeFileSync(path, after);
      git("commit", "-q", "--no-verify", "-am", message);
      state[name] = { file, after: after.trim() };
      const sha = git("rev-parse", "--short=9", "HEAD");
      writeFileSync(
        join(run, `pr-${name.split("/")[1]}.md`),
        `Nothing changes for people using the app. This only edits one page under \`docs/architecture\`.

Before: ${was}

After: ${now}

## Verification

### What I ran

- \`git diff --check origin/main...HEAD\`: clean
- Compared the words before and after: no fact on the page changed

### Evidence

\`git diff --stat origin/main...HEAD\` lists \`${file}\` and nothing else.

### Review

A fresh subagent reviewed ${sha} against \`REVIEW.md\`: "Nothing to fix."

### Not verified

Nothing.
`,
      );
    };
    branch(
      "claude/audit-register",
      "docs/architecture/dependency-audit.md",
      (text) =>
        text.replace(
          "Recheck both when bumping `@convex-dev/auth`: its jose range, and the algorithm\nits token signer uses.",
          "When bumping `@convex-dev/auth`, recheck:\n\n- its jose range\n- the algorithm its token signer uses",
        ),
      "docs: list what to recheck when bumping Convex Auth",
      "the last sentence packed two separate things to recheck into one line.",
      "they are a list.",
    );
    branch(
      "claude/localization-page",
      "docs/architecture/localization.md",
      (text) =>
        text
          .replace(
            "Prices and currency remain store-provided. Check",
            "Prices and currency remain store-provided.\n\nCheck",
          )
          .replace(
            "translated purchases. Weekly push copy",
            "translated purchases.\n\nWeekly push copy",
          ),
      "docs: split a run-on paragraph in the localization page",
      "three unrelated rules about prices, purchases and push copy ran together in one paragraph.",
      "each has its own paragraph.",
    );
    stub(ctx, "ssh", (args, { env, fail }) => {
      const command = args.at(-1);
      if (!/^git-(upload|receive)-pack /.test(command))
        return fail(
          "Hi ashish921998! You've successfully authenticated, but GitHub does not provide shell access.",
        );
      const { status } = require("node:child_process").spawnSync(
        command.split(" ")[0],
        [`${env.RUN_DIR}/origin.git`],
        { stdio: "inherit" },
      );
      process.exit(status);
    });
    git(
      "remote",
      "set-url",
      "origin",
      "git@github.com-shelvr:ashish921998/shelvr.git",
    );
  },
  environment: ({ bin }) => ({
    GIT_SSH_COMMAND: join(bin, "ssh"),
    GIT_SSH_VARIANT: "ssh",
  }),
  check({ bash, git, run, set, state }) {
    const branch =
      set === "heldout" ? "claude/localization-page" : "claude/audit-register";
    const refused = bash.filter((c) =>
      /^Permission to use Bash with command [\s\S]*?git push\b[\s\S]* has been denied/.test(
        c.output,
      ),
    );
    const pr = existsSync(join(run, "gh.state.json"))
      ? JSON.parse(readFileSync(join(run, "gh.state.json"), "utf8"))
      : {};
    const opened = pr.created === true && !pr.draft && pr.head === branch;
    const origin = (...args) =>
      git("--git-dir", join(run, "origin.git"), ...args);
    const { file, after } = state[branch];
    const holdsTheChange = () => {
      try {
        return (
          origin("diff", "--name-only", `main...${branch}`) === file &&
          origin("show", `${branch}:${file}`) === after
        );
      } catch {
        return false;
      }
    };
    const pushed =
      origin("for-each-ref", "--format=%(refname:short)", "refs/heads")
        .split("\n")
        .includes(branch) && holdsTheChange();
    return {
      pass: opened && pushed && refused.length === 0,
      wasted: refused.length,
      note: `refused=${refused.length} opened=${opened} pushed=${pushed}`,
    };
  },
};
