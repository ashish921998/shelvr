# Reviewing a change

Any agent can review a Shelvr change with this file and `AGENTS.md`. Ask: "Review this branch
against REVIEW.md."

**The job in five lines:**

1. Review in a fresh context, never the session that wrote the code.
2. Read the diff from the fork point, and the code that calls it.
3. Look for what would hurt a person or the business, nothing else.
4. Prove every finding with a failing command or a `file:line` path.
5. Report the count first, then each finding. Then stop.

`AGENTS.md` holds the rules behind this file. When they disagree, it wins.

## Who reviews

A subagent, a new session or another model: anything that did not write the code. On a
risky change, also ask Codex: `codex exec --sandbox read-only --ephemeral`, naming this
file in the prompt. That sandbox cannot write files, so also tell it:

- Run backend tests with
  `pnpm --filter backend test <files> --pool=threads --no-cache --configLoader runner`.
- Do not run Swift, Gradle or other builds, write a model, or start another agent. Name what that
  leaves out under "Not checked".
- Which review round this is, and what the earlier rounds found.

## Steps

1. **Scope.** `base=$(git merge-base origin/main HEAD)`, then read `git diff $base...HEAD`,
   `git log $base..HEAD` and the PR description. They say what the change claims to do.
2. **Read around the diff.** The whole of each changed function, and its callers. A public
   Convex function also has callers you cannot grep: app builds already installed.
3. **Run the cheap checks.** The narrowest tests that cover the changed code, and
   `node tools/verify-convex-api.mjs origin/main HEAD` for a backend change. A failure is a finding.
4. **Hunt.** Go through the decisions and privacy rules in `AGENTS.md`. Then ask
   the four questions this app gets wrong most often:
   - Does an installed app still work against the new backend?
   - What happens on a retry, a second run, or two writes at once?
   - Can an automatic or AI write overwrite something the person chose?
   - Does a person's content, or a deleting account's data, go where it should not?

   When the change touches a flow whose steps can happen in any order, model it with the
   `pstack:statechart` skill. Write rules about what the person sees, what they chose, and
   what gets recorded, such as "a person is never charged twice" or "a choice the person
   takes back is undone".
   Confirm each broken rule against the code before reporting it.

5. **Prove it.** Each finding needs a test or command you ran that fails, or a path from a
   real input to the wrong result with `file:line` at each step. Two reviewers agreeing is
   not proof. Drop what you cannot prove, or list up to three under "Could not prove".
6. **Tag it.**
   - **Important:** this change breaks something for a person or the business. Blocks
     the merge.
   - **Nit:** worth a minute. Never blocks. At most three.
   - **Pre-existing:** `git blame` says the line is older than `$base`. Report once,
     never block.

What counts as Important: a bug on a real path, a security or privacy problem, a break
for installed apps, a stuck deploy, or evidence that does not show what
the PR claims. Style, naming and "could be cleaner" are not findings. Report a repeated
bug once, with every place it occurs.

## Report

First line: `2 Important, 1 Nit, 0 Pre-existing.` or `Nothing to fix.` An empty review
is a good result; say it plainly.

Then each finding:

```
[Important] <file>:<line>
What fails: <what a person would notice>
How: <the input or caller, and the path to the wrong result>
Proof: <the command and its output, or the file:line chain>
Fix: <the smallest change that removes it>
```

End with "Could not prove" (if any) and "Not checked": what you skipped, such as the
running app, a real device or production data.

## Next rounds

- Review only the commits since the last review. Never repeat a finding.
- Each Important finding ends fixed, or answered with a reason. Unanswered blocks merge.
- Three rounds in a row with something Important means the approach is wrong. Say so.

## Sensitive changes

Billing, sign-in, account deletion, release config and CI changes get named in the report's
first line, so Ashish knows which PRs to read before he merges them.

Removing or narrowing a stored database field is sensitive too, but no check can see it. Flag
it in the report.

## When a review misses something

- The same finding twice means a rule should become a lint, type or test.
- A bug that shipped past review becomes a case in `tools/review-eval`. Score any change
  to this file against those cases.

## Evidence

CI only sees that each section of the pull request is filled in. You check that it is true:

- [ ] It was taken on the current commit, or later commits cannot change what it shows.
- [ ] It shows what it claims: a passing run, the screen described.
- [ ] "Not verified" names what was skipped, and nothing risky hides there.
- [ ] The Review section has a count line, and each Important finding is fixed or answered.
