# Local QA: running a checkout on a simulator

How to get a branch or worktree running on a simulator and into the state a
check needs. Device ids, installed builds and anything else that belongs to one
machine stay out of this file.

## Local simulator defaults

Machine-specific device choices live in the gitignored `apps/ios/.env.local`
(template: `apps/ios/.example.env`), beside the Debug SDK settings:

```dotenv
E2E_DEVICE=<development-simulator-udid>
E2E_QA_DEVICE=<stock-final-qa-simulator-udid>
```

An exported `E2E_DEVICE` wins over the file. Agents use the development device
for routine development, builds and testing, and pass the final-QA device
explicitly for final QA. Nothing expands `E2E_QA_DEVICE` automatically or
changes a device's service profile.

Keep the QA device stock. Use SimSlim only on the separate development device,
with its local `.argent/simslim-development.json` profile. Verify that profile
before relying on its slim state, and reapply it after recreating the device.
Do not run a global `simslim watch`, which could also slim the QA simulator.
A configured device that is missing must be resolved explicitly; do not
substitute the final-QA device. A new worktree needs its own copy of
`apps/ios/.env.local`; use the main checkout's local profile path for any
SimSlim verification from that worktree.

## What a worktree needs

1. **Dependencies.** `pnpm install --frozen-lockfile --prefer-offline` from the
   worktree root.
2. **`apps/ios/.env.local`.** Gitignored, so a fresh worktree has none. Copy it
   from the main checkout.
3. **`apps/backend/.env.local`.** Also ignored by Git. The Convex CLI reads its
   deployment from this file, so copy it too before running `convex` there.

`npx convex dev --once`, run from `apps/backend`, pushes the checkout's `convex/` to the dev deployment.
That deployment is shared, so a branch with schema changes changes it for every
other checkout.

To build, install and drive the SwiftUI app, follow
`.agents/skills/verify-shelvr`. The Kotlin app's emulator checks are in
[`apps/android/README.md`](../../apps/android/README.md#emulator-checks).

## Signing in and seeding data

- **Sign-in:** the anonymous "Continue without an account" button, which only
  Debug builds of the SwiftUI app show. The dev deployment must set
  `AUTH_ENABLE_ANONYMOUS=true`. `.agents/skills/verify-shelvr` says how to reach
  it from a clean install.
- **Fixtures:** `devFixtures.resetCurrentUser` seeds items, spaces and a Pro
  subscription.
- **Fixture vote link:** the reset also makes an Austin vote link with two
  votes, Sam's and a guest's. Its owner has no first name until one is set:
  `npx convex run users:setMyName '{"name":"Ashish"}' --identity '{"subject":"<userId>|cli","issuer":"cli","tokenIdentifier":"cli"}'`.
- **Vote pages:** vote links need `WAITLIST_SHARED_SECRET` on the backend and
  `apps/web/.env.local` with `CONVEX_SITE_URL` and the same secret. A Debug
  build of the SwiftUI app puts the local web server in the share text when
  launched with `SHELVR_WEB_URL` in its environment.
- **First-vote push:** needs `PLAN_VOTE_PUSH_ENABLED=true` on the backend. The
  fixture link already has a sent notice, so only a link made during QA
  pushes. A simulator cannot receive the real push; simulate the banner with
  `xcrun simctl push booted app.shelvr.save.preview <payload.json>`, putting the
  data (`url`, `kind`, `notificationId`) under `body`, where
  `PushNotificationOpen` (`apps/ios/ShelvrKit`) reads it.
- **Fixture shared list:** the reset also makes "Date night spots" with a
  partner, Priya, whose three places are new to the account. It leaves any real
  shared list the account is on, the way Leave list does, so Home after a reset
  shows only the fixture list.
- **A place arriving live:** with the list open,
  `npx convex run devFixtures:simulateSharedListActivity '{"listId":"<id>"}'`
  adds Priya's next place: Veracruz All Natural, then Zilker Park, then
  Torchy's Tacos, then `null`. `npx convex data sharedLists` gives the id. Open
  the list with `shelvr-preview://shared-list/<id>`.

## Getting into a specific state

- **Match the served paywall.** Before auditing paywall copy or layout, check
  that the development RevenueCat project's current offering matches the
  production current offering. Development's older `default` offering shows
  the V1 paywall, so QA against it gives misleading results. Test-store prices
  stay separate from Apple's.

- **First-run onboarding and the paywall.** A clean install opens onboarding.
  The anonymous development user is always Pro (`getEntitlement` in
  `convex/subscriptions.ts` returns `lifetime` for it), so it never sees the
  plan gate or the paywall. `.agents/skills/verify-shelvr` says which account
  to use instead.
- **Reduced motion.**
  `xcrun simctl spawn <udid> defaults write com.apple.Accessibility ReduceMotionEnabled -bool true`,
  then relaunch the app. Set it back to `false` when done.
