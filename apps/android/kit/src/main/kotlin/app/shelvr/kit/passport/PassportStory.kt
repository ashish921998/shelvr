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
            val order = mutableListOf<String>()
            val names = mutableMapOf<String, String>()
            val counts = mutableMapOf<String, Int>()
            for (place in places) {
                val city = place.city?.takeIf { it.isNotEmpty() } ?: continue
                val key = PassportSection.cityKey(city)
                if (key in used) continue
                if (key !in counts) {
                    order += key
                    names[key] = city
                }
                counts[key] = (counts[key] ?: 0) + 1
            }
            for (key in order.sortedByDescending { counts[it] ?: 0 }) {
                if (result.size >= 2) break
                names[key]?.let { result += it }
            }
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
