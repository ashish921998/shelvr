package app.shelvr.kit.library

import app.shelvr.kit.links.AppLink
import app.shelvr.kit.links.QueryItem
import java.net.URLEncoder
import kotlin.math.max

val LibrarySave.mappedPins: List<EditablePlace>
    get() = placePins.orEmpty().filter { it.lat != null && it.lng != null }

val LibrarySave.planRoute: String?
    get() {
        val city = cities?.firstOrNull() ?: return null
        if (placePins.isNullOrEmpty()) return null
        return AppLink(listOf("go-out"), listOf(QueryItem("city", city))).route
    }

val EditablePlace.geoUri: String?
    get() {
        val latitude = lat?.toBigDecimal()?.stripTrailingZeros()?.toPlainString() ?: return null
        val longitude = lng?.toBigDecimal()?.stripTrailingZeros()?.toPlainString() ?: return null
        val label = URLEncoder.encode(name, "UTF-8").replace("+", "%20")
        return "geo:0,0?q=$latitude,$longitude($label)"
    }

object ItemAnalytics {
    private val SOURCES = setOf("home", "space", "search", "digest", "map")

    fun source(value: String?): String = value?.takeIf { it in SOURCES } ?: "direct"

    fun properties(save: LibrarySave, nowMillis: Long = System.currentTimeMillis()): Map<String, Any>? {
        if (save.fixtureKey != null) return null
        return mapOf(
            "item_id" to save.id,
            "item_type" to (save.type ?: "link"),
            "saved_at" to save.creationTime,
            "item_age_ms" to max(0.0, nowMillis - save.creationTime),
        )
    }
}
