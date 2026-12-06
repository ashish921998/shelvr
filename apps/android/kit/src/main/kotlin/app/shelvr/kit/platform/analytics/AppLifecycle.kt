package app.shelvr.kit.platform.analytics

class AppLifecycle(private val build: String, private val version: String) {
    data class Event(val name: String, val properties: Map<String, Any>)

    private var foreground = false
    private var opened = false

    fun foregrounded(previousBuild: String?, expoAnalyticsExists: () -> Boolean): List<Event> {
        if (foreground) return emptyList()
        foreground = true
        val events = mutableListOf<Event>()
        if (previousBuild != build) {
            val updated = previousBuild != null || expoAnalyticsExists()
            val name = if (updated) AnalyticsEvent.APPLICATION_UPDATED else AnalyticsEvent.APPLICATION_INSTALLED
            events += Event(name, mapOf("build" to build, "version" to version))
        }
        events += Event(
            AnalyticsEvent.APPLICATION_OPENED,
            mapOf("version" to version, "build" to build, "from_background" to opened),
        )
        opened = true
        return events
    }

    fun backgrounded(): List<Event> {
        if (!foreground) return emptyList()
        foreground = false
        return listOf(Event(AnalyticsEvent.APPLICATION_BACKGROUNDED, emptyMap()))
    }
}
