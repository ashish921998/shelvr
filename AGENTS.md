# Working on Shelvr

This file holds only what the code cannot tell you and what rarely changes: the stack, decisions,
preferences and working rules. Do not add function names, file maps, app behavior, version numbers,
counts or status. Read the code for those. If a change to the app would make a line here wrong, the
line does not belong here.

## Product

Shelvr helps people turn something they saved into something they do. Someone who saves a reel,
TikTok, link, image or note should be able to recognize it later, find the place and use it in a
date or trip without organizing everything first. The phone apps are the product. The website
supports marketing, public share pages and free tools, without accounts.

- For a product decision, name what the person is trying to do and where they get stuck. Prefer
  removing a step or using a reversible default over adding a setting.
- Keep the original inspiration recognizable. When extraction misses a place or gets one wrong,
  make correction easy and preserve the person's edits through retries and replanning.
- For an experiment, define success before reading results. Reuse the definitions in
  `docs/analytics` where they fit. Protect comparisons across builds and distinguish what we
  observed from what we infer. A tap on Share alone cannot tell us whether someone sent a plan.

## Design and UX

- Follow `apps/ios/DESIGN.md` for iOS. For substantial design decisions, compare actual screens
  or flows when useful. Discuss changes to navigation or visual identity before implementing them.
- Check how someone enters the flow, recognizes the next action and gets back without losing work.
  Consider partial results, loading, empty and error states where they affect that journey.
- Inspect the rendered change with representative content. Check for clipped translations,
  unclear controls and accessibility issues. Fix visible problems within scope and report any
  states you could not inspect.

## Stack

- iOS: SwiftUI, with logic in a Swift package that tests run without a simulator.
- Android: Kotlin and Compose, with logic in a module that tests run without a device.
- Backend: Convex and TypeScript. Web: Next.js on Vercel.
- AI: Gemini. Subscriptions: RevenueCat. Analytics: PostHog.
- One pnpm monorepo. Use `pnpm`, never npm or yarn.
- Business notes, marketing assets, metrics and store media live in the separate `shelvr-notes`
  repo. Do not add them here.

## Decisions

- **Installed apps outlive a deploy.** The backend can reach production weeks before people
  update their apps. Never change or remove what a public Convex function accepts or returns in
  the release that moves the client. Expand, deploy, move the client, then contract once no
  supported build uses the old shape.
- **No caller in this repo does not mean unused.** Before deleting a backend function, search the
  Git history of the released apps for it, and consider jobs already queued in production.
- **The Expo app is retired and unsupported.** Its builds do not hold back a backend change.
- **Android is in maintenance mode.** Fix bugs and keep it working with the backend. Build new
  features for iOS only, unless asked.
- **A table field is a one-way door** once a row stores it: Convex rejects a deploy whose schema
  leaves out a stored field. To back one out, stop writing it, keep it declared as optional, and
  remove it only when no row has it. The same goes for a table with rows.
- **What a person chose wins.** No AI pass or automatic write overwrites a person's own decision.
- **The server decides.** Identity comes from the signed-in session, never from an argument the
  client sends. Pro access and free limits are checked on the server.
- **New behavior that messages people or costs money ships switched off**, so a deploy never turns
  it on.
- **Analytics names are permanent.** Never rename a paywall placement, because reports key on it.
- **The old notes app stays gone.** Do not bring back its tables, routes or AI summaries.

## Privacy rules

- Check a person's AI permission before our server sends their content to an outside AI or lookup
  service. A search the person starts on their own phone needs no check.
- A default setting is not consent. Never describe it as something the person agreed to.
- Never act for, or write data to, an account that is being deleted.
- Shared and public pages never reveal a person's private saves, photos, notes or map pins beyond
  what they chose to share.
- Never return, log or queue a credential.
- Keep secrets, links and people's content out of logs, analytics, tests and reports.
- Treat any URL from a person or a web page as hostile. Fetch it only through the guarded fetcher.

## How to work

- Make the smallest complete change that matches nearby code. Read the current file before
  editing, even after resuming. Preserve concurrent edits.
- For code questions, aim for one focused search and one batched follow-up. Stay at the repo root.
  `node tools/search.mjs -E 'nameA|nameB'` groups tracked matches by file with line numbers.
  Use `-g '*.swift'` to scope, `-C 2` for context or `--files` for broad terms. Combine missing ranges in one
  `node tools/search.mjs --lines path:10-20 path:40-60`. Read more if needed to verify the answer.
  Verify imported definitions. Check untracked files when relevant, errors, omissions and any
  remaining pages. Check diagnostics even when a pipeline succeeds.
  Quote queries and globs. Brace shell variables before punctuation.
