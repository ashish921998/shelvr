package app.shelvr.kit.library

import java.net.URI
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

val LibraryJson = Json { ignoreUnknownKeys = true }

@Serializable
data class LibrarySave(
    @SerialName("_id") val id: String,
    @SerialName("_creationTime") val creationTime: Double,
    val title: String? = null,
    val siteName: String? = null,
    val url: String? = null,
    val cities: List<String>? = null,
    val places: List<String>? = null,
    val type: String? = null,
    val status: String,
    val imageUrl: String? = null,
    val heroImageUrl: String? = null,
    val failureReason: String? = null,
    val enrichment: String? = null,
    val description: String? = null,
    val content: String? = null,
    val note: String? = null,
    val processingStartedAt: Double? = null,
    val recipe: LibraryRecipe? = null,
    val products: List<LibraryProduct>? = null,
    val media: List<LibraryMedia>? = null,
    val articleMedia: List<LibraryMedia>? = null,
    val placePins: List<EditablePlace>? = null,
    val fixtureKey: String? = null,
) {
    val needsReview: Boolean
        get() = status == "failed" || (status == "ready" && cities.isNullOrEmpty())

    val isProcessing: Boolean get() = status == "processing"

    val cover: String? get() = imageUrl ?: heroImageUrl

    fun name(untitled: String): String =
        listOf(title, siteName, url?.let(::host))
            .mapNotNull { it?.trim() }
            .firstOrNull { it.isNotEmpty() } ?: untitled

    fun canRetry(nowMillis: Double): Boolean = when (status) {
        "processing" -> (processingStartedAt ?: creationTime) < nowMillis - STALE_PROCESSING_MS
        "failed" -> failureReason !in FINAL_FAILURES
        else -> status == "ready" && enrichment == "partial"
    }

    fun placeNames(): List<String> = placePins?.map { it.name }?.takeIf { it.isNotEmpty() } ?: places.orEmpty()

    fun day(zone: ZoneId): LocalDate = Instant.ofEpochMilli(creationTime.toLong()).atZone(zone).toLocalDate()

    companion object {
        private const val STALE_PROCESSING_MS = 900_000.0
        private val FINAL_FAILURES = setOf("not_found", "image_too_large")

        fun days(saves: List<LibrarySave>, zone: ZoneId): List<Pair<LocalDate, List<LibrarySave>>> =
            saves.groupBy { it.day(zone) }.toSortedMap(reverseOrder()).map { (day, rows) ->
                day to rows.filter { it.isProcessing } + rows.filterNot { it.isProcessing }
            }

        fun host(url: String): String? = try {
            URI(url.trim()).host
        } catch (_: Exception) {
            null
        }
    }
}

@Serializable
data class LibraryPage(val page: List<LibrarySave>, val continueCursor: String, val isDone: Boolean)

@Serializable
data class LibraryRecipe(
    val name: String? = null,
    val ingredients: List<String> = emptyList(),
    val steps: List<String> = emptyList(),
)

@Serializable
data class LibraryProduct(val title: String, val url: String, val price: String? = null)

@Serializable
data class LibraryMedia(val imageUrl: String)
