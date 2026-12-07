package app.shelvr.kit.passport

enum class StampShape { CIRCLE, OCTAGON, ARCH, SHIELD }

data class StampLook(val ink: Int, val shape: StampShape)

data class StampCity(val id: String, val country: String, val names: List<String>, val look: StampLook) {
    val labelKey: String get() = "tripTeaser.city" + id.split('-').joinToString("") { part -> part.replaceFirstChar { it.uppercase() } }

    data class Counts(val cities: Int, val countries: Int)

    companion object {
        private fun city(id: String, country: String, names: List<String>, ink: Int, shape: StampShape) =
            StampCity(id, country, names, StampLook(ink, shape))

        val catalog: List<StampCity> = listOf(
            city("amsterdam", "NL", listOf("Amsterdam"), 0, StampShape.CIRCLE),
            city("austin", "US", listOf("Austin"), 1, StampShape.OCTAGON),
            city("barcelona", "ES", listOf("Barcelona"), 2, StampShape.ARCH),
            city("berlin", "DE", listOf("Berlin"), 3, StampShape.SHIELD),
            city("chicago", "US", listOf("Chicago"), 4, StampShape.CIRCLE),
            city("copenhagen", "DK", listOf("Copenhagen", "København"), 5, StampShape.OCTAGON),
            city("dallas", "US", listOf("Dallas"), 0, StampShape.SHIELD),
            city("florence", "IT", listOf("Florence", "Firenze"), 1, StampShape.CIRCLE),
            city("las-vegas", "US", listOf("Las Vegas"), 2, StampShape.OCTAGON),
            city("lisbon", "PT", listOf("Lisbon", "Lisboa"), 3, StampShape.ARCH),
            city("london", "GB", listOf("London"), 4, StampShape.SHIELD),
            city("los-angeles", "US", listOf("Los Angeles", "LA"), 5, StampShape.CIRCLE),
            city("madrid", "ES", listOf("Madrid"), 0, StampShape.ARCH),
            city("milan", "IT", listOf("Milan", "Milano"), 3, StampShape.OCTAGON),
            city("montreal", "CA", listOf("Montreal", "Montréal"), 2, StampShape.CIRCLE),
            city("new-york", "US", listOf("New York", "New York City", "NYC"), 1, StampShape.SHIELD),
            city("paris", "FR", listOf("Paris"), 4, StampShape.ARCH),
            city("prague", "CZ", listOf("Prague", "Praha"), 5, StampShape.SHIELD),
            city("rome", "IT", listOf("Rome", "Roma"), 2, StampShape.SHIELD),
            city("san-francisco", "US", listOf("San Francisco", "SF"), 1, StampShape.ARCH),
            city("seattle", "US", listOf("Seattle"), 0, StampShape.OCTAGON),
            city("seoul", "KR", listOf("Seoul"), 3, StampShape.CIRCLE),
            city("tokyo", "JP", listOf("Tokyo"), 4, StampShape.OCTAGON),
            city("toronto", "CA", listOf("Toronto"), 5, StampShape.ARCH),
            city("vancouver", "CA", listOf("Vancouver"), 0, StampShape.CIRCLE),
        )

        fun byId(id: String): StampCity? = catalog.firstOrNull { it.id == id }

        fun counts(places: List<PassportLocation>, stamps: List<PassportCityStamp>): Counts {
            val keys = places.map { PassportSection.cityKey(it.city) }.filter { it.isNotEmpty() }.toSet()
            val countries = places.mapNotNull { it.countryCode }.filter { it.isNotEmpty() }.toMutableSet()
            var cities = keys.size
            val stamped = linkedMapOf<String, String>()
            for (stamp in stamps) stamped.putIfAbsent(stamp.city, stamp.country)
            for (city in catalog) {
                val country = stamped[city.id] ?: continue
                countries += country
                val aliases = city.names.map(PassportSection::cityKey).toSet()
                val placed = places.any { PassportSection.cityKey(it.city) in aliases && (it.countryCode == null || it.countryCode == country) }
                if (!placed) cities += 1
            }
            return Counts(cities, countries.size)
        }
    }
}
