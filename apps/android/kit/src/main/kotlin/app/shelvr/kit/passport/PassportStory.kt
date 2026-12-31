package app.shelvr.kit.passport

data class PassportStory(
    val places: Int,
    val cities: Int,
    val countries: Int,
    val fromReels: Boolean,
    val cityNames: List<String>,
    val photos: List<PassportStamp>,
) {
    val more: Int get() = places - photos.size

    companion object {
        fun of(places: List<PassportStamp>, cities: List<PassportCityStamp>, label: (StampCity) -> String): PassportStory {
            val totals = StampCity.counts(places, cities)
            val photos = places.filter { it.cover != null }.sortedByDescending { it.dateMillis ?: 0L }.take(4)
            val result = mutableListOf<String>()
            val used = mutableSetOf<String>()
            for (stamp in cities.sortedByDescending { it.stampedAt }.take(2)) {
                val name = StampCity.byId(stamp.city)?.let(label) ?: stamp.city
                result += name
                used += PassportSection.cityKey(stamp.city)
                used += PassportSection.cityKey(name)
            }
            val groups = places.mapNotNull { it.city?.takeIf(String::isNotEmpty) }.groupBy(PassportSection::cityKey) - used
            result += groups.values.sortedByDescending { it.size }.map { it.first() }.take(2 - result.size)
            return PassportStory(
                places = places.size,
                cities = totals.cities,
                countries = totals.countries,
                fromReels = places.any { it.source == "instagram" || it.source == "tiktok" },
                cityNames = result,
                photos = photos,
            )
        }
    }
}
