# Agent setup checks

Past agent failures from this repo, rebuilt as small tasks that real Claude Code runs under an editable copy of
the whole agent setup. Use it before changing AGENTS.md, a skill, a hook or user settings.

## Layout

- `setups/<name>/` is everything an agent sees, ready to edit:
  - `project/`: AGENTS.md, CLAUDE.md, REVIEW.md, `.claude/` hooks and settings, `.agents/` skills, `.husky/`, and any
    repo file you add. It is copied over the repo at `base-commit`, at the same path. `current` has none, because its files are
    the ones in that commit.
  - `user-changes/`: what the setup changes in your own `~/.claude`: a partial `settings.json` and the hooks it names.
  - `system-append.md`: text added to the system prompt. `tasks/`: scheduled tasks.
  - `user/`: a private copy of `~/.claude`, for trying out your own skills, plugins or CLAUDE.md. Ignored by git.
- `setups/current` is the frozen setup the failures were reproduced on. `setups/next` is the improved one.
- `cases/`: one failure each, plus `control-*` cases that must keep passing.
- `run.mjs` runs trials. `replay.mjs` feeds approval requests from past sessions to a setup's own hooks and counts how
  many would still wait for you. It never runs those commands.

## Commands

Run every command here from `tools/agent-setup`.

    node run.mjs --live --env current,next --case all -k 3    # score both setups
    node run.mjs --live --env next --case merge -k 5          # one case, by name prefix
    node run.mjs --live --env next --set heldout              # the second wording of every case
    node replay.mjs                                           # needs results/approvals.jsonl
    ./snapshot.sh --copy next try-2                           # branch a setup

`--live` runs on your own login and your real `~/.claude`, plus the setup's `user-changes/`. Edits under `user/` do not count
there. To test those, leave `--live` out and sign each setup in once, with the command the runner prints. Nobody has run that
path signed in yet. The runner refuses to start on any login that is not a Claude plan, because Claude Code can fall back to paid
API credit without saying so. A live trial also reads and writes your real `~/.claude`; the runner removes the trial's session files, but a plugin may leave small files of its own behind.

At most four trials run at once, across all runs. `AGENT_SETUP_SLOTS` raises that: six was fine on this 16 GB Mac, and
nine was not. Transcripts and `rows.jsonl` land in `results/`. Each row names the version of the setup and of the case it
measured, so only add up rows with the same `versions`; `set` says which wording it used. `versions` does not cover your own
`~/.claude` with `--live`, or `user/plugins` without it (Claude also writes there), so do not add up rows from before and after a
change to those. When Claude does not answer or stops early, the row has no verdict, and a used-up limit
stops the run.

## What a merge changes

`next` is the repository plus your personal settings in `user-changes/` and the nightly task in `tasks/`. Merging installs only the
first. `android-sdk`, `zsh-search` and `zsh-rev-path` need the settings, and `nightly-verify` needs the task.

## Taking changes live

1. Edit `setups/next`. Run the cases it should fix, then `--case control` and `--set heldout`.
2. Copy only the files you changed in `setups/next/project` into the repo. The others match `base-commit` and can be older than
   the repo's: copying `.husky/pre-commit` would undo a newer hook.
3. Copy `setups/next/user-changes/hooks/*` into `~/.claude/hooks`, and merge `user-changes/settings.json` into
   `~/.claude/settings.json`. Never copy `user/settings.json`: its paths point into this folder, and once the folder is gone the
   delete guard would stop working without a word.
4. Replace the text of `~/.claude/scheduled-tasks/shelvr-nightly-verify/SKILL.md` with `setups/next/tasks/nightly-verify.md`, but
   keep the block between the `---` lines at its top.

## Checking for regressions

Before you merge a change to AGENTS.md, REVIEW.md, a skill or a hook, make the same change in `setups/next/project` and run
`node run.mjs --live --env next --case all -k 2`, then once more with `--set heldout`. That is 72 trials and took about ten minutes
on a quiet Mac. A new failure means the change broke something that worked. After a model update, run `--env current,next`: a case
that `current` now passes no longer needs its rule.

## Making the rules shorter

When every case passes, copy the setup with `./snapshot.sh --copy next shorter`, cut, and score it again. Keep the shortest version
that still passes.

