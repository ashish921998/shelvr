package app.shelvr.kit.push

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PushChannelTest {
    private fun source(vararg paths: String): String {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }
            .flatMap { root -> paths.asSequence().map { File(root, it) } }
            .first { it.exists() }
        return file.readText()
    }

    private fun quoted(text: String, pattern: String): Set<String> =
        Regex(pattern).findAll(text).map { it.groupValues[1] }.toSet()

    @Test
    fun keepsEveryChannelIdTheExpoBuildCreatedAndTheBackendSends() {
        val sent = quoted(source("apps/backend/convex/notificationDelivery.ts", "apps/native/convex/notificationDelivery.ts"), """channelId:\s*"([^"]+)"""")
        val created = quoted(source("apps/native/src/lib/notification-token.ts"), """setNotificationChannelAsync\("([^"]+)"""") +
            quoted(source("apps/native/src/lib/trial-reminder.ts"), """CHANNEL_ID = "([^"]+)"""")
        val ours = PushChannel.entries.map { it.id }.toSet()
        assertTrue("The backend sends to $sent", sent.isNotEmpty() && ours.containsAll(sent))
        assertEquals(created, ours - PushChannel.FALLBACK.id)
        assertTrue("Only local trial notices use ${PushChannel.TRIAL_REMINDER.id}", PushChannel.TRIAL_REMINDER.id !in sent)
    }

    @Test
    fun silencingKeepsOnlyLocalTrialNotices() {
        assertTrue(PushChannel.keptOnSilence(PushChannel.TRIAL_REMINDER.id))
        PushChannel.entries.filter { it != PushChannel.TRIAL_REMINDER }.forEach { assertFalse(PushChannel.keptOnSilence(it.id)) }
        assertFalse(PushChannel.keptOnSilence(null))
    }

    @Test
    fun readsTheDataMessageTheExpoPushServiceSends() {
        val message = ExpoPushMessage.parse(
            mapOf(
                "title" to "Your weekly shelf",
                "message" to "3 saves to revisit",
                "channelId" to "weekly-shelf",
                "body" to """{"url":"/digest/abc","kind":"weekly_shelf","notificationId":"abc","registrationId":"REG-A","count":3}""",
                "experienceId" to "@shelvr/shelvr",
            ),
        )!!
        assertEquals("Your weekly shelf", message.title)
        assertEquals("3 saves to revisit", message.text)
        assertEquals(PushChannel.WEEKLY_SHELF, message.channel)
        assertEquals("/digest/abc", message.url)
        assertEquals("REG-A", message.registrationId)
        assertEquals(
            mapOf("url" to "/digest/abc", "kind" to "weekly_shelf", "notificationId" to "abc", "registrationId" to "REG-A"),
            message.data,
        )
    }

    @Test
    fun readsTheNotificationMessageTheExpoPushServiceSends() {
        val message = ExpoPushMessage.parse(
            mapOf(
                "body" to """{"url":"/digest/abc","registrationId":"REG-A"}""",
                "experienceId" to "@shelvr/shelvr",
            ),
            mapOf("title" to "Your weekly shelf", "body" to "3 saves to revisit", "channelId" to "weekly-shelf", "tag" to "digest-abc"),
        )!!
        assertEquals("Your weekly shelf", message.title)
        assertEquals("3 saves to revisit", message.text)
        assertEquals(PushChannel.WEEKLY_SHELF, message.channel)
        assertEquals("digest-abc", message.tag)
        assertEquals("REG-A", message.registrationId)
    }

    @Test
    fun readsTheDataMessageTheBackendSendsStraightToFcm() {
        val request = Json.parseToJsonElement(source("apps/backend/convex/testdata/push/fcm-message.json")).jsonObject
        val data = request["body"]!!.jsonObject["message"]!!.jsonObject["data"]!!.jsonObject
        val message = ExpoPushMessage.parse(data.mapValues { it.value.jsonPrimitive.content })!!
        assertEquals("3 saves are waiting", message.title)
        assertEquals("Open your weekly shelf", message.text)
        assertEquals(PushChannel.WEEKLY_SHELF, message.channel)
        assertEquals("jd7f3k2m9x8q1w4e5r6t7y8u9i0o1p2a", message.tag)
        assertEquals("/digest/jd7f3k2m9x8q1w4e5r6t7y8u9i0o1p2a", message.url)
        assertEquals("6F1C2B3A-4D5E-8F60-9A1B-2C3D4E5F6A7B", message.registrationId)
    }

    @Test
    fun theNotificationPartWinsOverTheDataFields() {
        val message = ExpoPushMessage.parse(
            mapOf("title" to "Old", "message" to "Old text", "channelId" to "plan-votes"),
            mapOf("title" to "New", "body" to null, "channelId" to "weekly-shelf", "tag" to null),
        )!!
        assertEquals("New", message.title)
        assertEquals("Old text", message.text)
        assertEquals(PushChannel.WEEKLY_SHELF, message.channel)
    }

    @Test
    fun androidShowsPushesWithoutAChannelOnTheFallbackChannelTheAppCreates() {
        val manifest = source("apps/android/app/src/main/AndroidManifest.xml", "app/src/main/AndroidManifest.xml")
        val default = quoted(manifest, """default_notification_channel_id"\s*android:value="([^"]+)""")
        assertEquals(setOf(PushChannel.FALLBACK.id), default)
    }

    @Test
    fun anUnknownChannelFallsBackToTheExpoFallbackChannel() {
        val message = ExpoPushMessage.parse(mapOf("message" to "Hi", "channelId" to "nope", "body" to "not json"))!!
        assertEquals(PushChannel.FALLBACK, message.channel)
        assertTrue(message.data.isEmpty())
        assertNull(message.registrationId)
        assertNull(ExpoPushMessage.parse(mapOf("body" to "{}")))
    }
}
