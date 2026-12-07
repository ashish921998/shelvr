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
    val owner: String? = null,
) {
    val loading: Boolean get() = failed || plan == null || (!pro && !receivedAllowance)
    val locked: Boolean get() = !loading && !pro && allowance == null
    val restrictsPersonalAccess: Boolean get() = loading || locked
}
