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

    private fun invite(redeemUntil: Double? = null, pending: Int = 0, claims: List<Double> = emptyList()) =
        InviteState(null, redeemUntil, pending, 3, claims)

    @Test
    fun slotsFillClaimedThenWaitingThenOpen() {
        val state = invite(pending = 1, claims = listOf(2_000.0))
        assertEquals(listOf(InviteSlot.CLAIMED, InviteSlot.WAITING, InviteSlot.OPEN), state.slots(1_000))
        assertEquals(1, state.claimed(1_000))
    }

    @Test
    fun aClaimStopsCountingAYearOn() {
        val state = invite(claims = listOf(2_000.0, 5_000.0))
        assertEquals(2, state.claimed(1_999))
        assertEquals(1, state.claimed(2_000))
        assertEquals(listOf(InviteSlot.CLAIMED, InviteSlot.OPEN, InviteSlot.OPEN), state.slots(2_000))
        assertEquals(1_000L, state.millisUntilNextClaimLapses(1_000))
        assertNull(state.millisUntilNextClaimLapses(5_000))
    }

    @Test
    fun slotsNeverExceedTheCap() {
        val state = invite(pending = 5, claims = listOf(9.0, 9.0, 9.0, 9.0))
        assertEquals(List(3) { InviteSlot.CLAIMED }, state.slots(0))
        assertEquals(listOf(InviteSlot.CLAIMED, InviteSlot.WAITING, InviteSlot.WAITING), invite(pending = 5, claims = listOf(9.0)).slots(0))
    }

    @Test
    fun parsesTheServerShapeWithNulls() {
        val state = json.decodeFromString<InviteState>("""{"code":null,"redeemUntil":null,"earnedMonths":0,"pendingFriends":2,"yearlyCap":3,"claimsCountUntil":[]}""")
        assertNull(state.code)
        assertEquals(2, state.pendingFriends)
        assertEquals(3, state.yearlyCap)
    }

    @Test
    fun redeemRowShowsOnlyBeforeTheDeadline() {
        val state = invite(redeemUntil = 1_000.0)
        assertTrue(state.canRedeem(999))
        assertFalse(state.canRedeem(1_000))
        assertFalse(invite().canRedeem(0))
    }

    @Test
    fun redeemRowKnowsWhenItCloses() {
        val state = invite(redeemUntil = 1_000.0)
        assertEquals(400L, state.millisUntilRedeemCloses(600))
        assertEquals(null, state.millisUntilRedeemCloses(1_000))
        assertEquals(null, invite().millisUntilRedeemCloses(0))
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
            json.decodeFromString<InviteState>("""{"code":null,"redeemUntil":null,"pendingFriends":1.5,"yearlyCap":3,"claimsCountUntil":[]}""")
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
