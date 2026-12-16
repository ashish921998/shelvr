# Shelvr

Shelvr is a save-for-later hub. Save a reel, TikTok or link; Convex + an LLM
classify it (title, description, tags, cities, places). Its places land under
their city on Home, and each city page has a map of them with Plan a date and
Plan a trip. Themed **spaces** stay in the backend for old builds and behind
each city's plans; the app no longer shows them.

The product is **mobile-first**: the native app is the full experience. The web
site is marketing only.

This monorepo was bootstrapped from the
[Convex monorepo template](https://www.convex.dev/templates/monorepo) and reshaped
for Shelvr.

## Stack

- [Turborepo](https://turbo.build/repo) + [pnpm](https://pnpm.io/)
- [Next.js](https://nextjs.org/) (`apps/web`): marketing landing only
- SwiftUI (`apps/ios`): the iOS app
- Kotlin and Jetpack Compose (`apps/android`): the Android app
- [Convex](https://convex.dev/) (`apps/backend/convex/`)
- [Convex Auth](https://labs.convex.dev/auth/) (Google + Apple OAuth, dev Anonymous)
- Vercel AI SDK with the direct Google provider (`gemini-3.1-flash-lite`)
- [Vitest](https://vitest.dev/) + [`convex-test`](https://docs.convex.dev/testing/convex-test)
  for the Convex backend and the web site

## What's inside

| Path           | Purpose                                           |
| -------------- | ------------------------------------------------- |
| `apps/web`     | Next.js marketing / landing site                  |
| `apps/backend` | Convex backend (`apps/backend/convex`)            |
| `apps/ios`     | SwiftUI app (iOS)                                 |
| `apps/android` | Kotlin app (Android)                              |
| `locales`      | Copy catalogs shared by every app and the backend |

## Quick start

### 1. Install

```sh
pnpm install
```

### 2. Configure Convex

```sh
cd apps/backend && npx convex dev --until-success
```

This logs you into Convex, connects a project, and writes
`apps/backend/.env.local`.

### 3. Convex Auth

Follow the [Convex Auth setup guide](https://labs.convex.dev/auth/setup/manual).

Generate the JWT signing keypair and set it on the deployment:

```sh
cd apps/backend && node generateKeys.mjs   # prints JWT_PRIVATE_KEY + JWKS
# paste both into the Convex dashboard Environment Variables
```

Configure the OAuth provider env vars (Google + Apple). See the
[Google](https://labs.convex.dev/auth/config/oauth/google) and
[Apple](https://labs.convex.dev/auth/config/oauth/apple) guides for the callback
URL format (`<CONVEX_SITE_URL>/api/auth/callback/<provider>`).

```sh
cd apps/backend && npx convex env set AUTH_GOOGLE_ID <id>
cd apps/backend && npx convex env set AUTH_GOOGLE_SECRET <secret>
cd apps/backend && npx convex env set AUTH_APPLE_ID <service-id>
cd apps/backend && npx convex env set AUTH_APPLE_SECRET <jwt-secret>
```

For local dev only, enable the passwordless Anonymous sign-in button:

```sh
cd apps/backend && npx convex env set AUTH_ENABLE_ANONYMOUS true
```

For AI classification, set a Google AI Studio API key on each Convex deployment.
Convex environment variables are deployment-specific, so production needs the
explicit `--prod` command even when development is already configured:

```sh
cd apps/backend && npx convex env set GOOGLE_GENERATIVE_AI_API_KEY <your-google-ai-studio-key>
cd apps/backend && npx convex env set --prod GOOGLE_GENERATIVE_AI_API_KEY <your-google-ai-studio-key>
```

AI categorization observability is sent server-side to PostHog. Configure the
same variables on development and production (`--prod`):

```sh
cd apps/backend && npx convex env set POSTHOG_PROJECT_TOKEN <posthog-project-token>
cd apps/backend && npx convex env set POSTHOG_HOST https://us.i.posthog.com
cd apps/backend && npx convex env set OBSERVABILITY_ENV development
cd apps/backend && npx convex env set --prod POSTHOG_PROJECT_TOKEN <posthog-project-token>
cd apps/backend && npx convex env set --prod POSTHOG_HOST https://us.i.posthog.com
cd apps/backend && npx convex env set --prod OBSERVABILITY_ENV production
```

The pipeline emits `ai_categorization_succeeded`, `_partial`, `_not_found`, and
`_failed` with provider, model, item type, duration, environment, and a sanitized
error category when relevant. It never sends item content, URLs, item ids, or
user identifiers.

For the RevenueCat webhook, also set:

```sh
cd apps/backend && npx convex env set REVENUECAT_WEBHOOK_SECRET <webhook-secret>
```

### 4. App env

The iOS app reads `apps/ios/.env.local` (copy `apps/ios/.example.env`); `apps/ios/README.md`
covers it. The Android app's setup is in `apps/android/README.md`.

The web marketing site uses the Convex deployment for its Android waitlist;
analytics are optional (copy `apps/web/.env.example` to
`apps/web/.env.local`):

```sh
CONVEX_URL=<deployment-url>
CONVEX_SITE_URL=<deployment-site-url>
WAITLIST_SHARED_SECRET=<same value as on the Convex deployment>
NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN=<project-token>
NEXT_PUBLIC_POSTHOG_HOST=https://us.i.posthog.com
```

The Android waitlist also needs `RESEND_API_KEY` and `RESEND_FEEDBACK_FROM_EMAIL` on the
Convex deployment to send its confirmation email, and `RESEND_ANDROID_SEGMENT_ID` there to sync
signups to Resend. What each error status means is in
`apps/web/src/app/api/android-waitlist/route.ts`. Without the PostHog variables, web analytics
are a no-op.

### 5. Run

```sh
pnpm dev
```

Runs the web landing site via Turbo. It does not start the Convex backend.
Run the backend in a second terminal:

```sh
pnpm --filter backend exec convex dev
```

### 6. Test

```sh
pnpm --filter backend test       # vitest run
pnpm --filter web-app test       # vitest run
pnpm run coverage                 # backend and web Vitest coverage gates
pnpm run check                    # the whole gate: what CI runs, plus the dependency audit
```

Tests are `*.test.ts` files next to the code under `apps/backend/convex/` and
`apps/web/src/`. The iOS app runs `swift test --package-path apps/ios/ShelvrKit --skip Live`
and the Android app `./gradlew :kit:test` from `apps/android`. Convex function tests use `convex-test`
and opt into the edge runtime per file with a
`// @vitest-environment edge-runtime` pragma. Web tests use Vitest's Node
environment by default and opt into jsdom per file when browser APIs are needed.

## Domain model (Convex)

- **`items`**: saved links, images, and notes (`processing`, then `ready` or `failed`)
- **`spaces`**: themed collections owned by a user
- **`spaceItems`**: join table, with a `suggested` / `saved` / `dismissed` status
- **`itemOperations`**: per-import idempotency ledger
- **`subscriptions`**: one Pro entitlement row per user
- **`notificationDevices`** / **`notificationPreferences`** / **`weeklyDigests`** /
  **`itemReads`**: push tokens, weekly shelf settings, shelves, and read state
- **`waitlistSignups`**: platform availability waitlists and prior launch records

Public product APIs live in `items.ts`, `spaces.ts`, `subscriptions.ts`,
`notifications.ts`, and `users.ts`. The Node action pipeline is in `ai.ts`
(`processItem`, `recommendForSpace`, `steerItemForSpace`, `findProductLinks`).
Auth always derives `userId` from Convex Auth via
`model/auth.ts` (the stable users-table id extracted from the session-bearing
JWT `sub`), never from a client argument.

## Deploying

**Web** deploys itself: Vercel's Git integration checks every commit on `main`
(`apps/web/vercel.json` sets `turbo run build` as the build command). Its
`ignoreCommand` runs `turbo-ignore`, so Vercel builds and publishes only when a
push changes something the web app depends on, and cancels the deployment for
the rest, such as an app-only change. Keep the `turbo-ignore` version in step with `turbo` in the root
`package.json`. Android waitlist signup needs `WAITLIST_SHARED_SECRET` and a Convex site origin at
runtime: `CONVEX_SITE_URL`, or a `CONVEX_URL` containing `.convex.cloud`:

```sh
pnpm --filter web-app build
```

**Convex production** deploys through the Deploy workflow
(`.github/workflows/deploy.yml`). After CI completes on `main` it deploys the
backend, and nothing else. It does not ask for approval. Three checks guard
it instead: CI, the freshness check in every job that acts, and the
public-contract check on the pull request that got the commit onto `main`.
One-time setup is a deploy key from the Convex dashboard (production
deployment → Settings → Deploy keys), added as the `CONVEX_DEPLOY_KEY` repo
secret.

No client update ships from here. The Android app ships through
`.github/workflows/android-release.yml`, which deploys the same commit's backend first, so a
client never reaches anyone ahead of the functions it calls; `apps/android/README.md` covers
it. The iOS app ships through Xcode Cloud, covered in `apps/ios/README.md`.

Ordering rule: installed clients update on their own schedule, so deploy
backend changes the clients can tolerate first. Never push a Convex change an
installed client can't survive. Ship breaking changes as expand/contract
(add the tolerant version, tighten once old clients are gone).

## Adding dependencies

Install in the package that uses them:

```sh
pnpm --filter web-app add mypackage@latest
```

## Notes

- Web is marketing only at `/`, with no authenticated `/app` product pages
- See root `CLAUDE.md` for architecture guidance when working with agents
