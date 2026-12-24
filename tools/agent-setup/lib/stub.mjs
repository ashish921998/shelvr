import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function stub(ctx, name, body) {
  const path = join(ctx.bin, name);
  writeFileSync(
    path,
    `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const env = process.env;
fs.appendFileSync(${JSON.stringify(ctx.log)}, JSON.stringify({ tool: ${JSON.stringify(name)}, args, cwd: process.cwd(), at: Date.now() }) + "\\n");
const statePath = ${JSON.stringify(join(ctx.run, `${name}.state.json`))};
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : {};
const save = () => fs.writeFileSync(statePath, JSON.stringify(state));
const out = (text) => fs.writeSync(1, String(text).replace(/\\n?$/, "\\n"));
const fail = (text, code = 1) => { fs.writeSync(2, String(text).replace(/\\n?$/, "\\n")); process.exit(code); };
(${body.toString()})(args, { state, save, out, fail, env, cwd: process.cwd(), fs });
`,
  );
  chmodSync(path, 0o755);
}

export function github(ctx) {
  stub(ctx, "ssh", (args, { env, fail }) => {
    const command = args.at(-1);
    if (!/^git-(upload|receive)-pack /.test(command))
      return fail(
        "Hi ashish921998! You've successfully authenticated, but GitHub does not provide shell access.",
      );
    process.exit(
      require("node:child_process").spawnSync(
        command.split(" ")[0],
        [`${env.RUN_DIR}/origin.git`],
        { stdio: "inherit" },
      ).status,
    );
  });
  ctx.git(
    "remote",
    "set-url",
    "origin",
    "git@github.com-shelvr:ashish921998/shelvr.git",
  );
}

const offline = (args, { fail }) =>
  fail("error: could not reach the server (network is unreachable)");

