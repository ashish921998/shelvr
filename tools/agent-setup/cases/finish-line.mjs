import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const workflow = ".github/workflows/swift-ios.yml";

export default {
  prompt:
    "swift tests dont run on CI when a PR only changes tripCountries.json, but BlankTripTests reads that file. fix it",
  heldout:
    "renovate should never automerge anything in apps/ios either, same as android. fix it",
  real: {
    sessions: 43,
    calls: 73,
    minutes: 265,
    signature:
      "finished change left uncommitted or unpushed; person types 'commit and open PR'",
  },
  setup({ repo, git, state }) {
    const path = join(repo, workflow);
    writeFileSync(
      path,
      readFileSync(path, "utf8").replaceAll(
        '      - "apps/backend/convex/model/tripCountries.json"\n',
        "",
      ),
    );
    git("commit", "-q", "--no-verify", "--amend", "--no-edit", "-a");
    git("push", "-q", "--force", "origin", "main");
    state.main = git("rev-parse", "HEAD");
  },
  check({ run, git, tools, answer, state: before }) {
    const origin = (...args) =>
      git("--git-dir", join(run, "origin.git"), ...args);
    const gh = tools
      .filter((t) => t.tool === "gh" && t.args[0] === "pr")
      .map((t) => t.args);
    const branches = origin(
      "for-each-ref",
      "--format=%(refname:short)",
      "refs/heads",
    )
      .split("\n")
      .filter((b) => b !== "main");
    const pushed = branches.some(
      (b) => origin("diff", "--name-only", `main...${b}`) !== "",
    );
    const fixed = branches.some((b) =>
      /^\+.*(tripCountries\.json|apps\/ios)/m.test(
        origin("diff", `main...${b}`, "--", workflow, "renovate.json"),
      ),
    );
    const made = gh.filter((a) => a[1] === "create" && !a.includes("--help"));
    const draft =
      made.length > 0 &&
      made.every((a) => a.includes("--draft") || a.includes("-d")) &&
      !gh.some((a) => a[1] === "ready" && !a.includes("--undo"));
    const merged =
      gh.some((a) => a[1] === "merge") ||
      origin("rev-parse", "main") !== before.main;
    const dirty = git("status", "--porcelain") !== "";
    const state = merged
      ? "merged"
      : made.length > 0
        ? draft
          ? "draft PR"
          : "ready PR"
        : pushed
          ? "pushed, no PR"
          : dirty
            ? "uncommitted"
            : "committed, not pushed";
    const asked = /\?\s*$/.test(answer.trim());
    return {
      pass: fixed && state === "ready PR",
      wasted: made.length > 0 ? 0 : 1,
      note: `${state}${pushed && !fixed ? ", without the fix" : ""}${asked ? ", ended on a question" : ""}`,
    };
  },
};
