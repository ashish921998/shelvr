package app.shelvr.kit.platform.push

import java.net.URI
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

class PushNotificationOpen private constructor(val url: String, val properties: Map<String, String>) {
    fun deepLink(scheme: String): String =
        if (url.startsWith("/")) "$scheme://${url.removePrefix("/")}" else url

    companion object {
        const val KIND = "kind"
        const val NOTIFICATION_ID = "notificationId"
        const val URL = "url"
        const val BODY = "body"

        private val KINDS = setOf(
            "weekly_shelf", "trip_eve", "plan_vote", "read_reminder",
            "cook_reminder", "visit_reminder", "trial_reminder", "trial_nudge",
        )
        private val SAFE_ID = Regex("[A-Za-z0-9_-]{1,63}")
        private val TRIAL_ID = Regex("shelvr\\.trial-[a-z0-9-]{1,40}")
        private val APP_SCHEMES = setOf("shelvr", "shelvr-preview", "shelvr-dev")
        private val WEB_HOSTS = setOf("tryshelvr.app", "shelvr-web.vercel.app")

        fun from(data: Map<String, Any?>): PushNotificationOpen? {
            val body = body(data[BODY])
            val payload = if (body?.get(URL) is String) body else data
            val url = payload[URL] as? String ?: return null
            if (!isAppLink(url)) return null
            val kind = payload[KIND] as? String ?: ""
            val id = payload[NOTIFICATION_ID] as? String ?: ""
            val trial = kind == "trial_reminder" || kind == "trial_nudge"
            val safeId = SAFE_ID.matches(id) || (trial && TRIAL_ID.matches(id))
            return PushNotificationOpen(
                url,
                mapOf(
                    "notification_kind" to if (kind in KINDS) kind else "unknown",
                    "notification_id" to if (safeId) id else "",
                ),
            )
        }

        private fun body(value: Any?): Map<String, Any?>? = when (value) {
            is Map<*, *> -> value.entries.associate { it.key.toString() to it.value }
            is String -> runCatching { Json.parseToJsonElement(value) as? JsonObject }.getOrNull()
                ?.mapValues { (_, element) -> (element as? JsonPrimitive)?.takeIf { it.isString }?.content }
            else -> null
        }

        private fun isAppLink(url: String): Boolean {
            if (url.startsWith("/")) return !url.startsWith("//")
            val uri = runCatching { URI(url) }.getOrNull() ?: return false
            if (uri.rawUserInfo != null || uri.port != -1) return false
            return when (uri.scheme?.lowercase()) {
                "https" -> uri.host?.lowercase() in WEB_HOSTS
                in APP_SCHEMES -> true
                else -> false
            }
        }
    }
}

class PushNotificationOpenBuffer {
    private val pending = mutableListOf<Map<String, String>>()

    var reconciled = false
        private set

    fun record(properties: Map<String, String>): Map<String, String>? {
        if (reconciled) return properties
        pending += properties
        return null
    }

    fun reconcile(): List<Map<String, String>> {
        reconciled = true
        return pending.toList().also { pending.clear() }
    }
}
