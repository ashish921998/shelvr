package app.shelvr.kit.map

import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlinx.serialization.Serializable

@Serializable
data class DiscoverBox(val west: Double, val south: Double, val east: Double, val north: Double) {
    fun includingNearby(latitude: Double, longitude: Double, km: Double = NEARBY_KM): DiscoverBox {
        val lat = clamp(latitude)
        val half = km / KM_PER_DEGREE
        val horizontal = snapped(longitude, half / cos(lat * PI_OVER_180))
        val vertical = snapped(lat, half)
        val left = min(west, horizontal.first)
        val right = max(east, horizontal.second)
        if (right - left >= WORLD_SPAN) return WORLD
        return DiscoverBox(
            west = left,
            south = clamp(min(south, vertical.first)),
            east = right,
            north = clamp(max(north, vertical.second)),
        )
    }

    fun toArgs(): Map<String, Any?> = mapOf("west" to west, "south" to south, "east" to east, "north" to north)

    companion object {
        val WORLD = DiscoverBox(west = -180.0, south = -85.0, east = 180.0, north = 85.0)
        const val NEARBY_KM = 50.0

        private const val WORLD_WIDTH = 256.0
        private const val MAX_LATITUDE = 85.0
        private const val MIN_HALF_SPAN = 1.0 / 32
        private const val WORLD_SPAN = 180.0
        private const val KM_PER_DEGREE = 111.0
        private const val PI_OVER_180 = Math.PI / 180

        fun visible(
            latitude: Double,
            longitude: Double,
            zoom: Double,
            width: Double,
            height: Double,
            tilt: Double = 0.0,
            latitudeDelta: Double? = null,
            longitudeDelta: Double? = null,
        ): DiscoverBox? {
            if (!listOf(latitude, longitude, zoom, width, height).all { it.isFinite() } || width <= 0) return null
            val lat = clamp(latitude)
            val degreesPerPoint = 360 / (WORLD_WIDTH * 2.0.pow(zoom))
            val tilted = tilt > 0
            val horizontal = snapped(longitude, max(width / 2 * degreesPerPoint, spanHalf(longitudeDelta, tilted)))
            if (horizontal.second - horizontal.first >= WORLD_SPAN) return WORLD
            val vertical = snapped(
                lat,
                max(height / 2 * degreesPerPoint * cos(lat * PI_OVER_180), spanHalf(latitudeDelta, tilted)),
            )
            return DiscoverBox(
                west = horizontal.first,
                south = clamp(vertical.first),
                east = horizontal.second,
                north = clamp(vertical.second),
            )
        }

        private fun spanHalf(delta: Double?, tilted: Boolean): Double {
            if (delta == null || !delta.isFinite()) return 0.0
            return if (tilted) delta else delta / 2
        }

        private fun snapped(centre: Double, half: Double): Pair<Double, Double> {
            val step = 2.0.pow(ceilLog2(max(half, MIN_HALF_SPAN) / 2))
            val cell = floor(centre / step)
            val reach = ceil(half / step)
            return (cell - reach) * step to (cell + 1 + reach) * step
        }

        private fun ceilLog2(value: Double): Int {
            val exponent = Math.getExponent(value)
            return if (value == Math.scalb(1.0, exponent)) exponent else exponent + 1
        }

        private fun clamp(latitude: Double): Double = min(MAX_LATITUDE, max(-MAX_LATITUDE, latitude))
    }
}
