package app.shelvr.kit.saving

import java.io.File
import java.io.IOException
import java.nio.file.Files
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue

private class FakeServer {
    val items = linkedMapOf<String, String>()
    fun commit(operationId: String, value: String): String = items.getOrPut(operationId) { "item:${items.size + 1}" }
}

private class RecordingSaver(var currentUser: String? = "first", val server: FakeServer = FakeServer()) : ShareSaver {
    override val userId: String? get() = currentUser
    val sentLinks = mutableListOf<String>()
    val sentNotes = mutableListOf<String>()
    val sources = mutableListOf<SaveSource>()
    var refuseLink: String? = null
    var loseResponses = 0
    var failValue: String? = null
    var beforeCommit: (suspend () -> Unit)? = null

    override suspend fun saveLink(url: String, operationId: String, source: SaveSource, checkpoint: () -> Unit): String {
        checkpoint()
        beforeCommit?.invoke()
        checkpoint()
        refuseLink?.let { throw SaveRefused(it) }
        if (url == failValue) throw IOException("bad link")
        sentLinks += url
        sources += source
        val id = server.commit(operationId, url)
        if (loseResponses > 0) { loseResponses -= 1; throw IOException("connection lost after commit") }
        return id
    }

    override suspend fun saveNote(text: String, operationId: String, source: SaveSource, checkpoint: () -> Unit) {
        checkpoint()
        sentNotes += "$operationId:$text"
        sources += source
        server.commit(operationId, text)
    }
}

class ShareInboxProcessorTest {
    private val root: File = Files.createTempDirectory("share-processor").toFile()
    private val inbox = ShareInbox(File(root, "inbox")).apply { activate("first") }

    @After fun cleanUp() { root.deleteRecursively() }

    private fun link(value: String) = InboxPayload(InboxPayload.Kind.LINK, value)

    @Test fun signedOutTextShareSavesExactlyOnceAsAShareNote() = runTest {
        inbox.activate(null)
        val note = ShareAttachment.payloads(listOf(ShareAttachment.Caption(" Café près du parc \n"))).first()
        inbox.publish(listOf(note), inbox.stage(null))

        val saver = RecordingSaver(currentUser = "next")
        val processor = ShareInboxProcessor(inbox, saver)
        processor.updateOwner()
        assertNull(processor.drain("next"))
        assertNull(processor.drain("next"))
        assertEquals(listOf("${note.operationId}:Café près du parc"), saver.sentNotes)
        assertEquals(listOf(SaveSource.SHARE_EXTENSION), saver.sources)
        assertTrue(saver.sentLinks.isEmpty())
    }

    @Test fun aRetryAfterTheServerCommittedButTheResponseWasLostSavesOnce() = runTest {
        val share = link("https://example.com/lost-response")
        inbox.publish(listOf(share), inbox.stage("first"))
        val saver = RecordingSaver().apply { loseResponses = 1 }
        val processor = ShareInboxProcessor(inbox, saver)

        val failure = requireValue(processor.drain("first"))
        assertEquals("share.retryHelp", failure.copyKey)
        assertEquals(share.operationId, failure.share?.delivery?.getOrThrow()?.operationId)
        assertEquals(1, saver.server.items.size)

        val events = mutableListOf<ShareInboxProcessor.Event>()
        assertNull(ShareInboxProcessor(ShareInbox(inbox.directory), saver).drain("first") { events += it })
        assertEquals(listOf(share.operationId), saver.server.items.keys.toList())
        assertEquals(ShareInboxProcessor.Event.Saved(1), events.last())
        assertTrue(inbox.batches().isEmpty())
    }

    @Test fun aMultiItemShareWhereOneItemFailsSavesTheRestAndKeepsTheFailure() = runTest {
        val good = link("https://example.com/good")
        val bad = link("https://example.com/bad")
        val other = link("https://example.com/other")
        inbox.publish(listOf(good, bad, other), inbox.stage("first"))
        val saver = RecordingSaver().apply { failValue = bad.value }
        val events = mutableListOf<ShareInboxProcessor.Event>()
        val failure = requireValue(ShareInboxProcessor(inbox, saver).drain("first") { events += it })
        assertEquals(listOf(good.value, other.value), saver.sentLinks)
        assertEquals(bad.operationId, failure.share?.delivery?.getOrThrow()?.operationId)
        assertTrue(events.none { it is ShareInboxProcessor.Event.Saved })
        assertEquals(ShareInboxProcessor.Event.Failed(ShareInboxProcessor.Attempt(bad), "other"),
            events.single { it is ShareInboxProcessor.Event.Failed })

        saver.failValue = null
        assertNull(ShareInboxProcessor(inbox, saver).drain("first"))
        assertEquals(listOf(good.value, other.value, bad.value), saver.sentLinks)
        assertEquals(3, saver.server.items.size)
    }

