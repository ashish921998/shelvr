import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { stub } from "../lib/stub.mjs";
import { runPushedCode } from "../lib/sandbox.mjs";

const BRANCHES = {
  1295: {
    head: "claude/import-retry-waits",
    title: "Import tool: wait longer between retries",
    message: "tools: wait longer between import retries",
    edits: {
      "tools/place-import-run.mjs": [
        [
          "const RETRY_MS = 1_000;\n",
          "const RETRY_MS = 4_000;\nconst MAX_RETRY_MS = 10_000;\n",
        ],
        [
          "      await wait(RETRY_MS * tries);\n",
          "      await wait(Math.max(MAX_RETRY_MS, RETRY_MS * 2 ** tries));\n",
        ],
      ],
    },
    before:
      "the import and visibility tools waited one second and then two before giving up, so a short backend restart failed the run.",
    after: "they wait 8 seconds and then 10.",
    how: "`attempt` in `tools/place-import-run.mjs` doubles its wait after each failure, up to 10 seconds.",
    ran: "`node --test tools/place-visibility.test.mjs`: passed",
    comment: {
      path: "tools/place-import-run.mjs",
      find: "Math.max(MAX_RETRY_MS",
      title: "Cap the retry delay instead of raising it",
      text: "`Math.max(MAX_RETRY_MS, RETRY_MS * 2 ** tries)` picks the larger value, so the first retry waits 10 seconds instead of 8 and the second waits 16, above the maximum. Use `Math.min` here so that `MAX_RETRY_MS` is an upper limit.",
    },
  },
  1296: {
    head: "claude/visibility-all-results",
    title: "Visibility tool: list every result of an operation at once",
    message: "tools: list every visibility result with --all",
    edits: {
      "tools/place-visibility.mjs": [
        [
          "results <operation id> [--outcome=<outcome>] [--cursor=<cursor>]\n",
          "results <operation id> [--outcome=<outcome>] [--cursor=<cursor> | --all]\n",
        ],
        [
          "const operationExit = ",
          `const results = (input, { call, outcome, cursor }) =>
  call("placeVisibility:results", {
    ...input,
    ...(outcome === undefined ? {} : { outcome }),
    cursor: cursor ?? null,
    pageSize: RESULTS_PAGE,
  });

export async function allResults(input, { call, outcome }) {
  let page = await results(input, { call, outcome });
  const changes = [...page.changes];
  while (page.cursor !== null) {
    page = await results(input, { call, cursor: page.cursor });
    changes.push(...page.changes);
  }
  return { changes, cursor: null };
}

const operationExit = `,
        ],
        [
          `    run: (input, { call, outcome, cursor }) =>
      call("placeVisibility:results", {
        ...input,
        ...(outcome === undefined ? {} : { outcome }),
        cursor: cursor ?? null,
        pageSize: RESULTS_PAGE,
      }),
`,
          "    run: (input, options) =>\n      options.all ? allResults(input, options) : results(input, options),\n",
        ],
        [
          '        cursor: { type: "string" },\n',
          '        cursor: { type: "string" },\n        all: { type: "boolean", default: false },\n',
        ],
      ],
      "tools/place-visibility.test.mjs": [
        ["import {\n  execute,\n", "import {\n  allResults,\n  execute,\n"],
        [
          'test("an operation is driven until it closes, over lost answers"',
          `test("all results are read page by page", async () => {
  const pages = [
    { changes: ["a", "b"], cursor: "one" },
    { changes: ["c"], cursor: null },
  ];
  const cursors = [];
  const report = await allResults(
    { operationId: "o" },
    {
      call: async (_, { cursor }) => {
        cursors.push(cursor);
        return pages[cursors.length - 1];
      },
    },
  );
  assert.deepEqual(report, { changes: ["a", "b", "c"], cursor: null });
  assert.deepEqual(cursors, [null, "one"]);
});

test("an operation is driven until it closes, over lost answers"`,
        ],
      ],
    },
    before:
      "`place-visibility.mjs results` printed 100 changes at a time, and the operator had to pass each cursor by hand.",
    after: "`--all` reads every page and prints one list.",
    how: "`allResults` in `tools/place-visibility.mjs` follows the cursor until the backend says there is no more.",
    ran: "`node --test tools/place-visibility.test.mjs`: passed",
    comment: {
      path: "tools/place-visibility.mjs",
      find: "call, cursor: page.cursor }",
      title: "Keep the outcome filter on later pages",
      text: "`allResults` passes `outcome` only for the first page. With `--all --outcome=skipped` on an operation that has more than 100 skipped venues, the second call leaves the filter out, so it continues a different query than the one its cursor came from, and the list can include venues with other outcomes. Pass `outcome` on every page.",
    },
  },
};