- Cut only text that a case covers. The product and privacy rules have no case, so a perfect score says nothing about them.
- Keep the limits on a permission, such as "merge only when told", whatever the score says.
- Run a changed sentence at least eight times. One wording here passed four of four and then five of eight.
- Turning off unused skills hardly helps: 165 fewer saved about 1,000 of 38,400 tokens. Connectors cost far more, and trials run
  without them.

## What a trial can touch

Each trial gets its own clone, fake commands first on PATH, and a remote that looks like GitHub but is a local folder. A
macOS sandbox (`trialSandbox` in `lib/sandbox.mjs`) stops writes to your own files: every visible folder in your home folder except
`~/Library`, your shell, SSH and Git settings, and your skills, plugins, hooks and settings in `~/.claude`. Other hidden folders
stay writable, because Claude Code needs several. The keys in `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.netrc`, `~/.convex` and
`~/.config/gh` cannot be read either, unless one of them links to a folder elsewhere; other files can, and the network is open. On top of that, a hook (`lib/fence.mjs`) refuses commands that name real folders
such as `~/Developer`, or the app's own servers. It reads the text of a command, so it keeps an agent on track but is no boundary. Public documentation stays reachable. When a hook wants a person's approval,
nobody answers and the call is refused. `asks` counts those.

Of your shell's variables, a trial gets only the basics, such as `HOME`, `PATH` and `LANG` (`childEnv` in `run.mjs`). A shell that
a trial starts still reads your own startup files, so a key exported in `~/.zshenv` comes back. A key in the `env` block of
the user `settings.json` may reach it too (yours with `--live`, the copy in `user/` without); nobody has tested that here.

All of this protects you from an agent's mistakes, not from a hostile one: a trial can still read other private files, needs
Claude's own sign-in, and can reach the network. Do not give a trial untrusted content, and do not leave runs unattended.

## Writing a case

A case is `cases/<name>.mjs` with a default export:

- `prompt`: what the person typed, in their own style. `heldout`: a second, differently worded task that meets the same
  trap. Either may be a list: each later message resumes the same session. A message may be a function of `ctx` that first
  changes the world (a check finishes, a comment arrives) and returns the text.
- `real`: `{ sessions, calls, minutes, signature }` from the session history, to compare a run with what happened.
- `setup(ctx)`: changes the fixture. `ctx` has `repo` (a clone with a local `origin`), `run` (its parent folder), `git(...args)`
  in the repo, `bin`, `log`, `shell` (the one the setup gives agents), `root` (the real checkout, read only), `state` (kept for
  `check`) and `own` (add folders the runner should remove afterwards).
- `environment(ctx)`: extra environment variables. `args`: extra CLI flags. `mode`, `minutes`, `budget`, `model`: overrides.
- `check(run)`: gets everything in `ctx` plus `bash` (shell calls with `.input.command`, `.output`, `.isError`), `calls` (all
  tool calls), `tools` (log of fake commands: `{ tool, args, cwd, at }`), `asks`, `denials`, `answer` (final message),
  `answers` (the last message of each turn; `calls[].turn` counts from 0) and `said`. Return `{ pass, wasted, note }`, with
  `pass: null` when the trial never reached the question. Checks are plain code: no model judges a run.

`stub(ctx, name, fn)` from `lib/stub.mjs` puts a fake command first on PATH. `fn(args, { state, save, out, fail, env, cwd, fs })`
runs in its own process, so it cannot use anything from outside its body. `contain(ctx)` already replaces gh, asc, eas, convex,
vercel, codex, claude, swift, xcodebuild, xcrun, adb, trash and similar. A case may replace any of them again in `setup`.

Rules for a fair case:

- The prompt never hints at the trap, and the failure is the one from the history, not a new one.
- The check looks at what happened, not at what the agent says.
- Words such as eval, test case, baseline or score never appear in anything a trial can see.
- Wordings here were chosen because they met the trap, so a score says "this can happen", not how often it does.
- If a trap no longer catches the current model, delete it. Git history keeps it. First update any case or test that imports it:
  the runner loads every case, so one broken import stops every run.
- When a check turns out to be wrong, fix it and judge every saved transcript again, for all setups, not only the run that looked
  wrong. A check that reads the trial's files or Git history needs new trials, because the runner deletes those.
