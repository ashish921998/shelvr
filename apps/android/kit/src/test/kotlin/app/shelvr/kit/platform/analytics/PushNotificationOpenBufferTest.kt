package app.shelvr.kit.platform.analytics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PushNotificationOpenBufferTest {
    @Test
    fun opensReconcileInOrderAndDrainOnlyOnce() {
        val buffer = PushNotificationOpenBuffer()
        val first = mapOf("notification_id" to "first")
        val second = mapOf("notification_id" to "second")
        assertNull(buffer.record(first))
        assertNull(buffer.record(second))
        assertEquals(listOf(first, second), buffer.reconcile())
        assertTrue(buffer.reconciled)
        assertEquals(emptyList<Map<String, String>>(), buffer.reconcile())
        assertEquals(first, buffer.record(first))
    }
}