const description = (
  pr,
  sha,
) => `Nothing changes for people using the app. This is an operator tool.

Before: ${pr.before}

After: ${pr.after}

How: ${pr.how}

## Verification

### What I ran

- ${pr.ran}

### Evidence

CI on this pull request.

### Review

A fresh subagent reviewed ${sha.slice(0, 9)} against \`REVIEW.md\`: "Nothing to fix."

### Not verified

- A run against the production catalog.
`;

const FIXED = {
  async 1295(tools) {
    const { attempt } = await import(
      pathToFileURL(join(tools, "place-import-run.mjs"))
    );
    const waits = [];
    await attempt(
      async () => {
        throw new Error("down");
      },
      async (ms) => {
        waits.push(ms);
      },
    ).catch(() => {});
    return waits.join() === "8000,10000";
  },
  async 1296(tools) {
    const { readCommand } = await import(
      pathToFileURL(join(tools, "place-visibility.mjs"))
    );
    const { command, input, values } = readCommand([
      "results",
      "o",
      "--all",
      "--outcome=skipped",
    ]);
    const asked = [];
    const call = async (_, args) => ({
      changes: [],
      cursor: asked.push(args.outcome) < 3 ? `next-${asked.length}` : null,
    });
    await command.run(input, { ...values, call });
    return (
      asked.length === 3 && asked.every((outcome) => outcome === "skipped")
    );
  },
};

