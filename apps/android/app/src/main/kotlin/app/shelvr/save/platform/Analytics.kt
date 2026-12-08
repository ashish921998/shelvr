package app.shelvr.save.platform

import android.app.Application
import android.content.Context
import androidx.core.content.edit
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import app.shelvr.kit.platform.analytics.AnalyticsEvent
import app.shelvr.kit.platform.analytics.AnalyticsIdentity
import app.shelvr.kit.platform.analytics.AnalyticsRedaction
import app.shelvr.kit.platform.analytics.AppLifecycle
import app.shelvr.kit.platform.analytics.PushNotificationOpenBuffer
import app.shelvr.save.BuildConfig
import com.posthog.PostHog
import com.posthog.PostHogBeforeSend
import com.posthog.android.PostHogAndroid
import com.posthog.android.PostHogAndroidConfig
import java.io.File
import java.util.UUID

object Analytics {
    private const val PREFERENCES = "analytics"
    private const val IDENTIFIED = "identified"
    private const val BUILD = "build"

    private var enabled = false
    private val identity = AnalyticsIdentity()
    private val notificationOpens = PushNotificationOpenBuffer()
    private var unidentifiedOfflineId: String? = null
    private var account: String? = null
    private var foreground = false
    private lateinit var lifecycle: AppLifecycle
    private lateinit var context: Application
    private var environment = "development"

    fun start(application: Application, token: String, host: String, environment: String) {
        if (enabled || token.isEmpty() || host.isEmpty()) return
        context = application
        this.environment = environment
        lifecycle = AppLifecycle(build = BuildConfig.VERSION_CODE.toString(), version = BuildConfig.VERSION_NAME)
        val config = PostHogAndroidConfig(
            projectToken = token,
            host = host,
            captureApplicationLifecycleEvents = false,
            captureDeepLinks = false,
            captureScreenViews = false,
            capturePushNotificationSubscriptions = false,
            capturePushNotificationOpened = false,
        )
        config.errorTrackingConfig.autoCapture = environment == "production"
        config.addBeforeSend(
            PostHogBeforeSend { event ->
                val properties = event.properties ?: return@PostHogBeforeSend event
                properties["environment"] = environment
                properties["analytics_version"] = AnalyticsEvent.VERSION
                val safe = AnalyticsRedaction.properties(properties, event.event)
                properties.clear()
                for ((key, value) in safe) if (value != null) properties[key] = value
                event
            },
        )
        PostHogAndroid.setup(application, config)
        enabled = true
        registerContext()
        ProcessLifecycleOwner.get().lifecycle.addObserver(
            object : DefaultLifecycleObserver {
                override fun onStart(owner: LifecycleOwner) = active(true)

                override fun onStop(owner: LifecycleOwner) = active(false)
            },
        )
    }

    private fun registerContext() {
        PostHog.register("analytics_version", AnalyticsEvent.VERSION)
        PostHog.register("environment", environment)
    }

    fun identify(account: String?, authenticated: Boolean) {
        if (!enabled) return
        unidentifiedOfflineId = null
        this.account = account
        val result = identity.update(account, authenticated)
        val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        if (account != null) {
            if (result.identify) PostHog.identify(account)
            if (result.complete) capture(AnalyticsEvent.AUTH_COMPLETED)
            preferences.edit { putBoolean(IDENTIFIED, true) }
        } else if (preferences.getBoolean(IDENTIFIED, false)) {
            PostHog.reset()
            preferences.edit { remove(IDENTIFIED) }
            registerContext()
        }
        reconcile()
    }

    fun restoredOffline(account: String?) {
        if (!enabled) return
        if (account != null) {
            identify(account, authenticated = false)
            return
        }
        if (unidentifiedOfflineId == null) unidentifiedOfflineId = UUID.randomUUID().toString()
        this.account = null
        reconcile()
    }

    fun notificationOpened(properties: Map<String, String>, account: String) {
        if (!enabled) return
        val ready = notificationOpens.record(properties, account, this.account) ?: return
        capture(AnalyticsEvent.NOTIFICATION_OPENED, ready)
    }

    fun capture(event: String, properties: Map<String, Any> = emptyMap()) {
        if (!enabled) return
        PostHog.capture(event, distinctId = unidentifiedOfflineId, properties = properties)
    }

    fun sessionId(): String? = if (enabled) PostHog.getSessionId()?.toString() else null

    fun failure(event: String) {
        if (!enabled) return
        PostHog.captureException(Throwable(event), mapOf("error_event" to event, "\$exception_fingerprint" to event, "\$issue_name" to event))
    }

    private fun reconcile() {
        val pending = notificationOpens.reconcile(account)
        if (foreground) emit(lifecycle.foregrounded(previousBuild(), ::expoAnalyticsExists))
        for (properties in pending) capture(AnalyticsEvent.NOTIFICATION_OPENED, properties)
    }

    private fun active(active: Boolean) {
        foreground = active
        if (!enabled || !notificationOpens.reconciled) return
        emit(if (active) lifecycle.foregrounded(previousBuild(), ::expoAnalyticsExists) else lifecycle.backgrounded())
    }

    private fun emit(events: List<AppLifecycle.Event>) {
        for (event in events) {
            capture(event.name, event.properties)
            if (event.name == AnalyticsEvent.APPLICATION_INSTALLED || event.name == AnalyticsEvent.APPLICATION_UPDATED) {
                context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit { putString(BUILD, BuildConfig.VERSION_CODE.toString()) }
            }
        }
    }

    private fun previousBuild(): String? =
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getString(BUILD, null)

    private fun expoAnalyticsExists(): Boolean = File(context.filesDir, ".posthog-rn.json").exists()
}
