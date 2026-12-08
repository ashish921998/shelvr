package app.shelvr.kit.push

data class PermissionRequest(val rationaleBefore: Boolean, val startedAt: Long)

data class PermissionHistory(val permanentlyDenied: Boolean = false) {
    fun answered(granted: Boolean, request: PermissionRequest?, rationaleAfter: Boolean, now: Long): PermissionHistory = when {
        granted -> PermissionHistory()
        request != null && !rationaleAfter && (request.rationaleBefore || now - request.startedAt < INSTANT_DENIAL_MILLIS) ->
            PermissionHistory(permanentlyDenied = true)
        else -> this
    }

    companion object {
        const val INSTANT_DENIAL_MILLIS = 350L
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
