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

    fun voteUrl(token: String, origin: String? = null): String =
        (origin?.trimEnd('/')?.takeIf { it.isNotEmpty() } ?: WEB_ORIGIN) + "/p/" + PlanLink.encode(token)
}
