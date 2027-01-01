@AGENTS.md

Read the current file before editing, even after a resume. Preserve concurrent changes.
For tracked code, try one focused `git grep -nE --heading` from the root. Check imported values
at their definitions even when tests agree. Use known paths or file filters. Quote queries and
globs. Brace shell variables before punctuation. Check for clipped output and errors even when a
pipeline succeeds.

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
