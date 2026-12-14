package app.shelvr.save.shell

import androidx.lifecycle.SavedStateHandle
import app.shelvr.kit.links.AppLink
import app.shelvr.kit.links.HomeTab
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
    private val kindAndId = mapOf("notification_kind" to "trial_reminder", "notification_id" to "shelvr.trial-1")

    @Test
    fun aReturnFromAnOpenedSaveLastsUntilAnotherScreenOpens() {
        val shell = ShellViewModel(SavedStateHandle())
        shell.open("/city/Paris")
        shell.open("/item/a")
        assertFalse(shell.returnedFromSave.value)
        shell.back()
        assertFalse(shell.returnedFromSave.value)
        shell.open("/item/a")
        shell.leave(shell.arrival.value, 1, AppLink.parse("/item/a")!!)
        shell.back()
        assertFalse(shell.returnedFromSave.value)
        shell.open("/item/a")
        shell.back()
        assertTrue(shell.returnedFromSave.value)
        shell.select(HomeTab.LIBRARY)
        assertTrue(shell.returnedFromSave.value)
        shell.open("/add")
        assertFalse(shell.returnedFromSave.value)
        shell.open("/item/a")
        shell.back()
        shell.back()
        assertTrue(shell.returnedFromSave.value)
        shell.open("/paywall")
        assertFalse(shell.returnedFromSave.value)
        shell.closeBilling()
        shell.open("/item/a")
        shell.back()
        shell.open("/saves")
        assertFalse(shell.returnedFromSave.value)
    }

    @Test
    fun anOverlayArrivalKeepsTheScreensBelowIt() {
        val shell = ShellViewModel(SavedStateHandle())
        shell.open("/new-shared-list")
        val before = shell.arrival.value
        val paywall = AppLink.parse("/paywall")!!
        repeat(2) {
            shell.receive(paywall)
            shell.takePending()
            assertEquals(listOf("/new-shared-list"), shell.state.value.routes)
            assertTrue(shell.state.value.billing)
            assertEquals(before, shell.arrival.value)
        }
        shell.closeBilling()
        assertEquals(listOf("/new-shared-list"), shell.state.value.routes)
        assertFalse(shell.state.value.billing)
        shell.receive(paris)
        shell.takePending()
        assertEquals(listOf("/city/Paris"), shell.state.value.routes)
        assertEquals(before + 1, shell.arrival.value)
    }

    @Test
    fun aRepeatedAddUnderBillingLeavesEverythingInPlace() {
        val shell = ShellViewModel(SavedStateHandle())
        shell.open("/add-spots")
        shell.open("/add")
        shell.open("/paywall")
        val before = shell.state.value
        val arrival = shell.arrival.value
        shell.receive(AppLink.parse("/add")!!)
        shell.takePending()
        assertEquals(before, shell.state.value)
        assertEquals(arrival, shell.arrival.value)
    }

    @Test
    fun closingALowerOverlayByIdKeepsTheNewerOneAndSurvivesProcessDeath() {
        val saved = SavedStateHandle()
        val shell = ShellViewModel(saved)
        shell.open("/photo")
        shell.open("/add")
        val newer = shell.state.value.overlays.last()
        shell.close(shell.state.value.overlays.first().id)
        assertEquals(listOf(newer), shell.state.value.overlays)
        shell.open("/paywall")
        val restored = ShellViewModel(saved)
        assertEquals(shell.state.value, restored.state.value)
        restored.close(newer.id)
        assertTrue(restored.state.value.overlays.isEmpty())
    }

    @Test
    fun aScreenFromAnEarlierArrivalCannotLeaveTheNewOne() {
        val saved = SavedStateHandle()
        val shell = ShellViewModel(saved)
        shell.open("/item/a")
        shell.open("/photo")
        val arrival = shell.arrival.value
        shell.leave(arrival, 0, AppLink.parse("/item/a")!!)
        assertTrue(shell.state.value.stack.isEmpty())
        assertEquals(AppLink.parse("/photo"), shell.state.value.overlay)
        shell.open("/item/a")
        shell.leave(arrival - 1, 0, AppLink.parse("/item/a")!!)
        assertEquals(listOf(AppLink.parse("/item/a")), shell.state.value.stack)
        assertEquals(shell.state.value, ShellViewModel(saved).state.value)
    }

    @Test
    fun aSavedLinkReturnsHomeAndKeepsTheTab() {
        val shell = ShellViewModel(SavedStateHandle())
        shell.open("/add-spots")
        shell.open("/add")
        shell.linkSaved("item1")
        assertTrue(shell.state.value.stack.isEmpty())
        assertEquals(AppLink.parse("/add"), shell.state.value.overlay)
        assertEquals("item1", shell.savedLink.value)
        shell.savedLinkShown("item1")
        assertNull(shell.savedLink.value)
    }

    @Test
    fun aPastedLinkRevealsItsSpotsThenOpensTheCityOnTheMap() {
        val shell = ShellViewModel(SavedStateHandle())
        shell.select(HomeTab.LIBRARY)
        shell.open("/add")
        shell.spotsSaved("item1")
        val spots = AppLink.parse("/spots/item1")!!
        assertEquals(listOf(spots), shell.state.value.stack)
        shell.spotsFinished(AppLink.parse("/spots/other")!!, "Paris")
        assertEquals(listOf(spots), shell.state.value.stack)
        shell.spotsFinished(spots, "Paris")
        assertEquals(HomeTab.MAP, shell.state.value.tab)
        assertEquals(listOf(paris), shell.state.value.stack)
    }

    @Test
    fun aRevealWithNoSpotsFallsBackToTheSavedLinkSnackbar() {
        val shell = ShellViewModel(SavedStateHandle())
        shell.spotsSaved("item1")
        shell.spotsSkipped(AppLink.parse("/spots/item1")!!)
        assertTrue(shell.state.value.stack.isEmpty())
        assertEquals("item1", shell.savedLink.value)
    }

    @Test
    fun anEarlierSnackbarLeavesANewerSavedLink() {
        val shell = ShellViewModel(SavedStateHandle())
        shell.linkSaved("item1")
        shell.linkSaved("item2")
        shell.savedLinkShown("item1")
        assertEquals("item2", shell.savedLink.value)
    }

    @Test
    fun aPushSentToThisSessionOpens() {
        val shell = ShellViewModel(SavedStateHandle())
        shell.receivePush(paris, "alice") { "alice".takeIf { _ -> it == "alice" } }
        scheduler.advanceUntilIdle()
        shell.claim("alice")
        shell.takePending()
        assertEquals(paris, shell.state.value.stack.lastOrNull())
    }

    @Test
    fun onlyAPushSentToThisSessionCountsAsOpened() {
        val shell = ShellViewModel(SavedStateHandle())
        val opened = mutableListOf<Pair<String?, String>>()
        val record: PushOpened = { properties, account -> opened += properties["notification_id"] to account }
        val answer = CompletableDeferred<Unit>()
        shell.receivePush(paris, "alice", mapOf("notification_id" to "a"), record) { "alice".takeIf { _ -> it == "alice" } }
        shell.receivePush(paris, "bob", mapOf("notification_id" to "b"), record) { "alice".takeIf { _ -> it == "alice" } }
        shell.receivePush(paris, null, mapOf("notification_id" to "untagged"), record) { "alice" }
        scheduler.advanceUntilIdle()
        shell.receivePush(paris, "alice", mapOf("notification_id" to "late"), record) { answer.await(); "alice" }
        scheduler.advanceUntilIdle()
        shell.signedOut()
        answer.complete(Unit)
        scheduler.advanceUntilIdle()
        assertEquals(listOf<Pair<String?, String>>("a" to "alice"), opened)
    }

    @Test
    fun aRestoredCheckSavedWithoutPropertiesOpensButIsNotCounted() {
        val saved = SavedStateHandle()
        saved["shell.push-checks"] = arrayListOf("1\talice\t/city/Paris")
        val restored = ShellViewModel(saved)
        restored.resumePushChecks({ _, _ -> error("a legacy check was counted") }) { "alice" }
        scheduler.advanceUntilIdle()
        assertEquals(paris, restored.pending.value?.link)
    }

    @Test
    fun aRejectedPushLeavesAPendingLinkInPlace() {
        val shell = ShellViewModel(SavedStateHandle())
        shell.receive(invite)
        shell.receivePush(paris, "bob") { "alice".takeIf { _ -> it == "alice" } }
        shell.receivePush(paris, null) { "alice" }
        scheduler.advanceUntilIdle()
        assertEquals(invite, shell.pending.value?.link)
    }

    @Test
    fun aPushDroppedAtSignOutGivesBackTheLinkItCovered() {
        val saved = SavedStateHandle()
        val shell = ShellViewModel(saved)
        shell.receive(invite)
        shell.receivePush(paris, "alice") { "alice" }
        scheduler.advanceUntilIdle()
        assertEquals(paris, shell.pending.value?.link)
        shell.signedOut()
        assertEquals(invite, shell.pending.value?.link)
        assertEquals(invite, ShellViewModel(saved).pending.value?.link)
    }

    @Test
    fun aPushWhoseCheckOutlivesItsSessionOpensNothing() {
        val shell = ShellViewModel(SavedStateHandle())
        val answer = CompletableDeferred<Unit>()
        shell.claim("alice")
        shell.receivePush(paris, "alice") { answer.await(); "alice" }
        scheduler.advanceUntilIdle()
        shell.signedOut()
        answer.complete(Unit)
        scheduler.advanceUntilIdle()
        assertNull(shell.pending.value)
    }

    @Test
    fun aPushStillBeingCheckedSurvivesProcessDeath() {
        val saved = SavedStateHandle()
        ShellViewModel(saved).receivePush(paris, "alice", kindAndId) { CompletableDeferred<String?>().await() }
        scheduler.advanceUntilIdle()
        val restored = ShellViewModel(saved)
        val opened = mutableListOf<Pair<Map<String, String>, String>>()
        restored.resumePushChecks({ properties, account -> opened += properties to account }) { "alice".takeIf { _ -> it == "alice" } }
        scheduler.advanceUntilIdle()
        assertEquals(listOf(kindAndId to "alice"), opened)
        restored.claim("alice")
        restored.takePending()
        assertEquals(paris, restored.state.value.stack.lastOrNull())
        restored.resumePushChecks { error("a restored check ran twice") }
        scheduler.advanceUntilIdle()
    }

    @Test
    fun aRestoredCheckOlderThanAnOpenedLinkOpensNothing() {
        val saved = SavedStateHandle()
        val shell = ShellViewModel(saved)
        shell.receivePush(paris, "alice") { CompletableDeferred<String?>().await() }
        shell.receive(invite)
        shell.claim("alice")
        shell.takePending()
        scheduler.advanceUntilIdle()
        val restored = ShellViewModel(saved)
        restored.resumePushChecks { "alice" }
        scheduler.advanceUntilIdle()
        assertNull(restored.pending.value)
    }

    @Test
    fun aRestoredCheckIsDroppedAtSignOut() {
        val saved = SavedStateHandle()
        ShellViewModel(saved).receivePush(paris, "alice") { CompletableDeferred<String?>().await() }
        scheduler.advanceUntilIdle()
        val restored = ShellViewModel(saved)
        restored.signedOut()
        restored.resumePushChecks { error("a check survived sign-out") }
        scheduler.advanceUntilIdle()
        assertNull(restored.pending.value)
    }

    @Test
    fun aRepeatedTapForTheSameRouteIsANewPendingValue() {
        val shell = ShellViewModel(SavedStateHandle())
        shell.receive(paris)
        val first = shell.pending.value
        shell.takePending()
        shell.receive(paris)
        assertTrue(shell.pending.value != null && shell.pending.value != first)
    }

    @Test
    fun noShortSequenceOpensAPushOutsideItsAccountOrLosesOrStrandsALink() {
        var sequences = listOf(emptyList<Step>())
        repeat(5) { sequences = sequences.flatMap { prefix -> Step.entries.map { prefix + it } } }
        sequences.forEach { Model(scheduler).run(it) }
    }

    private enum class Step {
        LINK, PUSH_ALICE, PUSH_BOB, PUSH_UNTAGGED, CONNECT, SIGN_OUT, SIGN_IN_ALICE, SIGN_IN_BOB, RESOLVE_OLDEST, RESOLVE_NEWEST,
    }

    private class Model(private val scheduler: TestCoroutineScheduler) {
        private val shell = ShellViewModel(SavedStateHandle())
        private var token: String? = "alice"
        private var screen: String? = null
        private var effectKey: Pair<String?, Pending?>? = null
        private val checks = mutableListOf<CompletableDeferred<Unit>>()
        private val owners = mutableMapOf<Int, String>()
        private var arrivals = 0
        private var latestLink = 0
        private var linkWaiting = false
        private var lastOpened = 0
        private lateinit var steps: List<Step>

        fun run(sequence: List<Step>) {
            steps = sequence
            sequence.forEach(::step)
            while (checks.isNotEmpty()) step(Step.RESOLVE_OLDEST)
            if (screen != null) assertNull("$steps stranded ${shell.pending.value}", shell.pending.value)
        }

        private fun step(step: Step) {
            when (step) {
                Step.LINK -> {
                    linkWaiting = true
                    latestLink = ++arrivals
                    shell.receive(route())
                }
                Step.PUSH_ALICE -> push("alice")
                Step.PUSH_BOB -> push("bob")
                Step.PUSH_UNTAGGED -> shell.receivePush(route(), null) { error("an untagged push was checked") }
                Step.CONNECT -> if (token == null) signOut() else screen = token
                Step.SIGN_OUT -> {
                    token = null
                    signOut()
                }
                Step.SIGN_IN_ALICE -> signIn("alice")
                Step.SIGN_IN_BOB -> signIn("bob")
                Step.RESOLVE_OLDEST -> checks.removeFirstOrNull()?.complete(Unit)
                Step.RESOLVE_NEWEST -> checks.removeLastOrNull()?.complete(Unit)
            }
            scheduler.advanceUntilIdle()
            runEffect()
            if (linkWaiting) assertTrue("$steps lost a link", shell.pending.value != null)
        }

        private fun route() = AppLink.parse("/item/r${arrivals % 2}")!!

        private fun push(to: String) {
            owners[++arrivals] = to
            val gate = CompletableDeferred<Unit>().also { checks += it }
            shell.receivePush(route(), to) {
                val reader = token
                gate.await()
                reader.takeIf { _ -> it == reader }
            }
        }

        private fun signIn(to: String) {
            token = to
            screen = to
        }

        private fun signOut() {
            screen = null
            effectKey = null
            shell.signedOut()
        }

        private fun runEffect() {
            val account = screen ?: return
            while (effectKey != account to shell.pending.value) {
                val pending = shell.pending.value
                effectKey = account to pending
                shell.claim(account)
                if (pending != null) open(account)
            }
        }

        private fun open(account: String) {
            val next = shell.pending.value ?: return
            val owner = owners[next.order]
            assertTrue("$steps opened ${next.order} for $owner under $account", owner == null || owner == account)
            assertTrue("$steps opened ${next.order} after $lastOpened", next.order > lastOpened)
            if (linkWaiting) assertTrue("$steps let ${next.order} replace link $latestLink", next.order >= latestLink)
            linkWaiting = false
            lastOpened = next.order
            shell.takePending()
        }
    }
}
