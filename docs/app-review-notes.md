# App Review notes for Shelvr

Use these notes in App Store Connect when submitting Shelvr for review.

## Account access

- Sign in with **Sign in with Apple** or **Google**.
- No password account is required.
- New users choose a date or trip and preview a plan. The subscription offer comes before sign-in. Existing accounts can use **Already have an account? Sign in** on the opener.
- App Review can use its own Apple account through Sign in with Apple; no developer-issued credentials, one-time code, invitation, or special account state is required.
- A dedicated Google test account is optional fallback access. If one is supplied, enter the credentials in App Store Connect only, never in this repo or the app binary.
- Anonymous / "Continue without an account" is **dev-only** and disabled in production builds.

## Onboarding

1. **Opener:** tap **Get started** below the product previews.
2. **What would you like to plan?** Choose **Date nights** or **Trips**.
3. **City:** search or tap a city. Dates ask "Where are we going out?" and trips ask "Where to next?".
4. **Preferences:** for dates, select one or more activities, tap **Continue** and choose two or three stops. For trips, choose a companion, pick interests, tap **Continue** and use the day wheel for 1–15 days. The wheel defaults to three. Tap **Continue**. Preference questions also offer **Skip**.
5. **Try sharing a reel** guides the user through a simulated share. Tap the highlighted arrow, then **Share to…** and Shelvr. **More** also leads to Shelvr. The lesson does not post anything.
6. **Map:** tap a pin to inspect a place. **Skip** on the reel shows a preview without saving it. Tap **Plan a date** or **Plan a trip**.
7. **Summary:** the plan distinguishes reel places from suggestions. Swipe the day tabs on longer trips. **Continue** opens the RevenueCat paywall on first run before sign-in.
8. **Subscription:** review the offer, then open the plan picker to buy or restore in the sandbox. Use the back control on the first offer page to dismiss. Sign in with **Continue with Apple** or **Continue with Google**. Purchases made before sign-in are linked to the verified account and confirmed with the server.
9. **After sign-in:** free access depends on the server setting. Without free access or Pro, dismissing the offer can return to the summary. An invite sheet may appear. On completing onboarding, **Open my map** opens the Map. Unless skipped, the practice reel is queued for the account when save access is available. Notifications are optional after a save or through the trial reminder prompt.
10. Camera and Photo Library read permissions are **not** requested, during onboarding or after. This build cannot use the camera. A photo save, from Photo on the Add spots sheet, uses the system photo picker, which needs no permission. Saving a Passport or city card image asks only to add to Photos. The app also reads an optional trip cover: in a new trip, **Add cover photo** opens the system photo picker, which needs no Photo Library permission, and the chosen photo is shrunk and stored with that trip.
11. Onboarding never asks for an App Store rating. The app asks only through Apple's system prompt, at most once, after three saves have been read and none is still being read, when the user goes back from a save they opened to the Map or the Library. Apple decides whether the prompt appears.

## Core save loop

- **Link:** tap **+** in the bar at the bottom, then **Paste a link**, paste an Instagram Reel or TikTok link (any page link is accepted), and save. While Shelvr reads a save, the Library lists it with "Finding places…". If reading finishes within about 25 seconds, a map of the places it found opens; either way they appear on the Map and under their city, which the Library's "Cities" opens. When a save failed or names no place, the Library shows "Without a place", which opens those saves.
- **Photo (Pro):** **+**, then **Photo**, saves an image picked in the system photo picker. On the free plan it says photos need Pro and opens the paywall.
- **Place:** plain text shared to Shelvr, Add > Add a place, or Siri and Shortcuts ("Save a Place") search Apple Maps on the device; only a place the person picks is saved. The camera is not used.
- **Free plan:** an account without Pro gets 10 free saves. A save holds a slot while it is being read and keeps it once it finishes with a place in a city; a failed or placeless save gives its slot back, as does deleting a save still being read, but deleting a placed save does not. A shared Google Maps list counts as one save. Once all 10 are used, pasting a link and Retry open the paywall, and Add a place says to go Pro. For an Instagram or TikTok link, the share sheet keeps the refused link on the device, says it is waiting, and shows **See plans**, which opens the paywall in Shelvr. Other shares are queued, and Shelvr offers **See plans** when it opens. The link is saved after a purchase. Existing saves, city pages and Map stay open.
- **Share Sheet:** From Safari, Instagram or TikTok, share to Shelvr. While signed in, an Instagram or TikTok link saves automatically. Another link or an image saves after **Save** is tapped and Shelvr is opened, and plain text saves the place that is picked. While signed out, Shelvr preserves the intent and resumes after sign-in. During onboarding, a shared link is held on the device until sign-in. If the app is relaunched or interrupted mid-save, the pending marker and local session resume the flow on the next launch; successful completion or explicit abandonment clears them. If native payload cleanup fails, the completed session stays available, and an alert in Shelvr offers **Try again**, **Delete** or **Close**.

