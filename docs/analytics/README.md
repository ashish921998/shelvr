# Useful returns

[PostHog dashboard](https://us.posthog.com/project/546847/dashboard/2073640)

The app records behavior; this dashboard is for the product team. It does not add a countdown, reminder, or analytics screen to Shelvr.

## Metric contract

- A save is an item successfully created in Convex, timed by `_creationTime`, not a photo's original `capturedAt`. Link, note, share-sheet, onboarding, and camera imports all converge on the instrumented creation paths.
- A reopen is a focused, foreground item view in a nonempty PostHog session different from the original save session, within seven days of creation. Preloaded adjacent pages do not generate opens. Repeated opens count once per item in the report.
- A useful return is a reopen followed by `copy` or a platform-confirmed `share` of the same item in that return session, also within seven days of creation. This is an observable action signal, not proof that someone read an article or cooked a recipe.
- Session matching is intentionally strict: if PostHog rotates the session ID between the open and the action, that action does not qualify unless another open is recorded in the new session. This can undercount long or interrupted engagements. A rotated session can also qualify as a reopen; sessions are an operational proxy for a return, not proof of a separate visit. Do not compare this metric directly with a day-based return rate.
- In the Expo builds, sharing an image through `expo-sharing` reports `share_sheet_opened`, because that API cannot distinguish completion from cancellation. It is excluded from the useful-return rate. Map, search, source, phone, email, message, and calendar handoffs are recorded separately and also excluded from this first metric.
- The report evaluates 30 days of mature cohorts: items created 37–7 days ago. Recent saves are not prematurely counted as failures. Missing save sessions are displayed separately and excluded from rates; older app versions remain compatible but cannot establish a reliable return baseline.
- Grouping uses the authenticated user's ID and item ID. Only `environment = production` and `analytics_version = 1` events enter the report. Development fixtures are excluded from item views/actions; development QA events never enter production rates.

`useful-returns.sql` is the query saved in insight `a5igr9Re`. The second dashboard tile, `bLMQZLKB`, shows production collection health without waiting for cohorts to mature.

## Events

| Event                           | Origin                                                                                                                                                                                         | Important fields                                                                                                                                |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `item_saved`                    | Convex, once per creation transaction                                                                                                                                                          | `item_id`, `item_type`, `saved_at`, `save_session_id`, `save_source`, optional `operation_id`                                                   |
| `item_processed`                | Convex, at most once per run, for its first outcome; refresh and superseded runs send none, and a run that finishes after the stale sweep failed it is not counted again                       | `item_id`, `item_type`, `outcome`, optional `failure_reason`/`enrichment`, `processing_ms`                                                      |
| `save_attempt_started`          | Native client, once per submitted save operation                                                                                                                                               | `save_source`, `save_kind`, optional `operation_id`                                                                                             |
| `save_failed`                   | Native client, once per failed save operation                                                                                                                                                  | `save_source`, `save_kind`, `stage`, optional `operation_id`                                                                                    |
| `item_opened`                   | Focused item pager / foreground return                                                                                                                                                         | `item_id`, `item_type`, `saved_at`, `item_age_ms`, `source`, SDK `$session_id`                                                                  |
| `item_action`                   | Item detail actions, feed sharing, Open in Maps from a Home card (`action: open_maps`, which the detail page also sends), and the first saved edit per note page visit (`action: note_edited`) | Same item fields, `action`, SDK `$session_id`                                                                                                   |
| `item_space_membership_changed` | Space corrections and Undo                                                                                                                                                                     | `item_id`, `space_id`, `membership_added`, `undone`                                                                                             |
| `date_plan_sent`                | SwiftUI and Kotlin apps, a tap on Send to your date: in a date plan's invite sheet on iPhone, on the date plan itself on Android                                                               | None. Neither share sheet reports a result, so there is no `shared`                                                                             |
| `date_plan_saved`               | SwiftUI and Kotlin apps, when the Save to day button saves a date plan                                                                                                                         | `kind`, `stops`, `day_chosen` (`true` when the day is not the default the screen opened with, which is today, or on iPhone tomorrow from 22:00) |
| `passport_opened`               | SwiftUI and Kotlin apps, once each time the Passport is opened, when its stamps load                                                                                                           | `places`                                                                                                                                        |

All events include `environment` and `analytics_version`. `item_saved` and
`item_processed` join on `item_id`; `operation_id` additionally joins a client
attempt to an idempotent link, note, share, or image operation when one exists.
These events send identifiers and categorical metadata, not saved text, URLs,
images, or Space names. Existing event contracts remain available.

Server delivery retries up to three times with the same event UUID and original timestamp. Failed telemetry delivery never rolls back an already committed save. Item-level aggregation also prevents duplicate deliveries from inflating the denominator.

## Filing behavior

Both article and image/note detail layouts show current Spaces and a Change action. Feed menus also link to Change spaces. The membership sheet offers Undo after a successful add/remove, disables edits during the request, and restores the previous selection with a visible error on failure. Accepting a suggestion from item detail also offers Undo.

Removing a saved membership now retains a `dismissed` record. Both AI classification passes respect that decision. Explicitly adding it again restores `saved`; AI cannot override that correction. This also applies to legacy memberships without an explicit status.

## Configuration and rollout

- Development backend verified on `amicable-antelope-639`; production backend is not deployed by this task.
- Deploy the backend before releasing the app, because the new client sends optional `analyticsSessionId` arguments. Existing clients remain valid against the new backend.
- Backend requires `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST` pointing to the Shelvr project, with `OBSERVABILITY_ENV=production` in production. Missing tokens disable telemetry without breaking saves.
- Production app configuration defaults to Shelvr's public ingestion key and US ingestion host; explicit environment variables override these defaults. Development remains opt-in. Local development analytics was enabled in the ignored `.env.local` for end-to-end QA.
- Final seven-day results first appear after an instrumented production cohort matures. Existing historical saves cannot be backfilled into a trustworthy save-session baseline.
- AI-inferred purpose and contextual resurfacing remain the next phase; this establishes the baseline for evaluating them.

## Verification

Run `pnpm run check` for lint, TypeScript, and unit/backend tests. Regression tests cover persistent removal, explicit restoration, authorization, canonical save timestamps, idempotent retries, telemetry UUID reuse, unavailable analytics, and content-free item event properties.

`validate-useful-returns.sql` runs synthetic rows directly through PostHog's SQL engine without inserting events. Expected: `valid` reopens and acts; `same_session` and `too_late` do neither; `unknown_session` is unmeasurable; `immature` is absent; `action_before_open` and `different_session` reopen but do not count as useful returns.

### Verification on 8 September 2026

- Lint and TypeScript passed; all 332 tests across 26 files passed.
- iPhone 17 Pro Max simulator: both plain-link and article-reader layouts showed current placement and Change. Removing a saved recipe displayed Undo; restoring it restored the membership. Adding the test article to Recipes showed the confirmation; Undo returned it to the inbox and cleared the notice.
- A disposable development save produced real `item_saved`, `item_opened`, and `item_action` events in PostHog with matching item/user identifiers. The save-session open/copy returned `0` reopens and `0` useful returns.
- Starting a new development analytics session, reopening the same item, and copying its link returned `1` reopen and `1` useful return. The QA-only query removed the cohort-maturity cutoff; the production query kept it and remained empty. No production user behavior is implied by this test.
- The disposable item was deleted afterward. The original recipe membership was restored.
- Runtime logs showed no errors during the check; existing Apple zoom-child and RevenueCat cached-login warnings were visible.