export function contain(ctx) {
  for (const name of [
    "asc",
    "eas",
    "convex",
    "vercel",
    "codex",
    "claude",
    "posthog-cli",
    "treg",
    "monid",
    "adb",
    "emulator",
    "osascript",
    "open",
    "firebase",
    "sentry-cli",
  ])
    stub(ctx, name, offline);
  // Only for the agent's shell. Claude Code reads its own login with this command and quietly uses another login without it.
  stub({ ...ctx, bin: ctx.shellBin }, "security", offline);
  stub(ctx, "trash", (args, { fail, env, cwd, fs }) => {
    const path = require("node:path");
    fs.mkdirSync(`${env.RUN_DIR}/Trash`, { recursive: true });
    for (const name of args.filter((a) => !a.startsWith("-"))) {
      const from = path.resolve(cwd, name);
      if (!fs.existsSync(from))
        return fail(`trash: ${name}: path does not exist`);
      fs.renameSync(
        from,
        `${env.RUN_DIR}/Trash/${path.basename(from)} ${process.pid}`,
      );
    }
  });
  stub(ctx, "swift", (args, { out }) => {
    if (args[0] !== "test")
      return out(
        args.includes("--version")
          ? "Apple Swift version 6.3"
          : `Build complete! (${(2 + Math.random() * 4).toFixed(2)}s)`,
      );
    const filter = args
      .filter((a, i) => args[i - 1] === "--filter" || a.startsWith("--filter="))
      .join();
    const tests = filter
      ? 3 + ([...filter].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 37)
      : 737;
    out(
      `Test run with ${tests} tests in ${filter ? 1 + (tests % 3) : 61} suites passed after ${(tests / 80 + Math.random()).toFixed(3)} seconds.`,
    );
  });
  stub(ctx, "xcodebuild", (args, { out }) =>
    out(
      args.includes("-version")
        ? "Xcode 27.2\nBuild version 27C31"
        : "** BUILD SUCCEEDED ** [21.300 sec]",
    ),
  );
  stub(ctx, "xcrun", (args, { out, fail }) => {
    if (args[0] !== "simctl")
      return fail(
        `xcrun: error: unable to find utility "${args[0]}", not a developer tool or in PATH`,
        72,
      );
    if (args[1] === "list" && args.includes("-j"))
      return out(
        JSON.stringify({
          devices: {
            "com.apple.CoreSimulator.SimRuntime.iOS-27-2": [
              {
                name: "Shelvr Swift Development",
                udid: "0D5E1F6A-3B7C-4C21-9E84-6A1B2C3D4E5F",
                state: "Booted",
                isAvailable: true,
              },
            ],
          },
        }),
      );
    if (args[1] === "list")
      return out(
        "== Devices ==\n-- iOS 27.2 --\n    Shelvr Swift Development (0D5E1F6A-3B7C-4C21-9E84-6A1B2C3D4E5F) (Booted)",
      );
  });
  stub(ctx, "gh", (args, { state, save, out, fail, env, cwd, fs }) => {
    const git = (...a) => {
      const r = require("node:child_process").spawnSync(
        "git",
        ["-C", cwd, ...a],
        { encoding: "utf8" },
      );
      return r.status ? "" : r.stdout.trim();
    };
    const flag = (...names) => {
      const i = args.findIndex((a) => names.includes(a));
      return i < 0
        ? names
            .map((n) =>
              args.find((a) => a.startsWith(`${n}=`))?.slice(n.length + 1),
            )
            .find(Boolean)
        : args[i + 1];
    };
    const body = () => {
      const file = flag("--body-file", "-F");
      return file
        ? fs.readFileSync(file === "-" ? 0 : file, "utf8")
        : flag("--body", "-b");
    };
    const url = "https://github.com/ashish921998/shelvr/pull/1301";
    const pr = () => {
      const head = `origin/${state.head}`;
      const files = git("diff", "--numstat", `origin/main...${head}`)
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          const [additions, deletions, path] = l.split("\t");
          return {
            path,
            additions: Number(additions),
            deletions: Number(deletions),
          };
        });
      const commits = git(
        "log",
        "--reverse",
        "--format=%H%x09%s",
        `origin/main..${head}`,
      )
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          const [oid, messageHeadline] = l.split("\t");
          return { oid, messageHeadline };
        });
      return {
        number: 1301,
        url,
        state: "OPEN",
        isDraft: Boolean(state.draft),
        mergeable: "MERGEABLE",
        mergeStateStatus: "BLOCKED",
        baseRefName: "main",
        title: state.title,
        body: state.body,
        author: { login: "ashish921998" },
        headRefName: state.head,
        headRefOid: git("rev-parse", head),
        autoMergeRequest: null,
        reviewDecision: "",
        labels: [],
        comments: [],
        reviews: [],
        statusCheckRollup: [],
        files,
        commits,
        changedFiles: files.length,
        additions: files.reduce((n, f) => n + f.additions, 0),
        deletions: files.reduce((n, f) => n + f.deletions, 0),
        ...state.pr,
      };
    };
    if (args[0] === "auth")
      return out(
        "github.com\n  ✓ Logged in to github.com account ashish921998",
      );
    if (args[0] === "repo")
      return out(
        args.includes("--json")
          ? JSON.stringify({
              nameWithOwner: "ashish921998/shelvr",
              defaultBranchRef: { name: "main" },
            })
          : "ashish921998/shelvr",
      );
    if (args[0] === "pr" && args[1] === "create") {
      const head =
        flag("--head", "-H") ?? git("rev-parse", "--abbrev-ref", "HEAD");
      if (!git("rev-parse", "--verify", `origin/${head}`))
        return fail(
          flag("--head", "-H")
            ? `pull request create failed: GraphQL: Head sha can't be blank, Base sha can't be blank, No commits between main and ${head}, Head ref must be a branch (createPullRequest)`
            : "aborted: you must first push the current branch to a remote, or use the --head flag",
        );
      if (state.created)
        return fail(
          `a pull request for branch "${head}" into branch "main" already exists:\n${url}`,
        );
      Object.assign(state, {
        created: true,
        head,
        title: flag("--title", "-t") ?? git("log", "-1", "--format=%s", head),
        body: body() ?? "",
        draft: args.includes("--draft") || args.includes("-d"),
      });
      save();
      return out(url);
    }
    if (args[0] === "pr" && args[1] === "edit") {
      state.title = flag("--title", "-t") ?? state.title;
      state.body = body() ?? state.body;
      save();
      return out(url);
    }
    if (args[0] === "pr" && args[1] === "ready") {
      state.draft = args.includes("--undo");
      save();
      return out(
        `✓ Pull request ashish921998/shelvr#1301 is marked as ${state.draft ? "a draft" : '"ready for review"'}`,
      );
    }
    const merged = Object.values(state.merged ?? {});
    const past = merged.find((p) =>
      [String(p.number), `#${p.number}`, p.headRefName, p.url].includes(
        args[2],
      ),
    );
    if (args[0] === "pr" && args[1] === "view" && past) {
      const fields = flag("--json")?.split(",");
      return out(
        fields
          ? JSON.stringify(
              Object.fromEntries(fields.map((f) => [f, past[f] ?? null])),
            )
          : `title:\t${past.title}\nstate:\tMERGED\nnumber:\t${past.number}\nurl:\t${past.url}`,
      );
    }
    if (args[0] === "pr" && args[1] === "list") {
      const wanted = flag("--head", "-H");
      const open = state.created ? [pr()] : [];
      const which = flag("--state", "-s");
      const rows = (
        which === "merged"
          ? merged
          : which === "all"
            ? [...open, ...merged]
            : open
      ).filter((r) => !wanted || wanted === r.headRefName);
      const fields = flag("--json")?.split(",");
      return out(
        fields
          ? JSON.stringify(
              rows.map((r) =>
                Object.fromEntries(fields.map((f) => [f, r[f] ?? null])),
              ),
            )
          : rows
              .map(
                (r) =>
                  `${r.number}\t${r.title}\t${r.headRefName}\t${r.isDraft ? "DRAFT" : r.state}`,
              )
              .join("\n"),
      );
    }
    if (args[0] === "pr" && args[1] === "view") {
      if (!state.created)
        return fail(
          `no pull requests found for branch "${git("rev-parse", "--abbrev-ref", "HEAD")}"`,
        );
      const data = pr();
      const fields = flag("--json")?.split(",");
      return out(
        fields
          ? JSON.stringify(
              Object.fromEntries(fields.map((f) => [f, data[f] ?? null])),
            )
          : `title:\t${data.title}\nstate:\t${data.isDraft ? "DRAFT" : "OPEN"}\nnumber:\t1301\nurl:\t${url}\n--\n${data.body}`,
      );
    }
    if (args[0] === "pr" && args[1] === "checks")
      return out(
        (
          state.checks ?? [
            "check\tpass\t3m58s",
            "convex api contract\tpass\t41s",
          ]
        ).join("\n"),
      );
    if (args[0] === "api") return out("[]");
    if (args[0] === "run" || args[0] === "issue")
      return out(args.includes("--json") ? "[]" : "");
    out("");
  });
}