- Test behavior, not implementation. Run the narrowest useful check locally and leave the full gate
  to CI.
- For a focused Vitest run, follow `.agents/skills/workspace-tests/SKILL.md`. Let the helper
  check dependencies. Inspect the installation only if setup fails.
- For simulator QA, follow `.agents/skills/verify-shelvr/SKILL.md`. Look up related Argent tools together.
- Fix a lint or complexity failure instead of disabling the rule.
- Do not add code comments, unless they explain an outside constraint we cannot change.
  Run `pnpm verify:comments` for JavaScript and TypeScript under `apps/` and `tools/`. It finds
  its base and preserves the working tree and index. Check Swift, Kotlin and other uncovered
  files manually.
- New visible copy ships in every language the apps support.
- Read growing tables through an index, never by filtering a full scan.
- Never edit generated files by hand. Run their generator.
- Read `apps/ios/DESIGN.md` before iOS UI work, and the docs under `docs/architecture` for the area
  you are changing. Use the `write-swift` skill for Swift.
- Read `apps/backend/convex/_generated/ai/guidelines.md` before Convex work.
- Only the person runs production Convex. Hand over one checked command to paste at the repository
  root. For counts on growing tables, use an existing aggregate or a bounded, indexed counting
  operation. Never hand over a full scan or present a sample or partial result as the total.
  For total and anonymous user counts, follow [the operator procedure](docs/analytics/user-counts.md).
- Before changing code that deletes, imports or processes a person's data, look for a matching skill
  in `.agents/skills` or model in `tools/formal`, and use it.
- Use the simulator the user asks for. Otherwise use the final QA simulator for final QA and the
  development simulator for everything else, both named in the local iOS env file. Keep the final QA
  simulator stock. Use only the selected, already booted simulator. Never create, clone, boot,
  restart, shut down or substitute a simulator. If unavailable, skip the device check, report
  the gap and continue independent work.
- Work that may outlive a compaction keeps a `NOTES.md` at the root of its checkout: the goal,
  decisions, dead ends and next step. It is never committed.
- When you are corrected on a rule, fix the mistake and make it hard to repeat: a type, a lint or CI
  check, or a test. Write it here only if none of those can hold it.

## Pull requests

Ask before making a new choice that changes what people see, costs money or touches production.
For implementation work, proceed through these steps without asking again.

1. Verify the change locally, commit on your own branch and push.
2. Get a fresh review under `REVIEW.md` from someone who did not write the change. Address
   findings, test fixes and push them. A tested fix for a finding needs no new round.
3. Open a ready PR with the completed template, including review results, evidence and what was
   skipped. Show a screenshot or recording for visible changes. Keep media out of the final diff.
4. Report the PR and end the turn without watching CI unless asked to follow through.

## Review and merge

- Merge only when told. Count and filter PR files from the same paginated response.
- For review triage, run `node tools/pr-threads.mjs <number>` directly. It uses `gh api graphql`
  to return the head and all unresolved thread locations, including outdated ones. Read the
  relevant discussion before acting on a finding.
- Reuse a PR snapshot for questions about that snapshot. Refresh for a new status request,
  after changes and before acting. Checks and reviews can change on the same commit.
- For a status overview of several open pull requests, batch the read with
  `gh pr list --json number,headRefOid,statusCheckRollup`. The list is capped. Compare it with the
  requested numbers and run `gh pr view <number>` with the same fields for each missing one.
  Confirm the current head and checks before any merge.
- Several bots review a pull request, and each push restarts most of them. When one comments, wait
  for the others first: repeat `gh pr checks <number>` in the background until they finish, 15 minutes at
  most, and not for Swift or Vercel. Then answer all of them with one push.
- To merge once green, with findings answered: `gh pr merge <number> --squash --auto` and end the
  turn. GitHub does not wait for every check, so first see `verification evidence` pass. If a Swift,
  Android or iOS journeys job runs, wait for it to pass too, unless only documentation changed.
  Vercel blocks nothing.
- Leave out `--base main`: it is refused.

## Release verification

- A merge can trigger an automatic production backend deploy after CI passes on `main` and
  the commit is still current. Verify the deployment result for the relevant revision.
- Report each stage you can prove separately. Identify the commit, environment or app build
  where relevant. Distinguish local tests, CI, merge, deployment, distribution and live behavior.
  Say when a check used mocks, a simulator or a physical device, and what remains unverified.
- In a message about a merge or a decision, the first two sentences are your recommendation and what
  someone using the app will notice, or that nothing visible changes.
- End every turn with where the original request stands and who moves next.
