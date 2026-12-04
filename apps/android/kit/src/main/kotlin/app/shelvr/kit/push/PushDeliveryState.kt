package app.shelvr.kit.push

import java.security.MessageDigest
import java.util.Base64

class PushDeliveryState {
    var token: String? = null
        private set
    var rotationDeferred = false
        private set
    var generation: String? = null
        private set
    private var verified: Set<String> = emptySet()
    private var suspended = false
    private var requestedResume: String? = null
    private var wasBackgrounded = false

    val isProbing: Boolean get() = generation != null && suspended
    val permitsPresentation: Boolean get() = generation != null && token != null && !suspended
    val hasGeneration: Boolean get() = generation != null

    fun enteredBackground() {
        wasBackgrounded = true
    }

    fun resumeAfterBackground(): Boolean {
        val restart = wasBackgrounded && rotationDeferred
        wasBackgrounded = false
        if (restart) reset()
        return restart
    }

    fun reset() {
        token = null
        rotationDeferred = false
        generation = null
        verified = emptySet()
        suspended = false
        requestedResume = null
    }

    fun defersEnrollment(generation: String): Boolean = this.generation == generation && rotationDeferred

    fun prepare(generation: String, verified: Set<String>, alreadyRegistered: Boolean = false): Boolean {
        val restoreLiveRegistration = this.generation == null && alreadyRegistered && verified.isNotEmpty()
        val changed = this.generation != generation
        if (changed) {
            token = null
            requestedResume = null
            rotationDeferred = false
        }
        if (rotationDeferred) return false
        this.generation = generation
        this.verified = verified
        val current = token
        if (current != null && digest(current) in verified) {
            if (suspended) requestedResume = current
            suspended = false
            return false
        }
        val needsSilence = changed || !suspended
        suspended = true
        return needsSilence && !restoreLiveRegistration
    }

    fun receive(native: String): Boolean {
        if (generation == null || rotationDeferred) return true
        val resume = requestedResume
        if (resume != null && resume != native) {
            requestedResume = null
            token = null
            suspended = true
            rotationDeferred = true
            return true
        }
        requestedResume = null
        token = native
        suspended = digest(native) !in verified
        return suspended
    }

    fun confirm(native: String, generation: String): Boolean {
        if (this.generation != generation || rotationDeferred || token != native) return false
        verified = setOf(digest(native))
        val resume = suspended
        if (resume) requestedResume = native
        suspended = false
        return resume
    }

    fun resumeDelivered() {
        if (requestedResume == token) requestedResume = null
    }

    companion object {
        fun digest(token: String): String =
            Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(token.toByteArray()))
    }
}
