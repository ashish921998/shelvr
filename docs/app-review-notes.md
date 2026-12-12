# App Review notes for Shelvr

Use these notes in App Store Connect when submitting Shelvr for review.

## Account access

- Sign in with **Sign in with Apple** or **Google**.
- No password account is required.
- Reviewer path: onboarding opener → "What are you planning first?" (tap **Date nights** or **Trips**) → "How many places have you saved?" → on the Trips path only, "Where have you been?" (tap cities, then **Continue**, or **Skip**) → a chart from scattered saves to a plan (**Continue**) → a city → the city statement (**Continue**) → a sample reel → a first-save screen (**Continue**) → its spots on a map → a three-slide carousel → notifications → a summary of the answers (**Keep my map**) → **Continue with Apple** → paywall (three screens, ending in the plan picker where you buy or start the trial in the sandbox) → "You’re all set." (**Open my map**) → the Map. Every onboarding screen after "What are you planning first?", up to the summary, has **Skip** at the top right. It moves to the next screen without requiring another answer. On the sample reel it goes straight to its spots, past the first-save screen. The notifications screen is skipped when iOS already has an answer. The paywall fills the screen. While the free plan is on, closing it finishes onboarding without a purchase and goes on to the Map on the free plan (10 free saves); with the free plan turned off on the server, closing returns to the summary. Anyone whose paywall cannot load also goes on to the Map (with the free plan off, to the plan screen instead), and an account that already has Pro skips the paywall. Existing accounts can use **Already have an account? Sign in** on the opener.
- App Review can use its own Apple account through Sign in with Apple; no developer-issued credentials, one-time code, invitation, or special account state is required.
- A dedicated Google test account is optional fallback access. If one is supplied, enter the credentials in App Store Connect only, never in this repo or the app binary.
- Anonymous / "Continue without account" is **dev-only** and disabled in production builds.

## Onboarding

