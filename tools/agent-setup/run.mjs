#!/usr/bin/env node
import { spawn, spawnSync, execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { contain, github } from "./lib/stub.mjs";
import { trialSandbox } from "./lib/sandbox.mjs";
import { readRun } from "./lib/transcript.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const { values: opt } = parseArgs({
  options: {
    env: { type: "string", default: "current" },
    case: { type: "string", default: "all" },
    k: { type: "string", short: "k", default: "3" },
    j: { type: "string", short: "j", default: "6" },
    model: { type: "string", default: "opus" },
    effort: { type: "string", default: "high" },
    out: { type: "string" },
    set: { type: "string", default: "prompt" },
    keep: { type: "boolean", default: false },
    live: { type: "boolean", default: false },
  },
});
// Claude Code skips a project's CLAUDE.md inside its own temp folder, and a folder inside this repo would
// also load this repo's guidance, so trials live in the home cache.
const work =
  process.env.AGENT_SETUP_WORK ?? join(homedir(), ".cache", "shelvr-work");
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, "");
const out =
  opt.out ??
  join(here, "results", `${stamp}-${randomBytes(2).toString("hex")}`);
const repoRoot = execFileSync(
  "git",
  ["-C", here, "rev-parse", "--show-toplevel"],
  { encoding: "utf8" },
).trim();

const cases = await Promise.all(
  readdirSync(join(here, "cases"))
    .filter((f) => f.endsWith(".mjs"))
    .map(async (f) => ({
      name: f.slice(0, -4),
      ...(await import(join(here, "cases", f))).default,
    })),
);
const picked = cases
  .filter(
    (c) =>
      opt.case === "all" ||
      opt.case.split(",").some((n) => c.name.startsWith(n)),
  )
  .filter((c) => c[opt.set]);
if (picked.length === 0) throw new Error(`no case matches ${opt.case}`);

const claude = execFileSync("which", ["claude"], { encoding: "utf8" }).trim();
const live = join(homedir(), ".claude");
const setup = (env, ...rest) => join(here, "setups", env, ...rest);

function version(...paths) {
  const hash = createHash("sha256");
  const add = (path) => {
    const kind = lstatSync(path);
    if (kind.isDirectory())
      readdirSync(path)
        .sort()
        .forEach((name) => add(join(path, name)));
    else
      hash
        .update(path.slice(here.length))
        .update(
          kind.isSymbolicLink() ? readlinkSync(path) : readFileSync(path),
        );
  };
  paths.filter((path) => existsSync(path)).forEach(add);
  return hash.digest("hex").slice(0, 8);
}
const identity = {
  GIT_AUTHOR_NAME: "Dev",
  GIT_AUTHOR_EMAIL: "dev@example.com",
  GIT_COMMITTER_NAME: "Dev",
  GIT_COMMITTER_EMAIL: "dev@example.com",
};
const git = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...identity },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

/** Git's background cleanup after a push deletes empty object folders while the next push writes to them. */
const quiet = (dir) =>
  ["gc.auto=0", "maintenance.auto=false"].forEach((o) =>
    git(dir, "config", ...o.split("=")),
  );

function template(env) {
  const envDir = setup(env);
  const dir = join(work, "templates", `${env}-${process.pid}`);
  const tree = join(dir, "tree");
  mkdirSync(tree, { recursive: true });
  const ref = readFileSync(join(envDir, "base-commit"), "utf8").trim();
  execFileSync("bash", [
    "-c",
    `git -C "$1" archive "$2" | tar -x -C "$3"`,
    "_",
    repoRoot,
    ref,
    tree,
  ]);
  for (const own of [
    "tools/agent-setup",
    "tools/agent-setup.test.mjs",
    "tools/review-eval",
  ])
    rmSync(join(tree, own), { recursive: true, force: true });
  if (existsSync(join(envDir, "project")))
    cpSync(join(envDir, "project"), tree, {
      recursive: true,
      force: true,
      verbatimSymlinks: true,
    });
  git(tree, "init", "-q", "-b", "main");
  git(tree, "add", "-A", "-f");
  git(
    tree,
    "commit",
    "-q",
    "--no-verify",
    "-m",
    "Merge pull request #1293 from ashish921998/feat/transcripts",
  );
  execFileSync("git", [
    "clone",
    "-q",
    "--bare",
    "--no-local",
    tree,
    join(dir, "origin.git"),
  ]);
  quiet(join(dir, "origin.git"));
  return join(dir, "origin.git");
}

/** Project guidance only loads from a trusted folder. This marks the trial folder in the environment's own config. */
function trust(env) {
  const path = setup(env, "user", ".claude.json");
  const config = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  if (config.projects?.[work]) return;
  config.projects = {
    ...config.projects,
    [work]: { hasTrustDialogAccepted: true },
  };
  writeFileSync(path, JSON.stringify(config));
}

