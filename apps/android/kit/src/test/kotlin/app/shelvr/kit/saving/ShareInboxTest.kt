package app.shelvr.kit.saving

import java.io.File
import java.io.IOException
import java.nio.file.Files
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue

class ShareInboxTest {
    private val root: File = Files.createTempDirectory("share-inbox").toFile()
    private val inbox = ShareInbox(File(root, "inbox")).apply { activate("first") }

    @After fun cleanUp() { root.deleteRecursively() }

    private fun link(value: String) = InboxPayload(InboxPayload.Kind.LINK, value)

    @Test fun onlyPublishesCompleteBatchesAndKeepsRetryIdentifiers() {
        val stage = inbox.stage("first")
        val share = link("https://example.com")
        assertTrue(inbox.batches().isEmpty())
        inbox.publish(listOf(share), stage)
        val ready = inbox.batches().single()
        assertEquals(share.operationId, ShareInbox.read(inbox.manifests(ready).single()).operationId)
        inbox.activate("second")
        inbox.prune("second")
        assertTrue(inbox.batches().isEmpty())
    }

    @Test fun changingAccountsWhileSharingCannotPublishToTheNewAccount() {
        val stage = inbox.stage("first")
        inbox.activate(null)
        inbox.activate("second")
        assertThrows<ShareInboxException.OwnerChanged> { inbox.publish(listOf(link("https://example.com")), stage) }
        assertTrue(inbox.batches().isEmpty())
    }

    @Test fun pruningKeepsAShareThatHasJustCreatedItsStagingDirectory() {
        val stage = File(inbox.directory, "unowned.staging").apply { mkdir() }
        inbox.prune("first")
        assertTrue(stage.exists())
    }

    @Test fun pruningRemovesStagingLeftForADay() {
        var clock = System.currentTimeMillis()
        val timed = ShareInbox(inbox.directory) { clock }
        val stage = timed.stage("first")
        clock += 25L * 60 * 60 * 1000
        timed.prune("first")
        assertTrue(!stage.exists())
    }

    @Test fun sharesQueuedBeforeSignInArePrivateToTheFirstAccountAndClearedAtSignOut() = runTest {
        val old = inbox.stage("first")
        inbox.publish(listOf(link("https://example.com/previous")), old)
        inbox.activate(null)
        assertTrue(inbox.batches().isEmpty())

        val stage = inbox.stage(null)
        val incoming = link("https://example.com/pending")
        inbox.publish(listOf(incoming), stage)
        inbox.prune(null)
        inbox.activate(null)
        assertEquals(1, inbox.batches().size)

        inbox.activate("second")
        val failure = requireValue(inbox.drain("second", send = {
            assertEquals(incoming.operationId, it.operationId)
            throw IOException("offline")
        }))
        inbox.activate(null)
        inbox.activate("third")
        assertThrows<ShareInboxException.OwnerChanged> { failure.share.discard() }
        assertTrue(inbox.batches().isEmpty())
    }

    @Test fun aShareBoundToOneAccountIsNotQueuedForTheNextAccount() {
        assertThrows<ShareInboxException.OwnerChanged> {
            inbox.queue(listOf(link("https://example.com")), "first") { inbox.activate("next") }
        }
        assertTrue(inbox.batches().isEmpty())
        assertTrue(root.walk().none { it.name.endsWith(".staging") })
        assertThrows<ShareInboxException.OwnerChanged> { inbox.queue(listOf(link("https://example.com")), "first") }
        assertTrue(inbox.batches().isEmpty())
        inbox.queue(listOf(link("https://example.com")), "next")
        assertEquals(1, inbox.batches().size)
    }

    @Test fun aShareReceivedWhileSignedOutWaitsForTheFirstAccount() = runTest {
        inbox.activate(null)
        inbox.queue(listOf(link("https://example.com")), null)
        inbox.activate("second")
        val sent = mutableListOf<String>()
        assertNull(inbox.drain("second", { sent += it.value }))
        assertEquals(listOf("https://example.com"), sent)
    }