1. **Opener:** four labeled previews show Your cities, the San Francisco map with pins for saved places, two date stops with the walking time and **Send to your date**, and a trip itinerary with stops grouped by day. The carousel advances every five seconds until the user swipes. Reduce Motion, a screen reader, or large text keeps the carousel on its current preview until the user moves it. The **Get started** button and **Already have an account? Sign in** link stay below the carousel.
2. **What are you planning first?:** two large choices, **Date nights** and **Trips**, with the line "Pick one now. You can do the other later." One tap picks a path and moves on; this screen has no **Skip**. The rest of onboarding follows that path: the chart's goal, the city question, the first carousel slide, the sample reminders and the paywall's wording. The other plan type stays available in the app.
3. **How many places have you saved?:** one answer of **Just a few**, **10 to 50**, **50 to 200**, **Hundreds** or **I've lost count**. **Continue** waits for an answer; **Skip** at the top right moves on without one. The screen after each of the first three questions opens with a short line that repeats the answer back, such as "Trips it is. We’ll turn your saves into days."; a skipped question gets none, and no question is asked twice.
4. **Where have you been?** (Trips path only): photo tiles of 25 cities with a "Search cities" field; any number can be picked. **Continue** waits for at least one; **Skip** moves on with none. The picks stay on the device until sign-in, then are saved to the account as city stamps in the Passport, on the free plan too; when cities were picked, the paywall's first headline counts them. Adding more cities later, from **I’ve been to…** in the Passport, needs Pro. No location is read.
5. **Chart:** the headline "Let’s put your saves to use.", and a curve that draws itself from "Lost in your saves" (Now) to "Date night planned", "Trip planned" or "Weekend planned", following the path. It is drawn already with Reduce Motion on. **Continue** moves on.
6. **City:** photo tiles of the 25 cities, plus "Not sure yet" (Trips path) or "Somewhere else" (Date nights path). The title is "Where’s your next trip?" on the Trips path and "Where do you go out?" on the Date nights path. One tap picks a city and moves on. The answer is retained, and the demonstration plays that city's reel.
7. **Echo of the city:** a statement screen names the city whose reel the demonstration plays, and praises it when the person picked it. One button, **Continue**.
8. **Sample reel:** "Try saving this reel." shows a real public Instagram reel labelled a sample, muted, credited to its creator. Each of the 25 cities has its own reel about the city's hidden gems, used for every goal; a skipped city uses Austin's reel. The app loads the reel's public embed page out of sight and plays its video in its own player, over the sample city's photo, which stays when the reel cannot load. The map and carousel use that reel's city and three of its places. The video cannot be tapped. Everything after it is drawn inside the app (not the system share sheet), one tap per screen, with a pill naming the tap:
   - **Share** on the post opens a drawn Instagram share panel; **Share to…** opens a drawn iOS share sheet; **More** opens a drawn Apps list with **Shelvr** selectable immediately. Tapping it shows "Finding the spots…" for about a second and moves on. The demo has no pinning or Favorites-editing steps and does not change the real share sheet. Nothing is shared or saved, and no save or place lookup is sent to Shelvr's servers. The reel's embed page and video load from Instagram, and product analytics record the step, as on every onboarding screen.
   - **First save:** a centered statement screen congratulates the first save, with light confetti (none with Reduce Motion) and **Continue**.
   - **Spots:** a preview of the city page the save lands on. A full-width map, labelled "Added to" the city, drops a pin for each of three places the reel names, in its order. A sheet under it names the city with the count of places, credits the reel's creator, and lists the place names. **Continue** opens the next screen.
   - **Carousel:** three slides, each over a drawn card built from the sample. The first follows the path: on Date nights it retires the where-should-we-eat question, on Trips it is "Your trip, planned day by day." Then "Plan it together with your people." and "Every place you saved, on one map." Tapping a card or swiping moves to the next slide; **Continue** advances a slide, and on the last moves on.
   - **Notifications:** "Don’t miss the places you saved." shows sample reminders built from the same sample: on the Trips path the evening before a trip and a saved place the user has not been to, and on the Date nights path only the saved place. **Turn on reminders** shows the iOS notification permission, and either answer moves on to the summary. **Not now** and **Skip** move on without asking. The screen is skipped when iOS already has an answer, whichever it was. Reminders are optional: nothing in the app depends on them.
   - **Summary:** a title naming the city and the path (on Date nights, Your date nights in Austin; on Trips, Your Austin map), built from the answers: the sample map with its three places, stickers for each answer (the path, the city, the number of saves, and on Trips how many cities were picked, such as Been to 2 cities), and the place names. Before an account exists it adds "Sign in next to keep it." After **Skip** on the sample reel, it says the map is a preview, drops that line, and the button reads **Start my map** instead, since nothing will be saved. It has no **Skip**. Back skips the notifications screen when iOS already has an answer. **Keep my map** (or **Start my map**) asks a signed-out person to sign in first; once signed in, the app checks the account and opens the paywall unless it already has Pro.
   - Every screen after the opener has a back button to the screen before.
   - The reel's link is kept on the device and saved to the account as its first save once the account is signed in, as if the user had shared it. On the free plan it uses one of the 10 free saves. After **Skip** on the sample reel, nothing is saved.
