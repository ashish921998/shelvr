package app.shelvr.kit.pro

data class ServerPlan(val status: String, val expiresAt: Double? = null) {
    fun entitled(nowMillis: Long): Boolean =
        status == "lifetime" || (status in setOf("pro", "trialing") && (expiresAt ?: 0.0) > nowMillis)
}

data class FreeSaves(val open: Boolean, val limit: Int, val left: Int)

data class PlanAccess(
    val plan: ServerPlan? = null,
    val pro: Boolean = false,
    val allowance: FreeSaves? = null,
    val receivedAllowance: Boolean = false,
    val failed: Boolean = false,
) {
    val loading: Boolean get() = failed || plan == null || (!pro && !receivedAllowance)
    val locked: Boolean get() = !loading && !pro && allowance == null
    val restrictsPersonalAccess: Boolean get() = loading || locked
}

object PlanRoutes {
    fun listId(query: List<Pair<String, String?>>): String? =
        query.firstOrNull { it.first == "listId" }?.second?.takeIf { it.isNotEmpty() }

    fun proPlacement(path: List<String>, query: List<Pair<String, String?>>): String? = when {
        path == listOf("edit-save-places") -> "edit_places"
        path == listOf("date-plan") && listId(query) == null -> "make_plan"
        path == listOf("new-trip") && listId(query) == null -> "plan_trip"
        else -> null
    }

    fun allowedWithoutPersonalAccess(path: List<String>, query: List<Pair<String, String?>>): Boolean =
        when (path.firstOrNull()) {
            "add-trip-stop", "shared-trip-links", "profile", "settings", "paywall", "list-invite", "passport-invite",
            "shared-lists", "shared-list", "collections", "trip-plan" -> true
            "date-plan", "go-out", "new-trip", "add-list-place" -> listId(query) != null
            else -> false
        }

    fun needsLoadedPlan(path: List<String>, query: List<Pair<String, String?>>): Boolean =
        !allowedWithoutPersonalAccess(path, query)
}
