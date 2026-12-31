package app.shelvr.kit.city

import app.shelvr.kit.pro.SaveFailure

object PlanFailure {
    private const val WEB_ORIGIN = "https://tryshelvr.app"

    fun isProRequired(convexErrorData: String?): Boolean = SaveFailure.jsonString(convexErrorData, "code") == "pro_required"

    fun reason(convexErrorData: String?): String = when {
        isProRequired(convexErrorData) -> "pro_required"
        SaveFailure.jsonString(convexErrorData, "kind") == "RateLimited" -> "rate_limited"
        else -> "error"
    }

    fun voteUrl(token: String, origin: String? = null): String =
        (origin?.trimEnd('/')?.takeIf { it.isNotEmpty() } ?: WEB_ORIGIN) + "/p/" + PlanLink.encode(token)
}
