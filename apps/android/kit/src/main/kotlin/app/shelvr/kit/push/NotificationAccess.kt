package app.shelvr.kit.push

enum class NotificationAccess {
    ALLOWED,
    REQUESTABLE,
    SETTINGS,
    ;

    companion object {
        fun of(enabled: Boolean, runtimePermission: Boolean, granted: Boolean, asked: Boolean, rationale: Boolean): NotificationAccess = when {
            enabled -> ALLOWED
            runtimePermission && !granted && (!asked || rationale) -> REQUESTABLE
            else -> SETTINGS
        }
    }
}
