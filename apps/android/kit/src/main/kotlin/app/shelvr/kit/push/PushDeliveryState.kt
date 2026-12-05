package app.shelvr.kit.push

import java.security.MessageDigest
import java.util.Base64

class PushDeliveryState {
    var token: String? = null
        private set
    var generation: String? = null
        private set
    private var verified: Set<String> = emptySet()
    private var suspended = false

    val isProbing: Boolean get() = generation != null && suspended
    val permitsPresentation: Boolean get() = generation != null && token != null && !suspended
    val hasGeneration: Boolean get() = generation != null

    fun reset() {
        token = null
        generation = null
        verified = emptySet()
        suspended = false
    }

    fun prepare(generation: String, verified: Set<String>, alreadyRegistered: Boolean = false): Boolean {
        val restoreLiveRegistration = this.generation == null && alreadyRegistered && verified.isNotEmpty()
        val changed = this.generation != generation
        if (changed) token = null
        this.generation = generation
        this.verified = verified
        val current = token
        if (current != null && digest(current) in verified) {
            suspended = false
            return false
        }
        val needsSilence = changed || !suspended
        suspended = true
        return needsSilence && !restoreLiveRegistration
    }

    fun receive(native: String): Boolean {
        if (generation == null) return true
        token = native
        suspended = digest(native) !in verified
        return suspended
    }

    fun confirm(native: String, generation: String): Boolean {
        if (this.generation != generation || token != native) return false
        verified = setOf(digest(native))
        val resume = suspended
        suspended = false
        return resume
    }

    companion object {
        fun digest(token: String): String =
            Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(token.toByteArray()))
    }
}
