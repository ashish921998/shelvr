package app.shelvr.kit.platform.push

import app.shelvr.kit.links.PushNotificationOpen
import app.shelvr.kit.links.QueryItem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ExpoPushMessageTest {
    private fun data(channel: String?, body: String = """{"url":"/digest/d1","kind":"weekly_shelf","notificationId":"d1"}""") =
        buildMap {
            put("title", "Your weekly shelf")
            put("message", "3 saves to revisit")
            put("body", body)
            channel?.let { put("channelId", it) }
        }

    @Test
    fun eachServerChannelKeepsTheIdTheExpoBuildCreated() {
        assertEquals(listOf("weekly-shelf", "save-reminders", "plan-votes", "trial-reminder"), NotificationChannel.entries.dropLast(1).map { it.id })
        assertEquals(NotificationChannel.WEEKLY_SHELF, ExpoPushMessage.from(data("weekly-shelf"))!!.channel)
        assertEquals(NotificationChannel.SAVE_REMINDERS, ExpoPushMessage.from(data("save-reminders"))!!.channel)
        assertEquals(NotificationChannel.PLAN_VOTES, ExpoPushMessage.from(data("plan-votes"))!!.channel)
    }

    @Test
    fun anUnknownOrLocalChannelFallsBackToExposMiscellaneousChannel() {
        assertEquals(NotificationChannel.FALLBACK, ExpoPushMessage.from(data(null))!!.channel)
        assertEquals(NotificationChannel.FALLBACK, ExpoPushMessage.from(data("trial-reminder"))!!.channel)
        assertEquals("expo_notifications_fallback_notification_channel", NotificationChannel.FALLBACK.id)
    }

    @Test
    fun aNotificationMessageWinsOverTheDataFields() {
        val message = ExpoPushMessage.from(data("weekly-shelf"), notificationTitle = "Shown", notificationBody = "Body", notificationChannel = "plan-votes")!!
        assertEquals("Shown", message.title)
        assertEquals("Body", message.text)
        assertEquals(NotificationChannel.PLAN_VOTES, message.channel)
    }

    @Test
    fun theTapCarriesOnlyTheRoutedFields() {
        val message = ExpoPushMessage.from(data("weekly-shelf"))!!
        assertEquals("d1", message.tag)
        assertEquals(mapOf("url" to "/home", "kind" to "weekly_shelf", "notificationId" to "d1"), message.data)
        val unsafe = ExpoPushMessage.from(data("weekly-shelf", """{"url":"/settings","kind":"secret","notificationId":"https://x"}"""))!!
        assertEquals(mapOf("url" to "/settings", "kind" to "unknown"), unsafe.data)
        assertNull(unsafe.tag)
        val offSite = ExpoPushMessage.from(data("weekly-shelf", """{"url":"https://evil.example"}"""))!!
        assertNull(offSite.open)
        assertEquals(emptyMap<String, String>(), offSite.data)
    }

    @Test
    fun aTappedSaveOrTripNotificationOpensItsScreen() {
        val cases = mapOf(
            """{"url":"/item/k57abc","kind":"read_reminder","notificationId":"r1"}""" to listOf("item", "k57abc"),
            """{"url":"shelvr:///trip-plan/tp_9?from=push","kind":"trip_eve","notificationId":"t1"}""" to listOf("trip-plan", "tp_9"),
            """{"url":"https://tryshelvr.app/item/k57abc","kind":"visit_reminder"}""" to listOf("item", "k57abc"),
        )
        for ((body, path) in cases) {
            val tap = ExpoPushMessage.from(data("save-reminders", body))!!.data
            val opened = PushNotificationOpen.from(tap)!!
            assertEquals(body, path, opened.link.path)
            assertEquals(body, PushNotificationOpen.from(data("save-reminders", body))!!.properties, opened.properties)
        }
        assertEquals(listOf(QueryItem("from", "push")), PushNotificationOpen.from(ExpoPushMessage.from(data(null, cases.keys.elementAt(1)))!!.data)!!.link.query)
    }

    @Test
    fun aMessageWithNothingToShowIsDropped() {
        assertNull(ExpoPushMessage.from(mapOf("body" to """{"url":"/"}""")))
    }
}
