package app.shelvr.kit.social

import app.shelvr.kit.city.CityPlace
import app.shelvr.kit.city.ConvexCall
import app.shelvr.kit.city.EveningStop
import app.shelvr.kit.city.PlanLink
import app.shelvr.kit.city.WholeNumber
import app.shelvr.kit.passport.PassportSection
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class CreatedList(val listId: String, val inviteToken: String)

@Serializable
data class SharedListSummary(
    @SerialName("_id") val id: String,
    val name: String,
    @Serializable(with = WholeNumber::class) val placeCount: Int,
    @Serializable(with = WholeNumber::class) val newCount: Int,
    val cities: List<String>,
)

@Serializable
data class ListInvite(val inviterName: String? = null, val name: String, val cities: List<String>, val placeNames: List<String>)

@Serializable
data class SharedListDetail(
    @SerialName("_id") val id: String,
    val name: String,
    val inviteToken: String,
    val isOwner: Boolean,
    val covered: Boolean,
    val trips: List<TripsPage.Trip>? = null,
    val members: List<Member>,
    val places: List<Place>,
    val cities: List<String>,
) {
    @Serializable
    data class Member(val userId: String, val firstName: String? = null, val isYou: Boolean, val isOwner: Boolean)

    @Serializable
    data class Place(
        @SerialName("_id") val id: String,
        val name: String,
        val city: String,
        val itemId: String? = null,
        val addedByName: String? = null,
        val appleId: String? = null,
        val lat: Double? = null,
        val lng: Double? = null,
        val isNew: Boolean,
        val visitedAt: Double? = null,
        val addedByYou: Boolean,
        val wentBy: List<Visitor>? = null,
    ) {
        @Serializable
        data class Visitor(val isYou: Boolean, val firstName: String? = null)

        val went: Boolean get() = wentBy?.any { it.isYou } == true

        val wentForPlanning: Boolean get() = wentBy?.any { it.isYou } ?: (visitedAt != null)

        fun matches(name: String, lat: Double, lng: Double, apple: String?, item: String?): Boolean {
            if (apple != null && appleId != null) return apple == appleId
            val key = CityPlace.key(this.name)
            val next = CityPlace.key(name)
            if (item != null && itemId == item && key == next) return true
            val a = this.lat ?: return false
            val b = this.lng ?: return false
            if (CityPlace.km(a, b, lat, lng) > 0.3) return false
            if (key == next) return true
            return EveningStop.containsRun(EveningStop.words(this.name), EveningStop.words(name))
        }
    }

    fun places(city: String): List<Place> = places.filter { PassportSection.cityKey(it.city) == PassportSection.cityKey(city) }

    fun selectedCity(chosen: String?): String =
        chosen?.takeIf { it in cities }
            ?: cities.firstOrNull { city -> places(city).any { it.isNew } }
            ?: cities.firstOrNull()
            ?: ""

    fun includes(name: String, lat: Double, lng: Double, apple: String?, item: String? = null): Boolean =
        places.any { it.matches(name, lat, lng, apple, item) }

    fun inviteUrl(preview: Boolean): String =
        if (preview) "shelvr-preview://list-invite/${PlanLink.encode(inviteToken)}" else "https://tryshelvr.app/l/${PlanLink.encode(inviteToken)}"

    companion object {
        fun planLink(trip: Boolean, city: String, list: String): String =
            (if (trip) "/new-trip" else "/go-out") + "?city=" + PlanLink.encode(city) + "&listId=" + PlanLink.encode(list)
    }
}

@Serializable
data class ListSavePlace(
    val itemId: String,
    val name: String,
    val city: String? = null,
    val appleId: String? = null,
    val lat: Double,
    val lng: Double,
) {
    val id: String get() = "$itemId:$name:$lat:$lng"
}

@Serializable
data class ListPlaceSearch(val available: Boolean, val places: List<Place>) {
    @Serializable
    data class Place(
        val name: String,
        val lat: Double,
        val lng: Double,
        val appleId: String? = null,
        val category: String? = null,
        val area: String? = null,
    ) {
        val id: String get() = appleId ?: "$name:$lat:$lng"
    }
}

