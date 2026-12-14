package app.shelvr.kit.platform.analytics

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AnalyticsTest {
    @Test
    fun cachedIdentityCompletesOnlyAfterVerifiedAuthentication() {
        val state = AnalyticsIdentity()
        assertEquals(AnalyticsIdentity.Update(identify = true, complete = false), state.update("first", authenticated = false))
        assertEquals(AnalyticsIdentity.Update(identify = false, complete = true), state.update("first", authenticated = true))
        assertEquals(AnalyticsIdentity.Update(identify = false, complete = false), state.update("first", authenticated = true))
        assertEquals(AnalyticsIdentity.Update(identify = false, complete = false), state.update(null, authenticated = false))
        assertEquals(AnalyticsIdentity.Update(identify = true, complete = true), state.update("first", authenticated = true))
        assertEquals(AnalyticsIdentity.Update(identify = true, complete = true), state.update("second", authenticated = true))
    }

    @Test
    fun crashReportsDropNestedDiagnosticsAndInvalidExceptionNames() {
        val diagnostic = "private synthetic text"
        val result = AnalyticsRedaction.properties(
            mapOf(
                "\$exception_message" to diagnostic,
                "\$exception_list" to listOf(
                    mapOf("type" to diagnostic, "value" to diagnostic, "mechanism" to mapOf("handled" to true, "meta" to mapOf("signal" to diagnostic))),
                    mapOf("type" to "IllegalStateException", "value" to diagnostic),
                ),
            ),
            "\$exception",
        )
        assertFalse(encode(result).toString().contains(diagnostic))
        assertNull(result["\$exception_message"])
        val chain = result["\$exception_list"] as List<*>
        assertEquals(mapOf("type" to "Error", "value" to "Error", "mechanism" to mapOf("handled" to true)), chain[0])
        assertEquals(mapOf("type" to "IllegalStateException", "value" to "IllegalStateException"), chain[1])
        assertTrue(AnalyticsRedaction.properties(mapOf("url" to "private"), AnalyticsEvent.APPLICATION_OPENED).isEmpty())
        assertEquals(mapOf("url" to "kept"), AnalyticsRedaction.properties(mapOf("url" to "kept"), "other"))
    }

    @Test
    fun anUpdateOverTheExpoBuildIsReportedAsAnUpdate() {
        val fresh = AppLifecycle(build = "12", version = "1.2.0")
        assertEquals(
            listOf(AnalyticsEvent.APPLICATION_INSTALLED, AnalyticsEvent.APPLICATION_OPENED),
            fresh.foregrounded(previousBuild = null) { false }.map { it.name },
        )
        val overExpo = AppLifecycle(build = "12", version = "1.2.0").foregrounded(previousBuild = null) { true }
        assertEquals(AnalyticsEvent.APPLICATION_UPDATED, overExpo.first().name)
        assertEquals(mapOf("build" to "12", "version" to "1.2.0"), overExpo.first().properties)
        val same = AppLifecycle(build = "12", version = "1.2.0").foregrounded(previousBuild = "12") { error("the Expo marker is read only for a new build") }
        assertEquals(listOf(AnalyticsEvent.APPLICATION_OPENED), same.map { it.name })
        assertEquals(AnalyticsEvent.APPLICATION_UPDATED, AppLifecycle("13", "1.3.0").foregrounded("12") { false }.first().name)
    }

    @Test
    fun openedAndBackgroundedAlternateAndMarkAResume() {
        val lifecycle = AppLifecycle(build = "12", version = "1.2.0")
        assertEquals(emptyList<AppLifecycle.Event>(), lifecycle.backgrounded())
        assertEquals(false, lifecycle.foregrounded("12") { false }.single().properties["from_background"])
        assertEquals(emptyList<AppLifecycle.Event>(), lifecycle.foregrounded("12") { false })
        assertEquals(AnalyticsEvent.APPLICATION_BACKGROUNDED, lifecycle.backgrounded().single().name)
        assertEquals(true, lifecycle.foregrounded("12") { false }.single().properties["from_background"])
    }

    @Test
    fun everyProductEventIsNamedAsTheSwiftAppNamesIt() {
        val swift = File(System.getProperty("shelvr.swiftApp"))
        val sources = listOf("Shelvr", "ShelvrKit/Sources").flatMap { File(swift, it).walk().filter { file -> file.extension == "swift" } }
            .joinToString("\n") { it.readText() }
        val names = Regex("""capture\("([a-z_]+)"""").findAll(sources).map { it.groupValues[1] }.toSet()
        assertTrue(names.size > 20)
        for (event in AnalyticsEvent.product) assertTrue("$event is not an event the Swift app sends", event in names)
        val open = File(swift, "ShelvrKit/Sources/ShelvrKit/PushNotificationOpen.swift").readText()
        for (key in listOf("notification_kind", "notification_id")) assertTrue("$key is not in PushNotificationOpen.swift", "\"$key\":" in open)
    }

    private fun encode(value: Any?): JsonElement = when (value) {
        is Map<*, *> -> JsonObject(value.entries.associate { it.key.toString() to encode(it.value) })
        is List<*> -> JsonArray(value.map(::encode))
        is Boolean -> JsonPrimitive(value)
        is Number -> JsonPrimitive(value)
        null -> Json.parseToJsonElement("null")
        else -> JsonPrimitive(value.toString())
    }
}
