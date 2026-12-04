package app.shelvr.kit.platform.push

class ExpoPushMessage private constructor(
    val title: String?,
    val text: String?,
    val channel: NotificationChannel,
    val tag: String?,
    val open: PushNotificationOpen?,
) {
    val data: Map<String, String>
        get() = buildMap {
            open?.let {
                put(PushNotificationOpen.URL, it.url)
                it.properties["notification_kind"]?.let { kind -> put(PushNotificationOpen.KIND, kind) }
                it.properties["notification_id"]?.takeIf(String::isNotEmpty)?.let { id -> put(PushNotificationOpen.NOTIFICATION_ID, id) }
            }
        }

    companion object {
        fun from(
            data: Map<String, String>,
            notificationTitle: String? = null,
            notificationBody: String? = null,
            notificationChannel: String? = null,
        ): ExpoPushMessage? {
            val title = notificationTitle ?: data["title"]
            val text = notificationBody ?: data["message"]
            if (title.isNullOrBlank() && text.isNullOrBlank()) return null
            val open = PushNotificationOpen.from(data)
            return ExpoPushMessage(
                title = title,
                text = text,
                channel = NotificationChannel.forPush(notificationChannel ?: data["channelId"]),
                tag = open?.properties?.get("notification_id")?.takeIf(String::isNotEmpty),
                open = open,
            )
        }
    }
}
