package app.shelvr.kit.platform.analytics

object AnalyticsEvent {
    const val AUTH_COMPLETED = "auth_completed"
    const val NOTIFICATION_OPENED = "notification_opened"

    const val APPLICATION_INSTALLED = "Application Installed"
    const val APPLICATION_UPDATED = "Application Updated"
    const val APPLICATION_OPENED = "Application Opened"
    const val APPLICATION_BACKGROUNDED = "Application Backgrounded"

    val product = listOf(AUTH_COMPLETED, NOTIFICATION_OPENED)

    const val VERSION = 1
}
