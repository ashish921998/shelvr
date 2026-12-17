package app.shelvr.kit.invite

import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class FriendInviteTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun parsesTheServerShapeWithNulls() {
        val state = json.decodeFromString<InviteState>("""{"code":null,"redeemUntil":null,"earnedMonths":0,"pendingFriends":2}""")
        assertNull(state.code)
        assertEquals(2, state.pendingFriends)
        assertEquals(0, state.earnedMonths)
    }

    @Test
    fun redeemRowShowsOnlyBeforeTheDeadline() {
        val state = InviteState(null, 1_000.0, 0, 0)
        assertTrue(state.canRedeem(999))
        assertFalse(state.canRedeem(1_000))
        assertFalse(InviteState(null, null, 0, 0).canRedeem(0))
    }

    @Test
    fun redeemRowKnowsWhenItCloses() {
        val state = InviteState(null, 1_000.0, 0, 0)
        assertEquals(400L, state.millisUntilRedeemCloses(600))
        assertEquals(null, state.millisUntilRedeemCloses(1_000))
        assertEquals(null, InviteState(null, null, 0, 0).millisUntilRedeemCloses(0))
    }

    @Test
    fun everyServerStatusMapsAndUnknownDoesNot() {
        listOf("applied", "not_found", "own_code", "already_redeemed", "too_late", "try_later", "unavailable").forEach {
            assertEquals(it, RedeemOutcome.of(it).status)
        }
        assertEquals(RedeemOutcome.UNAVAILABLE, RedeemOutcome.of("something_new"))
    }

    @Test
    fun rejectsAFractionalCount() {
        assertThrows(SerializationException::class.java) {
            json.decodeFromString<InviteState>("""{"code":null,"redeemUntil":null,"earnedMonths":1.5,"pendingFriends":0}""")
        }
    }

    @Test
    fun onlyTheAppliedOutcomeIsApplied() {
        assertTrue(RedeemAttempt.Settled(RedeemOutcome.of("applied")).isApplied)
        assertFalse(RedeemAttempt.Settled(RedeemOutcome.of("too_late")).isApplied)
        assertFalse(RedeemAttempt.Failed.isApplied)
        assertFalse(RedeemAttempt.Sending.isApplied)
    }

    @Test
    fun buildsTheInviteLink() {
        assertEquals("https://tryshelvr.app/invite/ABC123", FriendInvite.link("ABC123"))
    }

    @Test
    fun attemptSurvivesSaveAndRestore() {
        val applied = RedeemAttempt.Settled(RedeemOutcome.APPLIED)
        assertEquals(applied, RedeemAttempt.restore(applied.saved))
        assertEquals(RedeemAttempt.Failed, RedeemAttempt.restore(RedeemAttempt.Failed.saved))
        assertEquals(RedeemAttempt.Idle, RedeemAttempt.restore(RedeemAttempt.Sending.saved))
        assertEquals(RedeemAttempt.Settled(RedeemOutcome.TOO_LATE), RedeemAttempt.restore("too_late"))
    }

    @Test
    fun onlyAnUnsentOrRetryableAttemptCanSubmit() {
        assertTrue(RedeemAttempt.Idle.canSubmit)
        assertTrue(RedeemAttempt.Failed.canSubmit)
        assertTrue(RedeemAttempt.Settled(RedeemOutcome.NOT_FOUND).canSubmit)
        assertFalse(RedeemAttempt.Settled(RedeemOutcome.APPLIED).canSubmit)
        assertFalse(RedeemAttempt.Sending.canSubmit)
    }
}
