package app.shelvr.kit.links

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

class PushNotificationOpen private constructor(
    val link: AppLink,
    val properties: Map<String, String>,
    val registrationId: String?,
) {
    companion object {
        private val KINDS = setOf(
            "weekly_shelf", "trip_eve", "plan_vote", "read_reminder",
            "cook_reminder", "visit_reminder", "trial_reminder", "trial_nudge",
        )
        private val SAFE_ID = Regex("[A-Za-z0-9_-]{1,63}")
        private val TRIAL_ID = Regex("shelvr\\.trial-[a-z0-9-]{1,40}")

        fun from(payload: Map<String, Any?>): PushNotificationOpen? {
            val body = body(payload["body"])
            val fields = if (body?.get("url") is String) body else payload
            val link = (fields["url"] as? String)?.let { AppLink.parse(it) } ?: return null
            val kind = fields["kind"] as? String ?: ""
            val id = fields["notificationId"] as? String ?: ""
            val trial = kind == "trial_reminder" || kind == "trial_nudge"
            val safeId = SAFE_ID.matches(id) || (trial && TRIAL_ID.matches(id))
            return PushNotificationOpen(
                link,
                mapOf(
                    "notification_kind" to if (kind in KINDS) kind else "unknown",
                    "notification_id" to if (safeId) id else "",
                ),
                (fields["registrationId"] as? String)?.takeIf { it.isNotEmpty() },
            )
        }

        @Suppress("UNCHECKED_CAST")
        private fun body(value: Any?): Map<String, Any?>? = when (value) {
            is Map<*, *> -> value as Map<String, Any?>
            is String -> runCatching { Json.parseToJsonElement(value) as? JsonObject }.getOrNull()
                ?.mapValues { (_, element) -> (element as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull }
            else -> null
        }
    }
}
