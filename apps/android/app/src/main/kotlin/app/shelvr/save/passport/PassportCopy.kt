package app.shelvr.save.passport

import androidx.annotation.StringRes
import app.shelvr.kit.passport.CardSource
import app.shelvr.save.R

object PassportCopy {
    val cities: Map<String, Int> = mapOf(
        "amsterdam" to R.string.tripTeaser_cityAmsterdam,
        "austin" to R.string.tripTeaser_cityAustin,
        "barcelona" to R.string.tripTeaser_cityBarcelona,
        "berlin" to R.string.tripTeaser_cityBerlin,
        "chicago" to R.string.tripTeaser_cityChicago,
        "copenhagen" to R.string.tripTeaser_cityCopenhagen,
        "dallas" to R.string.tripTeaser_cityDallas,
        "florence" to R.string.tripTeaser_cityFlorence,
        "las-vegas" to R.string.tripTeaser_cityLasVegas,
        "lisbon" to R.string.tripTeaser_cityLisbon,
        "london" to R.string.tripTeaser_cityLondon,
        "los-angeles" to R.string.tripTeaser_cityLosAngeles,
        "madrid" to R.string.tripTeaser_cityMadrid,
        "milan" to R.string.tripTeaser_cityMilan,
        "montreal" to R.string.tripTeaser_cityMontreal,
        "new-york" to R.string.tripTeaser_cityNewYork,
        "paris" to R.string.tripTeaser_cityParis,
        "prague" to R.string.tripTeaser_cityPrague,
        "rome" to R.string.tripTeaser_cityRome,
        "san-francisco" to R.string.tripTeaser_citySanFrancisco,
        "seattle" to R.string.tripTeaser_citySeattle,
        "seoul" to R.string.tripTeaser_citySeoul,
        "tokyo" to R.string.tripTeaser_cityTokyo,
        "toronto" to R.string.tripTeaser_cityToronto,
        "vancouver" to R.string.tripTeaser_cityVancouver,
    )

    val badges: Map<String, Int> = mapOf(
        "firstStamp" to R.string.badges_firstStamp,
        "explorer" to R.string.badges_explorer,
        "wanderer" to R.string.badges_wanderer,
        "globetrotter" to R.string.badges_globetrotter,
        "cityHopper" to R.string.badges_cityHopper,
        "passportHolder" to R.string.badges_passportHolder,
        "completionist" to R.string.badges_completionist,
        "coffeeCrawler" to R.string.badges_coffeeCrawler,
        "foodie" to R.string.badges_foodie,
        "sweetTooth" to R.string.badges_sweetTooth,
        "nightOwl" to R.string.badges_nightOwl,
        "outAndAbout" to R.string.badges_outAndAbout,
    )

    @StringRes
    fun city(id: String): Int = cities.getValue(id)

    @StringRes
    fun badge(id: String): Int = badges.getValue(id)

    @StringRes
    fun source(source: CardSource): Int = when (source) {
        CardSource.BOTH -> R.string.passport_cardSavedBoth
        CardSource.INSTAGRAM -> R.string.passport_cardSavedInstagram
        CardSource.TIKTOK -> R.string.passport_cardSavedTiktok
        CardSource.ELSEWHERE -> R.string.passport_cardSavedElsewhere
    }
}
