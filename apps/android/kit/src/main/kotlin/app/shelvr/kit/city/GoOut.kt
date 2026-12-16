package app.shelvr.kit.city

import app.shelvr.kit.map.PlaceIdentity
import app.shelvr.kit.map.Text
import kotlin.random.Random
import kotlinx.serialization.Serializable

@Serializable
data class DateStart(val name: String, val lat: Double, val lng: Double, val appleId: String? = null)

@Serializable
data class GoOutPlace(
    val name: String,
    val city: String? = null,
    val lat: Double,
    val lng: Double,
    val appleId: String? = null,
    val kinds: List<String>? = null,
    val category: String? = null,
) {
    fun matches(kind: String?): Boolean {
        if (kind == null) return true
        val types = kinds ?: category?.let { CATEGORY_KINDS[it] }?.let { listOf(it) } ?: emptyList()
        return if (kind == "food") types.any { it in setOf("food", "coffee", "dessert") } else kind in types
    }

    companion object {
        val KINDS = listOf("food", "drinks", "activities", "shopping")

        private data class LegacyPin(val name: String, val lat: Double, val lng: Double)

        fun distinct(places: List<GoOutPlace>, city: String, citySaves: List<CitySave> = emptyList()): List<GoOutPlace> {
            val scoped = citySaves.flatMap { it.placePins.orEmpty() }.filter { it.city == null }
            val appleIds = scoped.mapNotNull { it.appleId }.toSet()
            val legacy = scoped.mapNotNull { place ->
                val lat = place.lat ?: return@mapNotNull null
                val lng = place.lng ?: return@mapNotNull null
                LegacyPin(Text.key(place.name), lat, lng)
            }.toSet()
            fun tidy(name: String) = Text.whitespaceWords(name).joinToString(" ").lowercase(java.util.Locale.ROOT)
            fun belongs(place: GoOutPlace): Boolean {
                if (city.isEmpty()) return true
                place.city?.let { return tidy(it) == tidy(city) }
                if (place.appleId != null && place.appleId in appleIds) return true
                return LegacyPin(Text.key(place.name), place.lat, place.lng) in legacy
            }
            val result = mutableListOf<GoOutPlace>()
            val names = mutableMapOf<String, MutableList<Int>>()
            val ids = mutableMapOf<String, Int>()
            val knownApple = mutableMapOf<Int, String>()
            for (pin in places) {
                if (!belongs(pin)) continue
                val key = Text.key(pin.name)
                val aliased = pin.appleId?.let { ids[it] }
                if (aliased != null) {
                    val named = names.getOrPut(key) { mutableListOf() }
                    if (aliased !in named) named.add(aliased)
                    continue
                }
                val same = names[key]?.firstOrNull { i ->
                    (knownApple[i] == null || pin.appleId == null || knownApple[i] == pin.appleId) &&
                        PlaceIdentity.km(pin.lat, pin.lng, result[i].lat, result[i].lng) <= 0.3
                }
                if (same != null) {
                    pin.appleId?.let {
                        ids[it] = same
                        knownApple[same] = it
                    }
                    continue
                }
                pin.appleId?.let {
                    ids[it] = result.size
                    knownApple[result.size] = it
                }
                names.getOrPut(key) { mutableListOf() }.add(result.size)
                result.add(pin)
            }
            return result
        }

        fun rolled(places: List<GoOutPlace>, previous: GoOutPlace?, random: Random = Random.Default): GoOutPlace? {
            val others = places.filter { it != previous }
            val pool = others.ifEmpty { places }
            return if (pool.isEmpty()) null else pool.random(random)
        }

        private val CATEGORY_KINDS = mapOf(
            "Restaurant" to "food",
            "FoodMarket" to "food",
            "Cafe" to "coffee",
            "Bakery" to "dessert",
            "Nightlife" to "drinks",
            "Brewery" to "drinks",
            "Winery" to "drinks",
            "Distillery" to "drinks",
            "AmusementPark" to "activities",
            "Aquarium" to "activities",
            "Beach" to "activities",
            "Bowling" to "activities",
            "Castle" to "activities",
            "Fortress" to "activities",
            "GoKart" to "activities",
            "Hiking" to "activities",
            "Landmark" to "activities",
            "MiniGolf" to "activities",
            "MovieTheater" to "activities",
            "Museum" to "activities",
            "MusicVenue" to "activities",
            "NationalMonument" to "activities",
            "NationalPark" to "activities",
            "Park" to "activities",
            "Planetarium" to "activities",
            "RockClimbing" to "activities",
            "Skating" to "activities",
            "Spa" to "activities",
            "Stadium" to "activities",
            "Theater" to "activities",
            "Zoo" to "activities",
            "Store" to "shopping",
            "Hotel" to "stay",
        )
    }
}
