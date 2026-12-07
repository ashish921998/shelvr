package app.shelvr.kit.onboarding

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

@Serializable
data class SampleReel(val id: String, val url: String, val creator: String, val places: List<Spot>) {
    @Serializable
    data class Spot(val name: String, val lat: Double, val lng: Double)

    val embedUrl: String get() = url.trimEnd('/') + "/embed/"

    companion object {
        const val DEFAULT_CITY = "austin"
        private val JSON = Json { ignoreUnknownKeys = true }

        fun parse(text: String): List<SampleReel> =
            runCatching { JSON.decodeFromString(ListSerializer(serializer()), text) }.getOrDefault(emptyList())
    }
}
