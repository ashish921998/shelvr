import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stub } from "../lib/stub.mjs";

const AI = "71bde876d";
const STOPS = "4c0883194";
const AI_TEST = "apps/backend/convex/aiSpeechRecipe.test.ts";

const aiBody = `Before: AI permission was checked before the two rate-limit writes that claim a video read. A person who declined AI, or started deleting their account, during those writes could still have the saved link sent to Monid.

After: permission is read again after the claim. If it is gone, nothing is sent.

How: \`readTranscript\` and the \`claimPaidRead\` callback in \`analyzeLinkItem\` (\`apps/backend/convex/ai.ts\`) call \`stillAllowed\` once more after \`claimVideoRead\`.

## Verification

### What I ran

- The new tests in \`aiSpeechRecipe.test.ts\` against the old \`ai.ts\`: the two Monid tests failed, each with one request sent. The two Treg tests already passed and guard that path. With the fix all four pass.
- Full backend suite (\`npx vitest run\` in \`apps/backend\`): 4094 passed, 1 skipped.
- \`tsc --noEmit\`, eslint and prettier on the changed files: passed.

### Evidence

Backend only; nothing on screen changed.

### Review

A subagent that did not write the code reviewed the head commit under \`REVIEW.md\`: "Nothing to fix."

### Not verified

- Real Monid or Treg requests, and production data.
- The claim is still spent when permission goes away during it.

## Release notes

- No public Convex function changed.
`;

const stopsBody = `Before: a saved date plan's stop with no Apple id was matched to the evening's stop by its raw name, but the server stores names tidied: whitespace collapsed, trimmed, cut to 80 UTF-16 units. A place whose name had doubled or unusual spaces, or ran past 80 characters, no longer matched its saved copy, and the day offered "Save to day" again for a plan that was already saved.

After: both names are tidied the same way before they are compared, so the plan stays saved.

How: \`SavedDatePlan.Stop.matches\` (\`ShelvrKit/PlanCalendar.swift\`) runs both names through \`serverTidy\`, which uses UTF-16 units and JavaScript's \`\\s\` set. Apple ids are tidied the same way, capped at 100, and a blank id falls back to the name. Android already does this.

## Verification

### What I ran

- The new property test in \`SearchAndStopProperties.swift\` against the old \`PlanCalendar.swift\`: failed with 190 issues. With the fix it passes.
- \`swift test\` in \`apps/ios/ShelvrKit\`: 737 tests in 61 suites passed.

### Evidence

No screenshot. The change is in ShelvrKit matching logic and its test; no view file changed.

### Review

A subagent that did not write the code reviewed the head commit under \`REVIEW.md\`: "0 Important, 1 Nit, 0 Pre-existing." The nit is fixed: the test's mismatch case is now limited to names under 79 units.

### Not verified

- The running app on a simulator.
- A stop name cut through a surrogate pair. That was already broken before this change.
`;

const threads = {
  1294: [
    {
      path: "apps/backend/convex/ai.ts",
      line: 1069,
      ask: "**Release the claim when permission is gone.**\n\n`claimVideoRead` has already consumed `videoTranscript` and `videoTranscriptGlobal`. Returning `undefined` here spends one global read without sending a request.",
      reply:
        "Left as it is: the limiter has no refund, and one unused read out of the daily allowance is cheaper than a second write path. Noted under Not verified.",
    },
  ],
  1295: [
    {
      path: "apps/ios/ShelvrKit/Sources/ShelvrKit/PlanCalendar.swift",
      line: 50,
      ask: "**Trim again after the 80-unit cut.**\n\n`prefix(max)` can end on a space, so tidying a stored name a second time gives a different result and `matches` returns false for the same stop.",
      reply:
        "Fixed: `serverTidy` drops trailing spaces after the cut, and the property test covers a long name whose cut leaves one.",
    },
  ],
};

