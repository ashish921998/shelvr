package app.shelvr.kit.saving

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

class SaveRefused(val code: String?) : Exception(code ?: "refused") {
    companion object {
        const val PRO_REQUIRED = "pro_required"

        fun fromConvexErrorData(data: String?): SaveRefused {
            val parsed = data?.let { runCatching { Json.parseToJsonElement(it) }.getOrNull() } as? JsonObject
            return SaveRefused((parsed?.get("code") as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull)
        }

        fun stage(error: Throwable): String = if ((error as? SaveRefused)?.code == PRO_REQUIRED) PRO_REQUIRED else "other"
    }
}
