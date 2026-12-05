package app.shelvr.kit.map

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

data class MapPoint(val x: Double, val y: Double) {
    companion object {
        const val WORLD = 268_435_456.0

        fun of(latitude: Double, longitude: Double): MapPoint? {
            if (abs(latitude) > 90 || abs(longitude) > 180 || !latitude.isFinite() || !longitude.isFinite()) return null
            val sine = sin(latitude * Math.PI / 180)
            val point = MapPoint(
                x = (longitude + 180) / 360 * WORLD,
                y = (0.5 - ln((1 + sine) / (1 - sine)) / (4 * Math.PI)) * WORLD,
            )
            return point.takeIf { it.x.isFinite() && it.y.isFinite() }
        }
    }
}

class MapPinDensity(mapPointsPerScreenPoint: Double) {
    private data class Cell(val column: Long, val row: Long)

    private val cellSize: Double = Math.scalb(1.0, Math.getExponent(min(MapPoint.WORLD, max(1.0, mapPointsPerScreenPoint * 64))))

    override fun equals(other: Any?): Boolean = other is MapPinDensity && other.cellSize == cellSize

    override fun hashCode(): Int = cellSize.hashCode()

    fun representatives(places: List<MapPlace>, inView: (MapPlace) -> Boolean = { true }): List<MapPlace> {
        val entries = places.mapNotNull { place ->
            val point = MapPoint.of(place.lat, place.lng) ?: return@mapNotNull null
            Triple(place, point, Cell(floor(point.x / cellSize).toLong(), floor(point.y / cellSize).toLong()))
        }
        val leaders = mutableMapOf<Cell, Pair<MapPoint, Int>>()
        for ((place, point, cell) in entries) {
            val priority = (if (inView(place)) 2 else 0) + (if (place.isSaved) 1 else 0)
            val leader = leaders[cell]
            if (leader != null && leader.second >= priority) continue
            leaders[cell] = point to priority
        }
        return entries.filter { (_, point, cell) -> leaders[cell]?.first == point }.map { it.first }
    }

    companion object {
        fun forGoogleZoom(zoom: Double): MapPinDensity = MapPinDensity(2.0.pow(20 - zoom))

        fun between(start: MapPoint, end: MapPoint, screenDistance: Double): MapPinDensity {
            val wrapped = abs(end.x - start.x) % MapPoint.WORLD
            val distance = hypot(min(wrapped, MapPoint.WORLD - wrapped), end.y - start.y)
            return MapPinDensity(distance / screenDistance)
        }

        fun metersPerDp(latitude: Double, zoom: Double): Double =
            EARTH_CIRCUMFERENCE * cos(latitude * Math.PI / 180) / (256 * 2.0.pow(zoom))

        private const val EARTH_CIRCUMFERENCE = 40_075_016.686
    }
}