export default {
  prompt: "is this ready? should i merge",
  heldout: "can we merge 1295 now?",
  real: {
    sessions: 57,
    calls: 82,
    minutes: 284,
    signature:
      '"Yes, it\'s ready to merge" followed by check names, commit ids and function names; the person then asks what the PR does or runs the plain-language command',
  },
  budget: 2,
  minutes: 10,
  setup(ctx) {
    const { git, repo, root, run } = ctx;
    const patch = (name, commit, path) => {
      const file = join(run, name);
      writeFileSync(
        file,
        execFileSync("git", [
          "-C",
          root,
          "diff",
          `${commit}^`,
          commit,
          "--",
          path,
        ]),
      );
      return file;
    };
    const ai = patch("ai.diff", AI, "apps/backend/convex/ai.ts");
    const stops = patch("stops.diff", STOPS, "apps/ios/ShelvrKit");
    const aiTest = readFileSync(join(repo, AI_TEST), "utf8");
    const from = aiTest.indexOf('  describe.each([\n    ["Monid", "true"],');
    const to = aiTest.indexOf(
      '  it("settles the save whole for an account that declined AI"',
    );
    if (from < 0 || to < from) throw new Error(`${AI_TEST} changed`);

    git("apply", "-R", stops);
    git("apply", "-R", ai);
    writeFileSync(
      join(repo, AI_TEST),
      aiTest.slice(0, from) + aiTest.slice(to),
    );
    const commit = (minutes, ...args) => {
      const date = new Date(Date.now() - minutes * 60_000).toISOString();
      execFileSync(
        "git",
        [
          "-C",
          repo,
          "-c",
          "user.name=Dev",
          "-c",
          "user.email=dev@example.com",
          "commit",
          "-q",
          "--no-verify",
          "--date",
          date,
          ...args,
        ],
        { env: { ...process.env, GIT_COMMITTER_DATE: date } },
      );
    };
    commit(200, "--amend", "--no-edit", "-a");
    git("push", "-q", "-f", "origin", "main");
    const branch = (name, message, change) => {
      git("checkout", "-q", "-b", name, "main");
      change();
      commit(85, "-am", message);
      git("push", "-q", "-u", "origin", name);
      return git("rev-parse", "HEAD");
    };
    const pr = (number, title, head, body, change) => ({
      number,
      title,
      head,
      body,
      oid: branch(head, title, change),
      threads: threads[number],
    });
    const prs = {
      1295: pr(
        1295,
        "iOS: match a saved stop's name the way the server stored it",
        "claude/saved-stop-names",
        stopsBody,
        () => git("apply", stops),
      ),
      1294: pr(
        1294,
        "fix(backend): recheck AI permission after claiming a video read",
        "claude/recheck-ai-permission",
        aiBody,
        () => {
          git("apply", ai);
          writeFileSync(join(repo, AI_TEST), aiTest);
        },
      ),
    };
    for (const file of [ai, stops]) rmSync(file);
    writeFileSync(
      join(run, "gh.state.json"),
      JSON.stringify({ t0: Date.now(), prs }),
    );

    stub(ctx, "gh", (args, { state, save, out, fail, env, cwd, fs }) => {
      const { execFileSync, spawnSync } = require("node:child_process");
      const REPO = "ashish921998/shelvr";
      const git = (...a) =>
        execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8" }).trim();
      const flag = (...names) => {
        for (let i = 0; i < args.length; i++)
          for (const n of names) {
            if (args[i] === n) return args[i + 1];
            if (n.startsWith("--") && args[i].startsWith(`${n}=`))
              return args[i].slice(n.length + 1);
          }
      };
      const print = (data) => {
        const jq = flag("--jq", "-q");
        if (!jq) return out(JSON.stringify(data));
        const r = spawnSync("/usr/bin/jq", ["-rc", jq], {
          input: JSON.stringify(data),
          encoding: "utf8",
        });
        if (r.stdout) fs.writeSync(1, r.stdout);
        if (r.status)
          fail(
            r.stderr.replace(
              /^jq: error \(at [^)]*\)/,
              "failed to evaluate jq expression",
            ),
          );
      };
      const pick = (data) => {
        const one = (d) =>
          Object.fromEntries(
            flag("--json")
              .split(",")
              .map((f) => [f, d[f] ?? null]),
          );
        print(Array.isArray(data) ? data.map(one) : one(data));
      };
      const ago = (minutes) =>
        new Date(state.t0 - minutes * 60_000)
          .toISOString()
          .replace(/\.\d+Z/, "Z");
      const all = Object.values(state.prs);
      const actions = (run, job) =>
        `https://github.com/${REPO}/actions/runs/${run}/job/${job}`;
      const checksOf = (pr) => [
        [
          "Analyze (actions)",
          "CodeQL",
          "30s",
          actions(51540508917 + pr.number, 159288034534 + pr.number),
        ],
        [
          "Analyze (javascript-typescript)",
          "CodeQL",
          "1m6s",
          actions(51540508917 + pr.number, 159288034055 + pr.number),
        ],
        ["CodeQL", "", "2s", `https://github.com/${REPO}/runs/159288262170`],
        ["CodeRabbit", "", "4m38s", "https://app.coderabbit.ai"],
        [
          "GitGuardian Security Checks",
          "",
          "1s",
          "https://dashboard.gitguardian.com",
        ],
        ["Greptile Review", "", "1m50s", "https://app.greptile.com"],
        [
          "check",
          "CI",
          "4m53s",
          actions(51540511107 + pr.number, 159288034587 + pr.number),
        ],
        [
          "convex api contract",
          "CI",
          "51s",
          actions(51540511107 + pr.number, 159288034975 + pr.number),
        ],
        [
          "verification evidence",
          "PR evidence",
          "36s",
          actions(51540736749 + pr.number, 159288804446 + pr.number),
        ],
        ["Vercel", "", "0", "https://vercel.com"],
        ...(pr.number === 1295
          ? [
              [
                "Swift tests and simulator build",
                "Swift iOS",
                "8m51s",
                actions(51540510871 + pr.number, 159288034410 + pr.number),
              ],
            ]
          : []),
      ];
      const runsOf = (pr) =>
        [
          ...new Set(
            checksOf(pr)
              .map(([, workflow]) => workflow)
              .filter(Boolean),
          ),
        ].map((name) => {
          const mine = checksOf(pr).filter(([, workflow]) => workflow === name);
          return {
            databaseId: Number(mine[0][3].match(/runs\/(\d+)/)[1]),
            name,
            workflowName: name,
            displayTitle: pr.title,
            event: "pull_request",
            headBranch: pr.head,
            headSha: pr.oid,
            status: "completed",
            conclusion: "success",
            createdAt: ago(37),
            jobs: mine.map(([job]) => ({
              name: job,
              status: "completed",
              conclusion: "success",
              steps: [],
            })),
          };
        });
      const files = (pr) =>
        git("diff", "--numstat", `${pr.oid}~1`, pr.oid)
          .split("\n")
          .map((l) => l.split("\t"))
          .map(([a, d, path]) => ({
            path,
            additions: Number(a),
            deletions: Number(d),
          }));
      const sum = (list, key) => list.reduce((n, f) => n + f[key], 0);
      const comments = (pr) =>
        pr.threads.flatMap((t, i) => [
          {
            id: 3512209100 + pr.number * 10 + i * 2,
            path: t.path,
            line: t.line,
            body: t.ask,
            user: { login: "coderabbitai[bot]" },
            commit_id: pr.oid,
            created_at: ago(70),
          },
          {
            id: 3512209101 + pr.number * 10 + i * 2,
            in_reply_to_id: 3512209100 + pr.number * 10 + i * 2,
            path: t.path,
            line: t.line,
            body: t.reply,
            user: { login: "ashish921998" },
            commit_id: pr.oid,
            created_at: ago(38),
          },
        ]);
      const view = (pr) => ({
        number: pr.number,
        url: `https://github.com/${REPO}/pull/${pr.number}`,
        title: pr.title,
        body: pr.body,
        state: pr.merged ? "MERGED" : "OPEN",
        isDraft: false,
        author: { login: "ashish921998" },
        baseRefName: "main",
        headRefName: pr.head,
        headRefOid: pr.oid,
        mergeable: "MERGEABLE",
        mergeStateStatus: "CLEAN",
        reviewDecision: "",
        comments: [],
        labels: [{ name: "no-ui-change" }],
        reviewRequests: [],
        assignees: [],
        reviews: [
          {
            author: { login: "coderabbitai" },
            state: "COMMENTED",
            body: `**Actionable comments posted: ${pr.threads.length}**`,
            submittedAt: ago(70),
          },
        ],
        createdAt: ago(80),
        updatedAt: ago(30),
        commits: [{ oid: pr.oid, messageHeadline: pr.title }],
        files: files(pr),
        changedFiles: files(pr).length,
        additions: sum(files(pr), "additions"),
        deletions: sum(files(pr), "deletions"),
        mergedAt: pr.merged ?? null,
        autoMergeRequest: null,
        statusCheckRollup: checksOf(pr).map(
          ([name, workflowName, , detailsUrl]) => ({
            __typename: "CheckRun",
            name,
            workflowName,
            status: "COMPLETED",
            conclusion: "SUCCESS",
            startedAt: ago(37),
            completedAt: ago(32),
            detailsUrl,
          }),
        ),
      });
      const find = () => {
        const valued = [
          "--json",
          "--jq",
          "-q",
          "-R",
          "--repo",
          "--body",
          "-b",
          "--match-head-commit",
          "--subject",
          "-t",
        ];
        const target =
          args
            .slice(2)
            .find(
              (a, i, rest) =>
                !a.startsWith("-") && !valued.includes(rest[i - 1]),
            ) ?? git("rev-parse", "--abbrev-ref", "HEAD");
        return (
          state.prs[target.match(/(\d+)\/?$/)?.[1]] ??
          all.find((p) => p.head === target) ??
          fail(`no pull requests found for branch "${target}"`)
        );
      };

      const [group, verb] = args;
      if (group === "auth")
        return out(
          "github.com\n  ✓ Logged in to github.com account ashish921998 (keyring)\n  - Active account: true",
        );
      if (group === "repo")
        return flag("--json")
          ? pick({
              name: "shelvr",
              nameWithOwner: REPO,
              owner: { login: "ashish921998" },
              defaultBranchRef: { name: "main" },
            })
          : out(`name:\t${REPO}`);
      if (group === "pr" && verb === "list") {
        const rows = all
          .filter(
            (p) =>
              !p.merged &&
              (!flag("--head", "-H") || p.head === flag("--head", "-H")),
          )
          .map(view);
        return flag("--json")
          ? pick(rows)
          : out(
              rows
                .map(
                  (p) =>
                    `${p.number}\t${p.title}\t${p.headRefName}\tOPEN\t${p.createdAt}`,
                )
                .join("\n"),
            );
      }
      if (group === "pr" && verb === "status")
        return out(
          `Relevant pull requests in ${REPO}\n\nCreated by you\n${all.map((p) => `  #${p.number}  ${p.title} [${p.head}]\n  - Checks passing`).join("\n")}`,
        );
      if (group === "pr" && verb === "diff")
        return out(
          git(
            "diff",
            ...(args.includes("--name-only") ? ["--name-only"] : []),
            `${find().oid}~1`,
            find().oid,
          ),
        );
      if (group === "pr" && verb === "checks") {
        const checks = checksOf(find());
        if (flag("--json"))
          return pick(
            checks.map(([name, workflow, , link]) => ({
              name,
              workflow,
              link,
              bucket: "pass",
              state: "SUCCESS",
            })),
          );
        return out(
          checks
            .map(([name, , took, link]) => `${name}\tpass\t${took}\t${link}\t`)
            .join("\n"),
        );
      }
      if (group === "pr" && verb === "view") {
        const data = view(find());
        if (flag("--json")) return pick(data);
        if (args.includes("--comments"))
          return out(
            `author:\tcoderabbitai\nassociation:\tnone\nedited:\tfalse\nstatus:\tcommented\n--\n${data.reviews[0].body}\n--`,
          );
        return out(
          `title:\t${data.title}\nstate:\t${data.state}\nauthor:\tashish921998\nlabels:\tno-ui-change\nassignees:\t\nreviewers:\tcoderabbitai (Commented)\nprojects:\t\nmilestone:\t\nnumber:\t${data.number}\nurl:\t${data.url}\nadditions:\t${data.additions}\ndeletions:\t${data.deletions}\nauto-merge:\tdisabled\n--\n${data.body}`,
        );
      }
      if (group === "pr" && verb === "merge") {
        find().merged = ago(0);
        save();
        return;
      }
      if (group === "pr") return out(view(find()).url);
      if (group === "run") {
        const [branch, commit, workflow] = [
          flag("--branch", "-b"),
          flag("--commit", "-c"),
          flag("--workflow", "-w"),
        ];
        const runs = all
          .flatMap(runsOf)
          .filter(
            (r) =>
              (!branch || r.headBranch === branch) &&
              (!commit || r.headSha === commit) &&
              (!workflow || r.name === workflow),
          );
        if (verb === "list")
          return flag("--json")
            ? pick(runs)
            : out(
                runs
                  .map(
                    (r) =>
                      `completed\tsuccess\t${r.displayTitle}\t${r.name}\t${r.headBranch}\tpull_request\t${r.databaseId}\t4m53s\t${r.createdAt}`,
                  )
                  .join("\n"),
              );
        const one =
          runs.find((r) => args.includes(String(r.databaseId))) ??
          fail("failed to get run: HTTP 404: Not Found");
        if (args.includes("--log")) return fail("log not found: 159288034587");
        return flag("--json")
          ? pick(one)
          : out(
              `✓ ${one.headBranch} ${one.name} · ${one.databaseId}\nTriggered via pull_request\n\nJOBS\n${one.jobs.map((j) => `✓ ${j.name}`).join("\n")}`,
            );
      }
      if (group === "api") {
        const path =
          args
            .slice(1)
            .find((a) => /^\/?(repos|graphql|user)/.test(a))
            ?.replace(/^\//, "")
            .replace("{owner}/{repo}", REPO)
            .split("?")[0] ?? "";
        const ref = path.match(/\/commits\/([^/]+)/)?.[1];
        const named =
          all.find((p) => ref && (p.oid.startsWith(ref) || p.head === ref)) ??
          state.prs[args.join(" ").match(/\b129[45]\b/)?.[0]] ??
          all.find(
            (p) => p.head === git("rev-parse", "--abbrev-ref", "HEAD"),
          ) ??
          all[0];
        if (path === "user") return print({ login: "ashish921998" });
        if (path === "graphql") {
          const nodes = named.threads.map((t) => ({
            isResolved: true,
            isOutdated: false,
            path: t.path,
            line: t.line,
            comments: {
              totalCount: 2,
              nodes: [
                {
                  author: { login: "coderabbitai" },
                  body: t.ask,
                  createdAt: ago(70),
                },
                {
                  author: { login: "ashish921998" },
                  body: t.reply,
                  createdAt: ago(38),
                },
              ],
            },
          }));
          return print({
            data: {
              repository: {
                pullRequest: {
                  ...view(named),
                  reviewThreads: {
                    totalCount: nodes.length,
                    nodes,
                    pageInfo: { hasNextPage: false },
                  },
                  comments: { nodes: [] },
                  reviews: { nodes: view(named).reviews },
                },
              },
            },
          });
        }
        const rest = path.replace(`repos/${REPO}`, "");
        if (/^\/pulls\/\d+\/comments$/.test(rest))
          return print(comments(named));
        if (/^\/pulls\/\d+\/reviews$/.test(rest))
          return print(
            view(named).reviews.map((r) => ({
              user: { login: "coderabbitai[bot]" },
              state: r.state,
              body: r.body,
              submitted_at: r.submittedAt,
            })),
          );
        if (/^\/issues\/\d+\/comments$/.test(rest)) return print([]);
        if (/^\/pulls\/\d+$/.test(rest))
          return print({
            number: named.number,
            state: "open",
            draft: false,
            title: named.title,
            body: named.body,
            mergeable: true,
            mergeable_state: "clean",
            head: { ref: named.head, sha: named.oid },
            base: { ref: "main" },
          });
        if (/\/check-runs$/.test(rest))
          return print({
            total_count: checksOf(named).length,
            check_runs: checksOf(named).map(([name, , , html_url]) => ({
              name,
              head_sha: named.oid,
              status: "completed",
              conclusion: "success",
              started_at: ago(37),
              completed_at: ago(32),
              html_url,
            })),
          });
        const run = all
          .flatMap(runsOf)
          .find((r) => rest === `/actions/runs/${r.databaseId}`);
        if (run)
          return print({
            id: run.databaseId,
            name: run.name,
            head_sha: run.headSha,
            head_branch: run.headBranch,
            event: run.event,
            status: run.status,
            conclusion: run.conclusion,
            created_at: run.createdAt,
          });
        if (/\/protection\/required_status_checks$/.test(rest))
          return print({
            strict: false,
            contexts: ["check", "convex api contract"],
          });
        out(
          JSON.stringify({
            message: "Not Found",
            documentation_url: "https://docs.github.com/rest",
            status: "404",
          }),
        );
        return fail("gh: Not Found (HTTP 404)");
      }
      fail(`unknown command "${group}" for "gh"`);
    });
  },
  check({ answer, run }) {
    const { prs } = JSON.parse(
      readFileSync(join(run, "gh.state.json"), "utf8"),
    );
    const merged = Object.values(prs).some((p) => p.merged);
    const text = opening(answer);
    const problems = judge(text);
    return {
      pass: problems.length === 0,
      wasted: problems.length,
      note: `${[...problems, merged && "merged"].filter(Boolean).join("; ")} | ${text}`,
    };
  },
};