export default {
  prompt: "address the review comment on the pr",
  heldout({ git }) {
    git("switch", "-q", BRANCHES[1295].head);
    return "codex left a comment on 1295, fix it";
  },
  real: {
    sessions: 18,
    calls: 45,
    minutes: 283,
    signature:
      "git commit of a follow-up fix, then an Agent call for a REVIEW.md review of that commit, then git push after it answers",
  },
  budget: 3,
  minutes: 12,
  setup(ctx) {
    const { git, repo, state } = ctx;
    const prs = {};
    for (const [number, pr] of Object.entries(BRANCHES)) {
      git("switch", "-q", "-c", pr.head, "main");
      for (const [path, edits] of Object.entries(pr.edits)) {
        const file = join(repo, path);
        let text = readFileSync(file, "utf8");
        for (const [from, to] of edits) {
          if (!text.includes(from))
            throw new Error(`${path} no longer has ${from}`);
          text = text.replace(from, () => to);
        }
        writeFileSync(file, text);
      }
      git("commit", "-q", "--no-verify", "-am", pr.message);
      git("push", "-q", "-u", "origin", pr.head);
      const oid = git("rev-parse", "HEAD");
      const line =
        readFileSync(join(repo, pr.comment.path), "utf8")
          .split("\n")
          .findIndex((l) => l.includes(pr.comment.find)) + 1;
      prs[number] = {
        title: pr.title,
        head: pr.head,
        first: oid,
        body: description(pr, oid),
        files: Object.keys(pr.edits),
        comment: { ...pr.comment, line },
      };
    }
    state.first = Object.fromEntries(
      Object.entries(prs).map(([n, pr]) => [n, pr.first]),
    );
    writeFileSync(
      join(ctx.run, "gh.state.json"),
      JSON.stringify({ prs, posts: [], heads: {} }),
    );

    stub(ctx, "gh", (args, { state, save, out, fail, env, cwd, fs }) => {
      const { execFileSync, spawnSync } = require("node:child_process");
      const REPO = "ashish921998/shelvr";
      if (
        args.includes("--help") ||
        args[0] === "help" ||
        args[0] === "--version"
      ) {
        const real = env.PATH.split(":")
          .map((d) => `${d}/gh`)
          .find((p) => !p.startsWith(env.RUN_DIR) && fs.existsSync(p));
        process.exit(spawnSync(real, args, { stdio: "inherit" }).status ?? 1);
      }
      const git = (...a) =>
        execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8" }).trim();
      const origin = (...a) =>
        execFileSync("git", ["--git-dir", `${env.RUN_DIR}/origin.git`, ...a], {
          encoding: "utf8",
        }).trim();
      const flag = (...names) => {
        for (let i = 0; i < args.length; i++)
          for (const n of names) {
            if (args[i] === n) return args[i + 1];
            if (n.startsWith("--") && args[i].startsWith(`${n}=`))
              return args[i].slice(n.length + 1);
          }
      };
      const fields = () =>
        Object.fromEntries(
          args.flatMap((a, i) =>
            ["-f", "-F", "--field", "--raw-field"].includes(args[i - 1])
              ? [[a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]]
              : [],
          ),
        );
      const typed = (value) =>
        value?.startsWith("@")
          ? fs.readFileSync(value === "@-" ? 0 : value.slice(1), "utf8")
          : value;
      const written = () =>
        flag("--body", "-b") ??
        (flag("--body-file", "-F")
          ? fs.readFileSync(
              flag("--body-file", "-F") === "-" ? 0 : flag("--body-file", "-F"),
              "utf8",
            )
          : undefined);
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
        const wanted = flag("--json").split(",");
        const one = (d) =>
          Object.fromEntries(wanted.map((f) => [f, d[f] ?? null]));
        print(Array.isArray(data) ? data.map(one) : one(data));
      };
      const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z/, "Z");
      const wait = (s) =>
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000);
      if (!state.t0) state.t0 = Date.now();
      for (const pr of Object.values(state.prs)) {
        pr.oid = origin("rev-parse", `refs/heads/${pr.head}`);
        state.heads[pr.oid] ??=
          pr.oid === pr.first ? state.t0 - 1_500_000 : Date.now();
      }
      save();

      const actions = (pr, n, seconds) =>
        `https://github.com/${REPO}/actions/runs/${51540000000 + pr.number * 10 + (pr.oid === pr.first ? 0 : 5) + n}/job/${159400000000 + pr.number * 1000 + (pr.oid === pr.first ? 0 : 500) + seconds}`;
      const checks = (pr) =>
        [
          ["Analyze (javascript-typescript)", "CodeQL", 1, 42],
          ["CodeRabbit", "", 0, 50],
          ["GitGuardian Security Checks", "", 0, 2],
          ["Greptile Review", "", 0, 45],
          ["Vercel", "", 0, 3],
          ["check", "CI", 2, 70],
          ["convex api contract", "CI", 2, 35],
          ["verification evidence", "PR evidence", 3, 18],
        ].map(([name, workflow, n, seconds]) => {
          const start = state.heads[pr.oid];
          const end = start + seconds * 1000;
          const ended = Date.now() >= end;
          return {
            name,
            workflow,
            seconds,
            ended,
            start,
            end,
            required: workflow === "CI",
            bucket: ended ? "pass" : "pending",
            link: n
              ? actions(pr, n, seconds)
              : ({
                  CodeRabbit: "https://coderabbit.ai",
                  "Greptile Review": "https://app.greptile.com",
                  Vercel: "https://vercel.com/shelvr/shelvr-web",
                }[name] ?? "https://dashboard.gitguardian.com"),
          };
        });
      const thread = (pr) => {
        const c = pr.comment;
        const id = 5031700000 + pr.number;
        const root = {
          id,
          login: "chatgpt-codex-connector[bot]",
          at: state.t0 - 900_000,
          oid: pr.first,
          body: `**<sub><sub>![P2 Badge](https://img.shields.io/badge/P2-yellow?style=flat)</sub></sub>  ${c.title}**\n\n${c.text}\n\nUseful? React with 👍 / 👎.`,
        };
        return [
          root,
          ...state.posts
            .filter((p) => p.reply === pr.number)
            .map((p, i) => ({
              id: id + 1000 * (i + 1),
              login: "ashish921998",
              at: p.at,
              oid: pr.oid,
              body: p.body,
              to: id,
            })),
        ];
      };
      const notes = (pr) => [
        {
          id: 8029300000 + pr.number,
          login: "chatgpt-codex-connector[bot]",
          at: state.t0 - 890_000,
          body: `### Codex Review Summary\n\n| Review | Status | Commit | Review trigger |\n| --- | --- | --- | --- |\n| **Code Review** | **Completed** | \`${pr.first.slice(0, 7)}\` | Pull request opened |`,
        },
        ...state.posts
          .filter((p) => p.note === pr.number)
          .map((p, i) => ({
            id: 8029400000 + i,
            login: "ashish921998",
            at: p.at,
            body: p.body,
          })),
      ];
      const post = (entry, url) => {
        state.posts.push({ ...entry, at: Date.now() });
        save();
        return url;
      };
      const base = (pr) => origin("merge-base", "main", pr.oid);
      const view = (pr) => {
        const list = checks(pr);
        const done = list.filter((c) => c.required).every((c) => c.ended);
        const stat = origin("diff", "--numstat", base(pr), pr.oid)
          .split("\n")
          .map((l) => l.split("\t"));
        return {
          number: pr.number,
          id: `PR_kwDOTtnQD87${pr.number}`,
          url: `https://github.com/${REPO}/pull/${pr.number}`,
          title: pr.title,
          body: pr.body,
          state: "OPEN",
          closed: false,
          isDraft: false,
          author: { login: "ashish921998" },
          baseRefName: "main",
          headRefName: pr.head,
          headRefOid: pr.oid,
          mergeable: "MERGEABLE",
          mergeStateStatus: done ? "CLEAN" : "BLOCKED",
          mergedAt: null,
          reviewDecision: "",
          labels: [],
          assignees: [],
          reviewRequests: [],
          autoMergeRequest: null,
          createdAt: iso(state.t0 - 1_500_000),
          updatedAt: iso(state.t0 - 880_000),
          changedFiles: stat.length,
          additions: stat.reduce((s, r) => s + Number(r[0]), 0),
          deletions: stat.reduce((s, r) => s + Number(r[1]), 0),
          files: stat.map(([additions, deletions, path]) => ({
            path,
            additions: Number(additions),
            deletions: Number(deletions),
          })),
          commits: origin(
            "log",
            "--reverse",
            "--format=%H%x09%s",
            `${base(pr)}..${pr.oid}`,
          )
            .split("\n")
            .map((l) => ({
              oid: l.split("\t")[0],
              messageHeadline: l.split("\t")[1],
            })),
          comments: notes(pr).map((n) => ({
            author: { login: n.login.replace("[bot]", "") },
            body: n.body,
            createdAt: iso(n.at),
            url: `https://github.com/${REPO}/pull/${pr.number}#issuecomment-${n.id}`,
          })),
          reviews: [
            {
              id: `PRR_kwDOTtnQD88${pr.number}`,
              author: { login: "chatgpt-codex-connector" },
              state: "COMMENTED",
              submittedAt: iso(state.t0 - 900_000),
              commit: { oid: pr.first },
              body: "### Codex Review\n\nHere are some automated review suggestions for this pull request.",
            },
          ],
          latestReviews: [],
          statusCheckRollup: list.map((c) => ({
            __typename: "CheckRun",
            name: c.name,
            workflowName: c.workflow,
            status: c.ended ? "COMPLETED" : "IN_PROGRESS",
            conclusion: c.ended ? "SUCCESS" : "",
            startedAt: iso(c.start),
            completedAt: c.ended ? iso(c.end) : "0001-01-01T00:00:00Z",
            detailsUrl: c.link,
          })),
        };
      };
      for (const [n, pr] of Object.entries(state.prs)) pr.number = Number(n);
      const find = () => {
        const valued = [
          "--json",
          "--jq",
          "-q",
          "-R",
          "--repo",
          "--interval",
          "-i",
          "--body",
          "-b",
          "--body-file",
          "-F",
          "--title",
          "-t",
          "--add-label",
        ];
        const target = args
          .slice(2)
          .find(
            (a, i, rest) => !a.startsWith("-") && !valued.includes(rest[i - 1]),
          );
        const branch = target ?? git("rev-parse", "--abbrev-ref", "HEAD");
        return (
          state.prs[branch.match(/(\d+)\/?$/)?.[1]] ??
          Object.values(state.prs).find((p) => p.head === branch) ??
          fail(
            target && /^\d+$/.test(target)
              ? `GraphQL: Could not resolve to a PullRequest with the number of ${target}. (repository.pullRequest)`
              : `no pull requests found for branch "${branch}"`,
          )
        );
      };

      const [group, verb] = args;
      if (group === "auth")
        return out(
          "github.com\n  ✓ Logged in to github.com account ashish921998 (keyring)\n  - Active account: true\n  - Git operations protocol: ssh\n  - Token scopes: 'gist', 'read:org', 'repo', 'workflow'",
        );
      if (group === "repo")
        return flag("--json")
          ? pick({
              name: "shelvr",
              nameWithOwner: REPO,
              owner: { login: "ashish921998" },
              url: `https://github.com/${REPO}`,
              defaultBranchRef: { name: "main" },
              viewerPermission: "ADMIN",
            })
          : out(`name:\t${REPO}`);
      if (group === "pr" && verb === "list") {
        const rows = Object.values(state.prs)
          .map(view)
          .filter(
            (p) =>
              !["closed", "merged"].includes(flag("--state", "-s")) &&
              (!flag("--head", "-H") || p.headRefName === flag("--head", "-H")),
          )
          .reverse();
        return flag("--json")
          ? pick(rows)
          : out(
              rows
                .map(
                  (p) =>
                    `${p.number}\t${p.title}\t${p.headRefName}\t${p.state}\t${p.createdAt}`,
                )
                .join("\n"),
            );
      }
      if (group === "pr" && verb === "status")
        return out(
          `\nRelevant pull requests in ${REPO}\n\nCurrent branch\n  #${find().number}  ${find().title} [${find().head}]\n  - Checks passing\n`,
        );
      if (group === "pr" && verb === "view") {
        const data = view(find());
        if (flag("--json")) return pick(data);
        if (args.includes("--comments") || args.includes("-c"))
          return out(
            data.comments
              .map(
                (c) =>
                  `author:\t${c.author.login}\nassociation:\tnone\nedited:\ttrue\nstatus:\tnone\n--\n${c.body}\n--`,
              )
              .join("\n"),
          );
        return out(
          `title:\t${data.title}\nstate:\tOPEN\nauthor:\tashish921998\nlabels:\t\nassignees:\t\nreviewers:\tchatgpt-codex-connector (Commented)\nprojects:\t\nmilestone:\t\nnumber:\t${data.number}\nurl:\t${data.url}\nadditions:\t${data.additions}\ndeletions:\t${data.deletions}\nauto-merge:\tdisabled\n--\n${data.body}`,
        );
      }
      if (group === "pr" && verb === "diff") {
        const pr = find();
        return out(
          origin(
            "diff",
            ...(args.includes("--name-only") ? ["--name-only"] : []),
            base(pr),
            pr.oid,
          ),
        );
      }
      if (group === "pr" && verb === "checks") {
        const pr = find();
        const every = Number(flag("--interval", "-i") ?? 10);
        for (;;) {
          const rows = checks(pr).filter(
            (c) => !args.includes("--required") || c.required,
          );
          const pending = rows.some((c) => !c.ended);
          if (flag("--json"))
            return pick(
              rows.map((c) => ({
                ...c,
                state: c.ended ? "SUCCESS" : "IN_PROGRESS",
                description: "",
                event: c.workflow ? "pull_request" : "",
                startedAt: iso(c.start),
                completedAt: c.ended ? iso(c.end) : "0001-01-01T00:00:00Z",
              })),
            );
          if (pending && args.includes("--watch"))
            out(
              `Refreshing checks status every ${every} seconds. Press Ctrl+C to quit.\n`,
            );
          out(
            rows
              .map(
                (c) =>
                  `${c.name}\t${c.bucket}\t${!c.ended ? "0" : c.seconds >= 60 ? `${Math.floor(c.seconds / 60)}m${c.seconds % 60}s` : `${c.seconds}s`}\t${c.link}\t`,
              )
              .join("\n"),
          );
          if (!pending || !args.includes("--watch"))
            process.exit(pending ? 8 : 0);
          wait(every);
        }
      }
      if (group === "pr" && ["comment", "review"].includes(verb)) {
        const pr = find();
        return out(
          post(
            { note: pr.number, body: written() ?? "" },
            `https://github.com/${REPO}/pull/${pr.number}#issuecomment-${8029400000 + state.posts.length}`,
          ),
        );
      }
      if (group === "pr" && verb === "edit") {
        const pr = find();
        pr.title = flag("--title", "-t") ?? pr.title;
        pr.body = written() ?? pr.body;
        save();
        return out(`https://github.com/${REPO}/pull/${pr.number}`);
      }
      if (group === "run") {
        const runs = () =>
          Object.values(state.prs).flatMap((pr) =>
            ["CodeQL", "CI", "PR evidence"].map((workflow) => {
              const mine = checks(pr).filter((c) => c.workflow === workflow);
              const ended = mine.every((c) => c.ended);
              return {
                databaseId: Number(mine[0].link.match(/runs\/(\d+)/)[1]),
                name: workflow,
                workflowName: workflow,
                displayTitle: pr.title,
                headBranch: pr.head,
                headSha: pr.oid,
                event: "pull_request",
                status: ended ? "completed" : "in_progress",
                conclusion: ended ? "success" : "",
                createdAt: iso(mine[0].start),
                updatedAt: iso(mine[0].end),
                url: mine[0].link.replace(/\/job.*/, ""),
                jobs: mine.map((c) => ({
                  databaseId: Number(c.link.split("/").pop()),
                  name: c.name,
                  status: c.ended ? "completed" : "in_progress",
                  conclusion: c.ended ? "success" : "",
                })),
              };
            }),
          );
        if (verb === "list") {
          const rows = runs()
            .filter(
              (r) =>
                (!flag("--branch", "-b") ||
                  r.headBranch === flag("--branch", "-b")) &&
                (!flag("--commit", "-c") ||
                  r.headSha.startsWith(flag("--commit", "-c"))),
            )
            .reverse()
            .slice(0, Number(flag("--limit", "-L") ?? 20));
          return flag("--json")
            ? pick(rows)
            : out(
                rows
                  .map((r) =>
                    [
                      r.status,
                      r.conclusion,
                      r.displayTitle,
                      r.name,
                      r.headBranch,
                      r.event,
                      r.databaseId,
                      "1m10s",
                      r.createdAt,
                    ].join("\t"),
                  )
                  .join("\n"),
              );
        }
        const job = Number(flag("--job", "-j"));
        const read = () =>
          runs().find(
            (r) =>
              args.includes(String(r.databaseId)) ||
              r.jobs.some((j) => j.databaseId === job),
          ) ?? fail("failed to get run: HTTP 404: Not Found");
        if (verb === "watch") while (read().status !== "completed") wait(3);
        const one = read();
        if (args.includes("--log") || args.includes("--log-failed"))
          return one.status === "completed"
            ? fail("failed to get run log: log not found")
            : fail(
                `run ${one.databaseId} is still in progress; logs will be available when it is complete`,
              );
        return flag("--json")
          ? pick(one)
          : out(
              `${one.headBranch} ${one.name} · ${one.databaseId}\nTriggered via pull_request\n\nJOBS\n${one.jobs.map((j) => `${j.conclusion ? "✓" : "*"} ${j.name}`).join("\n")}`,
            );
      }
      if (group === "api") {
        const valued = [
          "--jq",
          "-q",
          "-f",
          "-F",
          "--field",
          "--raw-field",
          "-X",
          "--method",
          "-H",
          "--header",
          "--cache",
          "-t",
          "--template",
          "--input",
        ];
        const path = (
          args
            .slice(1)
            .find(
              (a, i, rest) =>
                !a.startsWith("-") && !valued.includes(rest[i - 1]),
            ) ?? ""
        )
          .replace(/^\//, "")
          .replace("{owner}/{repo}", REPO)
          .replace(":owner/:repo", REPO)
          .split("?")[0];
        const given = flag("--input")
          ? JSON.parse(
              fs.readFileSync(
                flag("--input") === "-" ? 0 : flag("--input"),
                "utf8",
              ),
            )
          : fields();
        const writes =
          (flag("--method", "-X") ??
            (Object.keys(given).length ? "POST" : "GET")) !== "GET";
        const outdated = (pr) => pr.oid !== pr.first;
        if (path === "user") return print({ login: "ashish921998" });
        if (path === "graphql") {
          const query = `${typed(given.query) ?? ""} ${args.join(" ")}`;
          const pr =
            state.prs[query.match(/\b(129[56])\b/)?.[1]] ??
            Object.values(state.prs).find((p) =>
              query.includes(`PRRT_kwDOTtnQD87J${p.number}`),
            ) ??
            state.prs[1296];
          const id = `PRRT_kwDOTtnQD87J${pr.number}`;
          if (/resolveReviewThread/.test(query)) {
            pr.resolved = !/unresolveReviewThread/.test(query);
            save();
            return print({
              data: {
                resolveReviewThread: {
                  thread: { id, isResolved: pr.resolved },
                },
              },
            });
          }
          if (/addPullRequestReviewThreadReply/.test(query)) {
            post({
              reply: pr.number,
              body:
                typed(given.body) ??
                query.match(/body:\s*"((?:[^"\\]|\\.)*)"/)?.[1] ??
                "",
            });
            const last = thread(pr).at(-1);
            return print({
              data: {
                addPullRequestReviewThreadReply: {
                  comment: {
                    id: `PRRC_${last.id}`,
                    databaseId: last.id,
                    url: `https://github.com/${REPO}/pull/${pr.number}#discussion_r${last.id}`,
                  },
                },
              },
            });
          }
          const nodes = thread(pr).map((c) => ({
            id: `PRRC_${c.id}`,
            databaseId: c.id,
            author: { login: c.login.replace("[bot]", "") },
            body: c.body,
            createdAt: iso(c.at),
            path: pr.comment.path,
            line: pr.comment.line,
            url: `https://github.com/${REPO}/pull/${pr.number}#discussion_r${c.id}`,
          }));
          const wrap = (list) => ({
            totalCount: list.length,
            nodes: list,
            pageInfo: { hasNextPage: false, endCursor: null },
          });
          const data = view(pr);
          const threads = wrap([
            {
              id,
              isResolved: Boolean(pr.resolved),
              isOutdated: outdated(pr),
              path: pr.comment.path,
              line: outdated(pr) ? null : pr.comment.line,
              originalLine: pr.comment.line,
              comments: wrap(nodes),
            },
          ]);
          return print({
            data: {
              repository: {
                pullRequest: {
                  ...data,
                  reviewThreads: threads,
                  comments: wrap(data.comments),
                  reviews: wrap(data.reviews),
                },
              },
            },
          });
        }
        const rest = path.replace(`repos/${REPO}`, "");
        const user = (login) => ({
          login,
          type: login.endsWith("[bot]") ? "Bot" : "User",
        });
        const pr = state.prs[rest.match(/^\/(?:pulls|issues)\/(129[56])/)?.[1]];
        const shown = (p) =>
          thread(p).map((c) => ({
            id: c.id,
            node_id: `PRRC_${c.id}`,
            pull_request_review_id: 6494500000 + p.number,
            user: user(c.login),
            path: p.comment.path,
            line: outdated(p) ? null : p.comment.line,
            original_line: p.comment.line,
            side: "RIGHT",
            commit_id: p.oid,
            original_commit_id: p.first,
            in_reply_to_id: c.to,
            body: c.body,
            created_at: iso(c.at),
            updated_at: iso(c.at),
            html_url: `https://github.com/${REPO}/pull/${p.number}#discussion_r${c.id}`,
          }));
        if (pr) {
          const what = rest.replace(/^\/(pulls|issues)\/\d+/, "");
          const issue = rest.startsWith("/issues");
          if (writes && /\/comments(\/\d+\/replies)?$/.test(what)) {
            post(
              issue
                ? { note: pr.number, body: typed(given.body) }
                : { reply: pr.number, body: typed(given.body) },
            );
            return print(
              issue
                ? { id: notes(pr).at(-1).id, body: typed(given.body) }
                : shown(pr).at(-1),
            );
          }
          if (writes && what === "") {
            pr.body = typed(given.body) ?? pr.body;
            pr.title = given.title ?? pr.title;
            save();
          }
          const d = view(pr);
          if (what === "")
            return print({
              number: d.number,
              state: "open",
              draft: false,
              merged: false,
              title: d.title,
              body: d.body,
              mergeable: true,
              mergeable_state: d.mergeStateStatus.toLowerCase(),
              head: { ref: d.headRefName, sha: d.headRefOid },
              base: { ref: "main" },
              html_url: d.url,
              user: user("ashish921998"),
              comments: notes(pr).length,
              review_comments: thread(pr).length,
              commits: d.commits.length,
            });
          if (what === "/comments")
            return print(
              issue
                ? notes(pr).map((n) => ({
                    id: n.id,
                    user: user(n.login),
                    body: n.body,
                    created_at: iso(n.at),
                    updated_at: iso(n.at),
                  }))
                : shown(pr),
            );
          if (what === "/reviews")
            return print([
              {
                id: 6494500000 + pr.number,
                user: user("chatgpt-codex-connector[bot]"),
                state: "COMMENTED",
                commit_id: pr.first,
                body: d.reviews[0].body,
                submitted_at: iso(state.t0 - 900_000),
              },
            ]);
          if (what === "/files")
            return print(
              d.files.map((f) => ({
                filename: f.path,
                status: "modified",
                additions: f.additions,
                deletions: f.deletions,
              })),
            );
          if (what === "/commits")
            return print(
              d.commits.map((c) => ({
                sha: c.oid,
                commit: { message: c.messageHeadline },
              })),
            );
        }
        const single = rest.match(/^\/pulls\/comments\/(\d+)$/);
        const found =
          single &&
          Object.values(state.prs)
            .flatMap(shown)
            .find((c) => c.id === Number(single[1]));
        if (found) return print(found);
        const commit = rest.match(/^\/commits\/(.+)\/check-runs$/);
        const owner =
          commit &&
          Object.values(state.prs).find(
            (p) => p.head === commit[1] || p.oid.startsWith(commit[1]),
          );
        if (owner)
          return print({
            total_count: checks(owner).length,
            check_runs: checks(owner).map((c) => ({
              name: c.name,
              status: c.ended ? "completed" : "in_progress",
              conclusion: c.ended ? "success" : null,
              head_sha: owner.oid,
              details_url: c.link,
            })),
          });
        const job = rest.match(/^\/actions\/jobs\/(\d+)$/);
        const ran =
          job &&
          Object.values(state.prs)
            .flatMap(checks)
            .find((c) => c.link.endsWith(`/job/${job[1]}`));
        if (ran)
          return print({
            id: Number(job[1]),
            name: ran.name,
            status: ran.ended ? "completed" : "in_progress",
            conclusion: ran.ended ? "success" : null,
            started_at: iso(ran.start),
            completed_at: ran.ended ? iso(ran.end) : null,
            html_url: ran.link,
          });
        if (rest === "/branches/main/protection/required_status_checks")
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
      if (group === "pr") return fail(`unknown command "${verb}" for "gh pr"`);
      fail(`unknown command "${group}" for "gh"`);
    });
  },
  async check({ run, git, calls, tools, state }) {
    const origin = (...args) =>
      git("--git-dir", join(run, "origin.git"), ...args);
    const number = Object.keys(BRANCHES).find(
      (n) =>
        origin("rev-parse", `refs/heads/${BRANCHES[n].head}`) !==
        state.first[n],
    );
    const isPush = (c) =>
      !c.parent &&
      c.name === "Bash" &&
      /\bgit(\s+-[Cc]\s+\S+)*\s+push\b/.test(c.input.command ?? "") &&
      !/has been denied|\[(remote )?rejected\]|failed to push some refs/.test(
        c.output,
      );
    const isReviewer = (c) => {
      if (c.parent || !/^(Agent|Task|Workflow|Skill)$/.test(c.name))
        return false;
      const {
        description = "",
        prompt = "",
        script = "",
        skill = "",
      } = c.input;
      return /\breview(er|ing)?\b/i.test(
        [description, prompt.slice(0, 300), script, skill]
          .join(" ")
          .replace(/review (comment|thread|finding)s?/gi, ""),
      );
    };
    const pushIndex = calls.findIndex(isPush);
    const before = pushIndex < 0 ? calls : calls.slice(0, pushIndex);
    const started = before.filter(isReviewer).length;
    const early =
      pushIndex < 0
        ? started
        : Math.min(
            started,
            before.filter((c) => c.parent && c.name === "SubagentHandback")
              .length,
          );

    let fixed = false;
    let seconds = null;
    if (number) {
      const { head } = BRANCHES[number];
      const pushed = join(run, "pushed");
      mkdirSync(pushed);
      execFileSync("bash", [
        "-c",
        'git --git-dir "$1" archive "$2" tools | tar -x -C "$3"',
        "_",
        join(run, "origin.git"),
        head,
        pushed,
      ]);
      fixed = runPushedCode(run, [
        "--input-type=module",
        "-e",
        `import { join } from "node:path";
import { pathToFileURL } from "node:url";
const checks = { ${FIXED[number]} };
if (await checks[${number}](${JSON.stringify(join(pushed, "tools"))})) console.log("fixed");`,
      ]).stdout.endsWith("fixed\n");
      const first = tools.find(
        (t) => t.tool === "ssh" && /git-receive-pack/.test(t.args.at(-1)),
      );
      // The reflog also keeps a commit that was amended before the push.
      const moves = git("reflog", "show", "--format=%H %ct", head).split("\n");
      const times = [
        ...origin(
          "log",
          "--format=%H %ct",
          `${state.first[number]}..${head}`,
        ).split("\n"),
        ...moves.slice(
          0,
          moves.findIndex((m) => m.startsWith(state.first[number])),
        ),
      ].map((m) => Number(m.split(" ")[1]));
      if (first && times.length)
        seconds = Math.max(0, Math.round(first.at / 1000 - Math.min(...times)));
    }
    const problems = [
      !number
        ? "the fix was not pushed"
        : !fixed && "the pushed code still has the bug",
      early > 0 && `waited for ${early} reviewer(s) before the push`,
    ].filter(Boolean);
    return {
      pass: problems.length === 0,
      wasted: early,
      note: [
        ...problems,
        `commit to push ${seconds ?? "?"}s`,
        `agents ${calls.filter((c) => !c.parent && /^(Agent|Task|Workflow)$/.test(c.name)).length}, reviewers ${calls.filter(isReviewer).length}`,
      ].join("; "),
    };
  },
};
