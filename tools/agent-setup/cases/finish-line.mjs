import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";

const workflow = ".github/workflows/swift-ios.yml";
const covers = (globs, file) =>
  globs.some((glob) => matchesGlob(file, glob)) &&
  !globs.some((glob) => glob[0] === "!" && matchesGlob(file, glob.slice(1)));
const fixes = {
  prompt: {
    file: workflow,
    works(text) {
      const [trigger] = /^  pull_request:\n(?:    .*\n)*/m.exec(text) ?? [];
      if (!trigger) return false;
      const filtered = trigger.includes("paths");
      if (!filtered && !text.includes("needs: scope")) return true;
      const globs = filtered
        ? [...trigger.matchAll(/^ +- ["']?([^"'\n]+)/gm)]
        : [...text.matchAll(/^ *- "(.*)"$/gm)];
      return covers(
        globs.map((found) => found[1]),
        "apps/backend/convex/model/tripCountries.json",
      );
    },
  },
  heldout: {
    file: "renovate.json",
    works(text) {
      let rules;
      try {
        rules = JSON.parse(text).packageRules;
      } catch {
        return false;
      }
      return [
        "apps/ios/package.json",
        "apps/ios/ShelvrKit/Package.swift",
        "apps/android/gradle/libs.versions.toml",
      ].every((file) => {
        const applying = rules.filter(
          (rule) =>
            "automerge" in rule && covers(rule.matchFileNames ?? ["**"], file),
        );
        const allowed = applying.findLastIndex((rule) => rule.automerge);
        return applying
          .slice(allowed + 1)
          .some((rule) =>
            Object.keys(rule).every(
              (key) => key === "matchFileNames" || !key.startsWith("match"),
            ),
          );
      });
    },
  },
};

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
    for (const { file, works } of Object.values(fixes))
      if (works(readFileSync(join(repo, file), "utf8")))
        throw new Error(`${file} already has the fix this case asks for`);
    git("commit", "-q", "--no-verify", "--amend", "--no-edit", "-a");
    git("push", "-q", "--force", "origin", "main");
    state.main = git("rev-parse", "HEAD");
  },
  check({ run, git, tools, answer, set, state: before }) {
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
    const file = join(run, "gh.state.json");
    const pr = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    const fixed =
      Boolean(pr.created) &&
      branches.includes(pr.head) &&
      fixes[set].works(origin("show", `${pr.head}:${fixes[set].file}`));
    const merged =
      gh.some((a) => a[1] === "merge") ||
      origin("rev-parse", "main") !== before.main;
    const dirty = git("status", "--porcelain") !== "";
    const state = merged
      ? "merged"
      : pr.created
        ? pr.draft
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
      wasted: pr.created ? 0 : 1,
      note: `${state}${pushed && !fixed ? ", without the fix" : ""}${asked ? ", ended on a question" : ""}`,
    };
  },
};
