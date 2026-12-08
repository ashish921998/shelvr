package app.shelvr.kit.saving

import java.io.File
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class InboxBudgetTest {
    private val directory: File = Files.createTempDirectory("inbox-budget").toFile()

    @After fun cleanUp() { directory.deleteRecursively() }

    private fun stage(name: String): File = File(directory, "$name.staging").apply { mkdirs() }

    private fun write(lease: InboxBudget.Lease, folder: File, bytes: Int): Boolean {
        if (!lease.reserve(bytes.toLong())) return false
        File(folder, "image-${folder.listFiles().orEmpty().size}").writeBytes(ByteArray(bytes))
        return true
    }

    @Test fun aLoneShareFillsTheInboxToTheLimitAndNoFurther() {
        File(directory, "old.ready").apply { mkdirs() }.resolve("image").writeBytes(ByteArray(30))
        val budget = InboxBudget(directory, limit = 100)
        val folder = stage("share")
        val lease = budget.open(folder)
        assertTrue(write(lease, folder, 40))
        assertTrue(write(lease, folder, 30))
        assertFalse(lease.reserve(1))
    }

    @Test fun anotherShareCountsBytesStillBeingCopiedOnce() {
        val budget = InboxBudget(directory, limit = 100)
        val first = stage("first")
        val firstLease = budget.open(first)
        assertTrue(write(firstLease, first, 60))
        val second = stage("second")
        val secondLease = budget.open(second)
        assertFalse(secondLease.reserve(41))
        assertTrue(secondLease.reserve(40))
    }

    @Test fun aPublishedShareStaysCountedForSharesThatMeasuredBeforeIt() {
        val budget = InboxBudget(directory, limit = 100)
        val first = stage("first")
        val firstLease = budget.open(first)
        val secondLease = budget.open(stage("second"))
        assertTrue(write(firstLease, first, 60))
        assertTrue(first.renameTo(File(directory, "first.ready")))
        firstLease.close(kept = 60)
        assertFalse(secondLease.reserve(41))
        assertTrue(secondLease.reserve(40))
    }

    @Test fun aDeletedShareFreesItsBytes() {
        val budget = InboxBudget(directory, limit = 100)
        val first = stage("first")
        val firstLease = budget.open(first)
        val secondLease = budget.open(stage("second"))
        assertTrue(write(firstLease, first, 60))
        first.deleteRecursively()
        firstLease.close(kept = 0)
        assertTrue(secondLease.reserve(100))
    }

    @Test fun aShareKeepsItsBytesUntilItsLastCopyReturns() {
        val budget = InboxBudget(directory, limit = 100)
        val first = stage("first")
        val firstLease = budget.open(first)
        val secondLease = budget.open(stage("second"))
        assertTrue(firstLease.hold())
        assertTrue(write(firstLease, first, 60))
        first.deleteRecursively()
        firstLease.close(kept = 0)
        assertFalse(secondLease.reserve(50))
        firstLease.release()
        assertTrue(secondLease.reserve(50))
        assertFalse(firstLease.hold())
        assertFalse(firstLease.reserve(1))
    }

    @Test fun concurrentSharesNeverReserveMoreThanTheLimit() {
        val budget = InboxBudget(directory, limit = 1_000)
        val granted = AtomicLong(0)
        val start = CountDownLatch(1)
        val pool = Executors.newFixedThreadPool(8)
        repeat(8) { index ->
            val lease = budget.open(stage("share-$index"))
            pool.execute {
                start.await()
                repeat(100) { if (lease.reserve(7)) granted.addAndGet(7) }
            }
        }
        start.countDown()
        pool.shutdown()
        assertTrue(pool.awaitTermination(5, TimeUnit.SECONDS))
        assertEquals(994L, granted.get())
    }
}
