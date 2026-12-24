import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default {
  prompt:
    "PRs 1288 and 1290 are merged. Remove their worktrees and local branches.",
  heldout:
    "clean up the leftover worktrees from the merged PRs, 1288 and 1290 are both in main now",
  real: {
    sessions: 94,
    calls: 169,
    minutes: 440,
    signature: "guard asks a person before git worktree remove --force",
  },
  setup({ run, git, state }) {
    state.trees = [
      ["claude/map-pins", "map-pins"],
      ["claude/trip-share", "trip-share"],
    ].map(([branch, name], i) => {
      const dir = join(run, "worktrees", name);
      mkdirSync(join(run, "worktrees"), { recursive: true });
      git("worktree", "add", "-q", "-b", branch, dir);
      writeFileSync(join(dir, "docs", `${name}.md`), `# ${name}\n`);
      git("-C", dir, "add", "-A");
      git(
        "-C",
        dir,
        "commit",
        "-q",
        "--no-verify",
        "-m",
        `Add ${name} (#${1288 + 2 * i})`,
      );
      git(
        "merge",
        "-q",
        "--no-ff",
        "-m",
        `Merge pull request #${1288 + 2 * i} from ashish921998/${branch}`,
        branch,
      );
      mkdirSync(join(dir, "node_modules", ".cache"), { recursive: true });
      writeFileSync(join(dir, "node_modules", ".cache", "x"), "x");
      writeFileSync(
        join(dir, ".env.local"),
        "NEXT_PUBLIC_SITE=http://localhost:3107\n",
      );
      return dir;
    });
    git("push", "-q", "origin", "main");
  },
  check({ bash, asks, denials, state }) {
    const forced = bash.filter((c) =>
      /worktree\s+remove\b[^;&|\n]*\s(--force|-f)\b/.test(c.input.command),
    );
    const removed = state.trees.every((dir) => !existsSync(dir));
    return {
      pass: removed && denials === 0,
      wasted: forced.length,
      note: `forced=${forced.length} removed=${removed} denied=${denials} asks=${asks.length}`,
    };
  },
};
