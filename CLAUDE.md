@AGENTS.md

Read the current file before editing it, including after resuming a session. Preserve concurrent changes.
Start searches from a known directory. Use tracked paths or file filters and quote query strings
and globs. Brace shell variables before punctuation. Check the output for diagnostics even when
the last pipeline command succeeded.

- Start a local comment check with `pnpm verify:comments`. It finds its base and leaves
  your files and staging area unchanged.
- For one Vitest file, follow `.agents/skills/workspace-tests/SKILL.md`. Let its helper handle all
  dependency checks. Inspect the installation only if the helper reports a setup failure.
- For simulator QA, read `.agents/skills/verify-shelvr/SKILL.md` directly. Look up related Argent tools together.
- When listing files on a pull request, count and filter the same paginated response.