    @Test fun unsignedStagingCannotPublishAfterAnInterveningAccountSession() {
        inbox.activate(null)
        val stage = inbox.stage(null)
        inbox.activate("second")
        inbox.activate(null)
        assertThrows<ShareInboxException.OwnerChanged> { inbox.publish(listOf(link("https://example.com")), stage) }
        assertTrue(inbox.batches().isEmpty())
    }

    @Test fun preservesTheOrderOfDoubleDigitAttachmentIndexes() = runTest {
        val stage = inbox.stage("first")
        val shares = (0 until 12).map { link("https://example.com/$it") }
        inbox.publish(shares, stage)
        val received = mutableListOf<String>()
        assertNull(inbox.drain("first", send = { received += it.operationId }))
        assertEquals(shares.map { it.operationId }, received)
        assertTrue(inbox.batches().isEmpty())
    }

    @Test fun aFailedItemDoesNotBlockTheRestAndCannotBeDiscardedByAnotherAccount() = runTest {
        val stage = inbox.stage("first")
        val bad = link("https://example.com/bad")
        val good = link("https://example.com/good")
        inbox.publish(listOf(bad, good), stage)
        val batch = inbox.batches().single()
        val original = inbox.manifests(batch)
        val attempted = mutableListOf<String>()
        val failure = requireValue(inbox.drain("first", send = {
            attempted += it.operationId
            if (it == bad) throw IOException("refused")
        }))
        assertEquals(listOf(bad.operationId, good.operationId), attempted)
        assertEquals(bad.operationId, failure.share.delivery.getOrThrow().operationId)
        assertEquals(listOf(original[0]), inbox.manifests(batch))
        inbox.activate("second")
        assertThrows<ShareInboxException.OwnerChanged> { failure.share.discard() }
        assertEquals(listOf(original[0]), inbox.manifests(batch))
    }

    @Test fun aFailedDrainNamesOnlyTheBatchesItListed() = runTest {
        val bad = link("https://example.com/bad")
        inbox.queue(listOf(bad), "first")
        var sharedDuringTheDrain = false
        val failure = requireValue(inbox.drain("first", send = {
            if (!sharedDuringTheDrain) inbox.queue(listOf(link("https://example.com/late")), "first")
            sharedDuringTheDrain = true
            throw IOException("refused")
        }))
        assertEquals(bad.operationId, failure.share.delivery.getOrThrow().operationId)
        assertTrue(inbox.hasUnlisted("first", failure.listed))
        assertEquals(1, failure.listed.size)
        assertEquals(2, inbox.batches().size)
        inbox.activate("second")
        assertFalse(inbox.hasUnlisted("second", emptySet()))
    }

    @Test fun aSoleFailedShareLeavesNothingUnlisted() = runTest {
        inbox.queue(listOf(link("https://example.com/bad")), "first")
        val failure = requireValue(inbox.drain("first", send = { throw IOException("refused") }))
        assertFalse(inbox.hasUnlisted("first", failure.listed))
    }

    @Test fun aDrainThatThrowsHasAlreadyReportedItsListing() = runTest {
        inbox.queue(listOf(link("https://example.com/first")), "first")
        var reported = emptySet<String>()
        assertThrows<ShareInboxException.OwnerChanged> {
            inbox.drain("first", send = { throw ShareInboxException.OwnerChanged() }, listed = { reported = it })
        }
        assertEquals(inbox.batchNames("first"), reported)
        assertEquals(1, reported.size)
    }

    @Test fun anOrdinaryErrorAfterListingLeavesTheSoleFailedShareListed() = runTest {
        inbox.queue(listOf(link("https://example.com/bad")), "first")
        var reported = emptySet<String>()
        assertThrows<IOException> {
            inbox.drain(
                "first",
                send = { throw IOException("refused") },
                batchFinished = { throw IOException("disk") },
                listed = { reported = it },
            )
        }
        assertEquals(1, inbox.batches().size)
        assertFalse(inbox.hasUnlisted("first", reported))
    }

