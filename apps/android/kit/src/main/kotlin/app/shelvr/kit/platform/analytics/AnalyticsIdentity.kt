package app.shelvr.kit.platform.analytics

class AnalyticsIdentity {
    data class Update(val identify: Boolean, val complete: Boolean)

    private var identified: String? = null
    private var completed = false

    fun update(account: String?, authenticated: Boolean): Update {
        val changed = identified != account
        if (changed) {
            identified = account
            completed = false
        }
        val complete = account != null && authenticated && !completed
        if (complete) completed = true
        return Update(identify = changed && account != null, complete = complete)
    }
}
