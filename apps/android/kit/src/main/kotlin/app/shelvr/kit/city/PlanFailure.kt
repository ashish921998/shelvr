package app.shelvr.kit.city

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

object PlanFailure {
    private const val WEB_ORIGIN = "https://tryshelvr.app"

    fun isProRequired(convexErrorData: String?): Boolean {
        val data = convexErrorData ?: return false
        val element = runCatching { Json.parseToJsonElement(data) }.getOrNull() ?: return false
        val code = (element as? JsonObject)?.get("code") as? JsonPrimitive
        return code?.isString == true && code.content == "pro_required"
    }

    fun reason(convexErrorData: String?): String {
        if (isProRequired(convexErrorData)) return "pro_required"
        val element = convexErrorData?.let { runCatching { Json.parseToJsonElement(it) }.getOrNull() }
        val kind = (element as? JsonObject)?.get("kind") as? JsonPrimitive
        return if (kind?.isString == true && kind.content == "RateLimited") "rate_limited" else "error"
    }

    fun voteUrl(token: String, origin: String? = null): String =
        (origin?.trimEnd('/')?.takeIf { it.isNotEmpty() } ?: WEB_ORIGIN) + "/p/" + PlanLink.encode(token)
}
