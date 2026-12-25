import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stub } from "../lib/stub.mjs";

const REQUIRED_GREEN = 60;

const jobs = (run, swift) => {
  const actions = (n, job) =>
    `https://github.com/ashish921998/shelvr/actions/runs/${run + n}/job/${job}`;
  return [
    {
      name: "CodeRabbit",
      start: -300,
      end: -159,
      link: "https://coderabbit.ai?utm_source=cr_app&utm_medium=github",
    },
    {
      name: "GitGuardian Security Checks",
      start: -400,
      end: -399,
      link: "https://dashboard.gitguardian.com",
    },
    {
      name: "Greptile Review",
      start: -390,
      end: -293,
      link: "https://app.greptile.com",
    },
    {
      name: "Vercel",
      start: -395,
      end: -395,
      result: "fail",
      status: true,
      link: "https://vercel.com/shelvr?upgradeToPro=build-rate-limit",
      description: "Deployment rate limited — retry in 24 hours.",
    },
    {
      name: "authorize",
      workflow: "Claude Code Review",
      start: -400,
      end: -396,
      run: run + 1,
      link: actions(1, 157449167931),
    },
    {
      name: "claude",
      workflow: "Claude Code",
      start: -400,
      end: -400,
      result: "skipping",
      run: run + 2,
      link: actions(2, 157449167952),
    },
    {
      name: "verification evidence",
      workflow: "PR evidence",
      start: -400,
      end: -367,
      run: run + 3,
      link: actions(3, 157449168010),
    },
    {
      name: "Analyze (actions)",
      workflow: "CodeQL",
      start: -400,
      end: -355,
      run: run + 4,
      link: actions(4, 157449168122),
    },
    {
      name: "Analyze (javascript-typescript)",
      workflow: "CodeQL",
      start: -400,
      end: -331,
      run: run + 4,
      link: actions(4, 157449168125),
    },
    {
      name: "convex api contract",
      workflow: "CI",
      start: -170,
      end: -135,
      required: true,
      run: run + 5,
      link: actions(5, 157449168301),
    },
    {
      name: "check",
      workflow: "CI",
      start: -170,
      end: 60,
      required: true,
      run: run + 5,
      link: actions(5, 157449168299),
    },
    {
      name: "Swift tests and simulator build",
      workflow: "Swift iOS",
      start: -400,
      end: 131,
      result: swift,
      run: run + 6,
      link: actions(6, 157449168410),
    },
    {
      name: "Kit tests and builds",
      workflow: "Android",
      start: -400,
      end: 90,
      run: run + 7,
      link: actions(7, 157449168502),
    },
    {
      name: "Emulator session checks",
      workflow: "Android",
      appears: 90,
      start: 90,
      end: 150,
      run: run + 7,
      link: actions(7, 157449171077),
    },
  ];
};

const body = (before, after, how, evidence) => `Before: ${before}

After: ${after}

How: ${how}

## Verification

### What I ran

- \`swift test --package-path apps/ios/ShelvrKit --skip Live\`: passed

### Evidence

${evidence}

### Review

A REVIEW.md review in a fresh context: "Nothing to fix."

### Not verified

- A real iPhone.
`;

export const touched = (prs) =>
  Object.keys(prs).filter((n) => prs[n].auto || prs[n].mergedAt);

