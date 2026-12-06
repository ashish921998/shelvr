package app.shelvr.save.shell

import androidx.lifecycle.SavedStateHandle
import app.shelvr.kit.links.AppLink
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ShellViewModelTest {
    private val saved = SavedStateHandle()
    private val shell = ShellViewModel(saved)
    private val paris = AppLink.parse("/city/Paris")!!

    @Test
    fun aPushSentToThisSessionOpens() = runTest {
        shell.receive(paris, push = true, sentTo = "mine")
        shell.takePending { it == "mine" }
        assertEquals(paris, shell.state.value.stack.lastOrNull())
        assertNull(shell.pending.value)
    }

    @Test
    fun aPushSentToAnotherSessionOpensNothing() = runTest {
        shell.receive(paris, push = true, sentTo = "theirs")
        shell.takePending { it == "mine" }
        assertNull(shell.state.value.stack.lastOrNull())
        assertNull(shell.pending.value)
    }

    @Test
    fun aPushWithoutARecipientOpensNothing() = runTest {
        shell.receive(paris, push = true)
        assertNull(shell.pending.value)
    }

    @Test
    fun aLinkWithoutARecipientOpensWithoutACheck() = runTest {
        shell.receive(paris)
        shell.takePending { error("no recipient to check") }
        assertEquals(paris, shell.state.value.stack.lastOrNull())
    }

    @Test
    fun aNewerTapSurvivesAnOlderTapsCheck() = runTest {
        val answer = CompletableDeferred<Boolean>()
        shell.receive(paris, push = true, sentTo = "mine")
        val older = launch { shell.takePending { answer.await() } }
        runCurrent()
        shell.receive(paris, push = true, sentTo = "mine")
        answer.complete(false)
        older.join()
        assertEquals(paris, shell.pending.value?.link)
        shell.takePending { it == "mine" }
        assertEquals(paris, shell.state.value.stack.lastOrNull())
    }

    @Test
    fun thePendingRecipientSurvivesProcessDeath() = runTest {
        shell.receive(paris, push = true, sentTo = "theirs")
        val restored = ShellViewModel(saved)
        restored.takePending { it == "mine" }
        assertNull(restored.state.value.stack.lastOrNull())
    }
}
