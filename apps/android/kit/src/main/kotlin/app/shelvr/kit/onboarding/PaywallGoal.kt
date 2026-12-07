package app.shelvr.kit.onboarding

object PaywallGoal {
    private val SUFFIXES = listOf(
        "goal_headline" to "Headline",
        "goal_subline" to "Subline",
        "goal_photo_tag" to "PhotoTag",
        "goal_answer_1" to "AnswerOne",
        "goal_answer_2" to "AnswerTwo",
        "goal_today" to "Today",
        "goal_plan_title" to "PlanTitle",
        "goal_benefit_title" to "BenefitTitle",
        "goal_benefit_body" to "BenefitBody",
    )

    fun variables(
        progress: OnboardingProgress,
        cityName: String?,
        copy: (key: String, city: String) -> String,
        passportHeadline: (visited: Int) -> String,
    ): Map<String, String> {
        val goal = OnboardingProgress.GOAL_ORDER.firstOrNull(progress.goals::contains) ?: return emptyMap()
        val values = linkedMapOf("goal" to goal, "goal_city" to (progress.city ?: ""))
        for ((variable, suffix) in SUFFIXES) {
            val noCity = cityName == null &&
                ((goal == "travel" && suffix in setOf("Headline", "Today", "PlanTitle")) || (goal == "food" && suffix == "Today"))
            val key = "paywallGoal_$goal$suffix" + if (noCity) "NoCity" else ""
            values[variable] = if (cityName == null && suffix == "AnswerTwo") "" else copy(key, cityName ?: "")
        }
        if (progress.visitedCities.isNotEmpty()) values["goal_headline"] = passportHeadline(progress.visitedCities.size)
        return values
    }
}
