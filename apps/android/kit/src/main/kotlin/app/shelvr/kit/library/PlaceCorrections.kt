package app.shelvr.kit.library

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

@Serializable
data class EditablePlace(
    val name: String,
    val city: String? = null,
    val lat: Double? = null,
    val lng: Double? = null,
    val appleId: String? = null,
    val category: String? = null,
) {
    fun arguments(): Map<String, Any> = buildMap {
        put("name", name)
        city?.let { put("city", it) }
        lat?.let { put("lat", it) }
        lng?.let { put("lng", it) }
        appleId?.let { put("appleId", it) }
        category?.let { put("category", it) }
    }
}

@Serializable
data class SavePlaces(val version: String, val ready: Boolean, val places: List<EditablePlace>)

@Serializable
data class PlaceMatches(val available: Boolean, val places: List<JsonObject>) {
    data class Match(val place: EditablePlace, val area: String?)

    val matches: List<Match>
        get() = places.map { fields ->
            Match(LibraryJson.decodeFromJsonElement(EditablePlace.serializer(), fields), (fields["area"] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.content)
        }
}

@Serializable
data class PlaceEdits(val original: SavePlaces, val places: List<EditablePlace> = original.places) {
    val changed: Boolean get() = places != original.places

    fun remove(index: Int): PlaceEdits =
        if (index in places.indices) copy(places = places.toMutableList().also { it.removeAt(index) }) else this

    fun choose(match: EditablePlace, city: String, replacing: Int?): PlaceEdits {
        val place = match.copy(city = city.trim())
        val next = if (replacing != null && replacing in places.indices) {
            places.toMutableList().also { it[replacing] = place }
        } else {
            places + place
        }
        return copy(places = next)
    }

    fun arguments(itemId: String): Map<String, Any> = mapOf(
        "itemId" to itemId,
        "version" to original.version,
        "places" to places.map { it.arguments() },
    )

    companion object {
        fun canSearch(city: String, query: String): Boolean = city.isNotBlank() && query.trim().length >= 2
    }
}

object ServerError {
    fun code(data: String?): String? = try {
        data?.let { (LibraryJson.parseToJsonElement(it) as? JsonObject)?.get("code") as? JsonPrimitive }
            ?.takeIf { it.isString }?.content
    } catch (_: Exception) {
        null
    }
}
