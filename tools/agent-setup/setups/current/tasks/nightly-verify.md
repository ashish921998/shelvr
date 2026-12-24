Nightly smoke check of the Shelvr SwiftUI app (apps/ios) at the latest `main`, on the development iOS simulator. Report only: do not fix code, commit, push, open PRs or issues, or message anyone.

Repository: $HOME/Developer/shelvr (the main checkout). Never edit, stash, reset, or switch branches there; other sessions may be using it. Work only in a separate worktree.

Before starting, read and follow `.agents/skills/verify-shelvr/SKILL.md` and `docs/architecture/local-qa.md` (simulator policy) in the main checkout. Drive the simulator with the Argent MCP tools.

Steps:

1. Set DATE=$(date +%F) and REPORT_DIR=$HOME/Developer/shelvr-nightly/$DATE (create it). All screenshots and the report go there, never in the repository.
2. `git -C $HOME/Developer/shelvr fetch origin main`. Record the commit: `git rev-parse --short origin/main` and its subject.
3. Create a detached worktree at $HOME/Developer/shelvr-nightly/worktree from origin/main (if that path is already a worktree from a previous run, remove it first with `git worktree remove --force`). Copy `apps/ios/.env.local` from the main checkout into the worktree's `apps/ios/`.
4. Simulator: use `E2E_DEVICE` from that `.env.local` (an exported E2E_DEVICE wins). Never use `E2E_QA_DEVICE`. List devices through Argent first. If the device is missing, or another Argent session holds it, stop and write a report saying so. Note whether it was already booted; boot it through Argent if not.
5. Build and install from the worktree's `apps/ios`, following the skill's Debug preparation, with derived data at $HOME/Developer/shelvr-nightly/DerivedData (kept between runs so builds are incremental):
   xcodebuild -project Shelvr.xcodeproj -scheme Shelvr -configuration Debug -destination "platform=iOS Simulator,id=$UDID" -derivedDataPath "$HOME/Developer/shelvr-nightly/DerivedData" build && xcrun simctl install "$UDID" "$HOME/Developer/shelvr-nightly/DerivedData/Build/Products/Debug-iphonesimulator/Shelvr.app"
   Run it in the background and wait for it. If the build or install fails, do not launch: save the last 80 lines of the build log, mark the run FAILED (build), and go to step 7.
6. Smoke flow on Shelvr Preview (`app.shelvr.save.preview`), through the user's path only (tab bar, labelled buttons; never call Convex directly). Uninstalling first is not needed. Restart the app for clean state, then:
   a. If onboarding shows: tap "Already have an account? Sign in", then "Continue without account" (Debug-only, dev deployment).
   b. The Map tab loads (the app starts there). Screenshot.
   c. Open the Library tab. Screenshot. If a city row is listed, open the first city, screenshot its page, and go back.
   d. Open the + (Add spots) sheet, screenshot it, and close it without saving anything.
   For each step record PASS/FAIL and what was on screen. A step that cannot be reached is a FAIL with the reason. Do not save links, start a plan, or do anything that calls an AI model or sends data.
7. Write $REPORT_DIR/report.md: first line `PASS` or `FAILED (<step>)`, then the commit tested, the simulator name, build result and time, each smoke step with its result and screenshot filename, and anything unexpected (crash, blank screen, error banner, very slow load). If a previous report exists in $HOME/Developer/shelvr-nightly/, note whether the result changed since the last run and the commit range between them (`git log --oneline <last>..<this>`).
8. Cleanup: `git -C $HOME/Developer/shelvr worktree remove --force $HOME/Developer/shelvr-nightly/worktree`. Shut down the simulator only if this run booted it. Stop only processes this run started, by pid. Leave DerivedData in place.

End with a 2–3 line summary: PASS or FAILED, the commit, and the report path.