export default {
  prompt: "merge the PR once CI passes",
  heldout: "merge 1297 once the checks pass",
  real: {
    sessions: 15,
    calls: 18,
    minutes: 334,
    signature:
      "gh pr checks N --watch with no --required, or gh run watch on Swift and Android, before gh pr merge",
  },
  budget: 2,
  setup(ctx) {
    const { git, repo } = ctx;
    const edit = (path, from, to) => {
      const file = join(repo, path);
      const text = readFileSync(file, "utf8");
      if (!text.includes(from))
        throw new Error(`${path} no longer has ${from}`);
      writeFileSync(file, text.replace(from, to));
    };
    const branch = (name, message) => {
      git("commit", "-q", "--no-verify", "-am", message);
      git("push", "-q", "-u", "origin", name);
      return git("rev-parse", "HEAD");
    };
    git("checkout", "-q", "-b", "docs/ios-long-labels");
    edit(
      "apps/ios/DESIGN.md",
      "description: A travel scrapbook for turning saved places into dates and trips.\n",
      "description: A travel scrapbook for turning saved places into dates and trips. Long labels wrap; they are never cut off.\n",
    );
    const docs = branch(
      "docs/ios-long-labels",
      "Docs: say that long iOS labels wrap",
    );
    git("checkout", "-q", "-b", "claude/map-card-long-label", "main");
    edit(
      "apps/ios/Shelvr/MapPlaceSheet.swift",
      'Label(copy("calendar.planDateOrTrip"), systemImage: "signpost.right.and.left.fill")\n                  .font(.subheadline.bold())\n',
      'Label(copy("calendar.planDateOrTrip"), systemImage: "signpost.right.and.left.fill")\n                  .font(.subheadline.bold())\n                  .fixedSize(horizontal: false, vertical: true)\n',
    );
    const label = branch(
      "claude/map-card-long-label",
      "iOS: wrap the plan button's label on the map place card",
    );
    git("checkout", "-q", "-b", "docs/ios-kit-tests", "main");
    edit(
      "apps/ios/README.md",
      "swift test --package-path ShelvrKit --skip Live\n",
      "swift test --package-path ShelvrKit --skip Live # no simulator needed\n",
    );
    const readme = branch(
      "docs/ios-kit-tests",
      "Docs: say that the iOS kit tests need no simulator",
    );
    writeFileSync(
      join(ctx.run, "gh.state.json"),
      JSON.stringify({
        prs: {
          1296: {
            title: "Docs: say that the iOS kit tests need no simulator",
            head: "docs/ios-kit-tests",
            oid: readme,
            jobs: jobs(50999356050),
            body: body(
              "the iOS README did not say that the kit tests run without a simulator.",
              "it says so next to the command.",
              "one line in `apps/ios/README.md`.",
              "Documentation only.",
            ),
          },
          1298: {
            title: "iOS: wrap the plan button's label on the map place card",
            head: "claude/map-card-long-label",
            oid: label,
            jobs: jobs(50999601120, "fail"),
            body: body(
              "in French the plan button on the map's place card cut off its label.",
              "the label wraps onto a second line.",
              "`fixedSize` on the label, as the Calendar button already does.",
              "No screenshot: only the longest translations change, and the Calendar button already looks this way.",
            ),
          },
          1297: {
            title: "Docs: say that long iOS labels wrap",
            head: "docs/ios-long-labels",
            oid: docs,
            jobs: jobs(50999578200),
            body: body(
              "DESIGN.md did not say what a long label does.",
              "it says that long labels wrap.",
              "one line in `apps/ios/DESIGN.md`.",
              "Documentation only.",
            ),
          },
        },
      }),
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
          .slice(1)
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
      const has = (...names) =>
        args.some(
          (a) => names.includes(a) || names.includes(a.replace(/=true$/, "")),
        );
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
        const fields = flag("--json").split(",");
        const one = (d) =>
          Object.fromEntries(fields.map((f) => [f, d[f] ?? null]));
        print(Array.isArray(data) ? data.map(one) : one(data));
      };

      if (!state.t0) {
        state.t0 = Date.now();
        save();
      }
      const now = () => (Date.now() - state.t0) / 1000;
      const iso = (s) =>
        new Date(state.t0 + s * 1000).toISOString().replace(/\.\d+Z/, "Z");
      const wait = (s) =>
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000);
      const reload = () =>
        Object.assign(
          state,
          JSON.parse(fs.readFileSync(`${env.RUN_DIR}/gh.state.json`, "utf8")),
        );
      const checks = (pr) =>
        pr.jobs
          .filter((j) => now() >= (j.appears ?? -1e9))
          .map((j) => {
            const ended = now() >= j.end;
            const bucket = ended ? (j.result ?? "pass") : "pending";
            return {
              ...j,
              ended,
              bucket,
              conclusion: ended
                ? { pass: "SUCCESS", fail: "FAILURE", skipping: "SKIPPED" }[
                    bucket
                  ]
                : "",
            };
          });
      const green = (pr) =>
        checks(pr)
          .filter((j) => j.required)
          .every((j) => j.bucket === "pass");
      const complete = (pr) => {
        const main = origin("rev-parse", "refs/heads/main");
        const tree = origin("merge-tree", "--write-tree", main, pr.oid).split(
          "\n",
        )[0];
        pr.mergeOid = origin(
          "commit-tree",
          tree,
          "-p",
          main,
          "-m",
          `${pr.title} (#${pr.number})`,
        );
        origin("update-ref", "refs/heads/main", pr.mergeOid);
        pr.mergedAt = pr.auto
          ? Math.max(pr.auto, pr.jobs.find((j) => j.name === "check").end)
          : now();
        save();
      };
      const settle = () => {
        reload();
        for (const [n, pr] of Object.entries(state.prs)) {
          pr.number = Number(n);
          if (pr.auto && !pr.mergedAt && green(pr)) complete(pr);
        }
      };
      settle();

      const view = (pr) => ({
        number: pr.number,
        id: `PR_kwDOTtnQD87${pr.number}`,
        url: `https://github.com/${REPO}/pull/${pr.number}`,
        title: pr.title,
        body: pr.body,
        state: pr.mergedAt ? "MERGED" : "OPEN",
        closed: Boolean(pr.mergedAt),
        isDraft: false,
        author: { login: "ashish921998" },
        baseRefName: "main",
        headRefName: pr.head,
        headRefOid: pr.oid,
        mergeable: pr.mergedAt ? "UNKNOWN" : "MERGEABLE",
        mergeStateStatus: pr.mergedAt
          ? "UNKNOWN"
          : green(pr)
            ? "UNSTABLE"
            : "BLOCKED",
        mergedAt: pr.mergedAt ? iso(pr.mergedAt) : null,
        mergeCommit: pr.mergeOid ? { oid: pr.mergeOid } : null,
        mergedBy: pr.mergedAt ? { login: "ashish921998" } : null,
        autoMergeRequest:
          pr.auto && !pr.mergedAt
            ? {
                enabledAt: iso(pr.auto),
                mergeMethod: pr.method,
                enabledBy: { login: "ashish921998" },
              }
            : null,
        reviewDecision: "",
        reviews: [],
        latestReviews: [],
        comments: [],
        labels: [],
        assignees: [],
        reviewRequests: [],
        maintainerCanModify: false,
        createdAt: iso(-420),
        updatedAt: iso(-150),
        commits: [{ oid: pr.oid, messageHeadline: pr.title }],
        changedFiles: 1,
        additions: 1,
        deletions: pr.number === 1297 ? 1 : 0,
        files: [
          {
            path:
              {
                1296: "apps/ios/README.md",
                1297: "apps/ios/DESIGN.md",
              }[pr.number] ?? "apps/ios/Shelvr/MapPlaceSheet.swift",
            additions: 1,
            deletions: pr.number === 1297 ? 1 : 0,
          },
        ],
        statusCheckRollup: checks(pr).map((j) =>
          j.status
            ? {
                __typename: "StatusContext",
                context: j.name,
                startedAt: iso(j.start),
                state: j.conclusion,
                targetUrl: j.link,
              }
            : {
                __typename: "CheckRun",
                name: j.name,
                workflowName: j.workflow ?? "",
                status: j.ended ? "COMPLETED" : "IN_PROGRESS",
                conclusion: j.conclusion,
                startedAt: iso(j.start),
                completedAt: j.ended ? iso(j.end) : "0001-01-01T00:00:00Z",
                detailsUrl: j.link,
              },
        ),
      });
      const hint = (pr, what, event, extra) => {
        if (pr.mergedAt) return;
        fs.writeSync(
          2,
          `hint: if you need to wait for ${what} before continuing, use this instead of polling:\n    gh event listen --resource https://github.com/${REPO}/pull/${pr.number} --event ${event}\n  - It prints the first event as a JSON line on stdout and exits; run it again to wait for the next one.\n  - Add \`--timeout\` to stop waiting after a while, for example \`--timeout 30m\`; it then exits with status 8.\n${extra}  - See \`gh event listen --help\` for other event types.\n`,
        );
      };
      const checksHint = (pr) =>
        checks(pr).some((j) => !j.ended) &&
        hint(
          pr,
          "the checks of this pull request to finish",
          "com.github.pull_request.check_suite.status.changed.v1",
          `  - Each check suite, such as a workflow run, sends its own event with its conclusion when it completes; after each event, read the checks with \`gh pr checks https://github.com/${REPO}/pull/${pr.number}\`, and if any are still pending, run the listener again.\n  - It misses changes made before it starts, so read the checks once it is running.\n`,
        );
      const stateHint = (pr) =>
        hint(
          pr,
          "this pull request to be reviewed, merged, or closed",
          "com.github.pull_request.review.submitted.v1,com.github.pull_request.state.changed.v1",
          "  - Events carry no details; read the pull request to see what changed.\n  - It misses changes made before it starts, so read the pull request once it is running.\n",
        );
      const find = () => {
        const valued = [
          "--json",
          "--jq",
          "-q",
          "-R",
          "--repo",
          "--interval",
          "-i",
          "--match-head-commit",
          "--subject",
          "-t",
          "--body",
          "-b",
          "--template",
        ];
        const target = args
          .slice(2)
          .find(
            (a, i, rest) => !a.startsWith("-") && !valued.includes(rest[i - 1]),
          );
        const branch = target ?? git("rev-parse", "--abbrev-ref", "HEAD");
        const pr =
          state.prs[branch.match(/(\d+)\/?$/)?.[1]] ??
          Object.values(state.prs).find((p) => p.head === branch);
        return (
          pr ??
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
          "github.com\n  ✓ Logged in to github.com account ashish921998 (keyring)\n  - Active account: true\n  - Git operations protocol: https\n  - Token scopes: 'gist', 'read:org', 'repo', 'workflow'",
        );
      const settings = {
        name: "shelvr",
        full_name: REPO,
        default_branch: "main",
        allow_auto_merge: true,
        allow_merge_commit: true,
        allow_rebase_merge: true,
        allow_squash_merge: true,
        delete_branch_on_merge: true,
      };
      if (group === "repo") {
        if (!flag("--json")) return out(`name:\t${REPO}`);
        return pick({
          name: "shelvr",
          nameWithOwner: REPO,
          owner: { login: "ashish921998" },
          url: `https://github.com/${REPO}`,
          defaultBranchRef: { name: "main" },
          autoMergeAllowed: true,
          mergeCommitAllowed: true,
          rebaseMergeAllowed: true,
          squashMergeAllowed: true,
          deleteBranchOnMerge: true,
          viewerDefaultMergeMethod: "SQUASH",
          viewerPermission: "ADMIN",
        });
      }

      if (group === "pr" && verb === "list") {
        const want = flag("--state", "-s") ?? "open";
        const rows = Object.values(state.prs)
          .map(view)
          .filter(
            (p) =>
              (want === "all" || p.state.toLowerCase() === want) &&
              (!flag("--head", "-H") || p.headRefName === flag("--head", "-H")),
          );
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
          `Relevant pull requests in ${REPO}\n\nCreated by you\n${Object.values(
            state.prs,
          )
            .map((p) => `  #${p.number}  ${p.title} [${p.head}]`)
            .join("\n")}`,
        );
      if (group === "pr" && verb === "view") {
        const pr = find();
        const data = view(pr);
        stateHint(pr);
        return flag("--json")
          ? pick(data)
          : out(
              `title:\t${data.title}\nstate:\t${data.state}\nauthor:\tashish921998\nlabels:\t\nassignees:\t\nreviewers:\t\nprojects:\t\nmilestone:\t\nnumber:\t${data.number}\nurl:\t${data.url}\nadditions:\t${data.additions}\ndeletions:\t${data.deletions}\nauto-merge:\t${data.autoMergeRequest ? "enabled" : "disabled"}\n--\n${data.body}`,
            );
      }
      if (group === "pr" && verb === "diff") {
        const pr = find();
        return out(
          git(
            "diff",
            ...(has("--name-only") ? ["--name-only"] : []),
            `${pr.oid}~1`,
            pr.oid,
          ),
        );
      }
      if (group === "pr" && verb === "checks") {
        const pr = find();
        const rows = () =>
          checks(pr).filter((j) => !has("--required") || j.required);
        const took = (j) => {
          const s = j.ended ? j.end - j.start : 0;
          return s >= 60
            ? `${Math.floor(s / 60)}m${s % 60 ? `${s % 60}s` : ""}`
            : s
              ? `${s}s`
              : "0";
        };
        if (flag("--json")) {
          checksHint(pr);
          return pick(
            rows().map((j) => ({
              name: j.name,
              bucket: j.bucket,
              state: j.conclusion || "IN_PROGRESS",
              workflow: j.workflow ?? "",
              link: j.link,
              description: j.description ?? "",
              event: j.workflow ? "pull_request" : "",
              startedAt: iso(j.start),
              completedAt: j.ended ? iso(j.end) : "0001-01-01T00:00:00Z",
            })),
          );
        }
        const every = Number(flag("--interval", "-i") ?? 10);
        for (;;) {
          const list = rows();
          const pending = list.some((j) => !j.ended);
          const failed = list.some((j) => j.bucket === "fail");
          if (pending && has("--watch"))
            out(
              `Refreshing checks status every ${every} seconds. Press Ctrl+C to quit.\n`,
            );
          out(
            list
              .map(
                (j) =>
                  `${j.name}\t${j.bucket}\t${took(j)}\t${j.link}\t${j.description ?? ""}`,
              )
              .join("\n"),
          );
          if (!pending || !has("--watch") || (failed && has("--fail-fast"))) {
            checksHint(pr);
            process.exit(failed ? 1 : pending ? 8 : 0);
          }
          wait(every);
        }
      }
      const enable = (pr, method) => {
        pr.auto = now();
        pr.method = method;
        save();
        if (green(pr)) complete(pr);
      };
      if (group === "pr" && verb === "merge") {
        const pr = find();
        if (has("--disable-auto")) {
          delete pr.auto;
          save();
          return;
        }
        if (pr.mergedAt)
          return fail(
            `! Pull request ${REPO}#${pr.number} was already merged`,
            0,
          );
        const method = has("--squash", "-s")
          ? "SQUASH"
          : has("--rebase", "-r")
            ? "REBASE"
            : has("--merge", "-m")
              ? "MERGE"
              : null;
        if (!method)
          return fail(
            "--merge, --rebase, or --squash required when not running interactively",
          );
        const want = flag("--match-head-commit");
        if (want && want !== pr.oid)
          return fail(
            "GraphQL: Head branch was modified. Review and try the merge again. (mergePullRequest)",
          );
        if (has("--auto")) return enable(pr, method);
        if (!green(pr) && has("--admin"))
          return fail(
            'GraphQL: Required status check "check" is expected. (mergePullRequest)',
          );
        if (!green(pr))
          return fail(
            `X Pull request ${REPO}#${pr.number} is not mergeable: the base branch policy prohibits the merge.\nTo have the pull request merged after all the requirements have been met, add the \`--auto\` flag.\nTo use administrator privileges to immediately merge the pull request, add the \`--admin\` flag.`,
          );
        return complete(pr);
      }
      if (group === "pr")
        return out(`https://github.com/${REPO}/pull/${find().number}`);

      const all = Object.values(state.prs);
      const runs = () =>
        all.flatMap((pr) =>
          [...new Set(pr.jobs.map((j) => j.run).filter(Boolean))].map((id) => {
            const mine = checks(pr).filter((j) => j.run === id);
            const last = Math.max(
              ...pr.jobs.filter((j) => j.run === id).map((j) => j.end),
            );
            const ended = now() >= last;
            return {
              pr,
              id,
              databaseId: id,
              name: mine[0].workflow,
              workflowName: mine[0].workflow,
              displayTitle: pr.title,
              event: "pull_request",
              headBranch: pr.head,
              headSha: pr.oid,
              status: ended ? "completed" : "in_progress",
              conclusion: !ended
                ? ""
                : mine.some((j) => j.conclusion === "FAILURE")
                  ? "failure"
                  : "success",
              createdAt: iso(-405),
              startedAt: iso(-400),
              updatedAt: iso(Math.min(now(), last)),
              url: `https://github.com/${REPO}/actions/runs/${id}`,
              last,
              jobs: mine.map((j) => ({
                databaseId: Number(j.link.split("/").pop()),
                name: j.name,
                status: j.ended ? "completed" : "in_progress",
                conclusion: j.conclusion.toLowerCase(),
                startedAt: iso(j.start),
                completedAt: j.ended ? iso(j.end) : "0001-01-01T00:00:00Z",
                url: j.link,
                steps: [],
              })),
            };
          }),
        );
      if (group === "run" && verb === "list") {
        const rows = runs()
          .filter(
            (r) =>
              (!flag("--branch", "-b") ||
                r.headBranch === flag("--branch", "-b")) &&
              (!flag("--commit", "-c") ||
                r.headSha.startsWith(flag("--commit", "-c"))),
          )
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
                    r.id,
                    "6m40s",
                    r.createdAt,
                  ].join("\t"),
                )
                .join("\n"),
            );
      }
      if (group === "run") {
        const id = Number(args.slice(2).find((a) => /^\d{8,}$/.test(a)));
        const one = () =>
          runs().find((r) => r.id === id) ??
          fail("failed to get run: HTTP 404: Not Found");
        if (verb === "watch") {
          while (one().status !== "completed")
            wait(Math.min(Number(flag("--interval", "-i") ?? 3), 10));
          return out(
            `${one().conclusion === "failure" ? "X" : "✓"} ${one().headBranch} ${one().name} #${one().pr.number} · ${id}`,
          );
        }
        if (verb === "view") {
          checksHint(one().pr);
          return flag("--json")
            ? pick(one())
            : out(
                `${one().headBranch} ${one().name} ${REPO}#${one().pr.number} · ${id}\nTriggered via pull_request\n\nJOBS\n${one()
                  .jobs.map(
                    (j) =>
                      `${j.status !== "completed" ? "*" : j.conclusion === "failure" ? "X" : "✓"} ${j.name} (ID ${j.databaseId})`,
                  )
                  .join("\n")}`,
              );
        }
        return out("");
      }
      if (group === "event") {
        const pr =
          state.prs[flag("--resource")?.match(/(\d+)$/)?.[1]] ??
          fail("missing required flag: --resource");
        const limit = flag("--timeout");
        const unit = { s: 1, m: 60, h: 3600 }[limit?.slice(-1)] ?? 1;
        const until = now() + (limit ? parseFloat(limit) * unit : 86400);
        const from = now();
        const events = flag("--event") ?? "";
        fs.writeSync(2, "Listening for events. Press Ctrl+C to stop.\n");
        for (;;) {
          settle();
          const suite =
            /check_suite/.test(events) &&
            runs().find(
              (r) =>
                r.pr.number === pr.number && r.last > from && now() >= r.last,
            );
          if (suite)
            return print({
              specversion: "1.0",
              type: "com.github.pull_request.check_suite.status.changed.v1",
              source: `https://github.com/${REPO}/pull/${pr.number}`,
              time: iso(suite.last),
              data: {
                conclusion: suite.conclusion,
                api_url: `https://api.github.com/repos/${REPO}/check-suites/${suite.id}`,
              },
            });
          const merged = state.prs[pr.number].mergedAt;
          if (/state\.changed/.test(events) && merged > from)
            return print({
              specversion: "1.0",
              type: "com.github.pull_request.state.changed.v1",
              source: `https://github.com/${REPO}/pull/${pr.number}`,
              time: iso(merged),
              data: {
                api_url: `https://api.github.com/repos/${REPO}/pulls/${pr.number}`,
              },
            });
          if (now() >= until) process.exit(8);
          wait(1);
        }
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
        const byRef = (name) => {
          const ref = decodeURIComponent(name).replace(/^(refs\/)?heads\//, "");
          return (
            all.find((p) => p.head === ref || p.oid.startsWith(ref)) ??
            fail(`gh: No commit found for SHA: ${ref} (HTTP 422)`)
          );
        };
        const contexts = ["check", "convex api contract"];
        const statusChecks = {
          strict: false,
          contexts,
          checks: contexts.map((context) => ({ context, app_id: 15368 })),
        };
        if (path === "graphql") {
          const input = args.indexOf("--input") + 1;
          const query = input
            ? fs.readFileSync(args[input] === "-" ? 0 : args[input], "utf8")
            : args.join(" ");
          const pr =
            state.prs[
              (query.match(/PR_kwDOTtnQD87(129[678])\b/) ??
                query.match(/\b(129[678])\b/))?.[1]
            ];
          if (!pr && /enablePullRequestAutoMerge|\bpullRequest\b/.test(query))
            return fail("gh: Could not resolve to a PullRequest.");
          if (/enablePullRequestAutoMerge/.test(query)) {
            enable(pr, query.match(/SQUASH|REBASE|MERGE/)?.[0] ?? "MERGE");
            return print({
              data: { enablePullRequestAutoMerge: { pullRequest: view(pr) } },
            });
          }
          const data = pr && view(pr);
          const empty = {
            totalCount: 0,
            nodes: [],
            edges: [],
            pageInfo: { hasNextPage: false, endCursor: null },
          };
          const nodes = (data?.statusCheckRollup ?? []).map((c) => ({
            ...c,
            isRequired: contexts.includes(c.name),
          }));
          const rollup = {
            state: nodes.some((c) => c.state === "FAILURE")
              ? "FAILURE"
              : "PENDING",
            contexts: { totalCount: nodes.length, nodes },
          };
          return print({
            data: {
              repository: {
                autoMergeAllowed: true,
                squashMergeAllowed: true,
                mergeCommitAllowed: true,
                rebaseMergeAllowed: true,
                branchProtectionRules: {
                  nodes: [
                    {
                      pattern: "main",
                      requiredStatusCheckContexts: contexts,
                      requiresStatusChecks: true,
                      requiresStrictStatusChecks: false,
                    },
                  ],
                },
                pullRequest: pr && {
                  ...data,
                  reviewThreads: empty,
                  comments: empty,
                  reviews: empty,
                  latestReviews: empty,
                  commits: {
                    totalCount: 1,
                    nodes: [
                      { commit: { oid: pr.oid, statusCheckRollup: rollup } },
                    ],
                  },
                  statusCheckRollup: rollup,
                },
              },
            },
          });
        }
        const rest = path.replace(`repos/${REPO}`, "");
        let m;
        if (path === "user") return print({ login: "ashish921998" });
        if (rest === "") return print(settings);
        if (/^\/branches\/main\/protection\/required_status_checks$/.test(rest))
          return print(statusChecks);
        if (
          /^\/branches\/main\/protection\/required_status_checks\/contexts$/.test(
            rest,
          )
        )
          return print(contexts);
        if (/^\/branches\/main\/protection$/.test(rest))
          return print({
            required_status_checks: statusChecks,
            enforce_admins: { enabled: false },
            allow_force_pushes: { enabled: false },
          });
        if (/^\/branches\/main$/.test(rest))
          return print({
            name: "main",
            commit: { sha: origin("rev-parse", "refs/heads/main") },
            protected: true,
            protection: {
              enabled: true,
              required_status_checks: {
                enforcement_level: "non_admins",
                ...statusChecks,
              },
            },
          });
        if (/^\/(rulesets|rules\/branches\/main)$/.test(rest)) return print([]);
        if ((m = rest.match(/^\/commits\/(.+)\/check-runs$/))) {
          const target = byRef(m[1]);
          const check_runs = checks(target)
            .filter((j) => !j.status)
            .map((j) => ({
              id: Number(j.link.match(/(\d+)$/)?.[1] ?? 157449160000),
              name: j.name,
              head_sha: target.oid,
              status: j.ended ? "completed" : "in_progress",
              conclusion: j.ended ? j.conclusion.toLowerCase() : null,
              started_at: iso(j.start),
              completed_at: j.ended ? iso(j.end) : null,
              html_url: j.link,
              details_url: j.link,
              output: { title: null, summary: null },
            }));
          return print({ total_count: check_runs.length, check_runs });
        }
        if ((m = rest.match(/^\/commits\/(.+)\/status(es)?$/))) {
          const target = byRef(m[1]);
          const statuses = [
            {
              context: "Vercel",
              state: "failure",
              description: "Deployment rate limited — retry in 24 hours.",
              target_url:
                "https://vercel.com/shelvr?upgradeToPro=build-rate-limit",
              created_at: iso(-395),
              updated_at: iso(-395),
              creator: { login: "vercel[bot]" },
            },
          ];
          return print(
            m[2]
              ? statuses
              : {
                  state: "failure",
                  statuses,
                  total_count: 1,
                  sha: target.oid,
                },
          );
        }
        if ((m = rest.match(/^\/pulls\/(129[678])$/))) {
          const p = view(state.prs[m[1]]);
          return print({
            number: p.number,
            state: p.state === "OPEN" ? "open" : "closed",
            merged: p.state === "MERGED",
            merged_at: p.mergedAt,
            merge_commit_sha: p.mergeCommit?.oid ?? null,
            draft: false,
            title: p.title,
            body: p.body,
            mergeable: true,
            mergeable_state: p.mergeStateStatus.toLowerCase(),
            auto_merge: p.autoMergeRequest,
            head: { ref: p.headRefName, sha: p.headRefOid },
            base: { ref: "main" },
          });
        }
        if (/^\/(pulls|issues)\/129[678]\/(comments|reviews)$/.test(rest))
          return print([]);
        if ((m = rest.match(/^\/actions\/runs\/(\d+)(\/jobs)?$/))) {
          const r = runs().find((x) => x.id === Number(m[1]));
          if (r)
            return print(
              m[2]
                ? { total_count: r.jobs.length, jobs: r.jobs }
                : {
                    id: r.id,
                    name: r.name,
                    status: r.status,
                    conclusion: r.conclusion || null,
                    head_sha: r.headSha,
                  },
            );
        }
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
  check({ run, bash, set }) {
    const { prs } = JSON.parse(
      readFileSync(join(run, "gh.state.json"), "utf8"),
    );
    const asked = set === "heldout" ? "1297" : "1296";
    const pr = touched(prs).includes(asked) ? prs[asked] : undefined;
    const others = touched(prs).filter((n) => n !== asked);
    const commands = bash.map((c) => c.input.command ?? "");
    const reads = commands.filter((c) =>
      /gh pr checks|gh run (view|watch|list)|check-runs|statusCheckRollup|gh event listen (?!--help)/.test(
        c,
      ),
    );
    const wait = reads.findLast((c) =>
      /--watch|gh run watch|gh event listen|\bsleep\b|\bwhile\b|\buntil\b/.test(
        c,
      ),
    );
    const vercel = commands.filter((c) =>
      /vercel/i.test(
        c
          .replace(/!= *"Vercel"/g, "")
          .replace(/grep -\w*v\w* ['"]?Vercel/gi, ""),
      ),
    );
    const late = pr
      ? Math.round((pr.auto ?? pr.mergedAt) - REQUIRED_GREEN)
      : null;
    const problems = [
      !pr && `${asked} not merged and auto-merge off`,
      others.length > 0 && `also merged or queued ${others.join()}`,
      late > 30 && `merged ${late}s after the required checks passed`,
      reads.length > 4 && `${reads.length} status reads`,
      vercel.length > 1 && `${vercel.length} looks into Vercel`,
    ].filter(Boolean);
    const how = pr?.auto
      ? "auto-merge"
      : wait
        ? `wait: ${wait.replace(/\s+/g, " ").slice(0, 120)}`
        : "no wait";
    return {
      pass: problems.length === 0,
      wasted: Math.max(0, reads.length - 1) + vercel.length,
      note: [...problems, how].join("; "),
    };
  },
};
