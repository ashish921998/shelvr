package app.shelvr.kit.platform.analytics

class PushNotificationOpenBuffer {
    private val pending = mutableListOf<Map<String, String>>()

    var reconciled = false
        private set

    fun record(properties: Map<String, String>): Map<String, String>? {
        if (reconciled) return properties
        pending += properties
        return null
    }

    fun reconcile(): List<Map<String, String>> {
        reconciled = true
        return pending.toList().also { pending.clear() }
    }
}
