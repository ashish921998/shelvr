package app.shelvr.kit.city

import app.shelvr.kit.map.PlaceIdentity
import app.shelvr.kit.map.Text
import kotlinx.serialization.Serializable

@Serializable
data class PlaceVisit(
    val key: String,
    val name: String? = null,
    val spots: List<Spot>? = null,
) {
    @Serializable
    data class Spot(val lat: Double, val lng: Double, val appleId: String? = null)

    companion object {
        fun visitedIds(visits: List<PlaceVisit>, pins: List<CityPlace>): Set<String> {
            val names = mutableSetOf<String>()
            val appleIds = mutableSetOf<String>()
            val visited = mutableSetOf<String>()
            val scoped = mutableMapOf<String, MutableList<Spot>>()
            val groups = pins.groupBy { Text.key(it.name) }
            for (visit in visits) {
                val key = visit.key
                val spots = visit.spots
                if (spots == null) {
                    names.add(key)
                    continue
                }
                for (candidate in setOf(key, visit.name?.let(::bareKey) ?: key)) {
                    if (candidate.isNotEmpty()) scoped.getOrPut(candidate) { mutableListOf() }.addAll(spots)
                }
                for (spot in spots) {
                    if (spot.appleId != null) {
                        appleIds.add(spot.appleId)
                        continue
                    }
                    var distance = Double.POSITIVE_INFINITY
                    var nearest: CityPlace? = null
                    for (pin in groups[key].orEmpty()) {
                        val km = PlaceIdentity.km(spot.lat, spot.lng, pin.lat, pin.lng)
                        if (km <= 0.3 && km < distance) {
                            distance = km
                            nearest = pin
                        }
                    }
                    nearest?.let { visited.add(it.visitId) }
                }
            }
            for (pin in pins) {
                val key = Text.key(pin.name)
                if (key in names || pin.appleId?.let { it in appleIds } == true) {
                    visited.add(pin.visitId)
                } else if (listOf(key, bareKey(pin.name)).any { candidate ->
                        scoped[candidate]?.any {
                            it.lat == pin.lat && it.lng == pin.lng &&
                                (it.appleId == null || pin.appleId == null || it.appleId == pin.appleId)
                        } == true
                    }
                ) {
                    visited.add(pin.visitId)
                }
            }
            return visited
        }

        private fun bareKey(name: String): String = Text.key(name.substringBefore(','))
    }
}
