package app.shelvr.kit.platform.analytics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PushNotificationOpenBufferTest {
    private val first = mapOf("notification_id" to "first")
    private val second = mapOf("notification_id" to "second")

    @Test
    fun opensReconcileInOrderAndDrainOnlyOnce() {
        val buffer = PushNotificationOpenBuffer()
        assertNull(buffer.record(first, "alice", null))
        assertNull(buffer.record(second, "alice", null))
        assertEquals(listOf(first, second), buffer.reconcile("alice"))
        assertTrue(buffer.reconciled)
        assertEquals(emptyList<Map<String, String>>(), buffer.reconcile("alice"))
        assertEquals(first, buffer.record(first, "alice", "alice"))
    }

    @Test
    fun anOpenCheckedForAnotherAccountIsNeverSent() {
        val buffer = PushNotificationOpenBuffer()
        assertNull(buffer.record(first, "alice", null))
        assertNull(buffer.record(second, "bob", null))
        assertEquals(emptyList<Map<String, String>>(), buffer.reconcile(null))
        assertEquals(emptyList<Map<String, String>>(), buffer.reconcile("alice"))
        assertNull(buffer.record(first, "alice", "bob"))
        assertNull(buffer.record(first, "alice", null))
    }

    @Test
    fun onlyTheIdentifiedAccountsOpensSurviveReconcile() {
        val buffer = PushNotificationOpenBuffer()
        buffer.record(first, "alice", null)
        buffer.record(second, "bob", null)
        assertEquals(listOf(second), buffer.reconcile("bob"))
    }
}
