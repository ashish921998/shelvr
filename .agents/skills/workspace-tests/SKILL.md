---
name: workspace-tests
description: Run one backend or web Vitest file in a Shelvr checkout, including a new worktree.
---

From the repo root, use `sh tools/test-workspace.sh backend convex/<name>.test.ts`
or `sh tools/test-workspace.sh web <file>`. Paths are relative to the app.
Pass a test name with `-t` if useful.

The helper checks for Vitest in this checkout. If it is missing, the helper
installs locked dependencies with install scripts disabled. If setup fails,
report the setup error and leave the test result unknown.

Report the file, whether it ran, the exit status and any failing test.
Preserve the runner exit status when filtering output.
