package app.shelvr.kit.invite

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FriendInviteTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun parsesTheServerShapeWithNulls() {
        val state = json.decodeFromString<InviteState>("""{"code":null,"redeemUntil":null,"earnedMonths":0,"pendingFriends":2}""")
        assertNull(state.code)
        assertEquals(2, state.waiting)
        assertEquals(0, state.earned)
    }

    @Test
    fun redeemRowShowsOnlyBeforeTheDeadline() {
        val state = InviteState(redeemUntil = 1_000.0)
        assertTrue(state.canRedeem(999))
        assertFalse(state.canRedeem(1_000))
        assertFalse(InviteState().canRedeem(0))
    }

    @Test
    fun everyServerStatusMapsAndUnknownDoesNot() {
        listOf("applied", "not_found", "own_code", "already_redeemed", "too_late", "try_later", "unavailable").forEach {
            assertEquals(it, RedeemOutcome.of(it)?.status)
        }
        assertNull(RedeemOutcome.of("something_new"))
    }

    @Test
    fun buildsTheInviteLink() {
        assertEquals("https://tryshelvr.app/invite/ABC123", FriendInvite.link("ABC123"))
    }
}
