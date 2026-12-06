package app.shelvr.kit.push

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

enum class PushChannel(val id: String, val vibrates: Boolean) {
    WEEKLY_SHELF("weekly-shelf", true),
    SAVE_REMINDERS("save-reminders", true),
    PLAN_VOTES("plan-votes", true),
    TRIAL_REMINDER("trial-reminder", false),
    FALLBACK("expo_notifications_fallback_notification_channel", true),
    ;

    companion object {
        val VIBRATION = longArrayOf(0, 150)

        fun of(id: String?): PushChannel = entries.firstOrNull { it.id == id } ?: FALLBACK

        fun keptOnSilence(id: String?): Boolean = id == TRIAL_REMINDER.id
    }
}

class ExpoPushMessage(
    val title: String?,
    val text: String?,
    val channel: PushChannel,
    val tag: String?,
    val data: Map<String, String>,
) {
    val url: String? get() = data["url"]
    val registrationId: String? get() = data["registrationId"]

    companion object {
        fun parse(fields: Map<String, String>, shown: Map<String, String?> = emptyMap()): ExpoPushMessage? {
            fun field(name: String, dataName: String = name) =
                shown[name]?.takeIf { it.isNotEmpty() } ?: fields[dataName]?.takeIf { it.isNotEmpty() }
            val title = field("title")
            val text = field("body", dataName = "message")
            if (title == null && text == null) return null
            val body = fields["body"]?.let { runCatching { Json.parseToJsonElement(it) as? JsonObject }.getOrNull() }
            val data = body.orEmpty().mapNotNull { (key, value) ->
                (value as? JsonPrimitive)?.takeIf { it.isString }?.let { key to it.content }
            }.toMap()
            return ExpoPushMessage(title, text, PushChannel.of(field("channelId")), field("tag"), data)
        }
    }
}
