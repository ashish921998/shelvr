# Localization

The locale contract is `locales/localization.config.json`: 12 App Store locale
codes map to nine bundled app catalogs (the four English markets share English).
The launch set is English, Japanese, Korean, French (France/Canada), German,
Spanish (Spain/Mexico), and Brazilian Portuguese. Other languages are deferred.
English is the fallback for unsupported device preferences. Regional preferences
use an available catalog in that language: for example, pt-PT uses pt-BR.

India uses English;
Bengali, Gujarati, Hindi, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil, Telugu
and Urdu catalogs are intentionally excluded. English (India) keeps regional
number/date formatting.

`locales/en.json` at the repository root is the source catalog, shared by the
Swift app, the Kotlin app and the backend's notification copy. Stable semantic
identifiers such as `homePlaces.spotCount` are lookup keys; English copy is a value
and can change without renaming a key.

- **SwiftUI app.** The Xcode project bundles the catalogs in `locales/`.
  `Copy` (`apps/ios/ShelvrKit/Sources/ShelvrInbox/Copy.swift`) picks the first
  supported locale in the device's preferred languages, else English, and looks
  a key up in that locale, then its language, then English. It fills
  `%{name}` placeholders and picks the plural form for a count.
- **Kotlin app.** `apps/android/app/src/main/res/values*/copy.xml` is written from
  `locales/*.json` by `pnpm localization:generate`; do not edit it by hand.
  `pnpm run check` and `:kit:test` fail when the committed files no longer match
  the catalogs. [`apps/android/README.md`](../../apps/android/README.md#copy-and-analytics)
  covers how to read them.

Use complete sentences with named `%{values}`; never concatenate translated
fragments around counts. Plural messages contain the CLDR cardinal categories
required by their locale (`one`/`other`, plus `many` where applicable; Japanese
and Korean use `other`). Notification delivery uses the `make-plural` rules in
`convex/model/localization.ts`. Use `%{formattedCount}` inside every plural
variant so selection uses the number and interpolation uses regional number
formatting.

Translate interface copy when rendering. Saved titles, tags, notes, album names,
and space names are user-owned and must be passed as values, not translation
keys. Onboarding survey answers retain stable identifiers. Shelvr, Shelvr Pro,
product names, URLs and support addresses stay unchanged.

After modifying the source, update every locale and run:

```sh
pnpm localization:generate
pnpm run check
```

The generator (`tools/generate-localizations.mjs`) validates key, plural-category
and placeholder parity across every catalog before writing anything, then writes
`convex/model/notificationTranslations.json` and the Android app's `copy.xml`
string resources. Do not hand-edit those files.
`tools/localization.test.mjs` runs the generator with `--check` to verify the
committed outputs are reproducible, and checks protected brand names, untranslated
sentences and each locale's register. These checks do not prove that every
user-facing string or translation is correct.

Notification delivery interpolates a `%{formattedCount}` value and, for named
copies, a `%{title}` value. Plan vote copy interpolates `%{city}`, `%{name}` and
`%{place}`. The generator rejects digest variants, and the plan vote keys
`plan.votePushTitle`, `plan.wouldGo`, `plan.wouldPass`, `plan.someoneWouldGo` and
`plan.someoneWouldPass`, with missing, repeated or additional placeholders before
writing any resources; richer notification templates require updating that
delivery contract first.

## External localization surfaces

RevenueCat owns the actual purchase sheet and Customer Center copy. Their remotely
configured localizations and App Store product metadata are separate from the
bundled fallback/paywall/profile UI. Prices and currency remain store-provided. Check the remote configuration and sandbox purchase flow
before advertising complete end-to-end translated purchases. Weekly push copy is generated into `convex/model/notificationTranslations.json`
from the same catalog. Device registration accepts an optional locale; older clients
continue to work, and previously registered devices without a locale retain the
legacy English payload.

Store screenshot images and marketing copy belong in `shelvr-notes`. Keep store
locale codes distinct from app locale codes using the manifest mapping. The
vibe-aso screenshot workflow uses real app captures, localized headings, script
fonts and fit checks. Existing source designs must be checked against the current
app before publication; screenshots with English UI inside a translated heading
must not be described as fully localized app captures.

## Review and release status

The launch catalogs are AI-generated drafts with automated contract checks and AI
copy corrections. Native-speaker review is still outstanding. Passing tests is
not evidence of idiomatic language, correct terminology, or visual fit on a device.
Review the nine app catalogs in their screen context and the twelve store locales
before release, prioritizing onboarding, purchase/account text, permission prompts,
notification copy and screenshot headings. Review handoff CSVs and screenshot
planning assets belong in `shelvr-notes/store-assets/localization/`.

Store listing text has been staged separately in the approved App Store 1.0.3
draft. RevenueCat paywall translations are saved as an unpublished draft; Customer
Center already has populated base-language translations for the launch languages.
Publication, native-speaker review, localized screenshots, sandbox purchases and
native archive/device QA remain release steps.
