package app.shelvr.kit.saving

import java.net.URI
import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue

class ShareAttachmentTest {
    private fun link(value: String) = InboxPayload(InboxPayload.Kind.LINK, value)

    @Test fun aURLAndItsCaptionInOneShareCreateOneLinkOperation() {
        val first = link("https://example.com/reel!")
        val incoming = ShareAttachment.payloads(listOf(ShareAttachment.Payload(first),
            ShareAttachment.Caption("Watch https://example.com/reel!"), ShareAttachment.Caption("Another: https://example.com/reel-other")))
        assertEquals(2, incoming.size)
        assertEquals(first.operationId, incoming.first().operationId)
    }

    @Test fun everySharedImageIsKeptBesideALink() {
        val reel = link("https://example.com/reel")
        val first = InboxPayload(InboxPayload.Kind.IMAGE, "a")
        val second = InboxPayload(InboxPayload.Kind.IMAGE, "b")
        val result = ShareAttachment.payloads(listOf(ShareAttachment.Payload(first), ShareAttachment.Payload(reel), ShareAttachment.Payload(second)))
        assertEquals(listOf(first, reel, second), result)
    }

    @Test fun aPlainCaptionInALinkShareDoesNotCreateAnExtraNote() {
        val reel = link("https://example.com/reel")
        val result = ShareAttachment.payloads(listOf(ShareAttachment.Caption("Check this out"), ShareAttachment.Payload(reel),
            ShareAttachment.Caption(" \n ")))
        assertEquals(listOf(reel.operationId), result.map { it.operationId })
    }

    @Test fun captionKeepsItsLongerExplicitURLAndUnsupportedURLsAreNotLinks() {
        val shorter = "https://example.com/reel"
        val longer = "$shorter!"
        val result = ShareAttachment.payloads(listOf(ShareAttachment.Caption("Watch $longer"),
            ShareAttachment.Payload(link(shorter)), ShareAttachment.Payload(link(longer))))
        assertEquals(listOf(longer, shorter), result.map { it.value })
        assertNull(ShareAttachment.webLink("file:///fixture.png"))
    }

    @Test fun aCaptionKeepsItsFirstLinkEvenWhenAnExplicitLinkOccursLater() {
        val other = "https://example.com/a"
        val explicit = link("https://example.com/b")
        val results = ShareAttachment.payloads(listOf(ShareAttachment.Caption("Watch $other! Then ${explicit.value}."),
            ShareAttachment.Payload(explicit)))
        assertEquals(listOf(other, explicit.value), results.map { it.value })
    }

    @Test fun captionOnlySharesStillFindWebLinksWithoutAScheme() {
        for (host in listOf("www.apple.com", "apple.com")) {
            val share = ShareAttachment.payloads(listOf(ShareAttachment.Caption("Try $host/maps!"))).first()
            val url = URI(share.value)
            assertEquals(host, url.host)
            assertEquals("/maps", url.path)
        }
    }

    @Test fun aTextOnlyShareIsANoteWithItsWhitespaceTrimmed() {
        val note = ShareAttachment.payloads(listOf(ShareAttachment.Caption(" Café près du parc \n"))).single()
        assertEquals(InboxPayload.Kind.NOTE, note.kind)
        assertEquals("Café près du parc", note.value)
        assertTrue(note.operationId.startsWith("share:"))
    }

    @Test fun wordsJoinedByADotStayANote() {
        for (text in listOf("Dinner with Mr.Smith tonight", "See notes.txt", "end.Start of a sentence")) {
            assertEquals(text, InboxPayload.Kind.NOTE, ShareAttachment.payloads(listOf(ShareAttachment.Caption(text))).single().kind)
        }
        for (text in listOf("menu at bistro.fr", "go to shop.example/menu", "www.bistro.example")) {
            assertEquals(text, InboxPayload.Kind.LINK, ShareAttachment.payloads(listOf(ShareAttachment.Caption(text))).single().kind)
        }
    }

    @Test fun anEmailAddressIsNotALink() {
        val note = ShareAttachment.payloads(listOf(ShareAttachment.Caption("Write to hello@example.com"))).single()
        assertEquals(InboxPayload.Kind.NOTE, note.kind)
    }

    @Test fun aBareLinkKeepsItsPortAndPath() {
        val cases = mapOf(
            "Menu at example.com:80/menu" to "http://example.com:80/menu",
            "Open bistro.fr:8080 tonight" to "http://bistro.fr:8080",
        )
        for ((text, url) in cases) {
            val link = ShareAttachment.payloads(listOf(ShareAttachment.Caption(text))).single()
            assertEquals(text, InboxPayload.Kind.LINK, link.kind)
            assertEquals(text, url, link.value)
        }
    }

    @Test fun aBareLinkWithAnOverlongPortIsNotCutToAShorterOne() {
        val text = "Menu at example.com:000800/menu"
        val payloads = ShareAttachment.payloads(listOf(ShareAttachment.Caption(text)))
        assertEquals(listOf(InboxPayload.Kind.NOTE), payloads.map { it.kind })
        assertEquals(listOf(text), payloads.map { it.value })
    }

    @Test(timeout = 5_000) fun trailingBracketsAreTrimmedInLinearTime() {
        val text = "Look https://example.com/" + ")".repeat(100_000)
        assertEquals("https://example.com/", ShareAttachment.payloads(listOf(ShareAttachment.Caption(text))).single().value)
    }

    @Test fun anEmailAddressWithADotBeforeTheAtIsNotALink() {
        for (text in listOf("Contact support.us@example.com", "Mail jane.doe@bistro.fr tonight")) {
            val note = ShareAttachment.payloads(listOf(ShareAttachment.Caption(text))).single()
            assertEquals(text, InboxPayload.Kind.NOTE, note.kind)
            assertEquals(text, note.value)
        }
        val link = ShareAttachment.payloads(listOf(ShareAttachment.Caption("menu at bistro.fr or mail jane.doe@bistro.fr"))).single()
        assertEquals(InboxPayload.Kind.LINK, link.kind)
        assertEquals("http://bistro.fr", link.value)
        val beforeAnEmail = ShareAttachment.payloads(listOf(ShareAttachment.Caption("bistro.fr,info@example.com"))).single()
        assertEquals(InboxPayload.Kind.LINK, beforeAnEmail.kind)
        assertEquals("http://bistro.fr", beforeAnEmail.value)
    }
}
