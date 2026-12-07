package app.shelvr.kit.passport

import kotlinx.serialization.Serializable

@Serializable
data class BadgeStamp(override val city: String? = null, override val countryCode: String? = null, val kinds: List<String>) : PassportLocation

data class PassportBadge(val id: String, val measure: String, val goal: Int) {
    data class Progress(val badge: PassportBadge, val have: Int) {
        val earned: Boolean get() = have == badge.goal
        val id: String get() = badge.id
    }

    companion object {
        val all: List<PassportBadge> = listOf(
            PassportBadge("firstStamp", "places", 1),
            PassportBadge("explorer", "places", 10),
            PassportBadge("wanderer", "places", 50),
            PassportBadge("globetrotter", "places", 150),
            PassportBadge("cityHopper", "cities", 5),
            PassportBadge("passportHolder", "countries", 3),
            PassportBadge("completionist", "completeCities", 1),
            PassportBadge("coffeeCrawler", "coffee", 5),
            PassportBadge("foodie", "food", 15),
            PassportBadge("sweetTooth", "dessert", 5),
            PassportBadge("nightOwl", "drinks", 5),
            PassportBadge("outAndAbout", "activities", 5),
        )

        private val KINDS = setOf("coffee", "food", "dessert", "drinks", "activities")

        fun visible(
            stamps: List<BadgeStamp>,
            cities: List<PassportCityStamp>,
            completion: List<PassportCompletion>,
            locked: Boolean = false,
        ): List<Progress> {
            val counts = StampCity.counts(stamps, cities)
            val totals = mutableMapOf(
                "places" to stamps.size,
                "cities" to counts.cities,
                "countries" to counts.countries,
                "completeCities" to completion.count { it.total > 0 && it.stamped >= it.total },
            )
            for (stamp in stamps) {
                for (key in stamp.kinds.toSet()) if (key in KINDS) totals[key] = (totals[key] ?: 0) + 1
            }
            val states = all.map { Progress(it, minOf(totals[it.measure] ?: 0, it.goal)) }
            if (locked) return states
            val seen = mutableSetOf<String>()
            var next: Progress? = null
            for (progress in states) {
                if (progress.earned || !seen.add(progress.badge.measure)) continue
                val current = next
                if (current != null && progress.have * current.badge.goal <= current.have * progress.badge.goal) continue
                next = progress
            }
            return states.filter { it.earned } + listOfNotNull(next)
        }
    }
}

@Serializable
data class PassportEntitlement(val status: String, val expiresAt: Double? = null) {
    fun active(nowMillis: Long): Boolean =
        status == "lifetime" || (status in setOf("trialing", "pro") && (expiresAt ?: 0.0) > nowMillis.toDouble())
}
