package app.shelvr.kit.city

import java.time.LocalDate

data class ConvexCall(val name: String, val args: Map<String, Any?> = emptyMap())

object CityCalls {
    fun citySaves(city: String) = ConvexCall("items:listCitySaves", mapOf("city" to city))

    fun cities() = ConvexCall("items:listCities")

    fun visits() = ConvexCall("placeVisits:listVisits")

    fun changeVisit(pin: CityPlace, went: Boolean): ConvexCall {
        val spot = buildMap<String, Any?> {
            put("lat", pin.lat)
            put("lng", pin.lng)
            pin.appleId?.let { put("appleId", it) }
        }
        return ConvexCall(
            "placeVisits:setVisited",
            mapOf("itemId" to pin.itemId, "name" to pin.name, "visited" to went, "spot" to spot),
        )
    }

    fun cityVotes(city: String) = ConvexCall("planShares:cityPlanVotes", mapOf("city" to city))

    fun ensureCitySpace(city: String) = ConvexCall("spaces:ensureCitySpace", mapOf("city" to city))

    fun createPlanShare(city: String, space: String, selected: List<CityPlace>) = ConvexCall(
        "planShares:createPlanShare",
        mapOf(
            "city" to city,
            "spaceId" to space,
            "places" to CityVotes.unique(selected).map { mapOf("itemId" to it.itemId, "name" to it.name, "why" to "") },
        ),
    )

    fun planDate(city: String, kind: String, locale: String, listId: String? = null, firstSpot: DateStart? = null, whenPlanned: DateWhen? = null) = ConvexCall(
        "datePlans:makeDatePlan",
        buildMap {
            put("city", city)
            put("kind", kind)
            put("locale", locale)
            if (listId != null) {
                put("listId", listId)
            } else {
                put("curated", true)
                whenPlanned?.let { put("when", mapOf("date" to it.date, "classic" to it.classic.toDouble(), "lowkey" to it.lowkey.toDouble())) }
            }
            firstSpot?.let { spot ->
                put(
                    "firstSpot",
                    buildMap<String, Any?> {
                        put("name", spot.name)
                        put("lat", spot.lat)
                        put("lng", spot.lng)
                        spot.appleId?.let { put("appleId", it) }
                    },
                )
            }
        },
    )

    fun dateStarts(city: String, listId: String?) = ConvexCall(
        if (listId == null) "datePlanData:listDateStarts" else "sharedLists:listDateStarts",
        buildMap {
            put("city", city)
            listId?.let { put("listId", it) }
        },
    )

    fun dateKinds(city: String) = ConvexCall("datePlanData:listDateKinds", mapOf("city" to city, "curated" to true))

    fun curatedCity(name: String) = ConvexCall("datePlanData:curatedCity", mapOf("name" to name))

    fun mapPlaces() = ConvexCall("mapPlaces:listMapPlaces")

    fun goOutList(listId: String) = ConvexCall("sharedLists:getSharedList", mapOf("listId" to listId))

    fun planTrip(
        city: String,
        days: Int,
        pace: String,
        interests: List<String>,
        start: LocalDate?,
        stay: String,
        locale: String,
        listId: String?,
    ) = ConvexCall(
        "tripPlanner:createTripPlan",
        buildMap {
            put("city", city)
            put("days", days.toDouble())
            put("pace", pace)
            put("interests", interests)
            put("locale", locale)
            start?.let { put("startDate", BlankTrip.dateKey(it)) }
            if (stay.isNotEmpty()) put("stay", stay)
            listId?.let { put("listId", it) }
        },
    )

    fun cityTrip(id: String, sharedOnly: Boolean = false) = ConvexCall(
        if (sharedOnly) "tripPlannerData:getSharedTripPlan" else "tripPlannerData:getTripPlan",
        mapOf("tripId" to id),
    )

    fun createBlankTrip(
        name: String,
        countries: List<String>,
        city: String,
        days: Int,
        start: LocalDate?,
        stay: TripSearchPlace?,
        cover: String?,
    ) = ConvexCall(
        "tripPlannerData:createBlankTrip",
        buildMap {
            put("name", name)
            put("countries", countries)
            put("dayCount", days.toDouble())
            if (city.isNotEmpty()) put("city", city)
            start?.let { put("startDate", BlankTrip.dateKey(it)) }
            stay?.let { put("stay", mapOf("name" to it.name, "lat" to it.lat, "lng" to it.lng)) }
            cover?.let { put("cover", it) }
        },
    )

    fun tripStays(query: String, countries: List<String>, city: String, locale: String) = ConvexCall(
        "tripPlanner:searchTripStays",
        mapOf("query" to query, "countries" to countries, "city" to city, "locale" to locale),
    )

    fun searchTripCities(query: String, locale: String) =
        ConvexCall("tripPlanner:searchTripCities", mapOf("query" to query, "locale" to locale))

    fun tripSavePlaces(id: String) = ConvexCall("tripPlannerData:tripSavePlaces", mapOf("tripId" to id))

    fun searchTripPlaces(id: String, query: String, locale: String) =
        ConvexCall("tripPlanner:searchTripPlaces", mapOf("tripId" to id, "query" to query, "locale" to locale))

    fun addTripStop(id: String, day: Int, choice: TripPlaceChoice): ConvexCall {
        val place: Map<String, Any?> = when (choice) {
            is TripPlaceChoice.Saved -> mapOf("kind" to "save", "itemId" to choice.place.itemId, "name" to choice.place.name)
            is TripPlaceChoice.Search -> mapOf("kind" to "search", "place" to searchPlace(choice.place))
        }
        return ConvexCall("tripPlannerData:addTripStop", mapOf("tripId" to id, "day" to day.toDouble(), "place" to place))
    }

    fun moveTripStop(stop: String, day: Int, index: Int) = ConvexCall(
        "tripPlannerData:moveTripStop",
        mapOf("stopId" to stop, "day" to day.toDouble(), "index" to index.toDouble()),
    )

    fun removeTripStop(stop: String) = ConvexCall("tripPlannerData:removeTripStop", mapOf("stopId" to stop))

    fun renameTrip(id: String, name: String) = ConvexCall("tripPlannerData:renameTripPlan", mapOf("tripId" to id, "name" to name))

    fun deleteTrip(id: String) = ConvexCall("tripPlannerData:deleteTripPlan", mapOf("tripId" to id))

    fun updateStop(stop: CityTrip.Stop, time: String, note: String) = ConvexCall(
        "tripPlannerData:updateTripStopDetails",
        buildMap {
            put("stopId", stop.id)
            if (time != (stop.time ?: "")) put("time", time.ifEmpty { null })
            if (note != (stop.note ?: "")) put("note", note.ifEmpty { null })
        },
    )

    private fun searchPlace(place: TripSearchPlace): Map<String, Any?> = buildMap {
        put("name", place.name)
        put("lat", place.lat)
        put("lng", place.lng)
        place.appleId?.let { put("appleId", it) }
        place.category?.let { put("category", it) }
        place.area?.let { put("area", it) }
    }
}