## Shared lists

- A shared list is one list of places that up to 8 people keep together. A person can be on 20 lists, and a list holds up to 200 places.
- The Library's "Collections" opens the person's shared lists. A list starts from "Start a shared list" on the "Add spots" sheet, or from "New collection" in the Collections toolbar.
- Starting a list needs Pro. The form takes a name and at least one city; places the owner already saved in those cities come along. "Invite" opens the share sheet with a link to `https://tryshelvr.app/l/<token>`.
- With Shelvr installed, the link opens the Join screen, which says "Free to join. You don’t need Pro." and has "Join list". Without the app, the web page shows the invite. A person who isn't signed in joins after sign-in, finishing onboarding first if they need to.
- Joining, opening the list, marking a place "We went" and leaving need no Pro. While the owner has Pro, a member without it can also add places and plan a date or a trip from the list. Everywhere else they still see the plan screen.
- Members see the list's name, its places with their pins and cities, the first name of whoever added each place, and "We went" marks. They don't see each other's saves, titles or captions. A place's source save opens only for the person who saved it.
- When another member adds places, each new place says "New from %{name}" with that member's first name. The labels clear once every new place has been shown, which can take a visit to each of the list's cities.
- The owner can "Remove" a member. That member loses the list, the old invite link stops working, and the places they added stay. Anyone can "Leave list". When the owner leaves, the oldest member whose account isn't being deleted becomes the owner. When no such member is left, the list is deleted.
- There is no report or block control. A list name is free text, and anyone holding a live link can join until the list is full. Removing a member is the only control, and it also replaces the link.

## Vote links

- A city page with places shows "Help me pick" near the city name. Pick up to 5 places. "Shuffle" suggests a different set of three when there are more than three places.
- "Pick for me" chooses one selected place. "Pick again" draws a different place when more than one is selected. "View save" opens the original save.
- "Ask friends" opens the share sheet with a link to `https://tryshelvr.app/p/<token>`. Making a vote link needs Pro. Without Pro, "Ask friends" opens the paywall.
- Voters need no app or account. They tap ✓ or ✕ on each place and may type a first name. The page shows the sender's first name, the city and the places, with a saved link's cover image but never a photo save.
- Tap the results card on the city page to see the votes. "Everyone said yes" lists every place all voters picked once at least two people have voted. Tap a place to open its save. While the link is open, "Ask friends" with the same places shares it again.
- A link closes after 7 days and is deleted a week later with its votes and names.
- The first vote on a link sends the sender one notification, at most once per link. Android files it under "Plan votes", and turning off "Save reminder notifications" in Profile → Settings stops it too.

## Pro / subscriptions (RevenueCat sandbox)

- Shelvr Pro gates saves past the 10 free ones, Plan a date, Plan a trip, editing or removing a save's places, starting a shared list, making a vote link, photo saves, and iPhone Search (Spotlight) indexing. For free accounts, a gated action opens the paywall. Plans start from **Go out** ("Plan a date" or "Plan a trip"), from a city page, from "Plan a trip" on the "Add spots" sheet, and from "Plan a date or trip" on a save, a saved place's sheet on the Map, or a Calendar day.
- Plans: **Annual** (labelled Yearly on the paywall; 7-day trial, then the yearly price) and **Weekly** (no trial). Both auto-renew until canceled.
- Lapsed subscribers are on the free plan: their existing saves stay open, and saves made while they had Pro do not count toward the 10.
- Present paywall from any gated action or Profile → View Pro plans.
- Closing the first paywall screen leads to sign-in during onboarding. In the signed-in app it returns to the previous screen. A signed-in account without Pro uses the app on the free plan and does not see the plan screen ("Pick a plan to open Shelvr"); that screen appears only if the free plan is turned off on the server.
- **Restore purchases** is available in Profile → Settings and on the plan picker, the last paywall screen. Subscription management is available through Profile → Pro / View Pro plans.
- Verify sandbox products show localized price, trial, renewal text, Terms, Privacy, and Restore on the plan picker.
- Backend entitlement is Convex `subscriptions` updated by the RevenueCat webhook, so expect a brief delay after purchase. Pull to refresh or reopen Profile if needed.

## Previous App Review issues

