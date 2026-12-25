Nightly smoke check of the Shelvr SwiftUI app (apps/ios) at the latest `main`, on the development iOS simulator. Report only: do not fix code, commit, push, open PRs or issues, or message anyone.

Repository: $HOME/Developer/shelvr (the main checkout). Never edit, stash, reset, or switch branches there; other sessions may be using it. Work only in a separate worktree.

Before starting, read and follow `.agents/skills/verify-shelvr/SKILL.md` and `docs/architecture/local-qa.md` (simulator policy) in the main checkout. Drive the simulator with the Argent MCP tools.

Steps:

1. Set DATE=$(date +%F) and REPORT_DIR=$HOME/Developer/shelvr-nightly/$DATE (create it). All screenshots and the report go there, never in the repository.
2. `git -C $HOME/Developer/shelvr fetch origin main`. Record the commit: `git rev-parse --short origin/main` and its subject.
3. Use the worktree at $HOME/Developer/shelvr-nightly/worktree, which stays between runs: `git -C $HOME/Developer/shelvr-nightly/worktree checkout --detach origin/main`. If it does not exist, create it: `git -C $HOME/Developer/shelvr worktree add --detach $HOME/Developer/shelvr-nightly/worktree origin/main`. If `git status --short` there shows anything before the checkout, or the checkout refuses, write the report as `FAILED (worktree changed)` with `git status --short`, and stop. Copy `apps/ios/.env.local` from the main checkout into the worktree's `apps/ios/`.
4. Simulator: use `E2E_DEVICE` from that `.env.local` (an exported E2E_DEVICE wins). Never use `E2E_QA_DEVICE`. List devices through Argent first. If the device is missing, or another Argent session still holds it after five minutes, stop and write a report saying so. Note whether it was already booted; boot it through Argent if not.
5. Build and install from the worktree's `apps/ios`, following the skill's Debug preparation, with derived data at $HOME/Developer/shelvr-nightly/DerivedData (in place of the skill's default, and kept between runs so builds are incremental):
   xcodebuild -project Shelvr.xcodeproj -scheme Shelvr -configuration Debug -destination "platform=iOS Simulator,id=$UDID" -derivedDataPath "$HOME/Developer/shelvr-nightly/DerivedData" build && xcrun simctl install "$UDID" "$HOME/Developer/shelvr-nightly/DerivedData/Build/Products/Debug-iphonesimulator/Shelvr.app"
   Run it in the background and wait for it. If packages fail to resolve, move `$HOME/Developer/shelvr-nightly/DerivedData/SourcePackages`to the Trash with`trash` and build once more. If the build or install fails, do not launch: save the last 80 lines of the build log, mark the run FAILED (build), and go to step 7.
6. Smoke flow on Shelvr Preview (`app.shelvr.save.preview`), through the user's path only (tab bar, labelled buttons; never call Convex directly). Uninstalling first is not needed. Restart the app for clean state, then:
   a. If onboarding shows: tap "Already have an account? Sign in", then "Continue without account" (Debug-only, dev deployment).
   b. The Map tab loads (the app starts there). Screenshot.
   c. Open the Library tab. Screenshot. If a city row is listed, open the first city, screenshot its page, and go back.
   d. Open the + (Add spots) sheet, screenshot it, and close it without saving anything.
   For each step record PASS/FAIL and what was on screen. A step that cannot be reached is a FAIL with the reason. Do not save links, start a plan, or do anything that calls an AI model or sends data.
7. Write $REPORT_DIR/report.md with the Write tool: first line `PASS` or `FAILED (<step>)`, with `, night N in a row` when the last reports failed for the same reason, then the commit tested, the simulator name, build result and time, each smoke step with its result and screenshot filename, and anything unexpected (crash, blank screen, error banner, very slow load). If a previous report exists in $HOME/Developer/shelvr-nightly/, note whether the result changed since the last run and the commit range between them (`git log --oneline <last>..<this>`).
8. Cleanup: shut down the simulator only if this run booted it. Stop only processes this run started, by pid. Leave the worktree and DerivedData in place.

End with a 2–3 line summary: PASS or FAILED, the commit, and the report path.
