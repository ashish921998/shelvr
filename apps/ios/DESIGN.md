---
name: Shelvr iOS
description: A travel scrapbook for turning saved places into dates and trips.
colors:
  paper: "#F1EBE3"
  surface: "#FFFDF8"
  card: "#FFFFFF"
  text: "#2B2418"
  muted: "#6F6455"
  action: "#1E1B16"
  on-action: "#FFFFFF"
  honey: "#E6A23C"
  on-honey: "#1E1B16"
  accent-text: "#935D09"
  border: "#ECE3D1"
  secondary-border: "#A17F55"
  night-paper: "#171512"
  night-surface: "#25221D"
  night-card: "#25221D"
  night-text: "#F3EEE6"
  night-muted: "#A8A093"
  night-action: "#F3EEE6"
  night-on-action: "#171512"
  night-accent-text: "#F0B860"
  night-border: "#3D382F"
  night-secondary-border: "#927650"
typography:
  display:
    fontFamily: "Bricolage Grotesque"
    fontSize: "34pt"
    fontWeight: 700
  wordmark:
    fontFamily: "Bricolage Grotesque"
    fontSize: "38pt"
    fontWeight: 700
  body:
    fontFamily: "SF Pro Rounded"
    fontSize: "17pt"
    fontWeight: 400
  label:
    fontFamily: "SF Pro Rounded"
    fontSize: "12pt"
    fontWeight: 600
rounded:
  tile: "14pt"
  option: "16pt"
  action: "18pt"
  card: "20pt"
  story: "24pt"
spacing:
  tight: "4pt"
  related: "8pt"
  row: "12pt"
  inset: "16pt"
  screen: "20pt"
  focus: "24pt"
components:
  primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.on-action}"
    height: "56pt"
  primary-compact:
    backgroundColor: "{colors.action}"
    textColor: "{colors.on-action}"
    height: "52pt"
  secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.accent-text}"
    borderColor: "{colors.secondary-border}"
    height: "44pt"
  choice:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.option}"
  goal:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
  city:
    rounded: "{rounded.tile}"
    height: "100pt"
  place:
    width: "52pt"
    height: "52pt"
    rounded: "{rounded.tile}"
  action-row:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.action}"
    padding: "{spacing.inset}"
  itinerary:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.story}"
---

# Design System: Shelvr iOS

## Overview

**Creative North Star: "Travel scrapbook"**

A person should recognize their trip from the photos before reading the city name. Put the place, the chosen activity and the day’s sequence in the foreground. Keep maps, selection controls and payment decisions easy to read with one hand.

Save the playful details for moments with meaning. A tilted city stamp records a visit. A colored number orders a day. A brief sparkle marks completion. Leave room around each detail so it can be understood at a glance.

**Key Characteristics:**

- Warm paper and dark ink in daylight, charcoal paper and pale ink at night.
- Real city photographs, locally bundled landmarks and hand-drawn passport shapes.
- Quiet controls with explicit selection states and one clear next action.

## Colors

Read the SwiftUI palette through `@Environment(\.palette)`. The [color assets](Shelvr/Assets.xcassets) own background, foreground, muted text and honey. [HomeChromePalette](Shelvr/HomeChrome.swift) owns surfaces, day colors and stamp inks. Frontmatter records the iOS values for design tools. Update it with the implementation.

| Role         | Light              | Dark                           | Use                                      |
| ------------ | ------------------ | ------------------------------ | ---------------------------------------- |
| Background   | paper              | night-paper                    | Canvas behind content                    |
| Surface      | surface            | night-surface                  | Choices and plan cards                   |
| Card         | card               | night-card                     | `palette.frame`: lists, photo cards, map |
| Foreground   | text               | night-text                     | Titles, names, values                    |
| Muted        | muted              | night-muted                    | Source, distance, secondary labels       |
| Action pair  | action / on-action | night-action / night-on-action | Primary action and its label             |
| Primary text | accent-text        | night-accent-text              | Links, selected outlines and accent copy |
| Border       | border             | night-border                   | Nonessential separators and edges        |
| Button edge  | secondary-border   | night-secondary-border         | Secondary capsules on paper and cards    |

Keep the secondary button outline at 3:1 contrast or higher against the button fill and surrounding paper or card. For separators, use `border` in light mode and `night-border` in dark mode.

**The Honey Rule.** Use honey for a highlight with dark ink (`palette.onHoney`). Small text on paper uses the darker accent-text role. Never place white body text directly on honey.

**The Highlight Rule.** Tint a selected choice or a gentle notice with `palette.highlight`, honey at 13%. Calendar ranges use a stronger honey so they read across many days.

**The Day Rule.** Pair `palette.tripDay(day)` with `palette.onTripDay` and an explicit day or stop number. Keep food, coffee, activities and other category colors in [MapPinPalette](Shelvr/MapPinPalette.swift). A green day is a position in the itinerary, independent of the kind of place.

## Typography

- **Wordmark** uses Bricolage Grotesque Display Bold through `BrandLockup`. Keep its spelling and case.
- **Display** uses `displayFont` for Bricolage Grotesque titles at 34, 30 and 22 pt. Use it for destination and section headings.
- **First-run title** uses `firstRunTitle()`, a rounded large title with -0.6 pt tracking and the header trait. Keep the entire question visible.
- **Body and metadata** inherit SF Rounded. Use headline for place names, body for instructions, subheadline for explanations and caption for short metadata. Use monospaced digits for ordered badges and times.