- **Build 9, Guideline 2.1(a):** Sign in with Apple was unresponsive and Google sign-in ended in an error. Authentication now uses the production `shelvr://auth/callback` OAuth return path for both providers.
- **Build 13, Guideline 5.6.3:** onboarding asked for an App Store rating before the user experienced the product. The onboarding rating step was removed, and onboarding still has none. The system prompt is now eligible only after three successfully processed saves, when the user returns to the Map or Library from a save they opened.
- **Builds 14 and 16, Guideline 2.1(b):** Apple's sandbox purchase flow displayed RevenueCat Error 23. The rejected build 14 artifact contained a different RevenueCat public SDK key from the current App Store app. Production builds now fail before compilation unless the Xcode Cloud workflow supplies an `appl_` App Store key. Before resubmission, inspect the new IPA and complete a clean sandbox purchase on iPhone and on iPad. From 1.0.18 the app runs natively on iPad; earlier builds ran there in iPhone compatibility mode.

## Account deletion

- Profile → Settings → **Delete account**.
- Deleting an account that used Sign in with Apple also revokes its Apple token, when Shelvr holds one. An account that last signed in before Shelvr began keeping that token has none: its deletion still removes everything, the revocation is skipped, and signing in again once stores a token.
- Confirmation explains what is deleted (saves, places, identity) and that **App Store subscriptions are not cancelled** by account deletion. The confirmation also has a **Manage subscription** button, shown to every user, which opens subscription management.
- Deletion also removes the places the user added to shared lists and takes them off every list, as if they had left it.
- After success the user is signed out.

## Legal and support

