package app.shelvr.kit.passport

import app.shelvr.kit.city.ConvexCall
import app.shelvr.kit.city.PlanLink
import app.shelvr.kit.city.WholeNumber
import kotlinx.serialization.Serializable

@Serializable
data class UnstampedPlace(
    val itemId: String,
    val name: String,
    val city: String,
    val spot: Spot,
    val cover: String? = null,
    val title: String? = null,
) {
    @Serializable
    data class Spot(val lat: Double, val lng: Double, val appleId: String? = null)

    val id: String get() = listOf(itemId, name, spot.lat, spot.lng, spot.appleId.orEmpty()).joinToString("\u0000")

    val coordinates: String get() = "%.5f°, %.5f°".format(java.util.Locale.ROOT, spot.lat, spot.lng)

    internal val arguments: Map<String, Any?> get() = mapOf("itemId" to itemId, "name" to name, "spot" to spot.arguments)

    companion object {
        fun groups(places: List<UnstampedPlace>): List<Pair<String, List<UnstampedPlace>>> =
            places.groupBy { PassportSection.cityKey(it.city) }.values.map { it.first().city to it }
    }
}

private val UnstampedPlace.Spot.arguments: Map<String, Any?>
    get() = buildMap {
        put("lat", lat)
        put("lng", lng)
        appleId?.let { put("appleId", it) }
    }

@Serializable
data class FriendPassport(
    val ownerName: String? = null,
    @Serializable(with = WholeNumber::class) val places: Int,
    @Serializable(with = WholeNumber::class) val cities: Int,
    @Serializable(with = WholeNumber::class) val countries: Int? = null,
    val byCity: List<City>,
) {
    @Serializable
    data class City(val city: String? = null, val names: List<String>)
}

@Serializable
data class PassportComparison(
    val ownerName: String? = null,
    val both: List<Place>,
    val onlyThem: List<Place>,
    val onlyYou: List<Place>,
    @Serializable(with = WholeNumber::class) val toSave: Int,
) {
    @Serializable
    data class Place(val name: String, val city: String? = null)
}

@Serializable
data class SavedFriendPlaces(
    @Serializable(with = WholeNumber::class) val saved: Int,
    @Serializable(with = WholeNumber::class) val remaining: Int,
)

object PassportCalls {
    const val STAMPS = "placeVisits:listPassportStamps"
    const val CITY_STAMPS = "cityStamps:listCityStamps"
    const val COMPLETION = "placeVisits:cityCompletion"

    fun stamps() = ConvexCall(STAMPS)

    fun cityStamps() = ConvexCall(CITY_STAMPS)

    fun completion() = ConvexCall(COMPLETION)

    fun badgeStamps() = ConvexCall("placeVisits:listBadgeStamps")

    fun entitlement() = ConvexCall("subscriptions:getEntitlement")

    fun together() = ConvexCall("placeVisits:passportTogether")

    fun myShare() = ConvexCall("passportShares:myPassportShare")

    fun share() = ConvexCall("passportShares:sharePassport")

    fun stopSharing() = ConvexCall("passportShares:stopSharingPassport")

    fun changeCityStamp(city: String, add: Boolean) =
        ConvexCall(if (add) "cityStamps:addCityStamp" else "cityStamps:removeCityStamp", mapOf("city" to city))

    fun removeStamp(stamp: PassportStamp): ConvexCall {
        val args = buildMap<String, Any?> {
            put("name", stamp.name)
            if (stamp.lat != null && stamp.lng != null) put("spot", mapOf("lat" to stamp.lat, "lng" to stamp.lng))
            stamp.itemId?.let {
                put("itemId", it)
                put("visited", false)
            }
        }
        return ConvexCall(if (stamp.itemId != null) "placeVisits:setVisited" else "placeVisits:removeListStamp", args)
    }

    fun unstamped(city: String?) = if (city == null) {
        ConvexCall("placeVisits:listUnstampedPlaces")
    } else {
        ConvexCall("placeVisits:listUnstampedPlacesInCity", mapOf("city" to city))
    }

    fun stampBefore(places: List<UnstampedPlace>) =
        ConvexCall("placeVisits:markVisitedBefore", mapOf("places" to places.map { it.arguments }))

    fun stampNow(place: UnstampedPlace) = ConvexCall("placeVisits:setVisited", place.arguments + ("visited" to true))

    fun preview(token: String) = ConvexCall("passportShares:passportPreview", mapOf("token" to token))

    fun compare(token: String) = ConvexCall("passportShares:comparePassport", mapOf("token" to token))

    fun saveFriendPlaces(token: String, note: String) =
        ConvexCall("passportShares:saveFriendPlaces", mapOf("token" to token, "note" to note))

    fun passportUrl(token: String, preview: Boolean): String =
        (if (preview) "shelvr-preview://passport-invite/" else "https://tryshelvr.app/passport/") + PlanLink.encode(token)
}