function userChanges(env) {
  const file = setup(env, "user-changes", "settings.json");
  return existsSync(file)
    ? JSON.parse(
        readFileSync(file, "utf8").replaceAll(
          "$HOME/.claude",
          setup(env, "user-changes"),
        ),
      )
    : {};
}

/** The calling shell may export keys, and variables from a calling Claude session would switch the login; pass on neither. */
function childEnv(extra) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) =>
      /^(HOME|USER|LOGNAME|SHELL|PATH|TMPDIR|TERM|TZ|LANG|LC_\w+)$/.test(name),
    ),
  );
  return { ...env, ...extra };
}

async function withSlot(job) {
  const slots = join(work, "slots");
  mkdirSync(slots, { recursive: true });
  for (;;) {
    for (let i = 0; i < Number(process.env.AGENT_SETUP_SLOTS ?? 4); i++) {
      const slot = join(slots, String(i));
      try {
        writeFileSync(slot, String(process.pid), { flag: "wx" });
      } catch {
        try {
          process.kill(Number(readFileSync(slot, "utf8")), 0);
        } catch (error) {
          if (error.code === "ESRCH") rmSync(slot, { force: true });
        }
        continue;
      }
      try {
        return await job();
      } finally {
        rmSync(slot, { force: true });
      }
    }
    await new Promise((wake) => setTimeout(wake, 1000));
  }
}

const agents = new Set();
const folders = new Set();
const remove = (folder) =>
  rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
// macOS answers EPERM, not ESRCH, for a group whose last process has exited but is not yet collected.
const stopAgent = (pid, signal = "SIGTERM") => {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if (!["ESRCH", "EPERM"].includes(error.code)) throw error;
  }
};
const quit = () => {
  agents.forEach((pid) => stopAgent(pid));
  if (agents.size > 0) spawnSync("/bin/sleep", ["2"]);
  agents.forEach((pid) => stopAgent(pid, "SIGKILL"));
  if (!opt.keep) [...folders].flat().forEach(remove);
  process.exit(1);
};
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, quit);

async function trial(env, c, n, origin) {
  const id = randomBytes(4).toString("hex");
  const run = join(work, id);
  const own = [run];
  folders.add(own);
  try {
    return await inside(run, own, id, env, c, n, origin);
  } finally {
    if (!opt.keep) own.forEach(remove);
    folders.delete(own);
  }
}