- Sign-in: tappable **Terms** and **Privacy Policy** (https://tryshelvr.app/terms, https://tryshelvr.app/privacy).
- Profile → Settings: Contact support, Restore purchases, Terms, and Privacy.
- Paywall fallback (only on SDK/network failure): a message and **Retry**. It offers no purchase. Terms and Privacy stay on sign-in and in Profile → Settings.

## Permissions

| Permission    | When requested                                                          | Why                                                                                  |
| ------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Location      | "Show my location" on the Map                                           | Center the map on the user; Map works without it                                     |
| Photos (add)  | Saving a Passport or city card image                                    | Save the image to the photo library; nothing is read from it                         |
| Notifications | Save reminder toggle after a save, in Settings, or trial reminder sheet | Reminders about saved places, trips and the trial, and the first vote on a vote link |

Shelvr does **not** record microphone audio and does not request microphone access in production.

## Privacy disclosures (summary)

- Account email via Apple/Google.
- Saved URLs, extracted page content and spoken words, and the places Gemini finds in them (AI runs automatically unless the account has a previously recorded opt-out).
- Questions asked in Help & feedback and the recent chat, sent to Gemini to answer from Shelvr's guide, under the same AI permission.
- Apple Maps receives place names to pin trip stops. The first plan uses bundled landmark thumbnails and activity icons. Showing the plan does not request the person’s location or look up its stops online.
- Shared list members see the list's places and each other's first names.
- Voters on a vote link: their choices and an optional first name, seen only by the person who sent the link and deleted with the link.
- Cities the user marks as visited, from a fixed list of 25, stored with the account as Passport city stamps and shown only to that user.
- RevenueCat subscription status.
- PostHog product analytics (not ads).
- Sentry crash, error and performance reports, not linked to the account.

## Backend / network

- Requires network access to the production Convex deployment and RevenueCat.
- AI classification and link extraction require outbound network from the backend.

## Bundle

- App: `app.shelvr.save`
- Share extension: `app.shelvr.save.expo-sharing-extension`
- App Group: `group.app.shelvr.save`

## Before submitting

- Run `pnpm run check` and test the signed production build on a physical iPhone and iPad.
- Walk through the paste-ready notes below on the selected TestFlight build before copying them into App Store Connect.
- Confirm `EXPO_PUBLIC_REVENUECAT_IOS_KEY`, `POSTHOG_PROJECT_TOKEN` and `SENTRY_AUTH_TOKEN` are set as secrets on the Xcode Cloud Release workflow.
- Confirm the production Convex deployment has working Apple/Google OAuth, AI, and RevenueCat webhook configuration.
- Confirm the Weekly and Annual subscriptions are attached to the submission, available in every intended territory, and render localized prices and renewal periods on the plan picker.
- Confirm the Annual 7-day trial offer is available in every intended storefront. Generic app actions use **View Pro plans** because the Weekly plan does not include a trial.
- Confirm App Privacy is published, matches `apps/ios/Shelvr/PrivacyInfo.xcprivacy` and the hosted Privacy Policy, and lists Crash Data (linked, because of PostHog) and Performance Data (from Sentry, not linked; declared in Sentry's own manifest).
- Add complete contact information and the notes below to App Review Information.
- Attach the preview video from `shelvr-notes/store-assets/preview/` as the review demo if it reflects the submitted build; otherwise record a fresh walkthrough of sign-in, onboarding, paywall, saving a reel link, a city page, restore, and account deletion.
- Remove every unresolved review issue or mark it resolved before resubmitting.

## TestFlight What to Test

On a test iPhone, keep the current App Store app installed. Note a known save, photo and subscription state before installing the TestFlight build. Sign in with the same Apple or Google account and confirm each one after the update. Share a reel from Safari and check the saved place in Map and Library. Try sharing a link while signed out and sharing plain text.

Use a separate eligible free account to check sandbox purchase, cancellation, and Restore purchases. After a test operator sends a Shelvr push with a known destination, tap it and confirm the screen. Test a spoken Siri save, a Spotlight result, and Visual Intelligence where supported.

Report the iOS version, TestFlight build number, steps and observed result. Keep private links, personal saves and account identifiers out of feedback.

## Paste-ready App Review notes

Paste everything after this paragraph into App Review Information's notes. These notes cover iOS 1.0.20. App Store Connect allows 4,000 characters, and `tools/onboarding-sync.test.mjs` fails when the text after this paragraph is longer.

Since 1.0.19, onboarding builds a sample date or trip, then presents the subscription offer before sign-in.

Shelvr is a private save-it-for-later app for Instagram Reels and TikToks. It uses AI to find the places a post names and file them under a city. It has no feed, no messaging and no public profiles. A user can share a plan or a Passport through an unlisted link, or invite people to a shared list.

Account access:

1. Launch Shelvr and tap "Get started".
2. Choose Date nights or Trips, pick a city and select activities or interests. Trips support 1–15 days.
3. Follow the sample reel’s share arrow, tap Share to… and choose Shelvr. This is a practice screen. Skip previews the map without queuing the reel.
4. Tap Plan a date or Plan a trip. On the suggested plan, tap Continue.

Subscription testing:

1. The paywall opens before sign-in. Use the plan picker to buy or restore in the sandbox, or dismiss from the first offer screen. Then sign in with Apple or Google. Reviewers can use their own Apple account without an invite or code.
2. Weekly and Annual (labelled Yearly) auto-renewing subscriptions are available. Annual includes a 7-day free trial for accounts that have not used one; Weekly has no trial.
3. The plan picker shows the price, renewal terms, Restore, Terms and Privacy.
4. After sign-in, an optional invite sheet may appear. Close dismisses it.

Core review flow:

1. Tap "Open my map" for the Map. The bar at the bottom has "Library", + and "Go out". The Profile button is at the top right.
2. Tap +, then "Paste a link", paste an Instagram Reel or TikTok link and tap "Save". It shows "Finding the spots…", then a map of the places found. With Pro, "Photo" on the + sheet saves an image from the system photo picker.
3. In the Library, tap a city under "Cities" to open its page: the places on a map and in a list, with "Plan a date" and "Plan a trip". Suggested places come from Apple Maps.
4. "Go out" offers "Plan a date", "Plan a trip", "Pick a spot" and "View calendar". The Library also opens "Trips", "Collections" (shared lists), "Passport" and "All saves". Its magnifier searches saves by place name and city.
5. Shelvr asks for location only when "Show my location" is tapped on the Map. It asks to add to Photos only when saving a Passport or city card image.

Shared lists:

A list holds places kept by people its owner invites, at most 8. Start one from +, then "Start a shared list". Joining needs a second account and an explicit tap; the list works with one. Members see the list's name, its places and each other's first names.

Share extension, Siri and iPhone Search:

1. In Safari, Instagram or TikTok, tap Share on a post and choose Shelvr.
2. In the Shortcuts app, run Shelvr's "Save a Link". The same action works through Siri.
3. With Pro, saved items appear in iPhone Search.

Third-party AI:

To find the places in a saved reel or TikTok, Shelvr sends its caption and spoken words to Google Gemini. Help & feedback sends the question and recent chat to Gemini, as it says on screen. Planning does not send the saved collection or visit history to Gemini.

Account and support controls:

- The Profile button opens Profile, which has "Invite friends", "Got an invite code?" (first 7 days), Help & feedback and Sign out. A friend who joins with the code and saves a place on their second day earns the inviter a free month of Pro (up to 3 in 12 months), granted by Shelvr's server with no payment. Profile > Settings has Contact support, Restore purchases, Manage subscription, Terms of Service, Privacy Policy and Delete account.
- Delete account permanently removes the user's saves, places (shared list additions too), subscription record and authentication identity. It does not cancel an App Store subscription, which Apple manages.
