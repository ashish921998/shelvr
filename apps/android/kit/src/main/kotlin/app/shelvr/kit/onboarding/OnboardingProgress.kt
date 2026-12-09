package app.shelvr.kit.onboarding

import java.util.UUID
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class OnboardingProgress(
    val awaitingAccountAccess: Boolean? = null,
    val viewed: Set<Step>? = null,
    val completed: Set<Step>? = null,
    val step: Step = Step.OPENER,
    val savedCount: String? = null,
    val goals: Set<String> = emptySet(),
    val visitedCities: Set<String> = emptySet(),
    val city: String? = null,
    val skippedShare: Boolean = false,
    @SerialName("demoOperationID") val demoOperationId: String = "link:" + UUID.randomUUID().toString().uppercase(),
) {
    @Serializable
    enum class Step(val id: String) {
        @SerialName("opener") OPENER("opener"),
        @SerialName("savedCount") SAVED_COUNT("saved_count"),
        @SerialName("goal") GOAL("goal"),
        @SerialName("been") BEEN("been_cities"),
        @SerialName("chart") CHART("progress_chart"),
        @SerialName("city") CITY("city"),
        @SerialName("cityEcho") CITY_ECHO("city_echo"),
        @SerialName("ahaShare") AHA_SHARE("aha_share"),
        @SerialName("firstSave") FIRST_SAVE("first_save"),
        @SerialName("ahaSpots") AHA_SPOTS("aha_spots"),
        @SerialName("carousel") CAROUSEL("carousel"),
        @SerialName("notifications") NOTIFICATIONS("notification_ask"),
    }

    fun advance(skipping: Boolean = false): OnboardingProgress {
        val answered = if (!skipping) this else when (step) {
            Step.GOAL -> copy(goals = EVERY_GOAL)
            Step.BEEN -> copy(visitedCities = emptySet())
            Step.CITY -> copy(city = null)
            else -> this
        }
        if (step == Step.AHA_SHARE) return answered.copy(skippedShare = skipping, step = if (skipping) Step.AHA_SPOTS else Step.FIRST_SAVE)
        return answered.copy(step = Step.entries.getOrNull(step.ordinal + 1) ?: step)
    }

    fun back(): OnboardingProgress = when {
        step == Step.AHA_SPOTS && skippedShare -> copy(step = Step.AHA_SHARE)
        step.ordinal > 0 -> copy(step = Step.entries[step.ordinal - 1])
        else -> this
    }

    fun stepProperties(step: Step = this.step): Map<String, Any> =
        mapOf("step_id" to step.id, "step_index" to step.ordinal, "flow_version" to FLOW_VERSION)

    val completedProperties: Map<String, Any>
        get() {
            val goalOrder = GOAL_ORDER.filter(goals::contains)
            val spaces = goalOrder.map { SPACE_NAMES.getValue(it) }
            val properties = mutableMapOf<String, Any>(
                "save_pileup" to emptyList<String>(),
                "interests" to spaces.filter { it == "Travel" },
                "travel_vibes" to spaces.filter { it == "Date nights" },
                "goals" to goalOrder,
                "been_count" to visitedCities.size,
                "space_count" to spaces.size,
                "space_names" to spaces,
                "custom_space_count" to 0,
                "\$set" to mapOf("save_pileup" to emptyList<String>()),
            )
            city?.let { properties["sample_city"] = it }
            goalOrder.firstOrNull()?.let { properties["goal"] = it }
            savedCount?.let { properties["saved_count"] = it.take(1).lowercase() + it.drop(1) }
            return properties
        }

    fun encode(): String = JSON.encodeToString(serializer(), this)

    companion object {
        const val FLOW_VERSION = 27
        val GOAL_ORDER = listOf("date", "travel", "food")
        val EVERY_GOAL = GOAL_ORDER.toSet()
        private val SPACE_NAMES = mapOf("date" to "Date nights", "travel" to "Travel", "food" to "Restaurants to try")
        private val JSON = Json {
            encodeDefaults = true
            ignoreUnknownKeys = true
        }

        fun decode(text: String?): OnboardingProgress? =
            text?.let { runCatching { JSON.decodeFromString(serializer(), it) }.getOrNull() }
    }
}
