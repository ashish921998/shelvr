package app.shelvr.kit.library

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class LibraryFeedTest {
    private fun row(id: String) = LibrarySave(id = id, creationTime = 0.0, status = "ready", cities = listOf("Austin"))

    private fun page(cursor: String, done: Boolean, vararg ids: String) = LibraryPage(ids.map(::row), cursor, done)

    @Test
    fun startsWithOneSubscriptionAndShowsTheSkeleton() {
        val feed = LibraryFeed()
        assertEquals(listOf<String?>(null), feed.subscriptions)
        assertTrue(feed.loading)
        assertFalse(feed.canLoadMore)
    }

    @Test
    fun loadingMoreSubscribesFromTheLastCursorUntilThePagesAreDone() {
        var feed = LibraryFeed().receive(0, null, page("c1", false, "a", "b"))
        assertTrue(feed.canLoadMore)
        assertEquals(listOf<String?>(null), feed.subscriptions)
        feed = feed.loadMore()
        assertEquals(listOf(null, "c1"), feed.subscriptions)
        feed = feed.receive(1, "c1", page("c2", true, "b", "c"))
        assertEquals(listOf("a", "b", "c"), feed.rows.map { it.id })
        assertFalse(feed.canLoadMore)
        assertSame(feed, feed.loadMore())
    }

    @Test
    fun aPageThatMovesItsCursorDropsTheStalePagesAfterIt() {
        var feed = LibraryFeed().receive(0, null, page("c1", false, "a")).loadMore()
        feed = feed.receive(1, "c1", page("c2", false, "b")).loadMore()
        feed = feed.fail(2, "c2")
        assertEquals(setOf(2), feed.failures)
        feed = feed.receive(0, null, page("moved", false, "new", "a"))
        assertEquals(1, feed.pages.size)
        assertEquals(emptySet<Int>(), feed.failures)
        assertEquals(listOf(null, "moved"), feed.subscriptions)
        assertEquals(listOf("new", "a"), feed.rows.map { it.id })
    }

    @Test
    fun aLivePageUpdateInPlaceKeepsTheLaterPages() {
        var feed = LibraryFeed().receive(0, null, page("c1", false, "a")).loadMore()
        feed = feed.receive(1, "c1", page("c2", true, "b"))
        feed = feed.receive(0, null, page("c1", false, "a2"))
        assertEquals(listOf("a2", "b"), feed.rows.map { it.id })
    }

    @Test
    fun answersForACursorNoLongerSubscribedAreIgnored() {
        val feed = LibraryFeed().receive(0, null, page("c1", false, "a"))
        assertSame(feed, feed.receive(1, "c1", page("c2", true, "b")))
        assertSame(feed, feed.fail(1, "c1"))
        assertSame(feed, feed.receive(0, "other", page("c2", true, "b")))
    }

    @Test
    fun aFailureStopsPagingUntilRetryStartsANewAttempt() {
        var feed = LibraryFeed().fail(0, null)
        assertFalse(feed.loading)
        assertTrue(feed.failed)
        feed = feed.retry()
        assertTrue(feed.loading)
        assertEquals(listOf(LibraryFeed.Load(0, null, 1)), feed.loads)
        feed = feed.receive(0, null, page("c1", false, "a")).loadMore().fail(1, "c1")
        assertFalse(feed.canLoadMore)
        feed = feed.receive(1, "c1", page("c2", true, "b"))
        assertFalse(feed.failed)
    }
}
