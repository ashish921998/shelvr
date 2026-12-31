package app.shelvr.kit

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class OfflineNoticeTest {
    private val signedIn = MutableStateFlow(true)
    private val network = MutableStateFlow(true)
    private val connected = MutableStateFlow(true)

    private fun TestScope.notice(): StateFlow<Boolean> =
        offlineNotice(signedIn, network, connected).stateIn(backgroundScope, SharingStarted.Eagerly, false).also { runCurrent() }

    @Test
    fun losingTheNetworkShowsTheNoticeAtOnce() = runTest {
        val notice = notice()
        assertFalse(notice.value)
        network.value = false
        runCurrent()
        assertTrue(notice.value)
    }

    @Test
    fun aShortReconnectOnAWorkingNetworkShowsNothing() = runTest {
        val notice = notice()
        connected.value = false
        advanceTimeBy(4_900)
        assertFalse(notice.value)
        connected.value = true
        advanceTimeBy(60_000)
        assertFalse(notice.value)
    }

    @Test
    fun aNetworkThatCannotReachTheServerShowsTheNoticeAfterAWait() = runTest {
        val notice = notice()
        connected.value = false
        advanceTimeBy(5_100)
        assertTrue(notice.value)
    }

    @Test
    fun theNoticeStaysUntilTheServerIsReachedAgain() = runTest {
        connected.value = false
        network.value = false
        val notice = notice()
        assertTrue(notice.value)
        network.value = true
        runCurrent()
        assertTrue(notice.value)
        advanceTimeBy(5_100)
        assertTrue(notice.value)
        connected.value = true
        runCurrent()
        assertFalse(notice.value)
    }

    @Test
    fun aSignedOutPersonSeesNoNotice() = runTest {
        network.value = false
        connected.value = false
        val notice = notice()
        assertTrue(notice.value)
        signedIn.value = false
        runCurrent()
        assertFalse(notice.value)
    }
}
