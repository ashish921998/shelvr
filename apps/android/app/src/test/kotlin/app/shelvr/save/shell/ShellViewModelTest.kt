package app.shelvr.save.shell

import androidx.lifecycle.SavedStateHandle
import app.shelvr.kit.links.AppLink
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ShellViewModelTest {
    private val scheduler = TestCoroutineScheduler()

    @Before
    fun useTestMain() = Dispatchers.setMain(StandardTestDispatcher(scheduler))

    @After
    fun resetTestMain() = Dispatchers.resetMain()

    private val paris = AppLink.parse("/city/Paris")!!
    private val invite = AppLink.parse("/list-invite/tok")!!

    @Test
    fun aPushSentToThisSessionOpens() {
        val shell = ShellViewModel(SavedStateHandle())
        shell.claim("alice")
        shell.receivePush(paris, "alice") { "alice".takeIf { _ -> it == "alice" } }
        scheduler.advanceUntilIdle()
        shell.takePending()
        assertEquals(paris, shell.state.value.stack.lastOrNull())
    }

    @Test
    fun aRejectedPushLeavesAPendingLinkInPlace() {
        val shell = ShellViewModel(SavedStateHandle())
        shell.receive(invite)
        shell.receivePush(paris, "bob") { "alice".takeIf { _ -> it == "alice" } }
        shell.receivePush(paris, null) { "alice" }
        scheduler.advanceUntilIdle()
        assertEquals(invite, shell.pending.value)
    }

    @Test
    fun anAdmittedPushIsDroppedAtSignOutAndALinkIsKept() {
        val saved = SavedStateHandle()
        val shell = ShellViewModel(saved)
        shell.claim("alice")
        shell.receivePush(paris, "alice") { "alice" }
        scheduler.advanceUntilIdle()
        shell.signedOut()
        assertNull(shell.pending.value)
        shell.receive(invite)
        shell.signedOut()
        assertEquals(invite, ShellViewModel(saved).pending.value)
    }

    @Test
    fun aPushWhoseCheckOutlivesItsSessionOpensNothing() {
        val shell = ShellViewModel(SavedStateHandle())
        val answer = CompletableDeferred<Boolean>()
        shell.claim("alice")
        shell.receivePush(paris, "alice") { "alice".takeIf { _ -> answer.await() } }
        scheduler.advanceUntilIdle()
        shell.signedOut()
        answer.complete(true)
        scheduler.advanceUntilIdle()
        shell.claim("bob")
        assertNull(shell.pending.value)
    }

    @Test
    fun noShortSequenceOpensAPushOutsideItsSessionOrLosesALink() {
        val alphabet = Step.entries
        var sequences = listOf(emptyList<Step>())
        repeat(5) { sequences = sequences.flatMap { prefix -> alphabet.map { prefix + it } } }
        sequences.forEach { Model(scheduler).run(it) }
    }

    private enum class Step { LINK, PUSH_ALICE, PUSH_BOB, PUSH_UNTAGGED, SIGN_OUT, SIGN_IN_ALICE, SIGN_IN_BOB, RESOLVE_OLDEST, RESOLVE_NEWEST }

    private class Model(private val scheduler: TestCoroutineScheduler) {
        private val shell = ShellViewModel(SavedStateHandle())
        private var account: String? = "alice"
        private var connected = false
        private val checks = mutableListOf<CompletableDeferred<Unit>>()
        private val owners = mutableMapOf<AppLink, String?>()
        private val order = mutableMapOf<AppLink, Int>()
        private var latestLink = 0
        private var linkWaiting = false
        private var arrivals = 0

        fun run(steps: List<Step>) {
            steps.forEach { step(it, steps) }
            while (checks.isNotEmpty()) step(Step.RESOLVE_OLDEST, steps)
        }

        private fun step(step: Step, steps: List<Step>) {
            when (step) {
                Step.LINK -> {
                    val link = arrival(owner = null)
                    latestLink = order.getValue(link)
                    linkWaiting = true
                    shell.receive(link)
                }
                Step.PUSH_ALICE -> push("alice")
                Step.PUSH_BOB -> push("bob")
                Step.PUSH_UNTAGGED -> shell.receivePush(arrival(owner = UNTAGGED), null) { error("untagged push checked") }
                Step.SIGN_OUT -> {
                    account = null
                    connected = false
                    shell.signedOut()
                }
                Step.SIGN_IN_ALICE -> signIn("alice")
                Step.SIGN_IN_BOB -> signIn("bob")
                Step.RESOLVE_OLDEST -> checks.removeFirstOrNull()?.complete(Unit)
                Step.RESOLVE_NEWEST -> checks.removeLastOrNull()?.complete(Unit)
            }
            scheduler.advanceUntilIdle()
            if (connected) take()
            check(steps)
        }

        private fun arrival(owner: String?): AppLink {
            val link = AppLink.parse("/item/a${++arrivals}")!!
            owners[link] = owner
            order[link] = arrivals
            return link
        }

        private fun push(to: String) {
            val link = arrival(owner = to)
            val gate = CompletableDeferred<Unit>().also { checks += it }
            shell.receivePush(link, to) {
                val reader = account
                gate.await()
                reader.takeIf { _ -> it == reader }
            }
        }

        private fun signIn(to: String) {
            account = to
            connected = true
            shell.claim(to)
        }

        private fun take() {
            shell.claim(account!!)
            if (shell.pending.value != null) linkWaiting = false
            shell.takePending()
        }

        private fun check(steps: List<Step>) {
            val pending = shell.pending.value
            shell.state.value.stack.forEach { link ->
                val owner = owners[link]
                assertTrue("$steps opened $link for $owner under $account", owner == null || owner == account)
            }
            if (pending != null) {
                val owner = owners.getValue(pending)
                assertTrue("$steps holds $pending for $owner under $account", owner == null || owner == account)
                assertTrue("$steps let an older arrival replace a newer link", order.getValue(pending) >= latestLink)
                if (order.getValue(pending) > latestLink) linkWaiting = false
            }
            if (linkWaiting) assertTrue("$steps lost a link", pending != null)
        }

        companion object {
            const val UNTAGGED = "untagged"
        }
    }
}