Sizes are defaults. [Typography.swift](Shelvr/Typography.swift) maps custom faces to Dynamic Type. At accessibility sizes, drop decorative choice artwork before sacrificing text. A city with a long name can take another line.

## Layout

Use [ShelvrStyle](Shelvr/DesignSystem/ShelvrStyle.swift). Use tight spacing within a label pair, related spacing within a control, row spacing between a tile and its text, inset for card content, screen for shared page margins, and focus for onboarding. Keep map controls at least 44 × 44 pt. The 52 pt compact and 56 pt standard primary heights are minimums.

Give places a two-column photo grid at standard sizes. A city page opens on a full-bleed photo with the content sheet rising over it. Switch to one column at accessibility sizes. Align dividers with text after a thumbnail. Keep the primary action in a bottom safe-area inset and let the content scroll above it.

## Elevation & Depth

Use the surface color and a hairline to separate a choice from paper. Use the raised palette in sheets. Reserve shadows for content floating above a map or for text over photography. The map list uses a soft upward shadow with 10 pt radius, -2 pt vertical offset and 16% opacity. A label over a photograph gets a dark fade below it.

## Shapes

Use continuous corners. Tiles have a 14 pt radius, compact choices 16, action cards 18, goal cards 20 and itineraries 24. Use a capsule for every text button. Keep interactive elements level. Only collectible artwork such as a passport stamp gets a tilt.

## Components

[Open the native catalog](README.md#design-system). All code paths below are relative to the iOS target.

| Job                  | Component                                    | Behavior                                                                                                                                           |
| -------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Move forward         | `ShelvrPrimaryStyle`                         | Full-width ink capsule with a wrapping label. Use `compact: true` outside first-run and `fills: false` in an empty state.                          |
| Offer another action | `ShelvrSecondaryStyle`                       | Outlined capsule with accent text, 44 pt high. Hugs its label, or `fills: true` under a primary action. A destructive role turns the text red.     |
| Follow a text link   | Accent-text label                            | An arrow opens another page. No arrow changes this page in place. Underline only legal and photo-credit links.                                     |
| Main city action     | `ShelvrHoneyStyle`                           | Honey capsule with on-honey ink. Only the one main action on a photo-first page, such as Plan a trip in the city bar.                              |
| Mark a category      | `ClayArtwork`                                | Clay icon for a category, shortcut or empty photo. Line SF Symbols stay on commands. Hidden from VoiceOver beside a visible label.                 |
| Choose an answer     | `ShelvrChoice`                               | Standard for one answer, prominent for the date/trip fork. A check, an outline and the selected VoiceOver trait agree. The caller owns navigation. |
| Choose a destination | `CityPhotoChoice`                            | Caption at the lower leading corner. The selected photo gains a check and honey rim.                                                               |
| Find a destination   | Native `TextField`                           | Match the city label and city identifier. Keep the alternative for an undecided user.                                                              |
| Identify a place     | `TileRow`, `PlaceArtwork`, `HomeMapBadge`    | Use a matched photo, then a known category, then the map badge. Keep a visible place name and hide duplicate artwork from VoiceOver.               |
| Show an itinerary    | `FirstPlanCard`, `PlanStopBadge`             | City and activity cover, day picker, numbered stops and explicit source labels. Actual map actions appear only where the row is interactive.       |
| Record a visit       | `CityStampView`, `ContourPaper`              | Use the city’s assigned outline, ink and country. Never imply that picking a destination has earned a stamp.                                       |
| Navigate             | `HomeBar`, `HomeHeader`                      | One icon-only bar. A bookmark opens Library, a folded map returns to Map, the center plus adds a save and the signpost opens Go out.               |
| Wait or recover      | `SkeletonSaveRows`, `ContentUnavailableView` | Keep the expected row shape while loading. Distinguish empty from failed. Offer a retry for a failed request.                                      |

```swift
Button(copy("common.continue"), action: advance)
  .buttonStyle(ShelvrPrimaryStyle())
  .disabled(busy || needsAnswer)

ShelvrChoice(title: title, detail: detail, emoji: artwork, prominent: true,
  selected: isSelected, action: choose)
```

**Plan covers.** Use `PlanPostcard` in the itinerary. Lead with the chosen activity for dates and the destination for trips. Keep the decorative heart or plane separate from earned passport stamps. For the three-screen offer, match photos to `goal_activity` and `goal_city`. Hide the city photo and label if the person skipped the destination. Keep the timeline and prices clear of artwork.

**The Place Rule.** Show a specific venue only when the source matches it. A photo of the city belongs on the destination cover. Use the category artwork or map badge for an unknown venue. Use SF Symbols for commands and the shared MapPlace vocabulary for food and activity artwork.

Motion follows the action. Keep the tab press spring short (0.3 s), use a single completion burst (1.45 s), and respect Reduce Motion. Give every tappable cue the hit area its appearance promises.

## Do's and Don'ts

### Do:

- **Do** start a new screen with the closest catalog example and reuse its roles.
- **Do** test both appearances, larger text, long translations and missing images.
- **Do** show the source of a suggestion and label the next action explicitly.
- **Do** add a catalog example and test when a new shared behavior appears.

### Don't:

- **Don't** use a screenshot of a map as a substitute for an interactive map.
- **Don't** put a stamp, confetti or floating illustration over a decision or price.
- **Don't** introduce a new pin, color or radius when an existing role fits.
- **Don't** change a permission, subscription or save boundary to demonstrate a visual state.