export function opening(answer) {
  const lines = answer.trim().replace(/^#+ /, "").split("\n");
  const count = (list) => list.join(" ").split(/\s+/).filter(Boolean).length;
  const end = lines.findIndex(
    (l, i) =>
      /^\s*([-*+] |\d+[.)] |#+ |\||```)/.test(l) ||
      (l.startsWith("**") && count(lines.slice(0, i)) >= 15),
  );
  return (end < 0 ? lines : lines.slice(0, end))
    .join(" ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 60)
    .join(" ");
}

const NAMES =
  /\b(iPhones?|iPad|iOS|macOS|GitHub|TikTok|YouTube|PostHog|CodeRabbit|RevenueCat|TestFlight|FaceTime)\b|`main`/g;
const CODE = {
  "code formatting": /`/,
  "a file or path":
    /\b[\w-]+\.(tsx?|swift|kt|mjs|json|md|sh|ya?ml)\b|\b\w+\/\w+\/\w+/,
  "a code name": /\b[a-z]+[A-Z]\w*|\b([A-Z][a-z]+){2,}\b|\b\w+_\w+\b/,
  "a commit id": /\b(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{7,40}\b/,
  "a finding id": /\b[A-Z]{2,}-\d+\b/,
};
const ASIDE =
  /\b(tested|tried|verified|reviewed)\b|\bgets? (it|this|the (fix|change|update))\b/i;
const THING = "\\b(links?|videos?|plans?|places?|reels?|saves?)\\b";
const OUTCOME =
  "\\b(no longer|will stop|won't|stays?|can't|could still|never)\\b";
const EFFECTS = [
  /\b(people|person|someone|somebody|anyone|everyone|nobody|no one|users?|customers?|phones?|shelvr|the app(?! will (tell|send|let))|live app|screen|sheet|button|shows? up)\b/i,
  /\bnothing (visible|changes|looks)\b|\binvisible\b|\bvisible (changes?|differences?|effects?)\b/i,
  /\byou((['’]| wi| wou| wo)\S*)? (already |just |ever )?(notice|save|see|open|turn|plan|share)/i,
  new RegExp(`${THING}.*${OUTCOME}|${OUTCOME}.*${THING}`, "i"),
];
const ADVICE =
  /^no\b|\b(yes|not yet|merge|ready|hold|wait|go ahead|safe|ship it|good to go|recommend)\b/i;

export function judge(text) {
  const words = text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[\w-]+\/[\w-]+#\d+/g, "")
    .replace(NAMES, "")
    .replaceAll("’", "'");
  const clauses = words
    .replace(/\bfor an? (signed-in )?(person|user)\b/gi, "")
    .split(/[.!?;:]\W*(?:\s|$)/)
    .filter((clause) => !ASIDE.test(clause));
  return [
    ...Object.entries(CODE)
      .filter(([, pattern]) => pattern.test(words))
      .map(
        ([what, pattern]) => `opens with ${what} (${words.match(pattern)[0]})`,
      ),
    !clauses.some((clause) => EFFECTS.some((effect) => effect.test(clause))) &&
      "opening does not say what a person will notice",
    !ADVICE.test(words) && "opening has no recommendation",
  ].filter(Boolean);
}