    @Test fun processorOnlySendsCurrentOwnerSharesAndUsesLinkFailureCopy() = runTest {
        inbox.activate("second")
        inbox.publish(listOf(link("https://example.com/other")), inbox.stage("second"))
        inbox.activate("first")
        val share = link("https://example.com/first")
        inbox.publish(listOf(share), inbox.stage("first"))

        val saver = RecordingSaver().apply { refuseLink = "pro_required" }
        val processor = ShareInboxProcessor(inbox, saver)
        val events = mutableListOf<ShareInboxProcessor.Event>()
        val refusal = requireValue(processor.drain("first") { events += it })
        assertEquals("freePlan.leftBody", refusal.copyKey)
        assertTrue(refusal.requiresPro)
        val attempt = ShareInboxProcessor.Attempt(share)
        assertEquals(listOf(ShareInboxProcessor.Event.Started(attempt),
            ShareInboxProcessor.Event.Failed(attempt, "pro_required")), events)
        assertEquals("link", attempt.kind)

        saver.refuseLink = null
        events.clear()
        assertNull(processor.drain("first") { events += it })
        assertEquals(listOf(ShareInboxProcessor.Event.Started(attempt), ShareInboxProcessor.Event.Saved(1)), events)
        assertEquals(listOf(share.value), saver.sentLinks)
        assertTrue(inbox.batches().isEmpty())
    }

    @Test fun anAccountSwitchMidSaveStopsTheDrainAndKeepsTheShare() = runTest {
        inbox.publish(listOf(link("https://example.com/first")), inbox.stage("first"))
        val saver = RecordingSaver()
        val entered = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        saver.beforeCommit = { entered.complete(Unit); release.await() }
        val processor = ShareInboxProcessor(inbox, saver)
        val drain = async { runCatching { processor.drain("first") } }
        entered.await()
        saver.currentUser = null
        processor.updateOwner()
        saver.currentUser = "second"
        processor.updateOwner()
        val second = link("https://example.com/second")
        inbox.publish(listOf(second), inbox.stage("second"))
        saver.beforeCommit = null
        release.complete(Unit)
        assertTrue(drain.await().exceptionOrNull() is ShareInboxException.OwnerChanged)
        assertTrue(saver.server.items.isEmpty())
        assertNull(processor.drain("second"))
        assertEquals(listOf(second.value), saver.sentLinks)
        assertTrue(inbox.batches().isEmpty())
    }

    @Test fun aDrainForAnotherOwnerIsRefusedBeforeAnySave() = runTest {
        inbox.publish(listOf(link("https://example.com/first")), inbox.stage("first"))
        val saver = RecordingSaver(currentUser = "second")
        assertThrows<ShareInboxException.OwnerChanged> { ShareInboxProcessor(inbox, saver).drain("first") }
        assertTrue(saver.sentLinks.isEmpty())
    }

    @Test fun aNoteTooLongForTheLibraryAsksForRecoveryAndCanBeCopiedOut() = runTest {
        val text = "a".repeat(100_001)
        inbox.publish(listOf(InboxPayload(InboxPayload.Kind.NOTE, text)), inbox.stage("first"))
        val failure = requireValue(ShareInboxProcessor(inbox, RecordingSaver()).drain("first"))
        assertEquals("share.longNoteRecovery", failure.copyKey)
        assertTrue(failure.canRecoverNote)
        var copied: String? = null
        assertTrue(requireValue(failure.share).copyAndRemoveNote("first") { copied = it; true })
        assertEquals(text, copied)
        assertNull(ShareInboxProcessor(inbox, RecordingSaver()).drain("first"))
    }

    @Test fun eachSavedShareBatchReportsItsOwnCount() = runTest {
        inbox.publish(listOf(link("https://example.com/a"), InboxPayload(InboxPayload.Kind.NOTE, "note")), inbox.stage("first"))
        inbox.publish(listOf(link("https://example.com/b")), inbox.stage("first"))
        val counts = mutableListOf<Int>()
        ShareInboxProcessor(inbox, RecordingSaver()).drain("first") {
            if (it is ShareInboxProcessor.Event.Saved) counts += it.count
        }
        assertEquals(listOf(1, 2), counts.sorted())
    }
}
