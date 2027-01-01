package app.shelvr.kit.city

import app.shelvr.kit.map.PlaceIdentity
import app.shelvr.kit.map.Text
import kotlinx.serialization.Serializable

@Serializable
data class TripSavePlace(val itemId: String, val name: String, val location: Location? = null) {
    @Serializable
    data class Location(val lat: Double, val lng: Double, val appleId: String? = null)

    internal val arguments: Map<String, Any?> get() = buildMap {
        put("kind", "save")
        put("itemId", itemId)
        put("name", name)
        location?.let { pin ->
            put("location", buildMap<String, Any> {
                put("lat", pin.lat)
                put("lng", pin.lng)
                pin.appleId?.let { put("appleId", it) }
            })
        }
    }
}

@Serializable
data class TripSearchPlace(
    val name: String,
    val lat: Double,
    val lng: Double,
    val appleId: String? = null,
    val category: String? = null,
    val area: String? = null,
)

@Serializable
data class TripMatches(val available: Boolean, val places: List<TripSearchPlace>)

sealed interface TripPlaceChoice {
    data class Saved(val place: TripSavePlace) : TripPlaceChoice

    data class Search(val place: TripSearchPlace) : TripPlaceChoice
}

@Serializable
data class TripPosition(
    @Serializable(with = WholeNumber::class) val day: Int,
    @Serializable(with = WholeNumber::class) val index: Int,
)

object TripEdit {
    private val TIME = Regex("^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")

    fun day(requested: Int, count: Int): Int =
        if (requested in 0..maxOf(0, count)) requested else minOf(1, maxOf(0, count))

    fun alreadyOnTrip(place: TripSearchPlace, trip: CityTrip): Boolean =
        (trip.days.flatten() + trip.unplanned).any { stop ->
            if (stop.appleId != null && place.appleId != null) return@any stop.appleId == place.appleId
            PlaceIdentity.nearNamesake(stop.name, stop.lat, stop.lng, place.name, place.lat, place.lng)
        }

    fun renamed(input: String, current: String?): Boolean = Text.whitespaceWords(input).joinToString(" ") != (current ?: "")

    fun validTime(input: String): Boolean = input.isEmpty() || TIME.matches(input)
}
