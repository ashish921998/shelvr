# Display font

The marketing site uses Crimson Pro at weight 400 for display text. Satoshi
remains its body and control font.

Neither app uses it for display text. The Kotlin app (`apps/android`) uses the
system serif for its wordmark (`FontFamily.Serif` in `Screens.kt`). In the SwiftUI iOS app
(`apps/ios`) the one display face is
Bricolage Grotesque Display Bold, for the `shelvr` wordmark and screen titles
(`Typography.swift`: `wordmarkFont`, `displayFont`), and its text face is SF Pro
Rounded. The wordmark moved from Crimson Pro to Bricolage on 12 December 2026 so
it matches the titles beside it. The app still bundles
`CrimsonProRoman-Regular.ttf` (`apps/ios/Shelvr/Fonts`, listed under
`UIAppFonts`) with its license in `crimson-pro-license.json`.

Crimson Pro was chosen as the closest free match to the retired Exposure [0]
face. Measured over the 52 Latin letters at a shared x-height, its letter shapes
overlap Exposure's more than any other Google Fonts serif tried.

`CrimsonProRoman-Regular.ttf` is a static weight-400 instance of the variable
`CrimsonPro[wght].ttf` from Google Fonts at commit
`f2bd09badbc763d8757951d52deec29da27e85fb`, under `ofl/crimsonpro/`, made with
`fonttools varLib.instancer ... wght=400 --update-name-table`. Crimson Pro
declares no Reserved Font Name, so the instance keeps the family name. The
website serves the same file from `apps/web/public/fonts/`.
https://github.com/google/fonts/tree/f2bd09badbc763d8757951d52deec29da27e85fb/ofl/crimsonpro

Crimson Pro is licensed under SIL Open Font License 1.1. Keep its copyright and
full license when distributing it. The website serves the license at
`/fonts/CrimsonPro-OFL.txt`.

The PostScript name is `CrimsonProRoman-Regular`. To change the weight, cut a
new instance from the variable file rather than setting `fontWeight`. Crimson
Pro's x-height is smaller than Exposure's (0.42 against 0.50 em), so titles read
about 16% smaller at the same point size.

Crimson Pro is a Latin face and covers no CJK. It covers every Latin-script
display string in all nine locale catalogues. The face it replaced,
`ExposureTrial-0`, was a 119-character trial cut that covered 69 of 77, so
accented titles such as `Aufräumen`, `Coleções` and `Início` fell back mid-word.
Check coverage before swapping this font again.

The RevenueCat paywall carries its own uploaded copy of the display font and is
not covered by this repository; change it in the dashboard.
