package app.shelvr.kit.library

import java.text.Normalizer
import java.util.Locale
import kotlinx.serialization.Serializable

@Serializable
data class LibraryCity(
    val city: String,
    val count: Double,
    val placeCount: Double? = null,
    val visitedCount: Double? = null,
    val cover: String? = null,
    val photo: String? = null,
) {
    val places: Int? get() = placeCount?.toInt()

    fun coverCandidates(curated: String?): List<String> {
        val first = cover?.takeIf { it != photo }
        return listOfNotNull(first, curated, photo ?: cover).distinct()
    }

    companion object {
        private val ALIASES = mapOf(
            "nyc" to "new-york", "new-york-city" to "new-york", "la" to "los-angeles", "sf" to "san-francisco",
            "lisboa" to "lisbon", "praha" to "prague", "roma" to "rome", "milano" to "milan", "firenze" to "florence",
            "kobenhavn" to "copenhagen", "vegas" to "las-vegas",
        )

        fun coverName(city: String): String {
            val folded = Normalizer.normalize(city, Normalizer.Form.NFD)
                .replace(Regex("\\p{M}+"), "")
                .lowercase(Locale.ROOT)
                .replace("ø", "o")
            val name = folded.split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotEmpty() }.joinToString("-")
            return ALIASES[name] ?: name
        }
    }
}
