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
        assertTrue(pauseBeforeProbe && pauseAfterToken)
        assertFalse(delivery.permitsPresentation)
        val resumed = delivery.confirm("fcm", "a")
        assertTrue(resumed && delivery.permitsPresentation)
    }

    @Test
    fun tokenRotationAndLateSessionCallbacksCannotResumeDelivery() {
        var delivery = PushDeliveryState()
        val coldStartPaused = delivery.prepare("a", setOf(digest("previous")))
        assertTrue(coldStartPaused && !delivery.permitsPresentation)
        val confirmedTokenPaused = delivery.receive("previous")
        assertTrue(!confirmedTokenPaused && delivery.permitsPresentation)
        val rotationPaused = delivery.receive("rotated")
        val staleTokenResumed = delivery.confirm("previous", "a")
        assertTrue(rotationPaused && !staleTokenResumed && !delivery.permitsPresentation)
        delivery = PushDeliveryState()
        val lateCallbackPaused = delivery.receive("rotated")
        assertTrue(lateCallbackPaused)
        assertNull(delivery.token)
        val newAccountPaused = delivery.prepare("b", emptySet())
        val newTokenPaused = delivery.receive("rotated")
        val oldAccountResumed = delivery.confirm("rotated", "a")
        val newAccountResumed = delivery.confirm("rotated", "b")
        assertTrue(newAccountPaused && newTokenPaused && !oldAccountResumed && newAccountResumed)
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
        assertTrue(replacementPaused && replacementResumed && lateFirstPaused)
        assertFalse(delivery.permitsPresentation)
    }

    @Test
    fun durableProofRestoresDeliveryAfterTheRegistrationWasCancelled() {
        val delivery = PushDeliveryState()
        delivery.prepare("s", emptySet())
        delivery.receive("native")
        delivery.prepare("s", setOf(digest("other")))
        assertTrue(delivery.isProbing && !delivery.permitsPresentation)
        val needsSilence = delivery.prepare("s", setOf(digest("native")))
        assertTrue(!needsSilence && !delivery.isProbing && delivery.permitsPresentation)
        assertEquals("native", delivery.token)
    }

    @Test
    fun anExistingRegistrationWithAProofIsCheckedWithoutSilencingIt() {
        val delivery = PushDeliveryState()
        val pause = delivery.prepare("s", setOf(digest("native")), alreadyRegistered = true)
        assertTrue(!pause && !delivery.permitsPresentation)
        val quarantine = delivery.receive("native")
        assertTrue(!quarantine && delivery.permitsPresentation)
        val replacement = delivery.receive("changed")
        assertTrue(replacement && !delivery.permitsPresentation)
    }

    @Test
    fun aDifferentTokenAfterResumingStopsTheReenrollmentLoop() {
        val delivery = PushDeliveryState()
        delivery.prepare("s", emptySet())
        val quarantined = delivery.receive("native")
        val resume = delivery.confirm("native", "s")
        assertTrue(quarantined && resume)
        val quarantineReplacement = delivery.receive("changed")
        assertTrue(quarantineReplacement && delivery.defersEnrollment("s"))
        assertFalse(delivery.permitsPresentation)
        delivery.prepare("s", setOf(digest("native")))
        val stale = delivery.receive("native")
        val lateProof = delivery.confirm("changed", "s")
        assertTrue(stale && !lateProof && delivery.rotationDeferred)
        delivery.prepare("next", emptySet())
        assertTrue(!delivery.rotationDeferred && !delivery.permitsPresentation)
    }

    @Test
    fun aLiveFcmTokenNeedsNoResumeSoALaterRotationIsNotDeferred() {
        val delivery = PushDeliveryState()
        delivery.prepare("s", emptySet())
        delivery.receive("native")
        delivery.confirm("native", "s")
        delivery.resumeDelivered()
        val paused = delivery.receive("rotated")
        assertTrue(paused && !delivery.defersEnrollment("s") && !delivery.permitsPresentation)
        assertTrue(delivery.confirm("rotated", "s") && delivery.permitsPresentation)
    }

    @Test
    fun rotationWhileBackgroundedRetriesAtTheNextForegroundVisit() {
        val delivery = PushDeliveryState()
        delivery.prepare("s", emptySet())
        delivery.receive("native")
        delivery.confirm("native", "s")
        delivery.enteredBackground()
        delivery.receive("rotated")
        assertTrue(delivery.defersEnrollment("s"))
        val restarted = delivery.resumeAfterBackground()
        assertTrue(restarted && !delivery.rotationDeferred && !delivery.permitsPresentation)
        assertFalse(delivery.resumeAfterBackground())
    }
}
