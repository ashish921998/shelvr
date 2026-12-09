package app.shelvr.kit.push

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PushDeliveryStateTest {
    private fun digest(token: String) = PushDeliveryState.digest(token)

    @Test
    fun aFreshTokenIsSilencedUntilTheServerConfirmsIt() {
        val delivery = PushDeliveryState()
        val pauseBeforeProbe = delivery.prepare("a", emptySet())
        val pauseAfterToken = delivery.receive("fcm")
        assertTrue(pauseBeforeProbe)
        assertTrue(pauseAfterToken)
        assertFalse(delivery.permitsPresentation)
        val resumed = delivery.confirm("fcm", "a")
        assertTrue(resumed)
        assertTrue(delivery.permitsPresentation)
    }

    @Test
    fun tokenRotationAndLateSessionCallbacksCannotResumeDelivery() {
        var delivery = PushDeliveryState()
        val coldStartPaused = delivery.prepare("a", setOf(digest("previous")))
        assertTrue(coldStartPaused)
        assertFalse(delivery.permitsPresentation)
        val confirmedTokenPaused = delivery.receive("previous")
        assertFalse(confirmedTokenPaused)
        assertTrue(delivery.permitsPresentation)
        val rotationPaused = delivery.receive("rotated")
        val staleTokenResumed = delivery.confirm("previous", "a")
        assertTrue(rotationPaused)
        assertFalse(staleTokenResumed)
        assertFalse(delivery.permitsPresentation)
        delivery = PushDeliveryState()
        val lateCallbackPaused = delivery.receive("rotated")
        assertTrue(lateCallbackPaused)
        assertNull(delivery.token)
        val newAccountPaused = delivery.prepare("b", emptySet())
        val newTokenPaused = delivery.receive("rotated")
        val oldAccountResumed = delivery.confirm("rotated", "a")
        val newAccountResumed = delivery.confirm("rotated", "b")
        assertTrue(newAccountPaused)
        assertTrue(newTokenPaused)
        assertFalse(oldAccountResumed)
        assertTrue(newAccountResumed)
        assertTrue(delivery.permitsPresentation)
    }

    @Test
    fun aRetiredTokenMustBeProvedAgainAfterRotation() {
        val delivery = PushDeliveryState()
        delivery.prepare("s", setOf(digest("first")))
        delivery.receive("first")
        val replacementPaused = delivery.receive("replacement")
        val replacementResumed = delivery.confirm("replacement", "s")
        val lateFirstPaused = delivery.receive("first")
        assertTrue(replacementPaused)
        assertTrue(replacementResumed)
        assertTrue(lateFirstPaused)
        assertFalse(delivery.permitsPresentation)
    }

    @Test
    fun durableProofRestoresDeliveryAfterTheRegistrationWasCancelled() {
        val delivery = PushDeliveryState()
        delivery.prepare("s", emptySet())
        delivery.receive("native")
        delivery.prepare("s", setOf(digest("other")))
        assertTrue(delivery.isProbing)
        assertFalse(delivery.permitsPresentation)
        val needsSilence = delivery.prepare("s", setOf(digest("native")))
        assertFalse(needsSilence)
        assertFalse(delivery.isProbing)
        assertTrue(delivery.permitsPresentation)
        assertEquals("native", delivery.token)
    }

    @Test
    fun anExistingRegistrationWithAProofIsCheckedWithoutSilencingIt() {
        val delivery = PushDeliveryState()
        val pause = delivery.prepare("s", setOf(digest("native")), alreadyRegistered = true)
        assertFalse(pause)
        assertFalse(delivery.permitsPresentation)
        val quarantine = delivery.receive("native")
        assertFalse(quarantine)
        assertTrue(delivery.permitsPresentation)
        val replacement = delivery.receive("changed")
        assertTrue(replacement)
        assertFalse(delivery.permitsPresentation)
    }

    @Test
    fun aRotationAfterConfirmationPausesUntilTheNewTokenIsConfirmed() {
        val delivery = PushDeliveryState()
        delivery.prepare("s", emptySet())
        delivery.receive("native")
        delivery.confirm("native", "s")
        val paused = delivery.receive("rotated")
        assertTrue(paused)
        assertFalse(delivery.permitsPresentation)
        assertTrue(delivery.confirm("rotated", "s"))
        assertTrue(delivery.permitsPresentation)
    }
}