9. **Paywall:** the RevenueCat paywall, which has three screens. The opener, "Save the link. Shelvr does the filing.", shows a short carousel of what Shelvr does and has **Continue**. The trial explainer, "Get a heads-up before you pay", describes the 7-day trial on the Annual plan, which the paywall labels Yearly: Today, a reminder before the trial ends that is sent only if the user turns it on, and Day 7, when annual billing begins. It says to cancel at least 24 hours before the trial ends to avoid a charge, and where to cancel (Settings > your name > Subscriptions). **See plans** continues. The plan picker, "Pick a plan", offers **Yearly** (7-day trial, then the yearly price) and **Weekly** (no trial), each with its localized price. The buy button reads "Try for $0.00, then <price>/year" for Yearly with the trial (the zero is shown in the storefront's currency), and "Subscribe for <price>/week" for Weekly. The renewal line above the button, **Restore**, **Terms**, and **Privacy** are on this screen. These three screens are the offering for an account that can still start the trial, which includes a fresh sandbox account. An account that has already used its trial is shown a separate no-trial offering instead, which this note does not cover. The paywall fills the screen. Its first screen has a back arrow that closes it; during onboarding, while the free plan is on, closing finishes onboarding and goes on to the Map on the free plan (with it off, closing returns to the summary). Its second and third screens can go back to the paywall screen before them. Anyone whose paywall cannot load also goes on to the Map (with the free plan off, to the plan screen instead), and an account that already has Pro skips the paywall. The paywall opens only after Sign in with Apple or Google, so a purchase or restore attaches to that account, and Shelvr then saves anything the user shared to Shelvr meanwhile. Once a trial has started, a sheet titled "Want a heads-up before you're charged?" offers the trial reminder when notifications are off and iOS can still ask, and its **Remind me** button asks for the iOS notification permission.
10. **After sign-in:** "You’re all set." names the city, with light confetti (none with Reduce Motion), the answer stickers and, unless **Skip** was tapped on the sample reel, the city map with the reel's three places labelled "Added to" the city and a line that they appear on the Map once the reel is read. **Open my map** opens the Map tab underneath; the app opens on the Map tab; the bar at the bottom switches between Calendar, Map, Explore and Search. After onboarding and sign-in, on the free plan or with Pro, the demonstrated reel is saved through the normal link-reading flow, unless **Skip** was tapped on the sample reel. It appears under "Finding places…" during reading, then under its city when places are found. The "What should we call you?" sheet appears only when someone starts, joins or opens a shared list without a first name.
11. Camera and Photo Library read permissions are **not** requested, during onboarding or after. This build cannot use the camera. A photo save, from Photo on the Add spots screen, uses the system photo picker, which needs no permission. Saving a Passport or city card image asks only to add to Photos. The app also reads an optional trip cover: in a new trip, **Add cover photo** opens the system photo picker, which needs no Photo Library permission, and the chosen photo is shrunk and stored with that trip.
12. Onboarding never asks for an App Store rating. The app asks only through Apple's system prompt, at most once, after three saves have been read and none is still being read, when the user goes back from a save they opened to the Calendar, Map, Explore or Search tab. Apple decides whether the prompt appears.

## Core save loop

- **Link:** tap **+** at the top right of any tab, then **Paste a link**, paste an Instagram Reel or TikTok link (any page link is accepted), and save. While Shelvr reads a save, Explore lists it with "Finding places…". Once reading finishes, its places appear on the Map and under their city, which Explore's "Cities" opens. When a save failed or names no place, Explore shows "Without a place", which opens those saves.
- **Photo (Pro):** **+**, then **Photo**, saves an image picked in the system photo picker. On the free plan it says photos need Pro and opens the paywall.
- **Note:** a note saves through Siri or Shortcuts ("Save a Note"), or when plain text without a link is shared to Shelvr. The camera is not used.
- **Free plan:** an account without Pro gets 10 free saves. A save holds a slot while it is being read and keeps it once it finishes with a place in a city; a failed or placeless save gives its slot back, as does deleting a save still being read, but deleting a placed save does not. A shared Google Maps list counts as one save. Once all 10 are used, adding a save in the app, Retry and the share sheet open the paywall; the share sheet can keep the link and save it right after a purchase. Existing saves, city pages and Map stay open.
- **Share Sheet:** From Safari, Instagram or TikTok, share to Shelvr. While signed in, content saves automatically. While signed out, Shelvr preserves the intent and resumes after sign-in. During onboarding, a shared link is held on the device until sign-in. If the app is relaunched or interrupted mid-save, the pending marker and local session resume the flow on the next launch; successful completion or explicit abandonment clears them. If native payload cleanup fails, the completed session stays available for **Try again** or **Cancel**.

## Shared lists

- A shared list is one list of places that up to 8 people keep together. A person can be on 20 lists, and a list holds up to 200 places.
- Explore's "Collections" opens the person's shared lists. A list starts from "Start a shared list" on the "Add spots" sheet, or from "New collection" in the Collections toolbar.
- Starting a list needs Pro. The form takes a name and at least one city; places the owner already saved in those cities come along. "Send invite" opens the share sheet with a link to `https://tryshelvr.app/l/<token>`.
- With Shelvr installed, the link opens the Join screen, which says "Free to join. You don’t need Pro." and has "Join list". Without the app, the web page shows the invite. A person who isn't signed in joins after sign-in, finishing onboarding first if they need to.
- Joining, opening the list, marking a place "We went" and leaving need no Pro. While the owner has Pro, a member without it can also add places and plan a date or a trip from the list. Everywhere else they still see the plan screen.
- Members see the list's name, its places with their pins and cities, the first name of whoever added each place, and "We went" marks. They don't see each other's saves, titles or captions. A place's source save opens only for the person who saved it.
- When another member adds places, each new place says "New from %{name}" with that member's first name. The labels clear once every new place has been shown, which can take a visit to each of the list's cities.
- The owner can "Remove" a member. That member loses the list, the old invite link stops working, and the places they added stay. Anyone can "Leave list". When the owner leaves, the oldest member whose account isn't being deleted becomes the owner. When no such member is left, the list is deleted.
- There is no report or block control. A list name is free text, and anyone holding a live link can join until the list is full. Removing a member is the only control, and it also replaces the link.

## Vote links

- A city page with places shows "Ask someone" under the place count. Making a vote link needs Pro, and without Pro the row opens the paywall.
- The sheet lists the city's places, and up to 5 can be picked. "Send vote link" opens the share sheet with a link to `https://tryshelvr.app/p/<token>`.
- Voters need no app or account. They tap ✓ or ✕ on each place and may type a first name. The page shows the sender's first name, the city and the places, with a saved link's cover image but never a photo save.
- Votes appear on the city page as they land, with the newest vote, how many people voted, the days left, and a tally on each place. While the link is open, "Share" sends it again.
- A link closes after 7 days and is deleted a week later with its votes and names.
- The first vote on a link sends the sender one notification, at most once per link. Android files it under "Plan votes", and turning off "Save reminder notifications" in Profile → Settings stops it too.

## Pro / subscriptions (RevenueCat sandbox)

- Shelvr Pro gates saves past the 10 free ones, Plan a date, Plan a trip, editing or removing a save's places, starting a shared list, making a vote link, photo saves, and iPhone Search (Spotlight) indexing. For free accounts, a gated action opens the paywall. Plans start from "Make a plan" on the Map or a city page, and from "Plan a date" on a Calendar day.
- Plans: **Annual** (labelled Yearly on the paywall; 7-day trial, then the yearly price) and **Weekly** (no trial). Both auto-renew until canceled.
- Lapsed subscribers are on the free plan: their existing saves stay open, and saves made while they had Pro do not count toward the 10.
- Present paywall from any gated action or Profile → View Pro plans.
- The paywall fills the screen, and the back arrow on its first screen closes it and returns to the screen that opened it. A signed-in account without Pro uses the app on the free plan and does not see the plan screen ("Pick a plan to open Shelvr"); that screen appears only if the free plan is turned off on the server.
- **Restore purchases** is available in Profile → Settings and on the plan picker, the last paywall screen. Subscription management is available through Profile → Pro / View Pro plans.
- Verify sandbox products show localized price, trial, renewal text, Terms, Privacy, and Restore on the plan picker.
- Backend entitlement is Convex `subscriptions` updated by the RevenueCat webhook, so expect a brief delay after purchase. Pull to refresh or reopen Profile if needed.

## Previous App Review issues

- **Build 9, Guideline 2.1(a):** Sign in with Apple was unresponsive and Google sign-in ended in an error. Authentication now uses the production `shelvr://auth/callback` OAuth return path for both providers.
- **Build 13, Guideline 5.6.3:** onboarding asked for an App Store rating before the user experienced the product. The onboarding rating step was removed, and onboarding still has none. The system prompt is now eligible only after three successfully processed saves, when the user returns to the Map or Library from a save they opened.
- **Builds 14 and 16, Guideline 2.1(b):** Apple's sandbox purchase flow displayed RevenueCat Error 23. The rejected build 14 artifact contained a different RevenueCat public SDK key from the current App Store app. Production builds now fail before compilation unless EAS supplies an `appl_` App Store key and an HTTPS Convex URL. Before resubmission, inspect the new IPA and complete a clean sandbox purchase on iPhone, and on iPad in iPhone compatibility mode (`supportsTablet` is false, so there is no native iPad layout).

## Account deletion

- Profile → Settings → **Delete account**.
- Deleting an account that used Sign in with Apple also revokes its Apple token, when Shelvr holds one. Shelvr started keeping that token with this release, so an account that last signed in before it has none: its deletion still removes everything, the revocation is skipped, and signing in again once stores a token.
- Confirmation explains what is deleted (saves, places, identity) and that **App Store subscriptions are not cancelled** by account deletion. A user with an active subscription or trial also gets a **Manage subscription** button on that confirmation.
- Deletion also removes the places the user added to shared lists and takes them off every list, as if they had left it.
- After success the user is signed out.

## Legal and support

- Sign-in: tappable **Terms** and **Privacy Policy** (https://tryshelvr.app/terms, https://tryshelvr.app/privacy).
- Profile → Settings: Contact support, Restore purchases, Terms, and Privacy.
- Paywall fallback (only on SDK/network failure): Terms and Privacy links plus retry.

## Permissions

| Permission    | When requested                                                 | Why                                                                                  |
| ------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Location      | "Show my location" on the Map                                  | Center the map on the user; Map works without it                                     |
| Photos (add)  | Saving a Passport or city card image                           | Save the image to the photo library; nothing is read from it                         |
| Notifications | "Turn on reminders" in onboarding, or the trial reminder sheet | Reminders about saved places, trips and the trial, and the first vote on a vote link |

Shelvr does **not** record microphone audio and does not request microphone access in production.

## Privacy disclosures (summary)

- Account email via Apple/Google.
- Saved URLs, extracted page content and spoken words, and the places Gemini finds in them (AI runs automatically unless the account has a previously recorded opt-out).
- Place names sent to Apple Maps to pin a trip's stops (no live location tracking).
- Shared list members see the list's places and each other's first names.
- Voters on a vote link: their choices and an optional first name, seen only by the person who sent the link and deleted with the link.
- Cities the user marks as visited, from a fixed list of 25, stored with the account as Passport city stamps and shown only to that user.
- RevenueCat subscription status.
- PostHog product analytics (not ads).

## Backend / network

- Requires network access to the production Convex deployment and RevenueCat.
- AI classification and link extraction require outbound network from the backend.

## Bundle

- App: `app.shelvr.save`
- Share extension: `app.shelvr.save.expo-sharing-extension`
- App Group: `group.app.shelvr.save`

## Before submitting

- Run `pnpm run check` and test the signed production build on a physical iPhone.
- Confirm `EXPO_PUBLIC_CONVEX_URL` and `EXPO_PUBLIC_REVENUECAT_IOS_KEY` exist in the EAS production environment.
- Confirm the production Convex deployment has working Apple/Google OAuth, AI, and RevenueCat webhook configuration.
- Confirm the Weekly and Annual subscriptions are attached to the submission, available in every intended territory, and render localized prices and renewal periods on the plan picker.
- Confirm the Annual 7-day trial offer is available in every intended storefront. Generic app actions use **View Pro plans** because the Weekly plan does not include a trial.
- Confirm App Privacy is published and matches `apps/native/privacy.json`, `ios.privacyManifests`, and the hosted Privacy Policy.
- Add complete contact information and the notes below to App Review Information.
- Attach the preview video from `shelvr-notes/store-assets/preview/` as the review demo if it reflects the submitted build; otherwise record a fresh walkthrough of sign-in, onboarding, paywall, saving a reel link, a city page, restore, and account deletion.
- Remove every unresolved review issue or mark it resolved before resubmitting.

## Paste-ready App Review notes

Paste everything after this paragraph into App Review Information's notes. It is the text for 1.0.16, the third SwiftUI release, whose home has four tabs: Calendar, Map, Explore and Search. App Store Connect allows 4,000 characters, and `tools/onboarding-sync.test.mjs` fails when the text after this paragraph is longer.

New in 1.0.16: when the app opens with no connection, it shows an Offline screen with Try again and Sign out instead of a spinner that never ends. After three saves have been read, the app may ask once for a rating through Apple's system prompt (never during onboarding). 1.0.15 refreshed onboarding with a sample reel and the places map it makes, and 1.0.14 rebuilt the iOS app in SwiftUI on the same Shelvr account, backend and subscriptions.

Shelvr is a private save-it-for-later app for Instagram Reels and TikToks. It uses AI to find the places a post names and file them under a city. It has no feed, no messaging and no public profiles. A user can share a plan or a Passport through an unlisted link, or invite people to a shared list.

Account access:

1. Launch Shelvr and tap "Get started".
2. Choose Date nights or Trips (this question has no Skip), answer or skip the questions about saves and cities, then pick a city to try.
3. On the sample reel, follow the pills to Share, then Shelvr. This is a demonstration drawn inside the app.
4. Tap "Keep my map", then choose Continue with Apple. App Review may use its own Apple account; no invitation or code is needed.

Subscription testing:

1. The RevenueCat paywall (Apple sandbox) follows onboarding. It has three screens: "Save the link. Shelvr does the filing.", "Get a heads-up before you pay" and "Pick a plan". Tap Continue, then See plans, then buy or start the trial with a sandbox account.
2. Weekly and Annual (labelled Yearly) auto-renewing subscriptions are available. Annual includes a 7-day free trial for accounts that have not used one; Weekly has no trial.
3. The plan picker shows the price, renewal terms, Restore, Terms and Privacy.

Core review flow:

1. Tap "Open my map" for the Map tab. The bar at the bottom switches between Calendar, Map, Explore and Search. Every tab has + and the Profile button at the top right.
2. Tap +, then "Paste a link", paste an Instagram Reel or TikTok link and tap "Save". The save shows processing, then its places appear on the Map and under their city in Explore. With Pro, "Photo" on the same screen saves an image from the system photo picker.
3. In Explore, tap "Cities", then a city to open its page: a map with a pin per place and a list of the places. Tap "Make a plan", then "Tonight", "Pick a day" or "A few days" for a day-by-day trip. Suggested places come from Apple Maps.
4. Calendar shows the week's trips and saved date plans, and a day from today on offers "Plan a date". Explore also opens "Trips", "Collections" (shared lists), "Passport" and "All saves". Search looks through the user's saves.
5. Shelvr asks for location only when "Show my location" is tapped on the Map; Map works without it. It asks to add to Photos only when saving a Passport or city card image.

Shared lists:

A list holds places kept by people its owner invites, at most 8. Start one from +, then "Start a shared list". Joining needs a second account and an explicit tap; the list works with one. Members see the list's name, its places and each other's first names.

Share extension, Siri and iPhone Search:

1. In Safari, Instagram or TikTok, tap Share on a post and choose Shelvr.
2. In the Shortcuts app, run Shelvr's "Save a Link". The same action works through Siri.
3. With Pro, saved items appear in iPhone Search. There is no widget in this version.

Third-party AI:

To find the places in a saved reel or TikTok, Shelvr sends its caption and spoken words to Google Gemini. Planning does not send the saved collection or visit history to Gemini.

Account and support controls:

- The Profile button opens Profile, which has Sign out. Profile > Settings has Contact support, Restore purchases, Manage subscription, Terms of Service, Privacy Policy and Delete account.
- Delete account permanently removes the user's saves, places (shared list additions too), subscription record and authentication identity. It does not cancel an App Store subscription, which Apple manages.
