package app.shelvr.kit.platform.push

enum class NotificationChannel(val id: String, val nameKey: String?, val vibrates: Boolean, val high: Boolean = false) {
    WEEKLY_SHELF("weekly-shelf", "notifications.weeklyShelf", vibrates = true),
    SAVE_REMINDERS("save-reminders", "notifications.remindersChannel", vibrates = true),
    PLAN_VOTES("plan-votes", "notifications.planVotesChannel", vibrates = true),
    TRIAL_REMINDER("trial-reminder", "notifications.trialChannel", vibrates = false),
    FALLBACK("expo_notifications_fallback_notification_channel", null, vibrates = false, high = true),
    ;

    companion object {
        val VIBRATION = longArrayOf(0, 150)

        fun forPush(channelId: String?): NotificationChannel =
            entries.firstOrNull { it.id == channelId && it != TRIAL_REMINDER } ?: FALLBACK
    }
}
