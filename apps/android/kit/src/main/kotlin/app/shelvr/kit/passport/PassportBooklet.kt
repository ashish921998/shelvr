package app.shelvr.kit.passport

sealed interface BookletPage {
    val id: String

    data object Cover : BookletPage {
        override val id: String = "cover"
    }

    data class City(val city: StampCity, val stampedMillis: Long) : BookletPage {
        override val id: String get() = city.id
    }

    companion object {
        fun pages(cities: List<PassportCityStamp>): List<BookletPage> {
            val seen = mutableSetOf<String>()
            val stamped = cities.sortedBy { it.stampedAt }.mapNotNull { stamp ->
                val city = StampCity.byId(stamp.city) ?: return@mapNotNull null
                if (!seen.add(city.id)) null else City(city, stamp.stampedAt.toLong())
            }
            return listOf(Cover) + stamped
        }
    }
}
