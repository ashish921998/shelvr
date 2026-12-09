package app.shelvr.kit.onboarding

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import kotlinx.coroutines.test.runTest

class OnboardingReplayTest {
    private class TemporarilyUnavailable : Exception()

    private val reel = "https://example.com/reel"

    @Test
    fun replayPreservesTheOtherPendingWriteInEitherOrder() {
        val original = OnboardingHandoff(listOf("lisbon"), reel, "link:fixture", null)
        val afterStamp = requireNotNull(original.remaining(afterStamps = true))
        assertEquals(reel, afterStamp.url)
        assertEquals(original.operation, afterStamp.operation)
        assertNull(afterStamp.remaining(afterStamps = false))
        val afterSave = requireNotNull(original.remaining(afterStamps = false))
        assertEquals(original.cities, afterSave.cities)
        assertNull(afterSave.url)
        assertNull(afterSave.remaining(afterStamps = true))
        assertEquals(original, OnboardingHandoff.decode(original.encode()))
    }

    @Test
    fun practiceReelUsesAnAvailableFreeSaveOrWaitsForAccess() {
        assertTrue(OnboardingHandoff.canSave(pro = false, freeOpen = true, remaining = 1))
        assertFalse(OnboardingHandoff.canSave(pro = false, freeOpen = true, remaining = 0))
        assertFalse(OnboardingHandoff.canSave(pro = false, freeOpen = false, remaining = 1))
        assertTrue(OnboardingHandoff.canSave(pro = true, freeOpen = false, remaining = 0))
    }

    @Test
    fun onboardingCompletesOnceAfterPersistingForTheCurrentAccount() {
        val completion = OnboardingCompletion()
        var writes = 0
        assertNull(completion.commit("alice", "bob") { writes += 1 })
        try {
            completion.commit("alice", "alice") { throw TemporarilyUnavailable() }
            fail("The failed write should throw")
        } catch (_: TemporarilyUnavailable) {
        }
        assertEquals("alice", completion.commit("alice", "alice") { writes += 1 })
        assertNull(completion.commit("alice", "alice") { writes += 1 })
        assertEquals(1, writes)
    }

    @Test
    fun temporarilyUnavailableAccountsResumeAnUnfinishedStampClaim() = runTest {
        var pending: OnboardingHandoff? = OnboardingHandoff(listOf("austin", "lisbon"), reel, "link:fixture", null)
        var scope = OnboardingStampReplay.Scope.ACTIVE
        var requests = 0
        val delays = mutableListOf<Int>()
        val events = mutableListOf<OnboardingStampReplay.Claim>()
        OnboardingStampReplay.run(
            account = "alice",
            scope = { scope },
            pending = { pending },
            claim = { cities ->
                assertEquals(listOf("austin", "lisbon"), cities)
                requests += 1
                if (requests == 1) {
                    scope = OnboardingStampReplay.Scope.SUSPENDED
                    throw TemporarilyUnavailable()
                }
                1.0
            },
            store = { pending = it },
            record = { events += it },
            pause = { delay ->
                delays += delay
                if (delays.size == 2) scope = OnboardingStampReplay.Scope.ACTIVE
            },
        )
        assertEquals(2, requests)
        assertEquals(listOf(2, 4), delays)
        assertEquals(listOf(OnboardingStampReplay.Claim("alice", 2, 1.0)), events)
        assertEquals(emptyList<String>(), pending?.cities)
        assertEquals(reel, pending?.url)
    }

    @Test
    fun aSuccessfulClaimKeepsItsCountThroughASuspensionWithoutMakingASecondRequest() = runTest {
        var pending: OnboardingHandoff? = OnboardingHandoff(listOf("austin"), null, "link:fixture", null)
        var scope = OnboardingStampReplay.Scope.ACTIVE
        var requests = 0
        val events = mutableListOf<OnboardingStampReplay.Claim>()
        OnboardingStampReplay.run(
            account = "alice",
            scope = { scope },
            pending = { pending },
            claim = {
                requests += 1
                scope = OnboardingStampReplay.Scope.SUSPENDED
                1.0
            },
            store = { pending = it },
            record = { events += it },
            pause = {
                assertTrue(events.isEmpty())
                assertEquals(listOf("austin"), pending?.cities)
                scope = OnboardingStampReplay.Scope.ACTIVE
            },
        )
        assertEquals(1, requests)
        assertEquals(listOf(OnboardingStampReplay.Claim("alice", 1, 1.0)), events)
        assertNull(pending)
    }

    @Test
    fun aStampResponseFromAnEndedSessionDoesNotClearOrRecordTheHandoff() = runTest {
        val pending = OnboardingHandoff(listOf("austin"), null, "link:fixture", null)
        var scope = OnboardingStampReplay.Scope.ACTIVE
        OnboardingStampReplay.run(
            account = "alice",
            scope = { scope },
            pending = { pending },
            claim = {
                scope = OnboardingStampReplay.Scope.ENDED
                1.0
            },
            store = { fail("An ended session must keep the stored handoff") },
            record = { fail("An ended session must not emit a claim event") },
            pause = { fail("An ended session must stop the replay") },
        )
    }

    @Test
    fun aReplacedHandoffStopsTheReplayWithoutRecording() = runTest {
        var pending: OnboardingHandoff? = OnboardingHandoff(listOf("austin"), null, "link:first", null)
        var scope = OnboardingStampReplay.Scope.ACTIVE
        OnboardingStampReplay.run(
            account = "alice",
            scope = { scope },
            pending = { pending },
            claim = {
                scope = OnboardingStampReplay.Scope.SUSPENDED
                pending = OnboardingHandoff(listOf("rome"), null, "link:second", null)
                1.0
            },
            store = { fail("A replaced handoff must stay") },
            record = { fail("A replaced handoff must not record a claim") },
            pause = { scope = OnboardingStampReplay.Scope.ACTIVE },
        )
        assertEquals("link:second", pending?.operation)
    }
}
