package app.shelvr.kit.push

enum class NotificationAccess {
    ALLOWED,
    REQUESTABLE,
    SETTINGS,
    ;

    fun offersSettings(asked: Boolean): Boolean = this == SETTINGS || (this == REQUESTABLE && asked)

    companion object {
        fun of(enabled: Boolean, runtimePermission: Boolean, granted: Boolean): NotificationAccess =
            when {
                enabled -> ALLOWED
                !runtimePermission || granted -> SETTINGS
                else -> REQUESTABLE
            }
    }
}