@Serializable
data class TripsPage(
    val page: List<Trip>,
    val continueCursor: String,
    val isDone: Boolean,
) {
    @Serializable
    data class Trip(
        @SerialName("_id") val id: String,
        val city: String,
        val name: String? = null,
        val cover: String? = null,
        val startDate: String? = null,
        @Serializable(with = WholeNumber::class) val dayCount: Int,
        @Serializable(with = WholeNumber::class) val stopCount: Int,
    )

    fun newTrips(after: Set<String>): List<Trip> {
        val ids = after.toMutableSet()
        return page.filter { ids.add(it.id) }
    }

    companion object {
        fun rows(pages: List<TripsPage>): List<Trip> {
            val seen = mutableSetOf<String>()
            return pages.flatMap { page -> page.newTrips(seen).also { next -> seen += next.map { it.id } } }
        }
    }
}

@Serializable
data class SharedTripsPage(val page: List<Trip>, val isDone: Boolean, val continueCursor: String) {
    @Serializable
    data class Trip(@SerialName("_id") val id: String, val city: String, val name: String? = null)
}

object SocialCalls {
    fun lists() = ConvexCall("sharedLists:listSharedLists")

    fun list(id: String) = ConvexCall("sharedLists:getSharedList", mapOf("listId" to id))

    fun invite(token: String) = ConvexCall("sharedLists:invitePreview", mapOf("token" to token))

    fun join(token: String) = ConvexCall("sharedLists:joinSharedList", mapOf("token" to token))

    fun seen(id: String) = ConvexCall("sharedLists:markSharedListSeen", mapOf("listId" to id))

    fun went(place: String, went: Boolean) = ConvexCall("sharedLists:setSharedListPlaceWent", mapOf("placeId" to place, "went" to went))

    fun create(name: String, cities: List<String>) = ConvexCall("sharedLists:createSharedList", mapOf("name" to name, "cities" to cities))

    fun leave(id: String) = ConvexCall("sharedLists:leaveSharedList", mapOf("listId" to id))

    fun removeMember(user: String, list: String) = ConvexCall("sharedLists:removeSharedListMember", mapOf("listId" to list, "memberId" to user))

    fun removePlace(id: String) = ConvexCall("sharedLists:removeSharedListPlace", mapOf("placeId" to id))

    fun search(list: String, city: String, text: String, locale: String) =
        ConvexCall("tripPlanner:searchListPlaces", mapOf("listId" to list, "city" to city, "query" to text, "locale" to locale))

    fun addSaved(place: ListSavePlace, list: String) = ConvexCall(
        "sharedLists:addSavePlaces",
        buildMap {
            put("listId", list)
            put("itemId", place.itemId)
            put("name", place.name)
            place.city?.let { put("city", it) }
        },
    )

    fun addFound(place: ListPlaceSearch.Place, city: String, list: String): ConvexCall {
        val row = buildMap<String, Any?> {
            put("city", city)
            put("name", place.name)
            put("lat", place.lat)
            put("lng", place.lng)
            place.appleId?.let { put("appleId", it) }
            place.category?.let { put("category", it) }
            place.area?.let { put("area", it) }
        }
        return ConvexCall("sharedLists:addSharedListPlace", mapOf("listId" to list, "place" to row))
    }

    fun firstName() = ConvexCall("users:getMyFirstName")

    fun trips(cursor: String?) = ConvexCall("tripPlannerData:listTripPlans", mapOf("paginationOpts" to mapOf("numItems" to 20.0, "cursor" to cursor)))

    fun deleteTrip(id: String) = ConvexCall("tripPlannerData:deleteTripPlan", mapOf("tripId" to id))

    fun sharedTrips(cursor: String?) = ConvexCall("tripShares:listSharedTrips", mapOf("paginationOpts" to mapOf("numItems" to 25.0, "cursor" to cursor)))

    fun shareToken(trip: String) = ConvexCall("tripShares:getShareToken", mapOf("tripId" to trip))

    fun revokeShare(trip: String, token: String) = ConvexCall("tripShares:revokeShare", mapOf("tripId" to trip, "token" to token))

    fun cityNames(text: String): List<String> = text.split(',').map { it.trim() }.filter { it.isNotEmpty() }

    fun canCreate(name: String, cities: List<String>): Boolean {
        val title = name.trim()
        return title.isNotEmpty() && name.length <= 60 && cities.isNotEmpty() && cities.size <= 5
    }
}
