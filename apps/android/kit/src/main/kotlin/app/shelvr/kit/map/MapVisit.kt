package app.shelvr.kit.map

import kotlinx.serialization.Serializable

@Serializable
data class MapVisit(val key: String, val name: String? = null, val spots: List<Spot>? = null) {
    @Serializable
    data class Spot(val lat: Double, val lng: Double, val appleId: String? = null)

    companion object {
        fun visitedIds(visits: List<MapVisit>, pins: List<MapPlace>): Set<String> {
            val names = mutableSetOf<String>()
            val appleIds = mutableSetOf<String>()
            val visited = mutableSetOf<String>()
            val scoped = mutableMapOf<String, MutableList<Spot>>()
            val groups = pins.groupBy { Text.key(it.name) }
            for (visit in visits) {
                val key = visit.key
                val spots = visit.spots
                if (spots == null) {
                    names += key
                    continue
                }
                for (candidate in setOf(key, visit.name?.let(::bareKey) ?: key)) {
                    if (candidate.isNotEmpty()) scoped.getOrPut(candidate) { mutableListOf() } += spots
                }
                for (spot in spots) {
                    if (spot.appleId != null) {
                        appleIds += spot.appleId
                        continue
                    }
                    var distance = Double.POSITIVE_INFINITY
                    var nearest: MapPlace? = null
                    for (pin in groups[key].orEmpty()) {
                        val km = PlaceIdentity.km(spot.lat, spot.lng, pin.lat, pin.lng)
                        if (km <= 0.3 && km < distance) {
                            distance = km
                            nearest = pin
                        }
                    }
                    if (nearest != null) visited += nearest.id
                }
            }
            for (pin in pins) {
                val key = Text.key(pin.name)
                if (key in names || (pin.appleId != null && pin.appleId in appleIds)) {
                    visited += pin.id
                } else if (listOf(key, bareKey(pin.name)).any { candidate ->
                        scoped[candidate]?.any {
                            it.lat == pin.lat && it.lng == pin.lng &&
                                (it.appleId == null || pin.appleId == null || it.appleId == pin.appleId)
                        } == true
                    }
                ) {
                    visited += pin.id
                }
            }
            return visited
        }

        private fun bareKey(name: String): String = Text.key(name.substringBefore(','))
    }
}