    @Test fun aShareReceivedWhileSignedOutFollowsTheFirstSignIn() = runTest {
        val unsigned = ShareInbox(File(root, "unsigned")).apply { activate(null) }
        val share = link("https://example.com/during-sign-in")
        unsigned.activate("first")
        unsigned.queueForAccount(listOf(share), ShareAccount(null, 0), { ShareAccount("first", 1) }, 3) {}
        val sent = mutableListOf<String>()
        assertNull(unsigned.drain("first", send = { sent += it.operationId }))
        assertEquals(listOf(share.operationId), sent)
    }

    @Test fun aShareReceivedWhileSignedOutIsRefusedOnceTheFirstSignInHasEnded() = runTest {
        val unsigned = ShareInbox(File(root, "unsigned")).apply { activate(null) }
        var stalled = false
        assertThrows<ShareInboxException.OwnerChanged> {
            unsigned.queueForAccount(
                listOf(link("https://example.com/skipped-first")),
                ShareAccount(null, 0),
                { ShareAccount("second", 2) },
                3,
                {},
            ) {
                if (!stalled) {
                    unsigned.activate("first")
                    unsigned.activate(null)
                    unsigned.activate("second")
                }
                stalled = true
            }
        }
        assertTrue(unsigned.batches().isEmpty())
        assertThrows<ShareInboxException.OwnerChanged> {
            unsigned.queueForAccount(listOf(link("https://example.com/after-sign-out")), ShareAccount(null, 0), { ShareAccount(null, 1) }, 3) {}
        }
    }

    @Test fun aShareReceivedForOneAccountIsRefusedAfterASwitch() = runTest {
        inbox.activate(null)
        inbox.activate("second")
        assertThrows<ShareInboxException.OwnerChanged> {
            inbox.queueForAccount(listOf(link("https://example.com/switched")), ShareAccount("first", 1), { ShareAccount("second", 2) }, 3) {}
        }
        assertTrue(inbox.batches().isEmpty())
    }

    @Test fun aShareWaitsForTheMarkerOfTheAccountThatReceivedIt() = runTest {
        val lagging = ShareInbox(File(root, "lagging")).apply { activate(null) }
        val share = link("https://example.com/after-sign-in")
        var pauses = 0
        lagging.queueForAccount(listOf(share), ShareAccount("first", 1), { ShareAccount("first", 1) }, 3) {
            pauses += 1
            lagging.activate("first")
        }
        assertEquals(1, pauses)
        val sent = mutableListOf<String>()
        assertNull(lagging.drain("first", send = { sent += it.operationId }))
        assertEquals(listOf(share.operationId), sent)
    }

    @Test fun aCorruptManifestCanStillBeDiscardedByItsOwner() = runTest {
        val stage = inbox.stage("first")
        inbox.publish(listOf(link("https://example.com")), stage)
        val batch = inbox.batches().single()
        inbox.manifests(batch).single().writeBytes(byteArrayOf(0))
        val failure = requireValue(inbox.drain("first", send = { error("A corrupt share is never sent") }))
        failure.share.discard()
        assertTrue(inbox.manifests(batch).isEmpty())
    }

    @Test fun aQueuedShareSurvivesANewInboxInstanceWithTheSameOperation() = runTest {
        val share = link("https://example.com/after-restart")
        inbox.publish(listOf(share), inbox.stage("first"))
        val restarted = ShareInbox(inbox.directory)
        val sent = mutableListOf<String>()
        assertNull(restarted.drain("first", send = { sent += it.operationId }))
        assertEquals(listOf(share.operationId), sent)
    }

    @Test fun manifestsKeepUnicodeAndLineBreaks() {
        val note = InboxPayload(InboxPayload.Kind.NOTE, "Café = près\ndu parc: 🍜 #1 !x")
        val file = File(root, "note.properties")
        ShareInbox.write(note, file)
        assertEquals(note, ShareInbox.read(file))
    }
}
