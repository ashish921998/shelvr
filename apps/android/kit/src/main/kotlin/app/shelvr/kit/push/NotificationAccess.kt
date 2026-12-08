package app.shelvr.kit.push

data class PermissionHistory(val permanentlyDenied: Boolean = false) {
    fun answered(granted: Boolean, rationaleBefore: Boolean, rationaleAfter: Boolean): PermissionHistory = when {
        granted -> PermissionHistory()
        rationaleBefore && !rationaleAfter -> PermissionHistory(permanentlyDenied = true)
        else -> this
    }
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
                history.permanentlyDenied -> SETTINGS
                else -> REQUESTABLE
            }
    }
}
