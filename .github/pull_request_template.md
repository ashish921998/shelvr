<!-- Lead with what changes for the person using the app, then how. Delete sections that do not apply. -->

Before:

After:

How:

## Verification

<!--
CI fails this pull request, once it is out of draft, until every subsection is filled in
(tools/verify-pr-evidence.mjs). Renovate and Dependabot pull requests are exempt.
Only claim what was actually run and seen. "Should work" is not verification.
-->

### What I ran

<!-- Commands, tests, and manual checks, each with its result. For example:
- `pnpm run check`: passed
- iOS simulator (iPhone 17, iOS 27): saved a link, it filed into Recipes
- Live test against 5 real Pinterest links: 5 of 5 saved with images
New or changed visible copy belongs in all nine catalogs, with `pnpm localization:generate` run.
-->

### Evidence

<!--
Proof a reviewer can open: a CI run link, pasted output, or a read-back of a setting after saving.
For any change a person can see, screenshots or a recording go here, naming the device, build and
commit they were taken at. Drag images into this box. Without a browser, commit them under
`.pr-evidence/` on this branch, link each by that commit
(https://raw.githubusercontent.com/<owner>/<repo>/<sha>/<path>), then delete them in a later
commit: CI fails a ready pull request that still adds them.
CI requires one when the pull request touches UI files (screens, styles, motion, copy, assets,
native view modules, app intents, app config, push copy, apps/web UI). If those files changed but
nothing on screen did, say why here and add the "no-ui-change" label when you open the pull
request (`gh pr create --label no-ui-change`). Any visible change still needs a screenshot.
Paywall changes live in RevenueCat, so CI cannot see them: they still need screenshots.
-->

### Review

<!-- A REVIEW.md review run in a fresh context (a subagent, a new session or Codex), not the session that wrote the code. Give its first line ("Nothing to fix." or the count) and what happened to each Important finding: fixed in which commit, or why not. -->

### Not verified

<!-- What was NOT checked, so nobody assumes it was. For example: real iPhone, Android, TikTok (blocked in India), production data. Write "Nothing" only if that is true. -->

## Release notes

<!-- Keep the lines that apply and delete the rest. Each trailer goes on a commit in this PR. -->

- Public Convex function `args` or `returns` changed: add the `Convex-Api: changed` trailer and say how installed apps survive it.
- Native fingerprint may have moved (native module, config plugin, `app.json`, `app.config.js`): CI's `native fingerprint` job reports it, for the production variant only and without blocking. If it reports CHANGED, add the `Native-Fingerprint: changed` trailer. OTAs wait for a store build. The job cannot see `eas.json` build fields, `.easignore` edits or pnpm patches; if you changed one, decide by hand ([what the fingerprint hashes](https://github.com/ashish921998/shelvr/blob/main/docs/architecture/push-notifications.md#what-the-fingerprint-hashes)).
- Backend must deploy before the client: say so.