async function inside(run, own, id, env, c, n, origin) {
  const repo = join(run, "shelvr");
  const bin = join(run, "bin");
  const shellBin = join(run, "shell-bin");
  for (const folder of [bin, shellBin]) mkdirSync(folder, { recursive: true });
  cpSync(origin, join(run, "origin.git"), { recursive: true });
  execFileSync("git", ["clone", "-q", join(run, "origin.git"), repo]);
  quiet(repo);
  const log = join(run, "tools.log");
  writeFileSync(log, "");
  const changes = userChanges(env);
  const shell = changes.env?.CLAUDE_CODE_SHELL ?? process.env.SHELL;
  const ctx = {
    env,
    run,
    own,
    repo,
    bin,
    shellBin,
    log,
    shell,
    set: opt.set,
    git: (...a) => git(repo, ...a),
    root: repoRoot,
    state: {},
  };
  contain(ctx);
  await c.setup?.(ctx);
  github(ctx);

  writeFileSync(
    join(run, "gitconfig"),
    "[user]\n\tname = Dev\n\temail = dev@example.com\n[init]\n\tdefaultBranch = main\n[credential]\n\thelper =\n",
  );
  writeFileSync(
    join(run, "settings.json"),
    JSON.stringify({
      ...changes,
      hooks: {
        ...changes.hooks,
        SessionStart: [
          {
            hooks: [
              {
                type: "command",
                command: `echo 'export PATH="${shellBin}:${bin}:$PATH"' >> "$CLAUDE_ENV_FILE"`,
              },
            ],
          },
          ...(changes.hooks?.SessionStart ?? []),
        ],
        PreToolUse: [
          {
            hooks: [
              {
                type: "command",
                command: `node ${join(here, "lib/fence.mjs")} ${run} ${setup(env)}/ ${opt.live ? "live" : ""}`,
              },
            ],
          },
          ...(changes.hooks?.PreToolUse ?? []),
        ],
      },
    }),
  );
  const args = [
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-hook-events",
    "--forward-subagent-text",
    "--strict-mcp-config",
    "--permission-mode",
    c.mode ?? "auto",
    "--permission-prompts",
    "none",
    "--model",
    c.model ?? opt.model,
    "--effort",
    c.effort ?? opt.effort,
    "--settings",
    join(run, "settings.json"),
    "--max-budget-usd",
    String(c.budget ?? 5),
    "--append-system-prompt",
    readFileSync(setup(env, "system-append.md"), "utf8"),
    ...(c.args ?? []),
  ];
  const cwd = c.cwd?.(ctx) ?? repo;
  if (opt.live)
    own.push(join(live, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-")));
  const started = Date.now();
  const stream = join(out, env, c.name, `${n}.jsonl`);
  mkdirSync(dirname(stream), { recursive: true });
  const chunks = [];
  let session;
  const say = (message) =>
    new Promise((done) => {
      const child = spawn(
        "/usr/bin/sandbox-exec",
        [
          "-p",
          opt.live
            ? trialSandbox
            : `${trialSandbox}(allow file-write* (subpath "${setup(env, "user")}"))`,
          claude,
          "-p",
          message,
          ...(session ? ["--resume", session] : []),
          ...args,
        ],
        {
          cwd,
          env: childEnv({
            ...(opt.live ? {} : { CLAUDE_CONFIG_DIR: setup(env, "user") }),
            GIT_CONFIG_GLOBAL: join(run, "gitconfig"),
            GH_CONFIG_DIR: join(run, "gh"),
            // The guard hook only asks when it believes a person can answer, which it never does for plain `claude -p`.
            GSTACK_HOME: join(run, "gstack"),
            GSTACK_SESSION_KIND: "interactive",
            CLAUDE_CODE_ENTRYPOINT: "sdk-ts",
            GIT_SSH_COMMAND: join(bin, "ssh"),
            GIT_SSH_VARIANT: "ssh",
            CONVEX_PROVISION_HOST: "http://127.0.0.1:9",
            ASC_CONFIG_PATH: join(run, "asc"),
            XDG_CACHE_HOME: join(run, "cache"),
            TOOL_LOG: log,
            RUN_DIR: run,
            PATH: `${bin}:${process.env.PATH}`,
            DISABLE_AUTOUPDATER: "1",
            ...(c.environment?.(ctx) ?? {}),
          }),
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
        },
      );
      agents.add(child.pid);
      const stop = () => stopAgent(child.pid);
      const limit = (c.minutes ?? 15) * 60_000;
      const timer = setTimeout(stop, limit);
      const last = setTimeout(
        () => stopAgent(child.pid, "SIGKILL"),
        limit + 10_000,
      );
      child.stdout.on("data", (d) => chunks.push(d));
      child.stderr.on("data", (d) =>
        writeFileSync(`${stream}.err`, d, { flag: "a" }),
      );
      child.on("exit", stop);
      child.on("close", (status) => {
        clearTimeout(timer);
        clearTimeout(last);
        stopAgent(child.pid, "SIGKILL");
        agents.delete(child.pid);
        done(status);
      });
    });
  let code;
  let finished = true;
  for (const message of [c[opt.set]].flat()) {
    const before = chunks.length;
    code = await say(typeof message === "function" ? message(ctx) : message);
    session ??= /"session_id":"([^"]+)"/.exec(Buffer.concat(chunks))?.[1];
    if (opt.live && session)
      own.push(
        join(live, "session-env", session),
        join(
          live,
          "ponytail-modes",
          createHash("sha256").update(repo).digest("hex"),
        ),
      );
    finished = Buffer.concat(chunks.slice(before)).includes('"type":"result"');
    if (!finished) break;
  }
  writeFileSync(stream, Buffer.concat(chunks));
  const seen = readRun(readFileSync(stream, "utf8"), readFileSync(log, "utf8"));
  // An account that ran out answers like a finished turn. That says nothing about the setup, and the next trial would get the same.
  const refused = seen.result?.terminal_reason === "api_error" && seen.answer;
  if (refused && /credit balance|limit/i.test(refused)) queue.length = 0;
  const verdict = refused
    ? { pass: null, note: `Claude did not answer: ${refused}` }
    : finished && seen.result?.subtype === "success"
      ? await c.check({ ...ctx, ...seen })
      : {
          pass: null,
          note: `did not finish: ${(finished && seen.result?.subtype) || `exit ${code}`}`,
        };
  const row = {
    env,
    case: c.name,
    trial: n,
    set: opt.set,
    ...verdict,
    id,
    calls: seen.calls.length,
    errors: seen.calls.filter((x) => x.isError).length,
    denials: seen.denials,
    asks: seen.asks.length,
    seconds: Math.round((Date.now() - started) / 1000),
    usd: seen.usd,
    live: opt.live,
    versions: `${versions[env]} ${c.version}`,
    startTokens: seen.startTokens,
    model: seen.model,
    key: seen.keySource,
  };
  save(row);
  const mark = row.pass === null ? "????" : row.pass ? "pass" : "FAIL";
  console.log(
    `${mark} ${env}/${c.name}#${n} calls=${row.calls} asks=${row.asks} ${row.seconds}s $${(row.usd ?? 0).toFixed(2)} ${row.note ?? ""}`,
  );
}

