package app.shelvr.kit.passport

import app.shelvr.kit.city.WholeNumber
import java.util.Locale
import kotlinx.serialization.Serializable

interface PassportLocation {
    val city: String?
    val countryCode: String?
}

@Serializable
data class PassportStamp(
    val key: String,
    val name: String,
    val itemId: String? = null,
    val listPlaceId: String? = null,
    override val city: String? = null,
    override val countryCode: String? = null,
    val source: String? = null,
    val cover: String? = null,
    val lat: Double? = null,
    val lng: Double? = null,
    val visitedAt: Double,
    val backfilled: Boolean? = null,
) : PassportLocation {
    val id: String get() = "$key:${lat ?: ""}:${lng ?: ""}"

    val dateMillis: Long? get() = if (backfilled == true) null else visitedAt.toLong()
}

@Serializable
data class PassportCityStamp(val city: String, val country: String, val stampedAt: Double)

@Serializable
data class PassportCompletion(
    val city: String,
    @Serializable(with = WholeNumber::class) val stamped: Int,
    @Serializable(with = WholeNumber::class) val total: Int,
)

enum class CardSource { BOTH, INSTAGRAM, TIKTOK, ELSEWHERE }

data class PassportSection(
    val id: String,
    val city: String?,
    val places: List<PassportStamp>,
    val completion: PassportCompletion?,
    val cityStamp: StampCity? = null,
) {
    val cardPlaces: List<PassportStamp> get() = places.take(CARD_PLACES)

    val source: CardSource
        get() {
            val sources = places.mapNotNull { it.source }.toSet()
            return when {
                "instagram" in sources && "tiktok" in sources -> CardSource.BOTH
                "instagram" in sources -> CardSource.INSTAGRAM
                "tiktok" in sources -> CardSource.TIKTOK
                else -> CardSource.ELSEWHERE
            }
        }

    val monthMillis: Long? get() = places.firstNotNullOfOrNull { it.dateMillis }

    companion object {
        const val CARD_PLACES = 6

        fun cityKey(city: String?): String =
            city.orEmpty().split(WHITESPACE).filter { it.isNotEmpty() }.joinToString(" ").lowercase(Locale.ROOT)

        fun sections(stamps: List<PassportStamp>, completion: List<PassportCompletion>): List<PassportSection> {
            val order = mutableListOf<String>()
            val groups = linkedMapOf<String, MutableList<PassportStamp>>()
            for (stamp in stamps) {
                val key = cityKey(stamp.city)
                if (key !in groups && key.isNotEmpty()) order += key
                groups.getOrPut(key) { mutableListOf() } += stamp
            }
            val totals = completion.associateBy { cityKey(it.city) }
            for (row in completion) if (row.stamped > 0 && cityKey(row.city) !in groups) order += cityKey(row.city)
            if ("" in groups) order += ""
            for (row in completion) if (row.stamped == 0 && cityKey(row.city) !in groups) order += cityKey(row.city)
            return order.map { key ->
                val places = groups[key].orEmpty()
                val row = totals[key]
                PassportSection(key, row?.city ?: places.firstOrNull()?.city, places, row)
            }
        }

        private val WHITESPACE = Regex("[\\s\\p{Z}]+")
    }
}

data class PassportPages(val sections: List<PassportSection>, val standalone: List<StampCity>) {
    companion object {
        fun of(stamps: List<PassportStamp>, completion: List<PassportCompletion>, cities: List<PassportCityStamp>): PassportPages {
            val sections = PassportSection.sections(stamps, completion).toMutableList()
            val standalone = mutableListOf<StampCity>()
            val seen = mutableSetOf<String>()
            for (stamp in cities) {
                if (!seen.add(stamp.city)) continue
                val city = StampCity.byId(stamp.city) ?: continue
                val names = city.names.map(PassportSection::cityKey).toSet()
                val index = sections.indexOfFirst { section ->
                    section.cityStamp == null && section.id in names &&
                        (section.places.isNotEmpty() || (section.completion?.stamped ?: 0) > 0) &&
                        (section.places.isEmpty() || section.places.any { it.countryCode == null || it.countryCode == stamp.country })
                }
                if (index >= 0) sections[index] = sections[index].copy(cityStamp = city) else standalone += city
            }
            return PassportPages(sections, standalone)
        }
    }
}
