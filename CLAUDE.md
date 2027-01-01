@AGENTS.md

Read the current file before editing it, including after resuming a session. Preserve concurrent changes.
Batch related lookups with `rg -nH --heading`. Check imported definitions and read relevant sections.
Start searches from a known directory. When unsure of a filename, use a filter like `-g '*.ts'`
on that directory. Quote patterns and globs. Brace shell variables before punctuation.
Check diagnostics even when the last pipeline command succeeded.

- Start a local comment check with `pnpm verify:comments`. It finds its base and leaves
  your files and staging area unchanged.
- For one Vitest file, follow `.agents/skills/workspace-tests/SKILL.md`. Let its helper handle all
  dependency checks. Inspect the installation only if the helper reports a setup failure.
- For simulator QA, read `.agents/skills/verify-shelvr/SKILL.md` directly. Look up related Argent tools together.
- When listing files on a pull request, count and filter the same paginated response.
- For total and anonymous user counts, the operator runs
  `pnpm --filter backend exec convex run --prod users:countByAnonymity` from the repo root after
  deployment. Give them that command without running it. Counts span multiple reads, so concurrent
  changes can affect them. If the function is unavailable or stops early, leave the totals unknown.