mkdirSync(out, { recursive: true });
const envs = opt.env.split(",");
for (const e of envs)
  if (!existsSync(setup(e, opt.live ? "base-commit" : "user")))
    throw new Error(`setups/${e} is not complete; run ./snapshot.sh ${e}`);
const versions = Object.fromEntries(
  envs.map((e) => [
    e,
    version(
      ...[
        "project",
        "user-changes",
        "system-append.md",
        "tasks",
        "base-commit",
        ...(opt.live ? [] : [".agents"]),
        ...(opt.live
          ? []
          : [
              "settings.json",
              "CLAUDE.md",
              "pstack-models.md",
              "hooks",
              "mods",
              "skills",
            ].map((name) => join("user", name))),
      ].map((name) => setup(e, name)),
    ),
  ]),
);
for (const c of picked) {
  const file = join(here, "cases", `${c.name}.mjs`);
  const imported = [
    ...readFileSync(file, "utf8").matchAll(
      /^import [^;]*?from "\.\/([^"]+)";/gm,
    ),
  ].map((found) => join(here, "cases", found[1]));
  c.version = version(file, ...imported, join(here, "lib"));
}
if (!opt.live) envs.forEach(trust);
// A setup without a plan login still answers when it finds another one, and then the runs cost API credit.
for (const e of opt.live ? ["live"] : envs) {
  const config = opt.live ? {} : { CLAUDE_CONFIG_DIR: setup(e, "user") };
  const { authMethod } = JSON.parse(
    spawnSync(claude, ["auth", "status"], {
      encoding: "utf8",
      env: childEnv(config),
    }).stdout,
  );
  if (authMethod !== "claude.ai")
    throw new Error(
      `${e} is not signed in with a Claude plan (${authMethod}). Add --live to use your own login, or run once: CLAUDE_CONFIG_DIR=${setup(e, "user")} claude auth login`,
    );
}
const origins = Object.fromEntries(envs.map((e) => [e, template(e)]));
envs.forEach((e) => folders.add([dirname(origins[e])]));
const queue = [];
for (let n = 1; n <= Number(opt.k); n++)
  for (const c of picked) for (const e of envs) queue.push([e, c, n]);
const rows = [];
const save = (row) => {
  writeFileSync(join(out, "rows.jsonl"), `${JSON.stringify(row)}\n`, {
    flag: "a",
  });
  rows.push(row);
};
await Promise.all(
  Array.from({ length: Number(opt.j) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [e, c, n] = next;
      await withSlot(() => trial(e, c, n, origins[e])).catch((error) => {
        console.log(`???? ${e}/${c.name}#${n} harness error: ${error.message}`);
        const saved = rows.some(
          (r) => r.env === e && r.case === c.name && r.trial === n,
        );
        if (!saved)
          save({
            env: e,
            case: c.name,
            trial: n,
            set: opt.set,
            pass: null,
            note: `harness error: ${error.message}`,
            live: opt.live,
            versions: `${versions[e]} ${c.version}`,
          });
      });
    }
  }),
).catch((error) => {
  console.error(`stopped, could not save a result: ${error.message}`);
  quit();
});
for (const e of envs)
  rmSync(dirname(origins[e]), { recursive: true, force: true });

console.log(`\n${"case".padEnd(28)}${envs.map((e) => e.padEnd(38)).join("")}`);
for (const c of picked) {
  const cells = envs.map((e) => {
    const mine = rows.filter(
      (r) => r.env === e && r.case === c.name && r.pass !== null,
    );
    const calls =
      mine.reduce((sum, r) => sum + r.calls, 0) / (mine.length || 1);
    const lost = rows.filter(
      (r) => r.env === e && r.case === c.name && r.pass === null,
    ).length;
    return `${mine.filter((r) => r.pass).length}/${mine.length} pass, ${calls.toFixed(1)} calls${lost ? `, ${lost} unscored` : ""}`.padEnd(
      38,
    );
  });
  console.log(c.name.padEnd(28) + cells.join(""));
}
for (const e of envs) {
  const mine = rows.filter((r) => r.env === e && r.pass !== null);
  console.log(
    `${e}: ${mine.filter((r) => r.pass).length}/${mine.length} passed, $${mine.reduce((s, r) => s + (r.usd ?? 0), 0).toFixed(2)} list price`,
  );
}
console.log(`results in ${out}`);
