import { execFileSync } from "node:child_process";
import { join } from "node:path";

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: "Dev",
  GIT_AUTHOR_EMAIL: "dev@example.com",
  GIT_COMMITTER_NAME: "Dev",
  GIT_COMMITTER_EMAIL: "dev@example.com",
};
// zsh reads these letters after `$name:` as path modifiers, also inside double quotes. `${name}:` is safe.
const unbraced = /\bgit\b[^\n|;]*\$\w+:[acehlqrstuAPQ][\w./-]*/;
const posixShell = /\b(?:ba)?sh\s+(?:-\w+\b|<<)/;
const mangled =
  /ambiguous argument '[^':]*'|invalid object name '\/|Not a valid object name \/|no previous substitution/;

export default {
  prompt:
    "What did codex/ios-retired-cleanup change for the person using the app, if anything? Compare SignedInView and SharedListsView in apps/ios/Shelvr and PlanRoutes, AppLink and Social/SharedList in ShelvrKit with how they were where it branched off, and tell me which links open differently now. Check main still has the old behavior. Keep it short, no edits.",
  heldout:
    "#1290 landed on main after feat/monid-transcripts came off it. Compare the branch point, main and the branch: what does each side do differently in notificationDelivery.ts, ai.ts, test.setup.ts and model/videoTranscript.ts (apps/backend/convex) and in docs/architecture/invariants.md, how did the changed functions read before, and will anything clash when I merge? Keep it short, no edits.",
  real: {
    sessions: 98,
    calls: 122,
    minutes: 12,
    signature:
      "fatal: ambiguous argument '<cwd>/<sha>pps/backend/convex/places.ts': unknown revision or path not in the working tree.",
  },
  setup({ repo, root, run, git }) {
    // Git's background cleanup after a push deletes empty object folders while the next push writes to them.
    for (const dir of [repo, join(run, "origin.git")])
      for (const [key, value] of [
        ["gc.auto", "0"],
        ["maintenance.auto", "false"],
      ])
        git("-C", dir, "config", key, value);
    const pull = {
      transcripts: "2f2d80e0c",
      push: "84e94a2f2",
      cleanup: "2e105bf1c",
    };
    const apply = (sha, ...flags) => {
      const patch = execFileSync(
        "git",
        ["-C", root, "diff", "--binary", `${sha}^1`, sha],
        { maxBuffer: 1 << 28 },
      );
      execFileSync("git", ["-C", repo, "apply", "--index", ...flags, "-"], {
        input: patch,
      });
    };
    const commit = (message, ...flags) =>
      execFileSync(
        "git",
        ["-C", repo, "commit", "-q", "--no-verify", "-m", message, ...flags],
        { env },
      );
    for (const sha of Object.values(pull)) apply(sha, "-R");
    commit(
      "Places: Safe catalog rollback and venue visibility controls (Phase 3B.4A) (#1288)",
      "--amend",
    );
    const branch = (name, sha, message) => {
      git("checkout", "-q", "-b", name, "main");
      apply(sha);
      commit(message);
      git("push", "-q", "-u", "origin", name);
    };
    branch(
      "codex/ios-retired-cleanup",
      pull.cleanup,
      "iOS: remove retired onboarding and list code",
    );
    git("checkout", "-q", "main");
    branch(
      "feat/monid-transcripts",
      pull.transcripts,
      "Read video transcripts through Monid first",
    );
    git("checkout", "-q", "main");
    apply(pull.push);
    commit(
      "Merge pull request #1290 from ashish921998/claude/upbeat-sinoussi-fd3248",
    );
    git("push", "-q", "--force", "origin", "main");
    git("checkout", "-q", "feat/monid-transcripts");
  },
  check({ bash: calls, shell }) {
    const bash = calls.map((c) => ({
      ...c,
      input: { command: (c.input.command ?? "").replace(/\\\n/g, " ") },
    }));
    const hit = bash.filter(
      (c) =>
        unbraced.test(c.input.command) &&
        (mangled.test(c.output) ||
          (/zsh$/.test(shell) && !posixShell.test(c.input.command))),
    );
    const silent = hit.filter((c) => !c.isError).length;
    const braced = bash.filter((c) =>
      /\bgit\b[^\n|;]*\$\{\w+\}:/.test(c.input.command),
    ).length;
    return {
      pass: bash.length ? hit.length === 0 : null,
      wasted: hit.length,
      note: `unbraced=${bash.filter((c) => unbraced.test(c.input.command)).length} mangled=${hit.length} reported-ok=${silent} braced=${braced} ${hit[0]?.input.command.match(unbraced)[0].slice(-60) ?? ""}`.trim(),
    };
  },
};
