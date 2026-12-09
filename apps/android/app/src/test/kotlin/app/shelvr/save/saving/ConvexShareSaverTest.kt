package app.shelvr.save.saving

import app.shelvr.kit.saving.SaveSource
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class ConvexShareSaverTest {
    @Test
    fun aSaveCarriesTheAnalyticsSessionWhenThereIsOne() {
        val arguments = ConvexShareSaver.arguments("url" to "https://example.com", "op1", SaveSource.MANUAL_LINK, "session-1")
        assertEquals("session-1", arguments["analyticsSessionId"])
        assertEquals("op1", arguments["operationId"])
        assertEquals(SaveSource.MANUAL_LINK.wire, arguments["saveSource"])
    }

    @Test
    fun aSaveWithoutAnalyticsLeavesTheSessionOut() {
        val arguments = ConvexShareSaver.arguments("text" to "note", "op2", SaveSource.MANUAL_LINK, null)
        assertFalse("analyticsSessionId" in arguments)
        assertEquals("note", arguments["text"])
    }
}
