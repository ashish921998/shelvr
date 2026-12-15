package app.shelvr.kit.city

import app.shelvr.kit.map.MapPlace
import app.shelvr.kit.map.MapVisit
import app.shelvr.kit.map.PlaceIdentity
import app.shelvr.kit.map.Text
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class SavePlacePin(
    val name: String,
    val lat: Double? = null,
    val lng: Double? = null,
    val appleId: String? = null,
    val city: String? = null,
)

@Serializable
data class CitySave(
    @SerialName("_id") val id: String,
    val title: String? = null,
    val url: String? = null,
    val status: String? = null,
    val placePins: List<SavePlacePin>? = null,
)

@Serializable
data class CityPlace(
    @SerialName("itemID") val itemId: String,
    val name: String,
    val lat: Double,
    val lng: Double,
    val appleId: String? = null,
) {
    data class CardPoint(val pin: CityPlace, val x: Double, val y: Double)

    companion object {
        fun remainingSaves(saves: List<CitySave>, pins: List<CityPlace>): List<CitySave> {
            val represented = pins.map { it.itemId }.toSet()
            return saves.filter { it.id !in represented }
        }

        fun pins(saves: List<CitySave>): List<CityPlace> {
            val kept = mutableListOf<CityPlace>()
            val byName = mutableMapOf<String, MutableList<Int>>()
            val byApple = mutableMapOf<String, Int>()
            for (save in saves) {
                for (place in save.placePins.orEmpty()) {
                    val lat = place.lat ?: continue
                    val lng = place.lng ?: continue
                    val key = Text.key(place.name)
                    val appleId = place.appleId
                    val aliased = appleId?.let { byApple[it] }
                    if (aliased != null) {
                        val named = byName.getOrPut(key) { mutableListOf() }
                        if (aliased !in named) named.add(aliased)
                        continue
                    }
                    val same = byName[key]?.firstOrNull { index ->
                        val old = kept[index]
                        (old.appleId == null || appleId == null || appleId == old.appleId) &&
                            PlaceIdentity.km(lat, lng, old.lat, old.lng) <= 0.3
                    }
                    if (same != null) {
                        if (appleId != null) {
                            kept[same] = kept[same].copy(appleId = appleId)
                            byApple[appleId] = same
                        }
                        continue
                    }
                    if (appleId != null) byApple[appleId] = kept.size
                    byName.getOrPut(key) { mutableListOf() }.add(kept.size)
                    kept.add(CityPlace(save.id, place.name, lat, lng, appleId))
                }
            }
            return kept
        }

        fun visited(visits: List<MapVisit>, pins: List<CityPlace>): Set<CityPlace> {
            val ids = MapVisit.visitedIds(visits, pins.map { MapPlace(MapPlace.Source.Saved(it.itemId), it.name, it.lat, it.lng, it.appleId) })
            return pins.filter { it.visitId in ids }.toSet()
        }

        fun cardPoints(pins: List<CityPlace>, visited: Set<CityPlace>, width: Double, height: Double): List<CardPoint> {
            if (pins.isEmpty()) return emptyList()
            val mid = pins.size / 2
            val middleLat = pins.map { it.lat }.sorted()[mid]
            val middleLng = pins.map { it.lng }.sorted()[mid]
            val distances = pins.map { PlaceIdentity.km(it.lat, it.lng, middleLat, middleLng) }
            val reach = max(10.0, distances.sorted()[mid] * 3)
            val nearby = pins.zip(distances).mapNotNull { (pin, d) ->
                pin.takeIf { it !in visited && (pins.size < 3 || d <= reach) }
            }
            val shown = (pins.filter { it in visited } + nearby).take(40)
            val cosLat = cos(shown.sumOf { it.lat } / shown.size * Math.PI / 180)
            val xs = shown.map { it.lng * cosLat }
            val ys = shown.map { -it.lat }
            val left = xs.min()
            val right = xs.max()
            val top = ys.min()
            val bottom = ys.max()
            val span = max((right - left) / max(1.0, width - 32), (bottom - top) / max(1.0, height - 32))
            return shown.map { pin ->
                val x = width / 2 + if (span > 0) (pin.lng * cosLat - (left + right) / 2) / span else 0.0
                val y = height / 2 + if (span > 0) (-pin.lat - (top + bottom) / 2) / span else 0.0
                CardPoint(pin, x, y)
            }
        }
    }

    val visitId: String get() = if (appleId != null) "saved-apple:$appleId" else "$itemId:$name:$lat:$lng"
}
