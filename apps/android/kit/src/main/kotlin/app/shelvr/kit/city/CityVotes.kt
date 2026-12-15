package app.shelvr.kit.city

import app.shelvr.kit.map.Text
import kotlinx.serialization.Serializable

@Serializable
data class CityVotes(
    val token: String,
    @Serializable(with = WholeNumber::class) val voters: Int,
    val expiresAt: Double,
    val places: List<Place>,
) {
    @Serializable
    data class Place(
        val key: String,
        val name: String,
        val itemId: String,
        @Serializable(with = WholeNumber::class) val picks: Int,
        @Serializable(with = WholeNumber::class) val passes: Int,
    )

    fun isOpen(nowMillis: Long): Boolean = expiresAt > nowMillis.toDouble()

    fun match(pin: CityPlace, pins: List<CityPlace>): Place? {
        val key = Text.key(pin.name)
        places.firstOrNull { it.itemId == pin.itemId && Text.key(it.name) == key }?.let { return it }
        if (pins.count { Text.key(it.name) == key } != 1) return null
        return places.firstOrNull { Text.key(it.name) == key }
    }

    fun sameSelection(selected: List<CityPlace>, pins: List<CityPlace>): Boolean {
        val unique = unique(selected)
        val keys = unique.mapNotNull { match(it, pins)?.key }
        return unique.size == places.size && keys.toSet().size == unique.size
    }

    companion object {
        const val ASK_LIMIT = 5

        fun unique(pins: List<CityPlace>): List<CityPlace> {
            val seen = mutableSetOf<String>()
            return pins.filter { seen.add(it.itemId + "\n" + Text.key(it.name)) }
        }

        fun initialSelection(open: CityVotes?, pins: List<CityPlace>): List<CityPlace> {
            val mapped = pins.filter { open?.match(it, pins) != null }
            return (mapped.ifEmpty { pins }).take(ASK_LIMIT)
        }
    }
}
