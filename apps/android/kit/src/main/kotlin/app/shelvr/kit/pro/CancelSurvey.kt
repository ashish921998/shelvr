package app.shelvr.kit.pro

enum class CancelSurveyResponse(val raw: String) {
    TOO_EXPENSIVE("too_expensive"),
    NOT_USEFUL_ENOUGH("not_useful_enough"),
    MISSING_FEATURE("missing_feature"),
    OTHER("other"),
    SKIPPED("skipped"),
    ;

    val outcome: String get() = if (this == SKIPPED) "dismissed" else "submitted"

    val respondArgs: Map<String, String>
        get() = if (this == SKIPPED) mapOf("outcome" to outcome) else mapOf("outcome" to outcome, "reason" to raw)

    companion object {
        fun from(raw: String?): CancelSurveyResponse? = entries.firstOrNull { it.raw == raw }
    }
}

enum class CancelSurveyEligibility {
    UNCHECKED, INELIGIBLE, CANCELLED;

    fun forVisit(home: Boolean, active: Boolean): CancelSurveyEligibility = if (home && active) this else UNCHECKED
}
