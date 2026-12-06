package app.shelvr.kit.platform.analytics

class PushNotificationOpenBuffer {
    private val pending = mutableListOf<Pair<String, Map<String, String>>>()

    var reconciled = false
        private set

    fun record(properties: Map<String, String>, account: String, identified: String?): Map<String, String>? {
        if (reconciled) return properties.takeIf { account == identified }
        pending += account to properties
        return null
    }

    fun reconcile(identified: String?): List<Map<String, String>> {
        reconciled = true
        return pending.filter { it.first == identified }.map { it.second }.also { pending.clear() }
    }
}
