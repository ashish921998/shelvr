package app.shelvr.kit.saving

import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue

class IncomingShareTest {
    private fun share(vararg texts: String, action: String = IncomingShare.SEND, streams: Int = 0, clips: Int = 0) =
        IncomingShare(action, texts.toList(), streams, clips)

    @Test fun chromeShareOfAPageSavesItsExactURL() {
        assertEquals(listOf("https://example.com/reel!"), share("https://example.com/reel!").payloads().map { it.value })
    }

    @Test fun aCaptionWithALinkSavesTheLinkAndNoNote() {
        val payloads = share("Dinner spot 🍜 https://www.instagram.com/reel/abc/?igsh=1").payloads()
        assertEquals(listOf("https://www.instagram.com/reel/abc/?igsh=1"), payloads.map { it.value })
        assertEquals(InboxPayload.Kind.LINK, payloads.single().kind)
    }

    @Test fun aMultipleShareKeepsEachDistinctLinkInOrder() {
        val payloads = share("https://a.example/1", "https://b.example/2", "https://a.example/1",
            action = IncomingShare.SEND_MULTIPLE).payloads()
        assertEquals(listOf("https://a.example/1", "https://b.example/2"), payloads.map { it.value })
        assertEquals(2, payloads.map { it.operationId }.toSet().size)
    }

    @Test fun aMultipleShareKeepsANoteThatSitsBesideALink() {
        val payloads = share("https://example.com/a", "Standalone note", action = IncomingShare.SEND_MULTIPLE).payloads()
        assertEquals(listOf(InboxPayload.Kind.LINK, InboxPayload.Kind.NOTE), payloads.map { it.kind })
        assertEquals(listOf("https://example.com/a", "Standalone note"), payloads.map { it.value })
    }

    @Test fun aMultipleShareDropsOnlyTheCaptionInsideALinksOwnEntry() {
        val payloads = share("Dinner spot https://example.com/a", "Standalone note", "https://example.com/a",
            action = IncomingShare.SEND_MULTIPLE).payloads()
        assertEquals(listOf(InboxPayload.Kind.LINK, InboxPayload.Kind.NOTE), payloads.map { it.kind })
        assertEquals(listOf("https://example.com/a", "Standalone note"), payloads.map { it.value })
    }

    @Test fun refusesTheBoundsTheExpoPluginRefuses() {
        assertTrue(share("x", streams = 20, clips = 20).withinBounds)
        assertTrue(share("https://example.com", streams = 21).payloads().isEmpty())
        assertTrue(share("https://example.com", clips = 21).payloads().isEmpty())
        val many = (1..21).map { "https://example.com/$it" }.toTypedArray()
        assertTrue(share(*many.copyOf(20).requireNoNulls(), action = IncomingShare.SEND_MULTIPLE).withinBounds)
        assertTrue(share(*many, action = IncomingShare.SEND_MULTIPLE).payloads().isEmpty())
        assertTrue(share("a".repeat(262_144)).withinBounds)
        assertTrue(!share("a".repeat(262_145)).withinBounds)
        assertTrue(!share("é".repeat(131_073)).withinBounds)
        assertTrue(!share("a".repeat(200_000), "b".repeat(62_145), action = IncomingShare.SEND_MULTIPLE).withinBounds)
    }

    @Test fun aCaptionInAMultipleShareKeepsTheExactURLSharedBesideIt() {
        val payloads = share("Watch https://example.com/reel!", "https://example.com/reel!", action = IncomingShare.SEND_MULTIPLE).payloads()
        assertEquals(listOf("https://example.com/reel!"), payloads.map { it.value })
    }

    @Test fun otherActionsAreNotShares() {
        assertTrue(share("https://example.com", action = "android.intent.action.VIEW").payloads().isEmpty())
        assertTrue(share(action = IncomingShare.SEND).payloads().isEmpty())
    }
}
