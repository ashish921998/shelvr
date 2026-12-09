package app.shelvr.kit.map

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.decodeFromJsonElement

@Serializable
internal data class SavedRow(
    val itemId: String,
    val name: String,
    val lat: Double,
    val lng: Double,
    val appleId: String? = null,
    val city: String? = null,
    val category: String? = null,
    val cuisine: String? = null,
    val kinds: List<String>,
    @Serializable(with = LenientHoursSerializer::class) val todayHours: PlaceDayHours? = null,
) {
    val place: MapPlace
        get() = MapPlace(
            MapPlace.Source.Saved(itemId), name, lat, lng, appleId, city, category, cuisine,
            PlaceKind.parse(kinds), todayHours,
        )
}

@Serializable
internal data class DiscoverRow(
    @SerialName("_id") val id: String,
    val name: String,
    val appleId: String,
    val city: String,
    val lat: Double,
    val lng: Double,
    val category: String? = null,
    val cuisine: String? = null,
    val kinds: List<String>,
    val features: List<String>? = null,
    @Serializable(with = LenientHoursSerializer::class) val todayHours: PlaceDayHours? = null,
) {
    val place: MapPlace
        get() = MapPlace(
            MapPlace.Source.Discover(id, features.orEmpty()), name, lat, lng, appleId, city, category, cuisine,
            PlaceKind.parse(kinds), todayHours,
        )
}

@Serializable
internal data class CatalogRow(
    @SerialName("_id") val id: String,
    val name: String,
    val city: String,
    val lat: Double,
    val lng: Double,
    val appleId: String? = null,
    val category: String? = null,
    val cuisine: String? = null,
    val kinds: List<String>,
    val features: List<String>? = null,
    val source: String? = null,
) {
    val place: MapPlace
        get() = MapPlace(
            MapPlace.Source.Discover(id, features.orEmpty()), name, lat, lng, appleId, city, category, cuisine,
            PlaceKind.parse(kinds),
        )
}

@Serializable
private data class AreaRows(val places: List<DiscoverRow>, val complete: Boolean)

data class AreaPlaces(val places: List<MapPlace>, val complete: Boolean)

data class CatalogPlaces(val places: List<MapPlace>, val includesOverture: Boolean)

object MapRows {
    const val SAVED_PLACES = "mapPlaces:listMapPlaces"
    const val VISITS = "placeVisits:listVisits"
    const val DISCOVER_IN_AREA = "places:inArea"
    const val SEARCH_CATALOG = "places:searchCatalog"
    const val CATALOG_DEBOUNCE_MS = 250L

    private val json = Json { ignoreUnknownKeys = true }

    fun saved(element: JsonElement): List<MapPlace> =
        json.decodeFromJsonElement<List<SavedRow>>(element).map { it.place }

    fun area(element: JsonElement): AreaPlaces =
        json.decodeFromJsonElement<AreaRows>(element).let { rows -> AreaPlaces(rows.places.map { it.place }, rows.complete) }

    fun visits(element: JsonElement): List<MapVisit> = json.decodeFromJsonElement(element)

    fun areaArgs(box: DiscoverBox): Map<String, Any?> = mapOf("box" to box.toArgs())

    fun catalog(element: JsonElement): CatalogPlaces =
        json.decodeFromJsonElement<List<CatalogRow>>(element).let { rows ->
            CatalogPlaces(rows.map { it.place }, rows.any { it.source == "overture" })
        }

    fun catalogQuery(filters: MapFilters, visited: Set<String>?): String? =
        filters.search.trim().takeIf { it.isNotEmpty() && (filters.went == WentFilter.ALL || visited?.isEmpty() == true) }

    fun catalogArgs(text: String): Map<String, Any?> = mapOf("text" to text)
}
