package app.shelvr.kit.map

import kotlin.math.cos
import kotlin.math.max
import kotlin.math.roundToLong

data class MapViewport(val latitude: Double, val longitude: Double, val zoom: Double) {
    val cityScale: Boolean get() = zoom >= CITY_ZOOM

    fun city(places: List<MapPlace>): String? {
        if (!cityScale) return null
        var nearest: String? = null
        var closest = CITY_REACH_KM
        for (place in places) {
            val city = place.city?.takeIf { it.isNotEmpty() } ?: continue
            val distance = PlaceIdentity.km(latitude, longitude, place.lat, place.lng)
            if (distance <= closest) {
                closest = distance
                nearest = city
            }
        }
        return nearest
    }

    private companion object {
        const val CITY_ZOOM = 9.0
        const val CITY_REACH_KM = 50.0
    }
}

data class MapBounds(val south: Double, val west: Double, val north: Double, val east: Double) {
    companion object {
        fun around(places: List<MapPlace>, padMeters: Double = 700.0): MapBounds? {
            val first = places.firstOrNull() ?: return null
            val lngs = places.map { it.lng - ((it.lng - first.lng) / 360).roundToLong() * 360 }
            val latPad = padMeters / 111_320
            val lngPad = latPad / max(0.01, cos(first.lat * Math.PI / 180))
            val reach = MAX_LATITUDE - latPad
            return MapBounds(
                south = places.minOf { it.lat }.coerceIn(-reach, reach) - latPad,
                west = wrap(lngs.min() - lngPad),
                north = places.maxOf { it.lat }.coerceIn(-reach, reach) + latPad,
                east = wrap(lngs.max() + lngPad),
            )
        }

        private const val MAX_LATITUDE = 85.0

        private fun wrap(longitude: Double): Double = ((longitude + 180) % 360 + 360) % 360 - 180
    }
}
