package app.shelvr.kit.push

data class PermissionHistory(val rationaleSeen: Boolean = false, val unexplainedDenials: Int = 0) {
    fun observe(rationale: Boolean): PermissionHistory = if (rationale) copy(rationaleSeen = true) else this

    fun denied(rationale: Boolean): PermissionHistory =
        if (rationale) copy(rationaleSeen = true) else copy(unexplainedDenials = unexplainedDenials + 1)
}

enum class NotificationAccess {
    ALLOWED,
    REQUESTABLE,
    SETTINGS,
    ;

    companion object {
        fun of(enabled: Boolean, runtimePermission: Boolean, granted: Boolean, rationale: Boolean, history: PermissionHistory): NotificationAccess =
            when {
                enabled -> ALLOWED
                !runtimePermission || granted -> SETTINGS
                rationale -> REQUESTABLE
                history.rationaleSeen || history.unexplainedDenials >= 2 -> SETTINGS
                else -> REQUESTABLE
            }
    }
}
